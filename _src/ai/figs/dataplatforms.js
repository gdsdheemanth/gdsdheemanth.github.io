/* dataplatforms: data-platform agent products, original drawings */
Object.assign(FIGS, {

dataplatforms_cortex:{ t:"One Cortex Agent run", cap:"A caller with the right role sends one request. The agent plans, picks a tool (Analyst for SQL over a semantic view, Search for documents, a custom procedure, an MCP tool), reads the result and reflects. A budget in seconds and tokens ends the run if it goes on too long. A thread keeps the conversation between runs.",
  svg:S("dpc", 300, "A request with a role and thread id enters a Cortex Agent, which plans, calls a tool, reflects and answers, limited by a budget",
  B(20, 40, 150, 60, "box", ["Caller", "role + thread_id"]) +
  B(220, 40, 180, 60, "ka", ["Agent run", "plan, tool, reflect"]) +
  B(450, 40, 140, 60, "okf", ["Answer", "text, table, chart"]) +
  B(640, 40, 100, 60, "fill", ["Thread", "messages"]) +
  B(60, 160, 150, 50, "pr", ["Cortex Analyst", "SQL on semantic view"]) +
  B(230, 160, 140, 50, "pr", ["Cortex Search", "documents"]) +
  B(390, 160, 150, 50, "pr", ["Custom tool", "procedure or UDF"]) +
  B(560, 160, 180, 50, "pr", ["MCP connector", "remote server"]) +
  A("dpc", "M170 70 L218 70") + A("dpc", "M400 70 L448 70", "kac") + A("dpc", "M590 70 L638 70", "ln dash") +
  A("dpc", "M310 100 L310 130 L135 130 L135 158") + A("dpc", "M310 130 L300 130 L300 158") + A("dpc", "M310 130 L465 130 L465 158") + A("dpc", "M310 130 L650 130 L650 158") +
  T(380, 250, "budget: seconds and tokens, whichever is hit first ends the run", "sm", "middle") +
  T(380, 276, "every tool runs with the caller's privileges, so a tool the role cannot use is skipped", "sm", "middle")) },

dataplatforms_databricks:{ t:"Where each Databricks piece sits", cap:"Unity Catalog holds the data and the permissions. Genie answers business questions over attached tables, Agent Bricks hosts and runs agents you build, Unity Gateway governs the models and MCP servers they call, and MLflow Tracing records every step.",
  svg:S("dpd", 300, "Layers: Unity Catalog at the bottom, Genie and Agent Bricks agents above it, Unity Gateway between agents and models, MLflow tracing across the side",
  B(20, 220, 560, 50, "fill", ["Unity Catalog", "tables, views, functions, permissions, governed traces"]) +
  B(20, 130, 270, 60, "ka", ["Genie Agent", "attached tables, instructions"]) +
  B(310, 130, 270, 60, "sp", ["Agent Bricks agent", "Agent Runtime, tools, sandbox, memory"]) +
  B(20, 40, 560, 50, "pr", ["Unity Gateway", "access to models and MCP servers, rate limits, guardrails, usage tracking"]) +
  B(620, 40, 120, 230, "okf", ["MLflow", "Tracing", "each step:", "inputs, outputs,", "latency, tokens"]) +
  A("dpd", "M155 130 L155 92") + A("dpd", "M445 130 L445 92") + A("dpd", "M155 220 L155 192") + A("dpd", "M445 220 L445 192") +
  A("dpd", "M582 155 L618 155", "ln dash")) },

dataplatforms_fabric:{ t:"A Fabric data agent answering one question", cap:"The agent reads the schema with the user's own credentials, picks the best of up to five data sources, calls the matching query tool, validates the query and runs it read-only. Purview policies on the sources still apply.",
  svg:S("dpf", 290, "A question is checked, a data source is chosen, NL2SQL, NL2DAX or NL2KQL writes a query, which is validated and run read-only",
  B(20, 40, 120, 56, "box", ["Question", "plain English"]) +
  B(170, 40, 140, 56, "ka", ["Check", "policy, RAI, user rights"]) +
  B(340, 40, 150, 56, "sp", ["Pick a source", "instructions guide"]) +
  B(520, 40, 220, 56, "pr", ["Query tool", "NL2SQL, NL2DAX, NL2KQL"]) +
  B(520, 160, 220, 56, "ka", ["Validate, then run", "read-only, user identity"]) +
  B(280, 160, 210, 56, "okf", ["Answer", "table or summary, 25 rows max"]) +
  B(20, 160, 220, 56, "fill", ["Sources", "lakehouse, warehouse, KQL"]) +
  A("dpf", "M140 68 L168 68") + A("dpf", "M310 68 L338 68") + A("dpf", "M490 68 L518 68") +
  A("dpf", "M630 96 L630 158") + A("dpf", "M520 188 L492 188", "kac") + A("dpf", "M130 160 L130 130 L415 130 L415 98", "ln dash") +
  T(380, 256, "Purview DLP and access policies can block a query or shorten an answer", "sm", "middle")) },

dataplatforms_notebook:{ t:"A stateful analysis loop with a check at the end", cap:"Claude writes a snippet, the sandbox runs it in one namespace that keeps its variables, and the printed output or the error goes back. A rejected import is just another result. When Claude answers, plain code recomputes the number and compares it before anyone reads it.",
  svg:S("dpn", 290, "Claude writes code, a restricted sandbox runs it keeping state, output or error returns, and a final independent check compares the claimed number",
  B(20, 40, 150, 56, "ka", ["Claude", "writes a snippet"]) +
  B(230, 40, 190, 56, "pr", ["Restricted sandbox", "AST check, kept variables"]) +
  B(480, 40, 130, 56, "box", ["Output", "or error text"]) +
  B(650, 40, 90, 56, "fill", ["Step cap", "6 turns"]) +
  B(20, 170, 150, 56, "okf", ["Answer", "number in text"]) +
  B(230, 170, 190, 56, "sp", ["Independent check", "recompute in code"]) +
  B(480, 170, 260, 56, "okf", ["Match: report it", "mismatch: do not report"]) +
  A("dpn", "M170 68 L228 68") + A("dpn", "M420 68 L478 68") + A("dpn", "M545 40 L545 22 L95 22 L95 38", "acc") +
  A("dpn", "M95 98 L95 168", "ln dash") + A("dpn", "M170 198 L228 198") + A("dpn", "M420 198 L478 198", "kac") +
  T(320, 12, "next turn", "sm", "middle") + T(110, 140, "when stop_reason is end_turn", "sm", "start")) },

dataplatforms_stream:{ t:"An agent inside the stream: rules first, model rarely", cap:"Each event is checked for repeats, updates the state kept for its key, and passes a cheap rule. Only the few events that need judgement reach the model. Counters for events, calls, tokens and latency show what the model costs.",
  svg:S("dps", 290, "Events from a stream pass a duplicate check, update keyed state, pass a rule, and only some reach the model; counters track cost and latency",
  B(20, 40, 120, 56, "box", ["Event stream", "Kafka or Flink"]) +
  B(170, 40, 120, 56, "ka", ["Duplicate?", "event_id seen"]) +
  B(320, 40, 130, 56, "sp", ["Keyed state", "per customer"]) +
  B(480, 40, 120, 56, "pr", ["Rule", "needs judgement?"]) +
  B(630, 40, 110, 56, "okf", ["Model call", "few events"]) +
  B(480, 160, 120, 50, "fill", ["Rule only", "no model cost"]) +
  B(630, 160, 110, 50, "box", ["Decision", "flag, hold"]) +
  A("dps", "M140 68 L168 68") + A("dps", "M290 68 L318 68") + A("dps", "M450 68 L478 68") + A("dps", "M600 68 L628 68", "kac") +
  A("dps", "M540 96 L540 158") + A("dps", "M685 96 L685 158") +
  B(20, 160, 420, 50, "fill", ["Counters", "events, duplicates, rule-only, model calls, tokens, seconds"]) +
  T(380, 256, "a model call is slow and costs money, so the stream must not wait on it for every event", "sm", "middle")) }
});
