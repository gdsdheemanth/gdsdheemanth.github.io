/* interfaces: agent front-ends, channels and devices, original drawings */
Object.assign(FIGS, {

interfaces_events:{ t:"Events from the agent to the screen, with an approval pause", cap:"The browser sends one request and reads a stream of small events. Text and tool events draw the chat. A refund needs approval, so the run finishes with an interrupt, the screen shows Approve and Reject buttons, and the answer starts a new run on the same thread.",
  svg:S("if1", 300, "A sequence between the browser and the agent endpoint: a request, a stream of events, an interrupt that pauses the run, an approve click and a second run that finishes",
  B(60, 20, 170, 44, "pr", ["Browser UI"]) + B(520, 20, 190, 44, "ka", ["Agent endpoint"]) +
  '<path class="dash" d="M145 64 L145 280"/>' + '<path class="dash" d="M615 64 L615 280"/>' +
  A("if1", "M147 92 L613 92") + T(380, 84, "POST /agent  message, threadId", "sm", "middle") +
  A("if1", "M613 122 L147 122", "acc") + T(380, 114, "RUN_STARTED, TOOL_CALL_*, TEXT_MESSAGE_* events", "sm", "middle") +
  A("if1", "M613 152 L147 152", "stc") + T(380, 144, "RUN_FINISHED with an interrupt: approve refund?", "sm", "middle") +
  T(160, 180, "buttons appear", "sm", "start") +
  A("if1", "M147 210 L613 210") + T(380, 202, "POST /agent  threadId, resume: approved", "sm", "middle") +
  A("if1", "M613 240 L147 240", "kac") + T(380, 232, "TOOL_CALL_RESULT, TEXT_MESSAGE_*, RUN_FINISHED success", "sm", "middle") +
  T(380, 280, "nothing risky runs until the second request arrives", "sm", "middle")) },

interfaces_genui:{ t:"Three ways an agent can put something on the screen", cap:"Text is the default. With generative UI the agent names a component and fills in its arguments, and your front-end draws it. With an MCP App the server ships a small web page that the host shows in a sandbox.",
  svg:S("if2", 270, "Three rows: plain text, a component the front-end already has and fills with tool arguments, and an MCP App page from the server shown in a sandboxed frame",
  B(20, 30, 150, 52, "box", ["Plain text", "markdown in a bubble"]) + B(230, 30, 230, 52, "fill", ["Agent says what", "words only"]) + B(520, 30, 220, 52, "okf", ["You get", "a paragraph"]) +
  B(20, 108, 150, 52, "ka", ["Your component", "registered by name"]) + B(230, 108, 230, 52, "sp", ["Agent calls it", "name and arguments"]) + B(520, 108, 220, 52, "okf", ["You get", "a card, chart, form"]) +
  B(20, 186, 150, 52, "pr", ["MCP App", "ui:// page from server"]) + B(230, 186, 230, 52, "sp", ["Host renders it", "sandboxed iframe"]) + B(520, 186, 220, 52, "okf", ["You get", "a mini web app"]) +
  A("if2", "M170 56 L228 56") + A("if2", "M460 56 L518 56") + A("if2", "M170 134 L228 134") + A("if2", "M460 134 L518 134") + A("if2", "M170 212 L228 212") + A("if2", "M460 212 L518 212") +
  T(380, 262, "the more the screen can do, the more code you ship and review", "sm", "middle")) },

interfaces_slack:{ t:"One Slack message through the handler", cap:"Checks come first and are plain code: signature, duplicate, owner of the thread, permission. Only then does the model run, with the messages kept for that thread. A denied tool or a request for a person flips the thread to human-owned.",
  svg:S("if3", 290, "A flow: verify the signature, drop duplicates, load the thread, stop if a human owns it, call the model with the thread messages, check the user's permission when a tool is requested, and either reply or hand over to a person",
  B(20, 30, 130, 52, "box", ["Slack POST", "event JSON"]) + B(190, 30, 130, 52, "ka", ["Verify", "signature, age"]) + B(360, 30, 130, 52, "ka", ["Duplicate?", "event_id seen"]) + B(530, 30, 130, 52, "sp", ["Load thread", "channel + thread_ts"]) +
  B(530, 130, 130, 52, "pr", ["Human owns?", "then stay silent"]) + B(360, 130, 130, 52, "sp", ["Model call", "thread messages"]) + B(190, 130, 130, 52, "pr", ["Tool asked?", "user permission"]) +
  B(20, 130, 130, 52, "okf", ["Allowed", "run, reply"]) + B(190, 225, 130, 52, "fill", ["Denied", "hand over"]) +
  A("if3", "M150 56 L188 56") + A("if3", "M320 56 L358 56") + A("if3", "M490 56 L528 56") + A("if3", "M595 82 L595 128") +
  A("if3", "M530 156 L492 156") + A("if3", "M360 156 L322 156") + A("if3", "M190 156 L152 156", "kac") + A("if3", "M255 182 L255 223", "acc") +
  T(600, 112, "no", "sm", "start") + T(171, 146, "yes", "sm", "middle") + T(262, 208, "no", "sm", "start") +
  T(360, 262, "handover: flag the thread, tell the person, stop replying", "sm", "start")) },

interfaces_nocode:{ t:"Where a no-code assistant stops and an agent starts", cap:"A project, GPT or Gem is instructions plus files, run by the vendor inside the vendor's app. When you need your own tools, your own login, your own channel or logs you control, you are building an agent.",
  svg:S("if4", 260, "A ladder from instructions and files in a vendor app, to actions or connectors, to your own agent code with your own tools, identity, channels and logs",
  B(20, 170, 200, 56, "box", ["No-code assistant", "instructions + files"]) + B(280, 110, 200, 56, "sp", ["Plus connections", "actions, apps, connectors"]) + B(540, 50, 200, 56, "ka", ["Your agent", "your code, tools, logs"]) +
  A("if4", "M220 198 L278 150") + A("if4", "M480 138 L538 94") +
  T(20, 30, "less control, no code to run", "sm", "start") + T(740, 30, "more control, you operate it", "sm", "end") +
  T(380, 248, "move up when you need identity, your channels, audit logs or automatic actions", "sm", "middle")) },

interfaces_edge:{ t:"On-device first, cloud when needed", cap:"A small model on the phone handles focused tasks with no network. Requests it cannot do, or devices that do not support it, go to a cloud model. Tools run on the device or call out, and either way the app validates what the model asked for.",
  svg:S("if5", 270, "An app sends a request to the on-device model through the system service; if the model is unavailable or the task is too big the request goes to a cloud model; tools run in the app and results return",
  B(20, 90, 130, 56, "ka", ["App", "agent loop"]) + B(210, 30, 190, 56, "sp", ["On-device model", "private, offline, fast"]) + B(210, 150, 190, 56, "pr", ["Cloud model", "bigger, needs network"]) + B(470, 90, 130, 56, "box", ["Tools", "app functions, APIs"]) + B(640, 90, 100, 56, "okf", ["Validate", "in code"]) +
  A("if5", "M150 104 L208 66") + A("if5", "M150 134 L208 172", "dash") + A("if5", "M400 66 L468 104") + A("if5", "M400 178 L468 134") + A("if5", "M600 118 L638 118") +
  T(20, 40, "try first", "sm", "start") + T(20, 200, "fall back", "sm", "start") +
  T(380, 255, "which tasks stay on the device is a privacy and cost decision you make", "sm", "middle")) },

interfaces_interlock:{ t:"An interlock between the model and the actuator", cap:"The model only ever calls a tool. The tool layer checks the limits, the rate and the mode before anything moves, and writes every attempt to a log. Refusals go back to the model as results, so it can try again within the limits or ask a person.",
  svg:S("if6", 270, "The model calls a set_setpoint tool; the interlock checks value limits, then rate limit, then dry-run mode; only then the simulated actuator moves; every attempt is logged and refusals return to the model",
  B(20, 100, 120, 56, "ka", ["Model", "asks for 35 C"]) + B(180, 100, 130, 56, "pr", ["Value limits", "10 to 28 C"]) + B(350, 100, 130, 56, "pr", ["Rate limit", "2 per minute"]) + B(520, 100, 110, 56, "pr", ["Dry run?", "log only"]) + B(660, 100, 90, 56, "okf", ["Actuator", "simulated"]) +
  B(180, 200, 360, 44, "fill", ["Audit log: every attempt and its verdict"]) +
  A("if6", "M140 128 L178 128") + A("if6", "M310 128 L348 128") + A("if6", "M480 128 L518 128") + A("if6", "M630 128 L658 128", "kac") +
  A("if6", "M245 100 L245 52 L80 52 L80 98", "acc") + T(160, 44, "refused: reason goes back as a result", "sm", "middle") +
  A("if6", "M330 156 L330 198", "ln dash") + T(380, 190, "human override: a switch the model cannot touch", "sm", "start")) }

});
