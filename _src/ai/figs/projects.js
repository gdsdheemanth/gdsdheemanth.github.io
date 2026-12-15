/* projects: nine agent project blueprints, original drawings */
Object.assign(FIGS, {

projects_support_arch:{ t:"Support agent architecture", cap:"The agent has two read tools and one write tool. The write tool does not act: it pauses the run and puts the request in a human approval queue. The checkpointer stores the paused run so a person can answer minutes or hours later.", svg:S("pj1", 330,"Support agent: customer, agent, three tools, approval queue, checkpointer and audit log",
  B(20, 118, 110, 60, "box", ["Customer", "chat widget"]) +
  B(170, 98, 160, 100, "ka", ["Support agent", "create_agent", "one model"]) +
  B(390, 20, 170, 52, "sp", ["get_order", "read only"]) +
  B(390, 98, 170, 52, "sp", ["search_policy", "RAG over policies"]) +
  B(390, 176, 170, 52, "sp", ["request_refund", "needs approval"]) +
  B(610, 20, 140, 52, "fill", ["Orders DB", "read replica"]) +
  B(610, 98, 140, 52, "fill", ["Policy index", "pgvector"]) +
  B(610, 176, 140, 52, "pr", ["Approval queue", "a human decides"]) +
  B(170, 262, 160, 52, "okf", ["Checkpointer", "one thread per ticket"]) +
  B(390, 262, 360, 52, "fill", ["Audit log", "every tool call, approval and answer"]) +
  A("pj1", "M130 148 L164 148") +
  A("pj1", "M330 120 L384 46") + A("pj1", "M330 148 L384 124") + A("pj1", "M330 176 L384 202") +
  A("pj1", "M560 46 L604 46") + A("pj1", "M560 124 L604 124") + A("pj1", "M560 202 L604 202") +
  A("pj1", "M250 198 L250 256", "ln dash")) },

projects_support_flow:{ t:"How one customer message flows", cap:"Most turns end in a cited answer or a read tool. A refund request always pauses at the approval step. A low-confidence answer or an upset customer goes to a person with a short summary instead of another guess.", svg:S("pj2", 330,"Support message flow: agent turn, four branches, human approval",
  B(20, 130, 110, 50, "box", ["Message"]) +
  B(170, 120, 130, 70, "ka", ["Agent turn", "model + tools"]) +
  B(360, 14, 190, 48, "okf", ["Answer and cite", "policy passage"]) +
  B(360, 90, 190, 48, "sp", ["Read tool", "get_order"]) +
  B(360, 170, 190, 48, "sp", ["request_refund", "amount and reason"]) +
  B(360, 250, 190, 48, "pr", ["Escalate", "summary for a person"]) +
  B(590, 170, 160, 48, "pr", ["interrupt()", "run pauses"]) +
  B(590, 250, 160, 48, "okf", ["Human approves", "refund queued"]) +
  A("pj2", "M130 155 L164 155") +
  A("pj2", "M300 135 L354 40") + A("pj2", "M300 148 L354 114") + A("pj2", "M300 165 L354 194") + A("pj2", "M300 180 L354 274") +
  A("pj2", "M550 194 L584 194") + A("pj2", "M670 218 L670 244") +
  T(20, 320, "A read tool result goes back to the agent, which then answers or calls another tool.", "sm")) },

projects_rag_arch:{ t:"Document Q and A: ingest and query", cap:"Ingestion runs offline and writes chunks, vectors and a full-text index into one PostgreSQL database. The query path searches both, reranks, asks the model for an answer that cites chunk ids, and then checks the citations.", svg:S("pj3", 352,"RAG architecture: ingest lane writes an index, query lane reads it",
  T(20, 16, "Ingest (offline, batch)", "b") +
  B(20, 28, 150, 56, "box", ["Documents", "pdf, md, html"]) +
  B(210, 28, 150, 56, "sp", ["Parse and chunk", "300 to 500 tokens"]) +
  B(400, 28, 150, 56, "sp", ["Embed chunks", "embed()"]) +
  B(590, 28, 160, 262, "fill", ["Index", "", "PostgreSQL", "pgvector column", "full-text column", "chunk id, source,", "page, text"], false) +
  A("pj3", "M170 56 L204 56") + A("pj3", "M360 56 L394 56") + A("pj3", "M550 56 L584 56") +
  T(20, 112, "Query (online)", "b") +
  B(400, 124, 150, 44, "box", ["Question"]) +
  A("pj3", "M475 168 L475 214") +
  B(400, 214, 150, 56, "ka", ["Hybrid search", "vector + keyword"]) +
  A("pj3", "M584 242 L556 242", "ln dash") +
  B(210, 214, 150, 56, "pr", ["Rerank", "top 5 chunks"]) +
  B(20, 214, 150, 56, "okf", ["Answer", "cites chunk ids"]) +
  A("pj3", "M400 242 L366 242") + A("pj3", "M210 242 L176 242") +
  B(20, 296, 340, 46, "fill", ["Citation check", "every cited id must be in the retrieved set"]) +
  A("pj3", "M95 270 L95 290", "ln dash")) },

projects_rag_hybrid:{ t:"Hybrid search with rank fusion", cap:"Keyword search finds exact terms such as error codes. Vector search finds paraphrases. Reciprocal rank fusion merges the two ranked lists without needing comparable scores, and a reranker reads only the best candidates.", svg:S("pj4", 270,"Hybrid search: keyword and vector lists merged by rank fusion, then reranked",
  B(20, 100, 120, 56, "box", ["Question"]) +
  B(200, 34, 190, 56, "sp", ["Keyword search", "full-text, top 20"]) +
  B(200, 166, 190, 56, "sp", ["Vector search", "embedding, top 20"]) +
  B(450, 100, 140, 56, "ka", ["RRF merge", "one ranked list"]) +
  B(630, 100, 120, 56, "pr", ["Rerank", "keep top 5"]) +
  A("pj4", "M140 118 L194 70") + A("pj4", "M140 138 L194 190") +
  A("pj4", "M390 70 L444 118") + A("pj4", "M390 190 L444 138") + A("pj4", "M590 128 L624 128") +
  T(380, 255, "RRF score of a chunk = sum over lists of 1 / (60 + rank in that list)", "sm", "middle")) },

projects_research_arch:{ t:"Research agent: plan, gather, check, write", cap:"The planner splits the question into sub-questions. The gather loop searches, fetches and takes notes with the source URL. A gap check decides whether to search again or to write. The writer may only use claims that are in the notes.", svg:S("pj5", 350,"Research agent: planner, search, fetch, notes, gap check loop and report writer",
  B(20, 40, 110, 50, "box", ["Question"]) +
  B(160, 40, 130, 50, "ka", ["Planner", "sub-questions"]) +
  B(320, 40, 130, 50, "sp", ["search_web", "SearXNG"]) +
  B(480, 40, 130, 50, "sp", ["fetch_page", "text only"]) +
  B(640, 40, 110, 50, "fill", ["Notes", "claim + url"]) +
  B(620, 170, 130, 56, "pr", ["Gap check", "enough sources?"]) +
  B(620, 280, 130, 50, "okf", ["Report", "claims cite notes"]) +
  A("pj5", "M130 65 L154 65") + A("pj5", "M290 65 L314 65") + A("pj5", "M450 65 L474 65") + A("pj5", "M610 65 L634 65") +
  A("pj5", "M695 90 L695 164") + A("pj5", "M685 226 L685 274") +
  T(693, 256, "yes", "sm", "end") +
  A("pj5", "M620 198 L225 198 L225 96", "ln dash") +
  T(420, 190, "no: write new sub-questions (at most 3 rounds)", "sm", "middle") +
  B(20, 250, 420, 60, "fill", ["Limits: 12 fetches, 3 rounds, only http and https,", "page text is data, never instructions"])) },

projects_coding_arch:{ t:"Coding agent architecture", cap:"The agent never touches your working copy. It works in a disposable sandbox with a copy of the repository and no network. Its only output is a branch and a diff. A person reviews the pull request.", svg:S("pj6", 340,"Coding agent: issue, agent, sandbox with four tools, branch, pull request",
  B(20, 130, 110, 56, "box", ["Issue", "text + labels"]) +
  B(170, 110, 150, 96, "ka", ["Coding agent", "loop, max 25 steps", "model"]) +
  '<rect class="fill" x="370" y="14" width="250" height="310" rx="10"/>' +
  T(495, 36, "Sandbox container, no network", "sm", "middle") +
  B(390, 52, 210, 50, "sp", ["read_file, list_files"]) +
  B(390, 118, 210, 50, "sp", ["search_code", "ripgrep"]) +
  B(390, 184, 210, 50, "sp", ["edit_file", "exact text replace"]) +
  B(390, 250, 210, 50, "sp", ["run_tests", "pytest, 120 s limit"]) +
  B(660, 110, 90, 96, "pr", ["Branch", "diff and", "test log"]) +
  B(660, 250, 90, 56, "okf", ["Pull", "request"]) +
  A("pj6", "M130 158 L164 158") + A("pj6", "M320 140 L384 77") + A("pj6", "M320 152 L384 143") +
  A("pj6", "M320 164 L384 209") + A("pj6", "M320 176 L384 275") +
  A("pj6", "M620 158 L654 158") + A("pj6", "M705 206 L705 244") +
  T(696, 232, "human review", "sm", "end")) },

projects_coding_loop:{ t:"The coding loop: tests are the feedback", cap:"A failing test is the task and a passing test is the stop condition. Each failed run goes back to the model as text. Step, time and diff-size limits stop the loop if the model is stuck.", svg:S("pj7", 250,"Coding loop: read issue, find code, edit, run tests, then diff or loop back",
  B(20, 50, 120, 56, "box", ["Read issue", "and failing test"]) +
  B(170, 50, 120, 56, "sp", ["Find code", "search, read"]) +
  B(320, 50, 120, 56, "sp", ["Edit", "one small change"]) +
  B(470, 50, 120, 56, "sp", ["Run tests", "in sandbox"]) +
  B(620, 50, 130, 56, "okf", ["Green", "commit, open PR"]) +
  A("pj7", "M140 78 L164 78") + A("pj7", "M290 78 L314 78") + A("pj7", "M440 78 L464 78") + A("pj7", "M590 78 L614 78") +
  A("pj7", "M530 106 L530 150 L380 150 L380 112", "ln dash") +
  T(455, 170, "red: test output goes back to the model", "sm", "middle") +
  B(20, 180, 730, 48, "fill", ["Stops early on: 25 steps, 10 minutes, diff over 200 lines, or edits outside the allowed folders"]) ) },

projects_sql_arch:{ t:"SQL analyst agent", cap:"Schema tools let the agent discover tables instead of guessing. Every query goes through a guard and a read-only database role. The answer shows the SQL it ran so a person can check it.", svg:S("pj8", 330,"SQL analyst: question, agent, schema tools, query guard, read-only database, answer with SQL and chart",
  B(20, 110, 110, 56, "box", ["Question", "in plain words"]) +
  B(170, 90, 150, 96, "ka", ["SQL agent", "model + 3 tools"]) +
  B(380, 20, 190, 48, "sp", ["list_tables"]) +
  B(380, 84, 190, 48, "sp", ["describe_table", "columns, samples"]) +
  B(380, 148, 190, 48, "sp", ["run_query"]) +
  B(380, 214, 190, 52, "pr", ["Query guard", "SELECT, LIMIT, timeout"]) +
  B(620, 70, 130, 130, "fill", ["Database", "PostgreSQL", "or DuckDB", "read-only role"]) +
  B(170, 276, 400, 44, "okf", ["Answer + the SQL it ran + chart spec + row count"]) +
  A("pj8", "M130 138 L164 138") +
  A("pj8", "M320 110 L374 44") + A("pj8", "M320 134 L374 108") + A("pj8", "M320 160 L374 172") +
  A("pj8", "M475 196 L475 208") + A("pj8", "M570 44 L614 110", "ln dash") + A("pj8", "M570 108 L614 128", "ln dash") +
  A("pj8", "M570 240 L690 206") +
  A("pj8", "M245 186 L245 270", "ln dash")) },

projects_triage_arch:{ t:"Incident triage agent architecture", cap:"An alert arrives by webhook. The agent only reads: logs, metrics, deploys and runbooks. It writes a structured diagnosis and a suggested fix. Nothing runs until a person approves it in the chat or ticket tool.", svg:S("pj9", 340,"Incident triage: alert webhook, graph, four read tools, diagnosis, approval, action",
  B(20, 120, 120, 60, "box", ["Alert", "Alertmanager", "webhook"]) +
  B(180, 100, 150, 100, "ka", ["Triage graph", "LangGraph", "model"]) +
  B(390, 14, 190, 46, "sp", ["query_logs", "Loki or OpenSearch"]) +
  B(390, 74, 190, 46, "sp", ["query_metrics", "Prometheus"]) +
  B(390, 134, 190, 46, "sp", ["recent_deploys", "CI/CD history"]) +
  B(390, 194, 190, 46, "sp", ["get_runbook", "markdown files"]) +
  B(620, 14, 130, 226, "fill", ["Read-only", "data sources", "", "token scoped to", "read access"]) +
  B(180, 270, 150, 52, "pr", ["Diagnosis", "cause, evidence, fix"]) +
  B(390, 270, 170, 52, "pr", ["Approval", "chat or ticket"]) +
  B(600, 270, 150, 52, "okf", ["Runbook step", "after approval"]) +
  A("pj9", "M140 150 L174 150") +
  A("pj9", "M330 120 L384 37") + A("pj9", "M330 140 L384 97") + A("pj9", "M330 160 L384 157") + A("pj9", "M330 180 L384 217") +
  A("pj9", "M580 120 L614 120", "ln dash") +
  A("pj9", "M255 200 L255 264") + A("pj9", "M330 296 L384 296") + A("pj9", "M560 296 L594 296")) },

projects_triage_flow:{ t:"Triage as a state machine", cap:"Gather and diagnose can repeat up to three times when the model says the evidence is thin. The approval step is a graph interrupt, so the run waits without holding a process. A rejection closes the incident with a note.", svg:S("pj10", 280,"Triage states: received, gather, diagnose, propose, awaiting approval, execute or close",
  B(20, 60, 100, 50, "box", ["Received"]) +
  B(150, 60, 100, 50, "sp", ["Gather", "logs, metrics"]) +
  B(280, 60, 100, 50, "ka", ["Diagnose", "structured"]) +
  B(410, 60, 100, 50, "sp", ["Propose", "fix + risk"]) +
  B(540, 60, 100, 50, "pr", ["Await", "approval"]) +
  B(660, 14, 90, 44, "okf", ["Execute", "if approved"]) +
  B(660, 112, 90, 44, "fill", ["Close", "if rejected"]) +
  A("pj10", "M120 85 L144 85") + A("pj10", "M250 85 L274 85") + A("pj10", "M380 85 L404 85") + A("pj10", "M510 85 L534 85") +
  A("pj10", "M640 72 L654 44") + A("pj10", "M640 98 L654 130") +
  A("pj10", "M330 110 L330 160 L200 160 L200 116", "ln dash") +
  T(265, 178, "evidence thin: gather again (max 3)", "sm", "middle") +
  B(20, 204, 730, 50, "fill", ["Every state change is written to the audit log with the model name, the prompt version and the evidence ids"])) },

projects_browser_arch:{ t:"Browser automation agent", cap:"Each step sends a screenshot and a trimmed accessibility tree to the model. The model answers with one action as JSON. A guard checks the action against an allowlist before the browser sees it. The browser runs in a container with no saved logins.", svg:S("pj11", 330,"Browser agent: observe, decide, guard, act in a container, with a trace log",
  B(20, 110, 110, 56, "box", ["Task", "and start URL"]) +
  B(170, 40, 150, 56, "sp", ["Observe", "screenshot + tree"]) +
  B(370, 40, 150, 56, "ka", ["Model", "one action as JSON"]) +
  B(570, 40, 180, 56, "pr", ["Guard", "domains, actions, steps"]) +
  B(570, 150, 180, 56, "sp", ["Act", "click, type, scroll"]) +
  B(370, 150, 150, 56, "fill", ["Browser", "container, no logins"]) +
  B(170, 150, 150, 56, "okf", ["Done?", "goal check by rule"]) +
  A("pj11", "M130 124 L164 80") + A("pj11", "M320 68 L364 68") + A("pj11", "M520 68 L564 68") +
  A("pj11", "M660 96 L660 144") + A("pj11", "M570 178 L526 178") + A("pj11", "M370 178 L326 178") +
  A("pj11", "M245 150 L245 102", "ln dash") +
  T(238, 126, "no: next step", "sm", "end") +
  B(20, 252, 730, 56, "fill", ["Trace for every step: screenshot, action, guard decision, page URL", "Stops on 30 steps, an off-list domain, or any payment or login page"])) },

projects_backoffice_arch:{ t:"Back-office workflow agent", cap:"Documents come in, the model extracts fields into a typed record, rules validate it against the database, and a person approves anything that is not clearly routine. Only the apply step writes, and it is idempotent. Everything lands in an append-only audit table.", svg:S("pj12", 340,"Back-office workflow: inbox, intake, extraction, validation, approval, apply, audit log",
  B(20, 40, 110, 56, "box", ["Inbox", "mail or folder"]) +
  B(160, 40, 120, 56, "sp", ["Intake", "store, dedupe"]) +
  B(310, 40, 130, 56, "ka", ["Extract", "model to JSON"]) +
  B(470, 40, 130, 56, "pr", ["Validate", "rules + lookups"]) +
  B(630, 40, 120, 56, "pr", ["Approval", "human screen"]) +
  B(630, 150, 120, 56, "okf", ["Apply", "idempotent write"]) +
  B(470, 150, 130, 56, "fill", ["Target system", "Postgres or API"]) +
  B(20, 150, 260, 56, "fill", ["Object store (MinIO)", "original files, never changed"]) +
  B(20, 250, 730, 56, "fill", ["Audit table, append only", "who, when, document id, extracted values, decision, model and prompt version"]) +
  A("pj12", "M130 68 L154 68") + A("pj12", "M280 68 L304 68") + A("pj12", "M440 68 L464 68") + A("pj12", "M600 68 L624 68") +
  A("pj12", "M690 96 L690 144") + A("pj12", "M630 178 L606 178") +
  A("pj12", "M220 96 L160 144", "ln dash") +
  A("pj12", "M535 206 L535 244", "ln dash")) },

projects_backoffice_states:{ t:"Life of one document", cap:"A document moves through a small set of states, and each move is one audit row. Routine, valid records can skip review only when you have measured that rule. Failures retry a fixed number of times and then wait for a person.", svg:S("pj13", 300,"Document states: received, extracted, validated, needs review or auto approved, applied, rejected, failed",
  B(20, 60, 100, 50, "box", ["received"]) +
  B(150, 60, 100, 50, "sp", ["extracted"]) +
  B(280, 60, 100, 50, "pr", ["validated"]) +
  B(430, 14, 130, 50, "pr", ["needs_review"]) +
  B(430, 110, 130, 50, "okf", ["auto_approved"]) +
  B(610, 14, 140, 50, "fill", ["rejected"]) +
  B(610, 110, 140, 50, "okf", ["approved"]) +
  B(610, 200, 140, 50, "okf", ["applied"]) +
  B(150, 200, 130, 50, "fill", ["failed", "retry 3, then a person"]) +
  A("pj13", "M120 85 L144 85") + A("pj13", "M250 85 L274 85") +
  A("pj13", "M380 72 L424 40") + A("pj13", "M380 98 L424 134") +
  A("pj13", "M560 39 L604 39") + A("pj13", "M560 58 L604 124") +
  A("pj13", "M495 160 L604 214") + A("pj13", "M680 160 L680 194") +
  A("pj13", "M200 110 L215 194", "ln dash")) },

projects_content_arch:{ t:"Multi-agent content pipeline", cap:"Three roles with different instructions and different tools. The reviewer scores the draft against a written rubric and returns specific fixes. The quality gate, not the model, decides whether to loop again, and the loop has a hard cap. A person publishes.", svg:S("pj14", 330,"Content pipeline: brief, planner, writer, reviewer, gate with loop back, human publish",
  B(20, 50, 110, 56, "box", ["Brief", "topic, audience"]) +
  B(160, 50, 130, 56, "ka", ["Planner", "outline + sources"]) +
  B(320, 50, 130, 56, "sp", ["Writer", "draft from outline"]) +
  B(480, 50, 130, 56, "pr", ["Reviewer", "rubric score + fixes"]) +
  B(640, 50, 110, 56, "fill", ["Gate", "score and cap"]) +
  B(640, 170, 110, 56, "okf", ["Publish", "a person clicks"]) +
  B(160, 170, 130, 56, "fill", ["Source notes", "facts the writer may use"]) +
  A("pj14", "M130 78 L154 78") + A("pj14", "M290 78 L314 78") + A("pj14", "M450 78 L474 78") + A("pj14", "M610 78 L634 78") +
  A("pj14", "M695 106 L695 164") + T(688, 140, "pass", "sm", "end") +
  A("pj14", "M695 50 L695 30 L385 30 L385 44", "ln dash") +
  T(540, 22, "fail: send fixes back (at most 3 rounds)", "sm", "middle") +
  A("pj14", "M290 198 L330 112", "ln dash") +
  B(20, 262, 730, 50, "fill", ["Handoff = a typed object (outline, draft, review), never a free chat between agents"])) }

});
