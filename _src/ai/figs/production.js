/* production: Production engineering, security and cost, original drawings */
Object.assign(FIGS, {

production_layers:{ t:"Reliability layers around one agent run", cap:"The run owns the budgets: a deadline, a step limit, a token budget and a repeat detector. Each model call goes through a fallback chain in which every model has its own retries and circuit breaker. Each tool call has its own timeout and retries for transient errors, and every write carries an idempotency key stored in the same transaction as its effect.", svg:S("pr1", 300, "The agent loop with deadline, step and token limits sends model calls to a fallback chain of a hosted model and a local vLLM model, each with retries and a circuit breaker, and sends tool calls to a tool layer with timeouts and idempotency keys backed by a database table.",
  B(20, 110, 170, 80, "sp", ["Agent run", "deadline, step limit,", "token budget, repeats"]) +
  B(260, 30, 160, 64, "ka", ["Fallback chain", "ordered model list"]) +
  B(500, 16, 240, 48, "box", ["Hosted model", "retry + jitter, breaker"]) +
  B(500, 80, 240, 48, "okf", ["Local vLLM model", "retry + jitter, breaker"]) +
  B(260, 200, 160, 64, "st", ["Tool layer", "timeout, retry 503s"]) +
  B(500, 200, 240, 64, "pr", ["Idempotency table", "key + result, one transaction"]) +
  A("pr1", "M190 130 L254 70") + A("pr1", "M190 170 L254 226") +
  A("pr1", "M420 52 L494 40") + A("pr1", "M420 72 L494 102", "ln dash") +
  T(458, 36, "first", "sm", "middle") + T(452, 108, "on failure", "sm", "middle") +
  A("pr1", "M420 232 L494 232") +
  T(380, 290, "Retry in one layer per failure type; never retry past the run's deadline", "sm", "middle")) },

production_durable:{ t:"Checkpoint, suspend, crash and resume", cap:"Each attempt replays the journal from the start. Steps with a recorded result are not run again (grey); new steps run and are recorded (green). Attempt 1 suspends at the approval and the process can exit. Attempt 2 replays, finds the approval signal and dies inside pause_dag. Attempt 3 replays and finishes. The model was called twice in total, not five times.", svg:S("pr2", 300, "A grid of three attempts by five steps. Attempt 1 executes plan and count and then waits for approval. Attempt 2 replays plan and count, reads the approval, and crashes in pause_dag. Attempt 3 replays three steps and executes pause_dag and summary. All attempts read and write the SQLite journal.",
  T(110, 30, "plan", "sm", "middle") + T(220, 30, "count", "sm", "middle") + T(330, 30, "approval", "sm", "middle") +
  T(440, 30, "pause_dag", "sm", "middle") + T(550, 30, "summary", "sm", "middle") +
  T(20, 72, "Try 1", "b") + T(20, 142, "Try 2", "b") + T(20, 212, "Try 3", "b") +
  B(65, 50, 90, 36, "okf", ["execute"], false) + B(175, 50, 90, 36, "okf", ["execute"], false) +
  B(285, 50, 90, 36, "ka", ["suspend"], false) +
  B(65, 120, 90, 36, "fill", ["replay"], false) + B(175, 120, 90, 36, "fill", ["replay"], false) +
  B(285, 120, 90, 36, "fill", ["signal: yes"], false) + B(395, 120, 90, 36, "st", ["crash"], false) +
  B(65, 190, 90, 36, "fill", ["replay"], false) + B(175, 190, 90, 36, "fill", ["replay"], false) +
  B(285, 190, 90, 36, "fill", ["signal: yes"], false) + B(395, 190, 90, 36, "okf", ["execute"], false) +
  B(505, 190, 90, 36, "okf", ["execute"], false) +
  B(625, 100, 115, 76, "pr", ["SQLite journal", "(run_id, seq)", "result"]) +
  A("pr2", "M375 68 L619 118", "ln dash") + A("pr2", "M485 138 L619 138", "ln dash") + A("pr2", "M595 208 L619 160", "ln dash") +
  T(380, 270, "A crash inside a step means it may run twice: tools must be idempotent", "sm", "middle")) },

production_rails:{ t:"Guardrails around the model", cap:"Input rails check and redact the message before the model sees it. Tool calls pass a policy layer that owns the allow-list and argument checks. Output rails validate structure, grounding and personal data; a failed check becomes a re-ask with the reason, up to a limit, and then a refusal. Each rail is code first, with a classifier such as Llama Guard where code cannot decide.", svg:S("pr3", 300, "User message goes through input rails into the model; the model calls tools through a policy layer; the model's answer goes through output rails to the user, with a dashed re-ask arrow from output rails back to the model.",
  B(20, 60, 110, 60, "box", ["User message"]) +
  B(165, 50, 140, 80, "sp", ["Input rails", "length, override,", "topic, PII redact"]) +
  B(340, 50, 120, 80, "ka", ["Model", "vLLM or API"]) +
  B(495, 50, 140, 80, "sp", ["Output rails", "schema, grounding,", "PII, Llama Guard"]) +
  B(665, 60, 80, 60, "okf", ["Answer"]) +
  B(320, 195, 160, 70, "st", ["Tool policy", "allow-list, args,", "approval"]) +
  B(540, 195, 150, 70, "fill", ["Tools", "read-only role"]) +
  A("pr3", "M130 90 L159 90") + A("pr3", "M305 90 L334 90") + A("pr3", "M460 90 L489 90") + A("pr3", "M635 90 L659 90") +
  A("pr3", "M380 130 L380 189", "kac") + A("pr3", "M480 230 L534 230") +
  A("pr3", "M420 189 L420 136", "ln dash") +
  A("pr3", "M565 50 L565 30 L400 30 L400 44", "acc") + T(482, 22, "re-ask with the reason", "sm", "middle") +
  T(180, 160, "block: refuse early, log", "sm", "middle") + T(600, 160, "give up: refuse", "sm", "middle")) },

production_camel:{ t:"Plan first, then data with labels", cap:"The privileged planner sees only the trusted request and writes the plan before any untrusted text is read. The interpreter runs the plan; a quarantined model with no tools turns the document into typed values. Every value carries labels for where it came from, and the policy checks those labels before each tool call, so a value derived from private data cannot reach an external sink however the text was worded.", svg:S("pr4", 300, "User request to privileged planner to plan to interpreter. The interpreter calls search_docs, whose untrusted document goes to a quarantined model with no tools, returning labelled values. A policy check sits between the interpreter and fetch_url to an external host, which is blocked.",
  B(20, 30, 130, 56, "okf", ["User request", "trusted"]) +
  B(185, 30, 150, 56, "sp", ["Privileged planner", "never reads data"]) +
  B(370, 30, 130, 56, "box", ["Plan", "fixed steps"]) +
  B(535, 30, 205, 56, "ka", ["Interpreter", "runs plan, tracks labels"]) +
  A("pr4", "M150 58 L179 58") + A("pr4", "M335 58 L364 58") + A("pr4", "M500 58 L529 58") +
  B(20, 150, 150, 56, "fill", ["search_docs", "label: untrusted"]) +
  B(205, 150, 170, 56, "st", ["Quarantined model", "no tools, typed output"]) +
  B(410, 150, 140, 56, "box", ["Values", "labels propagate"]) +
  B(585, 150, 155, 56, "pr", ["Policy check", "labels vs sink"]) +
  A("pr4", "M560 86 L95 144") +
  A("pr4", "M170 178 L199 178") + A("pr4", "M375 178 L404 178") + A("pr4", "M550 178 L579 178") +
  B(585, 236, 155, 50, "st", ["fetch_url external", "blocked"]) +
  A("pr4", "M662 206 L662 230", "stc") +
  T(300, 250, "The injected text can change what a value says,", "sm", "middle") +
  T(300, 266, "never which tools run or where data goes", "sm", "middle")) }

});
