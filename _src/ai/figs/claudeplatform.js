/* claudeplatform: the Claude platform for agent builders, original drawings */
Object.assign(FIGS, {

claudeplatform_tiers:{ t:"The four current Claude tiers", cap:"Prices are per million tokens (input / output) from the pricing page, checked 2026-12-21 and again 2026-12-23 for Opus 5.6 and Sonnet 5.6. All four accept 1M tokens of context, return up to 128K tokens and use adaptive thinking. Haiku 5.5 is priced by prompt length: the figure shows the rate for prompts up to 100,000 tokens.",
  svg:S("cp1", 250, "Four boxes for Haiku 5.5, Sonnet 5.6, Opus 5.6 and Fable 5.2 with ids, prices and default effort",
  B(10, 20, 170, 150, "okf", ["Haiku 5.5", "claude-haiku-5-5", "$0.10 / $0.50", "default effort: medium", "classify, extract, route"]) +
  B(200, 20, 170, 150, "ka", ["Sonnet 5.6", "claude-sonnet-5-6", "$2 / $10", "default effort: medium", "speed and intelligence"]) +
  B(390, 20, 170, 150, "pr", ["Opus 5.6", "claude-opus-5-6", "$4 / $20", "default effort: medium", "long agentic work"]) +
  B(580, 20, 170, 150, "st", ["Fable 5.2", "claude-fable-5-2", "$8 / $40", "default effort: high", "hardest long-horizon work"]) +
  A("cp1", "M90 196 L670 196", "acc") +
  T(380, 222, "price goes up to the right, speed goes up to the left", "sm", "middle") +
  T(380, 240, "start with Opus 5.6 for most work, then test a cheaper tier on your own tasks", "sm", "middle")) },

claudeplatform_lifecycle:{ t:"A model id from active to retired", cap:"Anthropic announces a deprecation, sets a retirement date and gives at least 60 days of notice for publicly released models. After retirement the Messages API answers 404 not_found_error. The Models API shows the state in lifecycle, deprecated_at and retires_at.",
  svg:S("cp2", 210, "Three states: active, deprecated with a retirement date, retired with a 404 error",
  B(20, 40, 190, 80, "okf", ["Active", "fully supported", "lifecycle = active"]) +
  B(285, 40, 190, 80, "sp", ["Deprecated", "works, replacement named", "lifecycle = deprecated"]) +
  B(550, 40, 190, 80, "st", ["Retired", "requests fail with 404", "lifecycle = retired"]) +
  A("cp2", "M210 80 L279 80") + A("cp2", "M475 80 L544 80") +
  T(245, 68, "announce", "sm", "middle") + T(510, 68, "retire", "sm", "middle") +
  B(285, 150, 190, 44, "fill", ["at least 60 days of notice", "for public models"]) +
  A("cp2", "M380 150 L380 126", "ln dash") +
  T(115, 160, "pin the id, check lifecycle", "sm", "middle") + T(115, 178, "in a startup check", "sm", "middle") +
  T(645, 160, "migrate before this date", "sm", "middle")) },

claudeplatform_stopreasons:{ t:"What to do for each stop_reason", cap:"Every response carries a stop_reason. A loop that handles only end_turn and tool_use will mishandle the other five, so write one branch for each value. These are the seven values the SDK type lists, 2026-12-21.",
  svg:S("cp3", 340, "A response box with arrows to seven stop reasons and the action for each",
  B(14, 130, 140, 70, "fill", ["response", "stop_reason"]) +
  B(210, 8, 220, 38, "okf", ["end_turn, stop_sequence"]) + T(450, 32, "use the text, the turn is finished", "sm") +
  B(210, 56, 220, 38, "ka", ["tool_use"]) + T(450, 80, "run your tools, send tool_result blocks", "sm") +
  B(210, 104, 220, 38, "pr", ["pause_turn"]) + T(450, 128, "send the content back unchanged, go on", "sm") +
  B(210, 152, 220, 38, "sp", ["max_tokens"]) + T(450, 176, "raise max_tokens or continue the reply", "sm") +
  B(210, 200, 220, 38, "st", ["refusal"]) + T(450, 224, "read stop_details, change prompt or model", "sm") +
  B(210, 248, 240, 38, "sp", ["model_context_window_exceeded"], false) + T(458, 272, "treat as cut off, trim the context", "sm") +
  A("cp3", "M154 150 L204 30") + A("cp3", "M154 160 L204 76") + A("cp3", "M154 165 L204 122") +
  A("cp3", "M154 170 L204 170") + A("cp3", "M154 180 L204 218") + A("cp3", "M154 190 L204 266") +
  T(380, 322, "a refusal is a normal HTTP 200 response, not an error", "sm", "middle")) },

claudeplatform_stream:{ t:"The order of events in a streamed response", cap:"Each content block is a start event, any number of delta events and a stop event. ping events can appear anywhere. An error can arrive after the HTTP 200 and the SDK then raises it as an exception.",
  svg:S("cp4", 330, "Six streaming events in order, with ping and error events noted at the side",
  B(20, 10, 230, 34, "fill", ["message_start"]) + T(270, 32, "an empty Message with the input token counts", "sm") +
  B(20, 62, 230, 34, "ka", ["content_block_start"]) + T(270, 84, "block type and index: text, thinking, tool_use", "sm") +
  B(20, 114, 230, 34, "pr", ["content_block_delta"]) + T(270, 136, "text_delta, input_json_delta, thinking_delta, signature_delta", "sm") +
  B(20, 166, 230, 34, "ka", ["content_block_stop"]) + T(270, 188, "the block is complete, go back up for the next block", "sm") +
  B(20, 218, 230, 34, "sp", ["message_delta"]) + T(270, 240, "stop_reason and the final output token count", "sm") +
  B(20, 270, 230, 34, "fill", ["message_stop"]) + T(270, 292, "end of stream", "sm") +
  A("cp4", "M135 44 L135 58") + A("cp4", "M135 96 L135 110") + A("cp4", "M135 148 L135 162") +
  A("cp4", "M135 200 L135 214") + A("cp4", "M135 252 L135 266") +
  T(380, 320, "ping events can appear anywhere; an error event ends the stream", "sm", "middle")) },

claudeplatform_controls:{ t:"Four controls for how much Claude works", cap:"Thinking decides whether Claude thinks, effort decides how hard it works on every output token, a task budget gives a target for a whole agent loop and max_tokens is the only hard limit. The task budget is a beta feature and advisory.",
  svg:S("cp5", 290, "A table of four controls: thinking, effort, task budget and max_tokens, with their scope and whether they are enforced",
  T(20, 24, "Control", "b") + T(220, 24, "What it sets", "b") + T(540, 24, "Enforced?", "b") +
  B(14, 38, 190, 50, "ka", ["thinking", "type: adaptive"]) + B(214, 38, 310, 50, "box", ["whether Claude thinks and what text", "the blocks hold (display)"]) + B(534, 38, 212, 50, "fill", ["not a limit, a mode"]) +
  B(14, 98, 190, 50, "pr", ["output_config.effort", "low to max"]) + B(214, 98, 310, 50, "box", ["how hard Claude works on", "every token it writes"]) + B(534, 98, 212, 50, "fill", ["behaviour signal, not a cap"]) +
  B(14, 158, 190, 50, "st", ["task_budget", "beta, 20,000 minimum"]) + B(214, 158, 310, 50, "box", ["a token target for the whole", "agent loop, many requests"]) + B(534, 158, 212, 50, "fill", ["advisory, may be exceeded"]) +
  B(14, 218, 190, 50, "sp", ["max_tokens", "per request"]) + B(214, 218, 310, 50, "box", ["a ceiling on thinking plus", "reply text in one request"]) + B(534, 218, 212, 50, "okf", ["yes, hard limit"])) },

claudeplatform_cacheprefix:{ t:"What a cache breakpoint covers", cap:"The cache matches an exact prefix in the order tools, system, messages. Put the breakpoint on the last block that stays the same across requests. A change anywhere before the breakpoint makes the whole prefix a miss.",
  svg:S("cp6", 250, "Blocks in order: tools, system, earlier turns, new question, with a breakpoint after the stable blocks",
  B(14, 70, 150, 70, "ka", ["tools", "stable"]) + B(174, 70, 190, 70, "ka", ["system", "instructions, runbooks"]) +
  B(374, 70, 190, 70, "pr", ["more context", "varies per request"]) + B(574, 70, 172, 70, "sp", ["new question", "changes every time"]) +
  '<path class="acc" d="M368 52 L368 156"/>' +
  T(368, 44, "cache_control breakpoint", "b", "middle") +
  A("cp6", "M14 170 L360 170", "kac") + A("cp6", "M574 170 L440 170", "acc") +
  T(190, 192, "read from cache after the first write", "sm", "middle") + T(574, 192, "processed fresh every request", "sm", "end") +
  T(380, 226, "tools, then system, then messages: change any block before the breakpoint and the whole prefix is a miss", "sm", "middle")) },

claudeplatform_cachecost:{ t:"Ten requests with and without a cache (scripted numbers)", cap:"A 20,000-token stable prefix, 50 fresh input tokens and 300 output tokens per request, Sonnet 5.6 prices from the pricing page. The token counts are scripted, the arithmetic is the cost function shown in the topic.",
  svg:S("cp7", 200, "Two horizontal bars: 0.431 dollars without caching and 0.099 dollars with caching",
  T(14, 52, "no cache", "b") + '<rect class="sp" x="120" y="30" width="560" height="34" rx="6"/>' + T(690, 52, "$0.431", "b") +
  T(14, 112, "with cache", "b") + '<rect class="okf" x="120" y="90" width="129" height="34" rx="6"/>' + T(259, 112, "$0.099", "b") +
  T(380, 160, "one write at 1.25x, nine reads at 0.05x of the input price: about 77 percent cheaper", "sm", "middle") +
  T(380, 180, "output tokens cost the same either way", "sm", "middle")) },

claudeplatform_batchflow:{ t:"A Message Batch from submit to results", cap:"Each request has a custom_id and the usual Messages parameters. Results can come back in any order, so match them by custom_id. Limits: 100,000 requests or 256 MB per batch, 24 hours to finish, results kept for 29 days, half price.",
  svg:S("cp8", 330, "Sequence between your code and the Batches API: create, poll until ended, read results as lines of JSON",
  T(120, 24, "Your code", "b", "middle") + T(560, 24, "Batches API", "b", "middle") +
  '<path class="dash" d="M120 34 L120 300"/><path class="dash" d="M560 34 L560 300"/>' +
  A("cp8", "M120 66 L554 66", "acc") + T(337, 58, "1. create(requests=[custom_id + params, ...])", "sm", "middle") +
  A("cp8", "M554 100 L126 100") + T(337, 92, "2. batch id, processing_status in_progress", "sm", "middle") +
  A("cp8", "M120 140 L554 140") + T(337, 132, "3. retrieve(id), repeat every so often", "sm", "middle") +
  A("cp8", "M554 174 L126 174") + T(337, 166, "4. processing_status ended, request_counts", "sm", "middle") +
  A("cp8", "M120 214 L554 214", "acc") + T(337, 206, "5. results(id), streamed one line each", "sm", "middle") +
  A("cp8", "M554 248 L126 248") + T(337, 240, "6. custom_id plus succeeded, errored, canceled or expired", "sm", "middle") +
  B(20, 268, 330, 48, "okf", ["Only succeeded requests are billed", "retry errored ones that were not invalid"]) +
  B(400, 268, 340, 48, "fill", ["Results are not in input order", "always key the answers by custom_id"])) },

claudeplatform_429:{ t:"Telling the 429 and 400 cases apart", cap:"A 429 has three causes with different cures, and your own spend limit is a 400. The SDK has a class for each, so catch the narrow class first. Checked against the errors and rate limits pages, 2026-12-21.",
  svg:S("cp9", 320, "A decision list: spend cap 429, ramp limit 429, plain rate limit 429, own spend limit 400, with the action for each",
  B(14, 120, 150, 70, "fill", ["HTTP error", "from the API"]) +
  B(210, 8, 260, 56, "st", ["EnforcedSpendLimitReachedError", "429, no retry-after header"], false) + T(490, 40, "stop and alert: it lasts until access resumes", "sm") +
  B(210, 78, 260, 56, "sp", ["RampLimitExceededError", "429, error_code ramp_limit_exceeded"], false) + T(490, 110, "wait retry-after, then add one step a minute", "sm") +
  B(210, 148, 260, 56, "pr", ["RateLimitError", "429 with retry-after"], false) + T(490, 180, "wait that long, SDK retries twice", "sm") +
  B(210, 218, 260, 56, "ka", ["BadRequestError", "400, your own spend limit"], false) + T(490, 250, "raise or remove your limit in the Console", "sm") +
  A("cp9", "M164 140 L204 40") + A("cp9", "M164 150 L204 106") + A("cp9", "M164 165 L204 176") + A("cp9", "M164 180 L204 246") +
  T(380, 304, "the batch API is not subject to ramp limits", "sm", "middle")) }
,

claudeplatform_toolkinds:{ t:"Who runs the tool, and who wrote its schema", cap:"All three kinds go into the same tools array. Only the middle kind runs on Anthropic's servers. For the right-hand kind Anthropic wrote the schema and trained Claude on it, but your code does the work. Checked against the tool reference, 2026-12-21.",
  svg:S("cp10", 270, "Three columns: your own client tool, a server tool, and an Anthropic-schema client tool, each with who writes the schema and who runs it",
  B(10, 14, 230, 70, "ka", ["Your client tool", "you write schema and code"]) +
  B(265, 14, 230, 70, "st", ["Server tool", "Anthropic runs it"]) +
  B(520, 14, 230, 70, "pr", ["Anthropic-schema client tool", "Anthropic schema, your code"]) +
  B(10, 100, 230, 64, "fill", ["get_order, run_tests", "any function you define"]) +
  B(265, 100, 230, 64, "fill", ["web_search, web_fetch", "code_execution, advisor"]) +
  B(520, 100, 230, 64, "fill", ["memory, bash, text_editor", "computer, browser"]) +
  B(10, 180, 230, 70, "okf", ["Claude sends tool_use", "you send tool_result"]) +
  B(265, 180, 230, 70, "okf", ["server_tool_use + result", "come back in one response"]) +
  B(520, 180, 230, 70, "okf", ["Claude sends tool_use", "you send tool_result"]) +
  A("cp10", "M125 86 L125 96") + A("cp10", "M380 86 L380 96") + A("cp10", "M635 86 L635 96") +
  A("cp10", "M125 166 L125 176") + A("cp10", "M380 166 L380 176") + A("cp10", "M635 166 L635 176")) },

claudeplatform_async:{ t:"An async tool call, step by step", cap:"The slow call gets a running result at once, so the conversation goes on. The final result arrives later in a user message, after Claude has replied. The API keeps no timer or connection: your code tracks what is running. Checked against the async tools pages, 2026-12-21.",
  svg:S("cp11", 300, "Sequence between Claude and your app: slow call, running result, work and wait, final result, answer",
  T(130, 22, "Claude", "b", "middle") + T(630, 22, "Your app", "b", "middle") +
  '<path class="dash" d="M130 32 L130 286"/><path class="dash" d="M630 32 L630 286"/>' +
  A("cp11", "M130 58 L624 58", "acc") + T(377, 50, "1. tool_use: run_tests (a slow custom tool)", "sm", "middle") +
  A("cp11", "M624 94 L136 94") + T(377, 86, "2. tool_result with status running, plus the job id", "sm", "middle") +
  A("cp11", "M130 130 L624 130") + T(377, 122, "3. other tool calls, or a call to the wait tool", "sm", "middle") +
  A("cp11", "M624 166 L136 166") + T(377, 158, "4. wait answered: A result arrived. (or No news)", "sm", "middle") +
  A("cp11", "M624 202 L136 202", "acc") + T(377, 194, "5. final tool_result, same tool_use_id", "sm", "middle") +
  A("cp11", "M130 244 L624 244") + T(377, 236, "6. Claude answers using the result", "sm", "middle") +
  T(377, 276, "keep the wait tool in tools on every later request", "sm", "middle")) },

claudeplatform_serverloop:{ t:"One request, a server-side loop", cap:"For server tools the search, fetch or code run happens between Claude's steps, on Anthropic's side. You get the whole trail back. If the loop pauses on a long turn, the stop_reason is pause_turn and you send the assistant content back unchanged to resume.",
  svg:S("cp12", 250, "Your code sends one request; inside the API Claude and a server tool alternate; the response ends with end_turn or pause_turn",
  B(10, 90, 150, 70, "ka", ["Your code", "messages + tools"]) +
  B(240, 20, 300, 190, "fill", [" "]) + T(390, 42, "Anthropic server loop", "b", "middle") +
  B(262, 62, 120, 54, "pr", ["Claude", "decides"]) +
  B(398, 62, 120, 54, "st", ["Server tool", "search, fetch, code"]) +
  A("cp12", "M382 80 L392 80") + A("cp12", "M518 100 L522 100 L522 140 L330 140 L330 122") +
  T(390, 170, "repeat until done or paused", "sm", "middle") +
  T(390, 192, "no tool_result from you for srvtoolu_ ids", "sm", "middle") +
  A("cp12", "M160 125 L234 125", "acc") +
  B(580, 40, 170, 60, "okf", ["end_turn", "answer + citations"]) +
  B(580, 120, 170, 60, "sp", ["pause_turn", "send content back"]) +
  A("cp12", "M540 100 L574 70") + A("cp12", "M540 130 L574 148")) },

claudeplatform_toolsearch:{ t:"Tool search keeps most definitions out of context", cap:"You still send every definition on each request. Deferred ones stay out of Claude's context, and the search tool returns up to five tool_reference blocks that the API expands. The docs report over 85 percent fewer definition tokens. Checked against the tool search page, 2026-12-21.",
  svg:S("cp13", 250, "A large catalogue with deferred tools, a search tool, references and the few expanded tools Claude then calls",
  B(10, 20, 190, 100, "fill", ["Catalogue", "hundreds of tools", "defer_loading: true"]) +
  B(10, 140, 190, 60, "okf", ["Always loaded", "search tool + core tools"]) +
  B(270, 70, 190, 70, "pr", ["Claude", "context has search + core"]) +
  B(540, 20, 210, 70, "st", ["tool_search_tool_result", "tool_reference blocks"]) +
  B(540, 130, 210, 70, "ka", ["Expanded definitions", "only the 3 to 5 found"]) +
  A("cp13", "M200 170 L264 120") + A("cp13", "M200 70 L264 90", "dash") +
  A("cp13", "M460 90 L534 60", "acc") + A("cp13", "M645 92 L645 124") +
  A("cp13", "M534 165 L466 125") +
  T(380, 232, "Claude then calls one tool normally; you answer with a tool_result", "sm", "middle")) },

claudeplatform_ptc:{ t:"Programmatic tool calling", cap:"Claude writes code, the code calls your tools, and only the final printed output reaches Claude's context. Each call pauses the code and returns a tool_use block with caller set to code_execution_20260120. Reply with tool_result blocks only, and send the container id. Checked against the docs, 2026-12-21.",
  svg:S("cp14", 330, "Sequence: Claude writes code, the sandbox calls your tool several times, results stay in the sandbox, output goes to Claude",
  T(90, 22, "Claude", "b", "middle") + T(380, 22, "Code in the container", "b", "middle") + T(670, 22, "Your tools", "b", "middle") +
  '<path class="dash" d="M90 32 L90 316"/><path class="dash" d="M380 32 L380 316"/><path class="dash" d="M670 32 L670 316"/>' +
  A("cp14", "M90 56 L374 56", "acc") + T(232, 48, "1. writes Python, runs it", "sm", "middle") +
  A("cp14", "M380 92 L664 92") + T(522, 84, "2. await query_database(...)", "sm", "middle") +
  A("cp14", "M664 128 L386 128", "acc") + T(522, 120, "3. your tool_result (text only)", "sm", "middle") +
  A("cp14", "M380 164 L664 164") + T(522, 156, "4. more calls, in a loop or gathered", "sm", "middle") +
  A("cp14", "M664 200 L386 200", "acc") + T(522, 192, "5. results filtered inside the sandbox", "sm", "middle") +
  A("cp14", "M374 240 L96 240") + T(232, 232, "6. only the printed summary", "sm", "middle") +
  B(20, 262, 340, 48, "okf", ["Raw rows never enter Claude's context", "the docs report about 38 percent fewer input tokens"]) +
  B(400, 262, 340, 48, "sp", ["Every call is a paused request", "same tools and container id on each reply"])) },

claudeplatform_advisor:{ t:"Executor and advisor in one request", cap:"The cheaper executor decides when to ask. Anthropic runs the advisor in a separate pass over the executor's transcript and returns the advice to the executor, which continues. The advisor is billed at its own rates and shows as advisor_message rows in usage.iterations. Beta, checked 2026-12-21.",
  svg:S("cp15", 220, "The executor emits a server_tool_use for the advisor, the advisor reads the transcript and returns advice, the executor continues",
  B(10, 50, 200, 80, "ka", ["Executor", "for example Sonnet 5.6", "does most of the work"]) +
  B(520, 50, 230, 80, "pr", ["Advisor", "for example Opus 5.6", "plans, corrects course"]) +
  A("cp15", "M210 70 L514 70", "acc") + T(362, 62, "server_tool_use: advisor (empty input)", "sm", "middle") +
  A("cp15", "M514 112 L216 112") + T(362, 132, "advisor_tool_result: the advice", "sm", "middle") +
  T(362, 90, "server adds the transcript as context", "sm", "middle") +
  B(10, 160, 340, 44, "fill", ["Beta header advisor-tool-2026-03-01", "type advisor_20260301, max_uses, max_tokens"]) +
  B(410, 160, 340, 44, "fill", ["The pair must be valid", "otherwise the API answers 400"])) },

claudeplatform_context:{ t:"Four ways to keep a long run inside the window", cap:"They differ in what they keep. Clearing and compaction are beta features, so check the header names before you depend on them. Preferred order from the docs and memory page: send less, keep durable facts in memory, clear old tool results, then compact. Checked 2026-12-21.",
  svg:S("cp16", 270, "Four boxes: memory notebook, tool result clearing, thinking clearing, compaction, with what each keeps and the beta header",
  B(10, 20, 175, 130, "okf", ["Memory tool", "notes outside the window", "survive clearing and", "compaction", "no beta header"]) +
  B(200, 20, 175, 130, "ka", ["Clear tool results", "clear_tool_uses_20250919", "oldest first, keeps 3", "trigger 100,000 tokens", "context-management beta"]) +
  B(390, 20, 175, 130, "pr", ["Clear thinking", "clear_thinking_20251015", "keep N turns or all", "list it first", "context-management beta"]) +
  B(580, 20, 170, 130, "sp", ["Compaction", "summary block", "on demand or at 150,000", "compact-2026-09-04", "compact-2026-01-12"]) +
  T(380, 180, "Clearing changes the prompt on the way in; your stored history stays complete.", "sm", "middle") +
  T(380, 202, "Compaction replaces old turns with a signed block; send it back unchanged.", "sm", "middle") +
  T(380, 224, "Clearing breaks the cached prefix, so set clear_at_least to make it worth it.", "sm", "middle") +
  T(380, 252, "Tell clearing to skip memory results with exclude_tools", "sm", "middle")) },

claudeplatform_skills:{ t:"How a skill loads in three levels", cap:"Only the name and description are always in context, about 100 tokens a skill. The SKILL.md body loads when the task matches, and other files load only when read. Scripts run in bash and only their output enters the context. Checked against the Agent Skills overview, 2026-12-21.",
  svg:S("cp17", 260, "Three levels: metadata always loaded, instructions when triggered, resources and scripts when needed",
  B(10, 20, 230, 100, "okf", ["Level 1: metadata", "name + description", "always loaded", "about 100 tokens per skill"]) +
  B(265, 20, 230, 100, "ka", ["Level 2: SKILL.md body", "loaded when the task", "matches the description", "under 5,000 tokens"]) +
  B(520, 20, 230, 100, "pr", ["Level 3: files and scripts", "read or run on demand", "script output only", "enters context"]) +
  A("cp17", "M240 70 L259 70") + A("cp17", "M495 70 L514 70") +
  B(10, 150, 740, 44, "fill", ["Runs in the code execution container: list up to 20 skills in container.skills", "no network, no package installs"]) +
  T(380, 226, "Skills API: stable, no beta header. Custom skills are shared across the workspace.", "sm", "middle") +
  T(380, 246, "Audit a skill from an untrusted source before you use it.", "sm", "middle")) },

claudeplatform_ma_objects:{ t:"The four Managed Agents objects", cap:"You create an agent and an environment once. Each session pairs them for one task, and your app and the session exchange events. Checked against the Managed Agents overview, 2026-12-21.",
  svg:S("cp18", 270, "Agent and environment feed a session, and your app exchanges events with the session",
  B(10, 20, 220, 90, "okf", ["Agent", "model, system prompt,", "tools, MCP servers,", "skills (versioned)"]) +
  B(10, 140, 220, 90, "ka", ["Environment", "cloud sandbox or", "self_hosted worker,", "networking, packages"]) +
  B(290, 70, 190, 100, "pr", ["Session", "one task, one sandbox", "state kept server-side"]) +
  B(540, 70, 210, 100, "fill", ["Your application", "streams events,", "sends user events"]) +
  A("cp18", "M230 65 L284 105") + A("cp18", "M230 185 L284 135") +
  A("cp18", "M484 100 L534 100", "ln") + A("cp18", "M534 140 L484 140", "ln dash") +
  T(510, 90, "user.*", "sm", "middle") + T(510, 160, "agent.*", "sm", "middle") +
  T(380, 258, "Beta header on every request: managed-agents-2026-04-01", "sm", "middle")) },

claudeplatform_sdk_order:{ t:"How the Agent SDK decides on a tool call", cap:"Checks run top to bottom and the first one that decides wins. A deny rule applies even in bypassPermissions. allowed_tools only pre-approves. Checked against the Agent SDK permissions page, 2026-12-21.",
  svg:S("cp19", 200, "Six checks in order: hooks, deny rules, ask rules, permission mode, allow rules, can_use_tool",
  B(10, 30, 110, 60, "ka", ["1 Hooks", "PreToolUse"]) +
  B(135, 30, 110, 60, "st", ["2 Deny rules", "disallowed_tools"]) +
  B(260, 30, 110, 60, "fill", ["3 Ask rules"]) +
  B(385, 30, 110, 60, "fill", ["4 Mode", "permission_mode"]) +
  B(510, 30, 110, 60, "okf", ["5 Allow rules", "allowed_tools"]) +
  B(635, 30, 115, 60, "pr", ["6 Callback", "can_use_tool"]) +
  A("cp19", "M120 60 L129 60") + A("cp19", "M245 60 L254 60") + A("cp19", "M370 60 L379 60") +
  A("cp19", "M495 60 L504 60") + A("cp19", "M620 60 L629 60") +
  T(380, 130, "In dontAsk mode a call that would prompt is denied without the callback.", "sm", "middle") +
  T(380, 160, "Several hooks: deny beats defer, then ask, then allow.", "sm", "middle")) },

claudeplatform_cc_layers:{ t:"Claude Code settings layers", cap:"Higher layers win for single values, and list keys such as permissions.allow merge. Within permissions the order is deny, then ask, then allow. Checked against the Claude Code settings and permissions pages, 2026-12-21.",
  svg:S("cp20", 280, "Five settings layers from managed settings down to user settings, and what each can hold",
  B(10, 20, 330, 40, "st", ["1 Managed settings: cannot be overridden"]) +
  B(10, 70, 330, 40, "ka", ["2 --settings flag: one session"]) +
  B(10, 120, 330, 40, "pr", ["3 settings.local.json: yours, not committed"]) +
  B(10, 170, 330, 40, "okf", ["4 .claude/settings.json: shared with the team"]) +
  B(10, 220, 330, 40, "fill", ["5 ~/.claude/settings.json: your defaults"]) +
  B(380, 20, 370, 110, "fill", ["What the files can hold", "permissions: allow, ask, deny, defaultMode", "hooks: event, matcher, command", "env, model, enabledPlugins"]) +
  B(380, 150, 370, 110, "fill", ["Other places", ".mcp.json: project MCP servers", ".claude/agents/ and .claude/skills/", "CLAUDE.md: standing instructions"])) },

claudeplatform_platforms:{ t:"Where Claude is served", cap:"Anthropic-operated offerings get new features first. Cloud-operated offerings follow their own feature lists, so check the unsupported list before you design. Checked against the platform pages, 2026-12-21.",
  svg:S("cp21", 300, "Two groups: Anthropic-operated and cloud-operated offerings, each with its client class",
  T(190, 22, "Operated by Anthropic", "b", "middle") +
  B(10, 36, 360, 56, "okf", ["Claude API", "Anthropic()"]) +
  B(10, 100, 360, 56, "okf", ["Claude Platform on AWS", "AnthropicAWS, billed via AWS Marketplace"]) +
  B(10, 164, 360, 56, "okf", ["Google Cloud, Anthropic managed", "AnthropicGoogleCloud"]) +
  T(570, 22, "Operated by the cloud", "b", "middle") +
  B(390, 36, 360, 56, "ka", ["Amazon Bedrock", "AnthropicBedrock, 5.6 ids start global.anthropic."]) +
  B(390, 100, 360, 56, "ka", ["Google Cloud, Google managed", "AnthropicVertex, no Managed Agents"]) +
  B(390, 164, 360, 56, "ka", ["Microsoft Foundry", "AnthropicFoundry, no Managed Agents"]) +
  T(380, 252, "Ask for each feature you use: Files API, code execution, Skills, MCP connector, batches.", "sm", "middle") +
  T(380, 276, "Model id: claude-sonnet-5-6 everywhere except Bedrock.", "sm", "middle")) }
});
