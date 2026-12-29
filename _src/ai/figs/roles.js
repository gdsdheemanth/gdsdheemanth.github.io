/* roles: AI engineer and forward deployed engineer, original drawings */
Object.assign(FIGS, {

roles_compare:{ t:"Three neighbouring roles side by side", cap:"Typical patterns in public job posts. Titles overlap between employers, so read the duties in a post, not only the title.",
  svg:S("ro1", 270, "A grid comparing AI engineer, forward deployed engineer and ML engineer across four rows: focus, works with, main output and measured by.",
  B(150, 10, 190, 40, "ka", ["AI engineer"]) + B(355, 10, 190, 40, "sp", ["Forward deployed"]) + B(560, 10, 180, 40, "st", ["ML engineer"]) +
  B(20, 62, 120, 40, "fill", ["Focus"]) + B(150, 62, 190, 40, "box", ["Agents inside a product"], false) + B(355, 62, 190, 40, "box", ["One customer's problem"], false) + B(560, 62, 180, 40, "box", ["Training and serving"], false) +
  B(20, 110, 120, 40, "fill", ["Works with"]) + B(150, 110, 190, 40, "box", ["Product and platform"], false) + B(355, 110, 190, 40, "box", ["Customer teams, on site"], false) + B(560, 110, 180, 40, "box", ["Data science, infra"], false) +
  B(20, 158, 120, 40, "fill", ["Main output"]) + B(150, 158, 190, 40, "box", ["Shipped agent, evals"], false) + B(355, 158, 190, 40, "box", ["Pilot live in production"], false) + B(560, 158, 180, 40, "box", ["Models, endpoints"], false) +
  B(20, 206, 120, 40, "fill", ["Measured by"]) + B(150, 206, 190, 40, "box", ["Quality, cost, latency"], false) + B(355, 206, 190, 40, "box", ["Customer outcome"], false) + B(560, 206, 180, 40, "box", ["Model metrics, uptime"], false)) },

roles_skills:{ t:"Skills map by level", cap:"Rows are skill areas with the course sections that teach them. Columns show what is expected at each level. Levels are a rough guide drawn from common job posts.",
  svg:S("ro2", 345, "A grid of six skill areas against junior, mid and senior expectations, with course section ids under each area.",
  B(180, 8, 170, 30, "ka", ["Junior"]) + B(360, 8, 170, 30, "sp", ["Mid"]) + B(540, 8, 170, 30, "st", ["Senior"]) +
  B(20, 46, 150, 44, "fill", ["Model calls, tools", "#realmodels #tools"]) + B(180, 46, 170, 44, "box", ["Call a model, one tool"], false) + B(360, 46, 170, 44, "box", ["Tool loop, typed output"], false) + B(540, 46, 170, 44, "box", ["Design tool contracts"], false) +
  B(20, 98, 150, 44, "fill", ["Retrieval, memory", "#memory"]) + B(180, 98, 170, 44, "box", ["Basic RAG over files"], false) + B(360, 98, 170, 44, "box", ["Chunking, hybrid search"], false) + B(540, 98, 170, 44, "box", ["Memory and access plan"], false) +
  B(20, 150, 150, 44, "fill", ["Evaluation", "#eval"]) + B(180, 150, 170, 44, "box", ["Write test cases"], false) + B(360, 150, 170, 44, "box", ["Graders, regression runs"], false) + B(540, 150, 170, 44, "box", ["Eval strategy, online"], false) +
  B(20, 202, 150, 44, "fill", ["Orchestration", "#patterns #multiagent"]) + B(180, 202, 170, 44, "box", ["Follow a known pattern"], false) + B(360, 202, 170, 44, "box", ["Graphs, approval pauses"], false) + B(540, 202, 170, 44, "box", ["Choose pattern, cut cost"], false) +
  B(20, 254, 150, 44, "fill", ["Production", "#production #platforms"]) + B(180, 254, 170, 44, "box", ["Run in a container"], false) + B(360, 254, 170, 44, "box", ["Tracing, retries, budget"], false) + B(540, 254, 170, 44, "box", ["Security, rollout, SLOs"], false) +
  B(20, 306, 150, 34, "fill", ["Customer work"]) + B(180, 306, 170, 34, "box", ["Take notes, demo"], false) + B(360, 306, 170, 34, "box", ["Lead discovery calls"], false) + B(540, 306, 170, 34, "box", ["Own scope, outcome"], false)) },

roles_path:{ t:"A 12 week learning path", cap:"Four phases of three weeks. Each phase names the course sections to read and what to build. Allow about eight hours a week.",
  svg:S("ro3", 270, "A timeline of twelve weeks in four phases mapped to course sections.",
  '<path class="ln" d="M20 44 L740 44"/>' +
  [0,1,2,3,4,5,6,7,8,9,10,11,12].map(function(i){ return '<path class="ln" d="M' + (20 + i * 60) + ' 38 L' + (20 + i * 60) + ' 50"/>'; }).join("") +
  [1,2,3,4,5,6,7,8,9,10,11,12].map(function(i){ return T(20 + i * 60 - 30, 30, "W" + i, "sm", "middle"); }).join("") +
  B(20, 66, 172, 110, "ka", ["Weeks 1 to 3: base", "#foundations", "#tools and #mcp", "#realmodels"]) +
  B(204, 66, 172, 110, "sp", ["Weeks 4 to 6: design", "#patterns", "#memory, #multiagent", "#frameworks"]) +
  B(388, 66, 172, 110, "st", ["Weeks 7 to 9: quality", "#eval, #production", "#platforms", "#projects, two builds"]) +
  B(572, 66, 168, 110, "okf", ["Weeks 10 to 12: ship", "#projects, third build", "portfolio write-ups", "#interview"]) +
  A("ro3", "M106 176 L106 200", "ln dash") + A("ro3", "M290 176 L290 200", "ln dash") + A("ro3", "M474 176 L474 200", "ln dash") + A("ro3", "M656 176 L656 200", "ln dash") +
  B(20, 204, 172, 50, "fill", ["Build: tool loop", "on a free model"]) + B(204, 204, 172, 50, "fill", ["Build: RAG agent", "with memory"]) + B(388, 204, 172, 50, "fill", ["Build: eval set", "and tracing"]) + B(572, 204, 168, 50, "fill", ["Build: demo, repo,", "case study"])) },

roles_flow:{ t:"From discovery to production", cap:"Six stages, each ending with a written artifact. Pilot results can send the team back to scope, which is normal and cheap compared with finding the gap after launch.",
  svg:S("ro4", 270, "Six stages from discovery to handover with an artifact under each stage and a loop from pilot back to scope.",
  B(20, 20, 105, 56, "ka", ["Discover"]) + B(143, 20, 105, 56, "ka", ["Scope"]) + B(266, 20, 105, 56, "sp", ["Prototype"]) + B(389, 20, 105, 56, "sp", ["Pilot"]) + B(512, 20, 105, 56, "st", ["Rollout"]) + B(635, 20, 105, 56, "okf", ["Handover"]) +
  A("ro4", "M125 48 L139 48") + A("ro4", "M248 48 L262 48") + A("ro4", "M371 48 L385 48") + A("ro4", "M494 48 L508 48") + A("ro4", "M617 48 L631 48") +
  A("ro4", "M72 76 L72 110", "ln dash") + A("ro4", "M195 76 L195 110", "ln dash") + A("ro4", "M318 76 L318 110", "ln dash") + A("ro4", "M441 76 L441 110", "ln dash") + A("ro4", "M564 76 L564 110", "ln dash") + A("ro4", "M687 76 L687 110", "ln dash") +
  B(20, 114, 105, 56, "fill", ["Problem", "note"]) + B(143, 114, 105, 56, "fill", ["Project", "brief"]) + B(266, 114, 105, 56, "fill", ["Demo on", "real data"]) + B(389, 114, 105, 56, "fill", ["Eval", "report"]) + B(512, 114, 105, 56, "fill", ["Security", "sign-off"]) + B(635, 114, 105, 56, "fill", ["Runbook,", "training"]) +
  A("ro4", "M441 176 L441 206 L195 206 L195 180", "acc dash") + T(318, 224, "weak results: narrow the scope and run the pilot again", "sm", "middle") +
  T(380, 256, "Each stage ends with a go or no-go decision by the customer owner", "sm", "middle")) },

roles_brief:{ t:"One page agent project brief", cap:"The fields to fill before any build starts. If a field cannot be filled, that is the next discovery question.",
  svg:S("ro5", 330, "A template with ten fields for a one page agent project brief.",
  B(20, 10, 720, 36, "ka", ["Agent project brief: name, owner, date, version"]) +
  B(20, 58, 350, 50, "box", ["1. Problem and users", "who has the pain, how often, what it costs"]) + B(390, 58, 350, 50, "box", ["2. What the agent does", "three verbs at most, in plain words"]) +
  B(20, 116, 350, 50, "box", ["3. What it must never do", "actions that always need a human"]) + B(390, 116, 350, 50, "box", ["4. Tools and data", "systems, access level, read or write"]) +
  B(20, 174, 350, 50, "sp", ["5. Success metric", "one number, with a baseline today"]) + B(390, 174, 350, 50, "sp", ["6. Quality bar", "pass rate on a fixed test set"]) +
  B(20, 232, 350, 50, "st", ["7. Risks and controls", "top five, owner for each"]) + B(390, 232, 350, 50, "st", ["8. Cost and latency limits", "per task and per month"]) +
  B(20, 290, 350, 34, "okf", ["9. Pilot plan: users, weeks"]) + B(390, 290, 350, 34, "okf", ["10. Decision: go, no-go, owner"])) },

roles_rollout:{ t:"Customer rollout checklist", cap:"Three gates and a handover. Do not open a gate until every line above it is true and written down.",
  svg:S("ro6", 240, "Three checklist boxes for before the pilot, during the pilot and before go-live, and a handover box.",
  B(20, 14, 230, 106, "ka", ["Before the pilot", "Scope and owner signed", "Read-only access granted", "Test set from real cases", "Rollback plan written"]) +
  B(265, 14, 230, 106, "sp", ["During the pilot", "Small group, all logged", "Weekly eval and review", "Human check on actions", "Cost and latency tracked"]) +
  B(510, 14, 230, 106, "st", ["Before go-live", "Security review passed", "Success metric met", "Alerts and on-call set", "Runbook and training done"]) +
  A("ro6", "M250 67 L261 67") + A("ro6", "M495 67 L506 67") +
  A("ro6", "M625 120 L625 150") + B(20, 154, 720, 66, "okf", ["After go-live: handover", "Customer team owns the agent, eval set and alerts. A named contact handles changes for 30 days.", "Then a review: did the metric move?"])) },

roles_metrics:{ t:"A metric tree for an agent project", cap:"One outcome metric the customer cares about, supported by quality, cost and safety numbers that the team can measure every day.",
  svg:S("ro7", 280, "A tree with an outcome metric at the top and quality, speed and cost, and safety metrics beneath.",
  B(240, 10, 280, 50, "ka", ["Outcome metric", "e.g. hours of manual triage per week"]) +
  A("ro7", "M380 60 L380 80 L125 80 L125 100") + A("ro7", "M380 60 L380 100") + A("ro7", "M380 60 L380 80 L635 80 L635 100") +
  B(20, 104, 210, 56, "sp", ["Quality", "task success rate"]) + B(275, 104, 210, 56, "sp", ["Speed and cost", "latency, cost per task"]) + B(530, 104, 210, 56, "sp", ["Safety", "blocked or escalated runs"]) +
  A("ro7", "M125 160 L125 184", "ln dash") + A("ro7", "M380 160 L380 184", "ln dash") + A("ro7", "M635 160 L635 184", "ln dash") +
  B(20, 188, 210, 66, "fill", ["Groundedness", "right tool chosen", "wrong answers per 100"]) + B(275, 188, 210, 66, "fill", ["p95 latency", "tokens per task", "retries per task"]) + B(530, 188, 210, 66, "fill", ["policy violations", "human override rate", "data leaving scope"])) },

roles_case1:{ t:"Example case 1: invoice exception triage", cap:"Invented example. A logistics company routes invoices that fail automatic matching to an agent that proposes a fix. Money never moves without a person.",
  svg:S("ro8", 250, "Flow for an invoice triage agent: failed invoices go to an extractor, a read-only match against purchase orders, a proposal, and a human queue.",
  B(20, 20, 120, 56, "box", ["Failed invoice", "from matching job"]) + B(170, 20, 120, 56, "ka", ["Extract fields", "model, typed out"]) + B(320, 20, 130, 56, "sp", ["Match orders", "read-only SQL"]) + B(480, 20, 120, 56, "sp", ["Propose fix", "with reasons"]) + B(630, 20, 110, 56, "st", ["Review queue", "AP clerk"]) +
  A("ro8", "M140 48 L166 48") + A("ro8", "M290 48 L316 48") + A("ro8", "M450 48 L476 48") + A("ro8", "M600 48 L626 48") +
  B(20, 130, 200, 56, "fill", ["Purchase order table", "Postgres, read replica"]) + A("ro8", "M240 76 L240 100 L120 100 L120 126", "ln dash") +
  B(260, 130, 200, 56, "okf", ["Auto-clear below limit", "only for exact matches"]) + A("ro8", "M540 76 L540 100 L400 100 L400 126", "ln dash") +
  B(500, 130, 240, 56, "fill", ["Clerk accepts, edits or rejects", "decision logged for evals"]) + A("ro8", "M685 76 L685 126", "acc") +
  T(380, 226, "Result after a 6 week pilot (invented): median handling time 9 min down to 4 min", "sm", "middle")) },

roles_case2:{ t:"Example case 2: incident helper for a data platform", cap:"Invented example. An agent reads alerts, gathers context with read-only tools and drafts a note for the on-call engineer. It cannot restart or change anything.",
  svg:S("ro9", 260, "An alert enters an agent that calls log search, lineage and runbook tools, then posts a draft to the on-call engineer who approves a ticket.",
  B(20, 90, 110, 60, "box", ["Alert", "from Prometheus"]) + B(170, 80, 140, 80, "ka", ["Incident agent", "plan, call tools,", "write a draft"]) +
  B(380, 10, 170, 50, "sp", ["Log search", "read-only"]) + B(380, 90, 170, 50, "sp", ["Lineage graph", "upstream jobs"]) + B(380, 170, 170, 50, "sp", ["Runbook search", "approved text only"]) +
  A("ro9", "M130 120 L166 120") + A("ro9", "M310 105 L376 40") + A("ro9", "M310 120 L376 115") + A("ro9", "M310 135 L376 195") +
  B(600, 80, 140, 80, "st", ["On-call engineer", "reads the draft,", "decides"]) + A("ro9", "M310 160 L330 240 L670 240 L670 166", "acc dash") + T(500, 254, "draft with evidence links", "sm", "middle") +
  B(600, 10, 140, 50, "okf", ["Ticket created", "after approval"]) + A("ro9", "M670 80 L670 66", "acc")) },

roles_case3:{ t:"Example case 3: policy questions with citations", cap:"Invented example. A compliance team asks questions about internal policies. Every answer must quote its source, and low confidence goes to a reviewer.",
  svg:S("ro10", 270, "Policy documents are ingested and indexed. A question retrieves passages, the model answers with citations, and a reviewer feedback loop grows the eval set.",
  B(20, 20, 130, 56, "box", ["Policy files", "PDF, wiki export"]) + B(180, 20, 130, 56, "ka", ["Ingest", "parse, chunk, tag"]) + B(340, 20, 150, 56, "sp", ["Search index", "keyword + vectors"]) +
  A("ro10", "M150 48 L176 48") + A("ro10", "M310 48 L336 48") +
  B(20, 130, 130, 56, "box", ["Question", "from analyst"]) + B(180, 130, 130, 56, "ka", ["Retrieve", "top passages"]) + B(340, 130, 150, 56, "sp", ["Answer + quotes", "refuse if no source"]) + B(540, 130, 200, 56, "st", ["Confidence check", "low: send to reviewer"]) +
  A("ro10", "M150 158 L176 158") + A("ro10", "M310 158 L336 158") + A("ro10", "M490 158 L536 158") + A("ro10", "M415 76 L415 100 L245 100 L245 126", "ln dash") +
  B(540, 20, 200, 56, "okf", ["Reviewer verdicts", "become test cases"]) + A("ro10", "M640 130 L640 80", "acc") +
  B(180, 216, 380, 40, "fill", ["Weekly eval run: citation accuracy, refusal rate"]) + A("ro10", "M740 48 L752 48 L752 236 L564 236", "ln dash")) },

roles_roi:{ t:"From cost per run to a phased rollout", cap:"First turn the use case into numbers: today's baseline, the unit cost of one run, the value of one run and the payback. Then roll out in phases, and move on only when the measured metric clears the gate. The numbers in the course example are labelled illustrative.", svg:S("ro20", 250, "Top row: baseline, unit cost, value per run, payback. Bottom row: pilot, limited rollout, broad rollout, each passing through a metric gate.",
  B(15, 25, 160, 60, "pr", ["1 Baseline", "time, cost, errors today"]) +
  B(205, 25, 160, 60, "box", ["2 Unit cost", "per run, with retries"]) +
  B(395, 25, 160, 60, "ka", ["3 Value per run", "time x rate x adoption"]) +
  B(585, 25, 160, 60, "okf", ["4 Payback", "build + run vs value"]) +
  A("ro20", "M175 55 L199 55") + A("ro20", "M365 55 L389 55") + A("ro20", "M555 55 L579 55") +
  T(20, 128, "Then roll out in phases:", "sm") +
  B(15, 145, 170, 60, "sp", ["Pilot", "one team, measured"]) +
  B(255, 145, 170, 60, "sp", ["Limited", "more teams, budget cap"]) +
  B(495, 145, 170, 60, "sp", ["Broad", "owners, handover"]) +
  A("ro20", "M185 175 L249 175") + A("ro20", "M425 175 L489 175") +
  T(217, 165, "gate", "sm", "middle") + T(457, 165, "gate", "sm", "middle") +
  T(380, 235, "A gate is a metric and a threshold agreed before the pilot starts", "sm", "middle")) }

});
