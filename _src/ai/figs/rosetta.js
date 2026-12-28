/* rosetta: same task in every framework, original drawings */
Object.assign(FIGS, {

rosetta_loop:{ t:"The loop every framework runs", cap:"The same loop sits under all eight tabs. The model answers with a stop reason. If it is tool_use, the framework (or your own code, in the Claude SDK tab) runs the function and sends the result back. If it is end_turn, the run is over. A step cap is the safety net.",
  svg:S("ro1", 270, "A loop: the user message goes to the model, the stop reason decides between running a tool and sending the result back, or ending with the answer",
  B(20, 40, 130, 56, "box", ["User message", "order A-1042"]) +
  B(200, 40, 130, 56, "ka", ["Model call", "tools offered"]) +
  B(380, 40, 130, 56, "sp", ["stop_reason", "what next?"]) +
  B(560, 40, 180, 56, "okf", ["end_turn", "final answer text"]) +
  B(380, 150, 130, 56, "pr", ["tool_use", "name and input"]) +
  B(200, 150, 130, 56, "pr", ["Your function", "runs in Python"]) +
  A("ro1", "M150 68 L198 68") + A("ro1", "M330 68 L378 68") + A("ro1", "M510 68 L558 68", "kac") +
  A("ro1", "M445 96 L445 148") + A("ro1", "M380 178 L332 178") +
  A("ro1", "M265 150 L265 98", "acc") +
  T(278, 128, "tool_result goes back", "sm", "start") +
  T(380, 240, "step cap: stop after N model calls, whatever the model says", "sm", "middle")) },

rosetta_structured:{ t:"A typed result: schema out, validated object in", cap:"One Pydantic class describes the answer. Each framework sends it to Claude in one of three ways (a JSON schema in the request, a tool the model must call, or text in the prompt) and validates what comes back. Where validation fails, either the framework or your code sends the error back for another try.",
  svg:S("ro2", 280, "A Decision class becomes a schema sent to the model, the reply is validated, and a failure loops back for another try",
  B(20, 40, 150, 64, "box", ["Decision class", "order_id, decision,", "reason"]) +
  B(220, 40, 170, 64, "ka", ["Request to Claude", "schema as JSON,", "tool or prompt"]) +
  B(440, 40, 130, 64, "sp", ["Reply text", "or tool input"]) +
  B(610, 40, 130, 64, "pr", ["Validate", "Pydantic"]) +
  B(610, 170, 130, 56, "okf", ["Decision object", "typed, safe to use"]) +
  B(330, 170, 230, 56, "box", ["Invalid: send the error back", "framework retries, or your loop"]) +
  A("ro2", "M170 72 L218 72") + A("ro2", "M390 72 L438 72") + A("ro2", "M570 72 L608 72") +
  A("ro2", "M710 104 L710 168", "kac") + A("ro2", "M640 104 L640 138 L445 138 L445 168", "acc") +
  A("ro2", "M330 198 L305 198 L305 106", "ln dash") +
  T(722, 140, "valid", "sm", "start") + T(545, 130, "invalid", "sm", "middle")) },

rosetta_approval:{ t:"Pausing before a risky tool", cap:"The model asks for refund_order. Instead of running it, the run stops and hands the call to a person. The answer (approve or reject) goes back in, and the model reads either the real result or the rejection. The read-only lookup is never paused.",
  svg:S("ro3", 300, "A sequence: the model asks for the refund tool, the run pauses, a person approves or rejects, and the model then sees the result or the rejection",
  B(20, 30, 120, 44, "ka", ["Model"]) + B(250, 30, 120, 44, "sp", ["Framework"]) + B(480, 30, 120, 44, "box", ["Person"]) + B(640, 30, 100, 44, "pr", ["Tool"]) +
  '<path class="dash" d="M80 74 L80 270"/>' + '<path class="dash" d="M310 74 L310 270"/>' + '<path class="dash" d="M540 74 L540 270"/>' + '<path class="dash" d="M690 74 L690 270"/>' +
  A("ro3", "M80 108 L308 108") + T(194, 100, "tool_use refund_order", "sm", "middle") +
  A("ro3", "M310 138 L538 138", "stc") + T(424, 130, "paused: approve this call?", "sm", "middle") +
  A("ro3", "M540 168 L312 168", "stc") + T(426, 160, "approve or reject", "sm", "middle") +
  A("ro3", "M310 198 L688 198") + T(500, 190, "only if approved: run it", "sm", "middle") +
  A("ro3", "M310 238 L82 238", "kac") + T(196, 230, "tool_result: refund, or rejection", "sm", "middle") +
  T(380, 290, "a rejection is a result too: the model reads it and answers", "sm", "middle")) },

rosetta_state:{ t:"One conversation, one thread", cap:"Memory in a chat agent means one stored list of messages per conversation. The thread, session or history object chooses which list is loaded for a call. A new thread starts empty, so it does not know the order number from the other ticket.",
  svg:S("ro4", 260, "Two tickets each have their own stored messages; the same question gets a different answer in each",
  B(20, 30, 150, 52, "box", ["Ticket 1", "thread_id ticket-1"]) + B(20, 150, 150, 52, "box", ["Ticket 2", "thread_id ticket-2"]) +
  B(240, 30, 230, 52, "sp", ["Stored messages", "My order is A-1042 ..."]) + B(240, 150, 230, 52, "fill", ["Stored messages", "(empty)"]) +
  B(540, 30, 200, 52, "okf", ["Your order A-1042", "was delivered."]) + B(540, 150, 200, 52, "box", ["Which order", "do you mean?"]) +
  A("ro4", "M170 56 L238 56") + A("ro4", "M170 176 L238 176") + A("ro4", "M470 56 L538 56", "kac") + A("ro4", "M470 176 L538 176") +
  T(380, 124, "question both times: What is the status of my order?", "sm", "middle") +
  T(380, 240, "the model never remembers anything: the list is sent again on every call", "sm", "middle"))},

rosetta_retrieval:{ t:"Retrieval as a tool", cap:"The model decides when to search. The tool filters by the user's role, which the model cannot set, and returns passages that start with their ids. The answer cites the ids, and code checks that every cited id was really returned.",
  svg:S("ro5", 290, "A question goes to the model, which calls search_policies; the tool filters by role, searches the index and returns passages with ids; the model answers with ids and code checks them",
  B(20, 40, 130, 56, "box", ["Question", "late PSP file?"]) +
  B(200, 40, 130, 56, "ka", ["Model call", "decides to search"]) +
  B(380, 40, 160, 56, "pr", ["search_policies", "query from the model"]) +
  B(590, 40, 150, 56, "sp", ["Index", "role filter first"]) +
  B(380, 170, 160, 56, "box", ["Passages", "[id] text, [id] text"]) +
  B(200, 170, 130, 56, "ka", ["Model call", "answer with ids"]) +
  B(20, 170, 130, 56, "okf", ["Check in code", "ids were returned"]) +
  A("ro5", "M150 68 L198 68") + A("ro5", "M330 68 L378 68") + A("ro5", "M540 68 L588 68") +
  A("ro5", "M665 96 L665 140 L540 140 L540 190", "acc") +
  A("ro5", "M380 198 L332 198") + A("ro5", "M200 198 L152 198", "kac") +
  T(655, 128, "role comes from run context", "sm", "end") +
  T(380, 262, "the passages are the only facts the answer may use", "sm", "middle")) },

rosetta_handoff:{ t:"Handoff and delegation", cap:"Two ways to share work. In a handoff the front desk passes the conversation on and the specialist answers the customer. In delegation the front desk keeps the conversation, calls the specialist like a tool and writes the final answer itself.",
  svg:S("ro6", 300, "Two rows: a handoff, where control moves from the front desk to the specialist who replies, and delegation, where the front desk calls the specialist as a tool and replies itself",
  T(20, 30, "Handoff: control moves", "b", "start") +
  B(20, 44, 140, 52, "ka", ["Front desk", "routes"]) + B(250, 44, 150, 52, "pr", ["Specialist", "has refund_order"]) + B(540, 44, 150, 52, "okf", ["Customer", "gets the reply"]) +
  A("ro6", "M160 70 L248 70") + T(204, 62, "transfer", "sm", "middle") + A("ro6", "M400 70 L538 70", "kac") + T(470, 62, "answers", "sm", "middle") +
  T(20, 160, "Delegation: control stays", "b", "start") +
  B(20, 174, 140, 52, "ka", ["Front desk", "keeps the chat"]) + B(250, 174, 150, 52, "pr", ["Specialist", "runs as a tool"]) + B(540, 174, 150, 52, "okf", ["Customer", "gets the reply"]) +
  A("ro6", "M160 190 L248 190") + A("ro6", "M248 212 L162 212", "acc") + T(204, 182, "ask", "sm", "middle") + T(204, 232, "result", "sm", "middle") +
  A("ro6", "M90 226 L90 258 L615 258 L615 228", "kac") + T(350, 252, "final answer", "sm", "middle") +
  T(380, 288, "which agent writes the final answer is the difference to look for", "sm", "middle")) },

rosetta_mcp:{ t:"An MCP server behind every framework", cap:"The warehouse server is one Python file. Each framework starts it as a subprocess, asks for its tool list over standard input and output, turns the tools into its own tool objects, and forwards the model's tool calls to it.",
  svg:S("ro7", 280, "A framework adapter starts the warehouse MCP server over stdio, lists its tools, passes them to Claude and forwards tool calls to the read-only SQLite database",
  B(20, 40, 160, 64, "ka", ["Agent framework", "adapter and loop"]) +
  B(250, 40, 170, 64, "pr", ["warehouse_mcp.py", "stdio subprocess"]) +
  B(490, 40, 150, 64, "box", ["SQLite", "read only"]) +
  B(20, 170, 160, 56, "sp", ["Claude", "sees tool schemas"]) +
  A("ro7", "M180 62 L248 62") + A("ro7", "M248 84 L182 84", "acc") + A("ro7", "M420 72 L488 72") +
  A("ro7", "M100 104 L100 168") + A("ro7", "M120 168 L120 106", "kac") +
  T(214, 54, "list_tools", "sm", "middle") + T(214, 100, "call_tool", "sm", "middle") +
  T(260, 200, "tools: list_tables, describe_table, run_query", "sm", "start") +
  T(260, 224, "a tool call goes model, framework, server, database, and back", "sm", "start")) },

rosetta_stream:{ t:"From model stream to what a UI receives", cap:"Three layers of events. The model API streams text pieces and tool-input fragments. The framework wraps them in its own event types. Your backend keeps a small fixed set and forwards them, and AG-UI is a standard shape for that last hop.",
  svg:S("ro8", 270, "Four boxes from the model API through the framework and the backend to the browser, and three kinds of event the browser draws: text piece, tool call and tool result",
  B(20, 40, 140, 64, "ka", ["Model API", "SSE events"]) +
  B(210, 40, 150, 64, "box", ["Framework", "its own events"]) +
  B(410, 40, 150, 64, "sp", ["Your backend", "filters, maps"]) +
  B(610, 40, 130, 64, "okf", ["Browser", "draws the run"]) +
  A("ro8", "M160 72 L208 72") + A("ro8", "M360 72 L408 72") + A("ro8", "M560 72 L608 72", "kac") +
  B(20, 160, 220, 56, "pr", ["Text piece", "append to the bubble"]) +
  B(270, 160, 220, 56, "pr", ["Tool call", "draw a card, join the args"]) +
  B(520, 160, 220, 56, "pr", ["Tool result", "fill the card, go on"]) +
  A("ro8", "M675 104 L675 130 L630 130 L630 158", "acc") +
  T(380, 140, "the browser draws three kinds of event", "sm", "middle") +
  T(380, 252, "AG-UI names them TEXT_MESSAGE_CONTENT, TOOL_CALL_START and TOOL_CALL_RESULT", "sm", "middle")) },


rosetta_guard:{ t:"Three places to stop an agent", cap:"A guardrail is a check at a fixed point of the loop. The input check stops a message before any model call. The tool check stops a call before the function runs, and the model reads the refusal. The output check holds back or replaces a reply. The tool check is the only one that prevents a side effect.",
  svg:S("ro9", 290, "A request passes an input check, the model, a tool check before the tool, and an output check before the reply; each check has a blocked exit",
  B(20, 50, 110, 56, "box", ["User message"]) +
  B(170, 50, 120, 56, "sp", ["Input check", "no model call"]) +
  B(330, 50, 100, 56, "ka", ["Model"]) +
  B(470, 50, 120, 56, "sp", ["Tool check", "amount over 25?"]) +
  B(630, 50, 110, 56, "pr", ["Tool runs", "refund_order"]) +
  A("ro9", "M130 78 L168 78") + A("ro9", "M290 78 L328 78") + A("ro9", "M430 78 L468 78") + A("ro9", "M590 78 L628 78", "kac") +
  B(170, 180, 120, 52, "box", ["Blocked", "reply to user"]) +
  B(470, 180, 120, 52, "box", ["Refusal text", "back to the model"]) +
  B(630, 180, 110, 52, "okf", ["Output check", "then the reply"]) +
  A("ro9", "M230 106 L230 178", "acc") + A("ro9", "M530 106 L530 178", "acc") + A("ro9", "M685 106 L685 178") +
  A("ro9", "M470 206 L400 206 L400 108", "ln dash") +
  T(380, 266, "a check can block, replace the answer, or send a refusal back for another try", "sm", "middle")) },


rosetta_trace:{ t:"One run, recorded as spans, scored by one function", cap:"The run is a tree of timed steps. Each framework records it its own way, or emits OpenTelemetry spans with GenAI attribute names. Because the spans share a shape, one scoring function can check the tool order, the step budget and forbidden calls for any of them.",
  svg:S("ro10", 320, "An agent run span holds model call and tool call spans, which go to an exporter and then a scoring function that returns a verdict",
  B(20, 30, 190, 56, "ka", ["invoke_agent support", "the whole run"]) +
  B(40, 115, 150, 44, "box", ["chat (model call)"]) +
  B(40, 180, 150, 44, "pr", ["execute_tool", "get_order_status"]) +
  B(40, 245, 150, 44, "pr", ["execute_tool", "refund_order"]) +
  A("ro10", "M115 86 L115 113") + A("ro10", "M115 159 L115 178") + A("ro10", "M115 224 L115 243") +
  B(290, 120, 150, 70, "sp", ["Exporter", "in memory here,", "OTLP in a service"]) +
  B(530, 120, 210, 70, "okf", ["score(spans)", "tools in order? within", "budget? forbidden?"]) +
  A("ro10", "M210 58 L365 58 L365 118") + A("ro10", "M440 155 L528 155", "kac") +
  T(335, 232, "attributes the scorer reads:", "sm", "start") +
  T(335, 252, "gen_ai.operation.name, gen_ai.tool.name", "sm", "start") +
  T(335, 272, "frameworks differ, so normalise at the exporter", "sm", "start")) },


});
