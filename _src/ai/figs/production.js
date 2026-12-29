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
,

production_guardsvc:{ t:"A guard as a pre filter and a post filter", cap:"One screen function wraps any guard (a hosted API, a local classifier or plain rules). It checks the user message before the agent starts, every tool result before it enters the model's context, and the answer before the user sees it. If the guard times out, the policy decides: fail closed (refuse) for risky agents, fail open (continue and log) only where a missed check is cheap.", svg:S("pr5", 310, "The user message passes an input guard into the agent loop. The agent calls tools, and each tool result passes a tool-result guard before returning to the agent. The agent answer passes an output guard to the user. A guard service box feeds the guards with a dashed line.",
  B(20, 60, 90, 50, "box", ["User"]) +
  B(140, 50, 120, 70, "sp", ["Input guard", "pre filter"]) +
  B(300, 50, 130, 70, "ka", ["Agent loop", "model + tools"]) +
  B(470, 50, 120, 70, "sp", ["Output guard", "post filter"]) +
  B(630, 60, 110, 50, "okf", ["Answer"]) +
  B(300, 200, 130, 56, "st", ["Tools", "search, SQL, fetch"]) +
  B(470, 200, 150, 56, "sp", ["Tool-result guard", "pre filter"]) +
  B(140, 200, 130, 56, "pr", ["Guard service", "API, model or rules"]) +
  A("pr5", "M110 85 L134 85") + A("pr5", "M260 85 L294 85") + A("pr5", "M430 85 L464 85") + A("pr5", "M590 85 L624 85") +
  A("pr5", "M365 120 L365 194") + A("pr5", "M430 228 L464 228") + A("pr5", "M520 200 L440 118") +
  A("pr5", "M205 200 L205 126", "ln dash") +
  T(380, 290, "Tool output enters the context only after the check; a timeout fails closed or open by policy", "sm", "middle")) },

production_euact:{ t:"EU AI Act application dates that matter to agent builders", cap:"Dates as listed on the European Commission page (last update 27 November 2026) and on artificialintelligenceact.eu (last updated 31 August 2026), read on 2026-12-29. Green: already applicable on that date. Purple: still ahead. Not legal advice; the Commission page also says some parts have exceptions.", svg:S("pr6", 250, "A timeline of six AI Act dates: 2 February 2025 prohibitions and AI literacy, 2 August 2025 general-purpose model duties, 2 August 2026 the rest of the Act including Article 50, 2 December 2026 marking for older systems and a new prohibition, 2 December 2027 Annex III high-risk systems, 2 August 2028 Annex I products.",
  A("pr6", "M20 40 L745 40") +
  B(14, 60, 118, 110, "okf", ["2 Feb 2025", "prohibitions", "AI literacy"]) +
  B(138, 60, 118, 110, "okf", ["2 Aug 2025", "GPAI model duties", "governance"]) +
  B(262, 60, 118, 110, "okf", ["2 Aug 2026", "rest of the Act,", "incl. Article 50"]) +
  B(386, 60, 118, 110, "okf", ["2 Dec 2026", "Art. 50(2) marking,", "older systems; new", "prohibition"]) +
  B(510, 60, 118, 110, "st", ["2 Dec 2027", "Annex III", "high-risk systems"]) +
  B(634, 60, 112, 110, "st", ["2 Aug 2028", "Annex I products", "high-risk"]) +
  T(20, 28, "applies on 2026-12-29", "sm") + T(740, 28, "still ahead", "sm", "end") +
  T(380, 205, "Use decides the tier, not the technology. Check the Commission page again before relying on a date.", "sm", "middle")) },

production_paygate:{ t:"An approval gate for agent spending", cap:"The agent can only propose. Policy checks reject unknown payees and amounts over the limits before anyone is asked. Approvals are signed over the request id, payee and amount, so they cannot be reused or applied to an edited request; above a threshold two different people must approve. Execution re-checks everything and runs once. Every step is appended to a hash-chained log.", svg:S("pr7", 300, "The agent proposes a payment, policy checks reject or pass it, approvals by one or two people follow, execution re-checks and pays once. A rejected box hangs below the policy checks. Below, five audit log entries each hold the hash of the previous one, and a dashed arrow from execution adds an entry.",
  B(20, 30, 100, 56, "ka", ["Agent", "proposes"]) +
  B(160, 30, 150, 56, "sp", ["Policy checks", "payee, limits"]) +
  B(350, 30, 160, 56, "pr", ["Approvals", "1, or 2 above limit"]) +
  B(550, 30, 190, 56, "okf", ["Execute", "re-check, once only"]) +
  A("pr7", "M120 58 L154 58") + A("pr7", "M310 58 L344 58") + A("pr7", "M510 58 L544 58") +
  B(160, 120, 150, 40, "st", ["Rejected, logged"]) +
  A("pr7", "M235 86 L235 114", "stc") +
  T(20, 200, "Audit log: each entry holds the hash of the one before it", "sm") +
  B(20, 214, 125, 50, "fill", ["entry 1", "prev hash + data"]) + B(165, 214, 125, 50, "fill", ["entry 2", "prev hash + data"]) +
  B(310, 214, 125, 50, "fill", ["entry 3", "prev hash + data"]) + B(455, 214, 125, 50, "fill", ["entry 4", "prev hash + data"]) +
  B(600, 214, 125, 50, "fill", ["entry 5", "prev hash + data"]) +
  A("pr7", "M145 239 L159 239") + A("pr7", "M290 239 L304 239") + A("pr7", "M435 239 L449 239") + A("pr7", "M580 239 L594 239") +
  A("pr7", "M660 86 L660 208", "ln dash") +
  T(380, 292, "Edit any old entry and every hash after it stops matching", "sm", "middle")) },

production_release:{ t:"Releasing a prompt change: gate, canary, promote or roll back", cap:"A new version is immutable. It must pass the eval gate before any user sees it, then serves a small share of users while live metrics are watched. Promote and rollback both only move an alias, a named pointer to a version, so nothing is edited or deleted.", svg:S("pr20", 275, "Flow from a new version to an eval gate, a canary at five percent of users, watching live metrics, then promote. The gate can lead to blocked, and watching can lead to rollback by moving the alias back.",
  B(15, 30, 130, 60, "pr", ["New version", "v2, immutable"]) +
  B(180, 30, 125, 60, "ka", ["Eval gate", "floor, no drop"]) +
  B(340, 30, 130, 60, "sp", ["Canary", "5% of users"]) +
  B(505, 30, 120, 60, "box", ["Watch", "live metrics"]) +
  B(655, 30, 90, 60, "okf", ["Promote"]) +
  A("pr20", "M145 60 L174 60") + A("pr20", "M305 60 L334 60") + A("pr20", "M470 60 L499 60") + A("pr20", "M625 60 L649 60") +
  B(180, 140, 125, 56, "st", ["Blocked", "stays a draft"]) + A("pr20", "M242 90 L242 134", "stc") +
  B(505, 140, 120, 56, "st", ["Rollback", "alias back to v1"]) + A("pr20", "M565 90 L565 134", "stc") +
  B(655, 140, 90, 56, "okf", ["production", "-> v2"]) + A("pr20", "M700 90 L700 134") +
  T(20, 238, "Aliases are pointers: production -> v1, canary -> v2.", "sm") +
  T(20, 258, "Moving a pointer is the release; the old version is still there to point back to.", "sm")) },

production_ambient:{ t:"An ambient agent: triggers in, human-sized messages out", cap:"Events and schedules put work on a queue. The agent run is the same loop as in chat, with a step limit. Results go to an inbox as one of three kinds: notify (information), question (missing input) or review (a proposed action to approve, edit or reject).", svg:S("pr21", 260, "Three triggers, webhook, schedule and queue message, feed a queue that removes duplicates. The queue feeds an agent run. The agent run produces three kinds of inbox items: notify, question and review.",
  B(15, 20, 140, 50, "pr", ["Webhook", "file arrived late"]) +
  B(15, 85, 140, 50, "pr", ["Schedule", "cron, every 15 min"]) +
  B(15, 150, 140, 50, "pr", ["Message", "from another system"]) +
  B(205, 85, 120, 60, "box", ["Queue", "dedupe by id"]) +
  A("pr21", "M155 45 L200 105") + A("pr21", "M155 110 L199 112") + A("pr21", "M155 175 L200 128") +
  B(370, 85, 120, 60, "ka", ["Agent run", "tools, step limit"]) + A("pr21", "M325 115 L364 115") +
  B(560, 20, 185, 50, "sp", ["Notify", "information, no action"]) +
  B(560, 85, 185, 60, "sp", ["Question", "needs missing input"]) +
  B(560, 160, 185, 50, "st", ["Review", "approve, edit, reject"]) +
  A("pr21", "M490 100 L554 50") + A("pr21", "M490 115 L554 115") + A("pr21", "M490 130 L554 180") +
  T(380, 245, "Inbox, not chat: a person looks when it suits them, and each item says what is wanted", "sm", "middle")) },

production_harness:{ t:"A long task across sessions: the progress file is the memory", cap:"Each session starts with a fresh context and reads the progress file. During a session the transcript is compacted when it grows, and the file is written after every finished step, so a crash or a budget limit loses at most one step.", svg:S("pr22", 255, "Session one works and compacts its transcript, writing a progress file after each step. When a limit or crash ends it, session two starts with a fresh context, reads the progress file and continues.",
  B(15, 25, 150, 60, "box", ["Session 1", "fresh context"]) +
  B(215, 25, 170, 60, "ka", ["Work and compact", "summary replaces log"]) +
  B(560, 25, 185, 60, "box", ["Session 2", "fresh context"]) +
  A("pr22", "M165 55 L209 55") + A("pr22", "M385 55 L554 55", "ln dash") +
  T(470, 46, "limit or crash", "sm", "middle") +
  B(215, 150, 290, 60, "pr", ["Progress file and git", "done, notes, todo; one write per step"]) +
  A("pr22", "M300 85 L300 144") + T(310, 120, "write after each step", "sm") +
  A("pr22", "M505 180 L652 180 L652 91") + T(578, 172, "read first", "sm", "middle") +
  T(380, 240, "Keep the file small, structured and checked: an agent edits JSON less casually than prose", "sm", "middle")) }

});
