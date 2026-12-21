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
  B(20, 262, 730, 50, "fill", ["Handoff = a typed object (outline, draft, review), never a free chat between agents"])) },

projects_claims_arch:{ t:"Claims intake pipeline", cap:"Claim files split into two lanes: text is extracted and masked locally, scans are uploaded once to the Files API. One batch builder makes one request per claim. The batch runs at half price. Results are matched by claim id, validated and sorted by rules in code into auto-ok or the reviewer queue.", svg:S("pc1", 350,"Claims pipeline: files, two lanes, batch builder, Message Batches API, collector, rules, reviewer queue",
  B(20, 50, 120, 56, "box", ["Claim files", "PDF and scans"]) +
  B(180, 14, 170, 56, "sp", ["Text lane", "pypdf, then mask()"]) +
  B(180, 90, 170, 56, "sp", ["Scan lane", "Files API: file_id"]) +
  B(390, 36, 170, 70, "ka", ["Batch builder", "custom_id = claim id", "cached rules, schema"]) +
  B(590, 36, 160, 70, "pr", ["Message Batches", "half price", "results in about 1 h"]) +
  B(590, 196, 160, 56, "ka", ["collect()", "match by custom_id"]) +
  B(390, 196, 170, 56, "fill", ["Validate and rules", "review.py"]) +
  B(180, 196, 170, 56, "okf", ["auto_ok", "row in the table"]) +
  B(390, 284, 170, 50, "pr", ["Reviewer queue", "a person decides"]) +
  A("pc1", "M140 70 L174 44") + A("pc1", "M140 86 L174 116") +
  A("pc1", "M350 44 L384 66") + A("pc1", "M350 116 L384 84") +
  A("pc1", "M560 71 L584 71") + A("pc1", "M670 106 L670 190") +
  A("pc1", "M590 224 L566 224") + A("pc1", "M390 224 L356 224") + A("pc1", "M475 252 L475 278") +
  T(20, 232, "usage per claim", "sm") + T(20, 248, "gives the cost log", "sm")) },

projects_claims_flow:{ t:"One night run, step by step", cap:"The run starts with one request on the normal API, because batch errors show up only when the batch ends. Each result type has its own handling, and only code moves a claim to auto-ok.", svg:S("pc2", 300,"Claims run: test, submit, poll, match, rules, then four result types",
  B(8, 24, 130, 56, "box", ["1. Test one", "request, normal API"]) +
  B(166, 24, 130, 56, "ka", ["2. Submit batch", "one per claim"]) +
  B(324, 24, 130, 56, "ka", ["3. Poll", "until ended"]) +
  B(482, 24, 130, 56, "ka", ["4. Match results", "by custom_id"]) +
  B(640, 24, 112, 56, "fill", ["5. Rules", "in code"]) +
  A("pc2", "M138 52 L160 52") + A("pc2", "M296 52 L318 52") + A("pc2", "M454 52 L476 52") + A("pc2", "M612 52 L634 52") +
  B(8, 150, 170, 56, "okf", ["succeeded", "validate, apply rules"]) +
  B(198, 150, 170, 56, "sp", ["errored (server)", "retry once"]) +
  B(388, 150, 170, 56, "fill", ["expired or canceled", "not billed, resubmit"]) +
  B(578, 150, 174, 56, "pr", ["refusal or bad JSON", "goes to a reviewer"]) +
  A("pc2", "M547 80 L100 144") + A("pc2", "M547 80 L283 144") + A("pc2", "M547 80 L473 144") + A("pc2", "M547 80 L665 144") +
  B(8, 238, 744, 46, "fill", ["Only code moves a claim to auto_ok. Anything unusual goes to a person."])) },

projects_ledger_arch:{ t:"Ledger MCP server and its clients", cap:"Three kinds of client reach one MCP server. The server reads the ledger through a read-only connection and can write only to a drafts file. A person posts drafts with a separate script. Tokens come from an identity provider, and the server only checks them.", svg:S("pc3", 340,"Ledger MCP server: clients, server primitives, read-only ledger, drafts, approval script, identity provider",
  B(20, 20, 150, 50, "box", ["Claude Code", "stdio or HTTP"]) +
  B(20, 90, 150, 50, "box", ["Messages API", "MCP connector"]) +
  B(20, 160, 150, 50, "box", ["Local model loop", "Ollama or Gemini"]) +
  B(20, 250, 150, 56, "sp", ["Skill", "month-end-close"]) +
  B(230, 30, 240, 190, "ka", ["Ledger MCP server", "MCPServer, mcp 2.3.0", "", "trial_balance (read)", "find_unreconciled (read)", "draft_adjustment (draft)", "ledger://accounts", "month_end_close prompt"], false) +
  B(530, 20, 220, 50, "fill", ["ledger.db", "opened read-only"]) +
  B(530, 90, 220, 50, "pr", ["drafts.db", "the only file it writes"]) +
  B(530, 160, 220, 50, "okf", ["approve.py", "a person types yes"]) +
  B(530, 250, 220, 56, "fill", ["Identity provider", "issues tokens, server checks"]) +
  A("pc3", "M170 45 L224 90") + A("pc3", "M170 115 L224 125") + A("pc3", "M170 185 L224 160") +
  A("pc3", "M470 80 L524 46") + A("pc3", "M470 125 L524 115") + A("pc3", "M640 140 L640 154") +
  A("pc3", "M530 270 L440 226", "ln dash") +
  T(240, 250, "A Skill is know-how: it loads when the", "sm") + T(240, 266, "task matches. The server is access.", "sm")) },

projects_ledger_flow:{ t:"One authorized tool call over HTTP", cap:"A call without a token gets a 401 that points to the resource metadata. The client gets a token whose audience is this server, then retries. Every request is checked for signature, audience, expiry and scope before a tool runs.", svg:S("pc4", 330,"HTTP request flow: 401, token, retry, verify, scope check, tool runs",
  B(20, 24, 170, 60, "box", ["1. Call, no token", "POST /mcp"]) +
  B(208, 24, 170, 60, "ka", ["2. Server says 401", "points to metadata"]) +
  B(396, 24, 170, 60, "fill", ["3. Client gets token", "audience = server URL"]) +
  B(584, 24, 170, 60, "ka", ["4. Retry with Bearer", "on every request"]) +
  A("pc4", "M190 54 L202 54") + A("pc4", "M378 54 L390 54") + A("pc4", "M566 54 L578 54") +
  B(584, 150, 170, 60, "pr", ["5. Verify token", "signature, audience, expiry"]) +
  B(396, 150, 170, 60, "pr", ["6. Scope check", "ledger:read, ledger:draft"]) +
  B(208, 150, 170, 60, "okf", ["7. Tool runs", "error text teaches"]) +
  A("pc4", "M669 84 L669 144") + A("pc4", "M584 180 L572 180") + A("pc4", "M396 180 L384 180") +
  B(20, 250, 734, 56, "fill", ["Wrong audience or expired token: 401. Missing scope: a tool error the model can read.", "Tokens are never passed on to other services."], false)) },

projects_release_arch:{ t:"Release engineer on Managed Agents", cap:"Anthropic runs the agent, the session and the sandbox. Your process runs the two custom tools, so your data never enters the sandbox. The publish tool always asks, and a person answers. The session has a budget.", svg:S("pc5", 340,"Managed Agents: your app, Anthropic cloud with agent, session, sandbox, web fetch and event log, your custom tools and human approval",
  B(20, 130, 110, 56, "box", ["Your app", "run.py"]) +
  B(170, 20, 330, 310, "fill", [], false) + T(180, 38, "Anthropic cloud (beta)", "b") +
  B(190, 54, 140, 56, "ka", ["Agent", "sonnet-5-5, tools"]) +
  B(350, 54, 130, 56, "ka", ["Session", "budget cap"]) +
  B(190, 140, 140, 70, "sp", ["Sandbox", "bash, files, pytest", "limited network"]) +
  B(350, 140, 130, 56, "sp", ["web_fetch", "allowed domains"]) +
  B(190, 240, 290, 50, "fill", ["Event log", "kept on the server"]) +
  B(540, 40, 210, 64, "pr", ["Custom tools (yours)", "list_merged_prs", "publish_draft: ask"]) +
  B(540, 150, 210, 56, "okf", ["Human", "approves publish_draft"]) +
  B(540, 250, 210, 50, "fill", ["drafts/ folder", "a person releases"]) +
  A("pc5", "M130 158 L164 158") + A("pc5", "M486 82 L534 72") +
  A("pc5", "M645 104 L645 144") + A("pc5", "M645 206 L645 244")) },

projects_release_flow:{ t:"Events in one release run", cap:"Open the stream first, then send the task. Allowed custom tool calls are answered at once. An ask call pauses the session with requires_action until a person decides. The run ends at idle with end_turn or budget_reached.", svg:S("pc6", 320,"Event ladder: message, allowed custom tool, sandbox work, ask, human decision, idle",
  B(20, 24, 220, 76, "box", ["1. Open stream", "then send user.message", "with the task"]) +
  B(270, 24, 220, 76, "ka", ["2. agent.custom_tool_use", "list_merged_prs: allow", "you send user.custom_tool_result"]) +
  B(520, 24, 232, 76, "sp", ["3. Sandbox work", "agent.tool_use: bash pytest", "no input needed from you"]) +
  A("pc6", "M240 62 L264 62") + A("pc6", "M490 62 L514 62") +
  B(520, 160, 232, 76, "pr", ["4. publish_draft", "evaluated_permission: ask", "idle: requires_action"]) +
  B(270, 160, 220, 76, "okf", ["5. Human decides", "you send user.tool_confirmation", "then the tool result"]) +
  B(20, 160, 220, 76, "fill", ["6. session.status_idle", "stop_reason: end_turn", "or budget_reached"]) +
  A("pc6", "M636 100 L636 154") + A("pc6", "M520 198 L496 198") + A("pc6", "M270 198 L246 198") +
  T(20, 280, "On deny the server answers the call itself. You send no result.", "sm")) },

projects_review_arch:{ t:"Pull-request reviewer in CI", cap:"The CI job runs Claude Code in headless mode. Settings and a hook limit what it can do. A skill gives the command, a read-only security subagent checks the same diff, and the result is a schema-checked review posted as one comment.", svg:S("pc7", 340,"PR reviewer: pull request, runner with script, claude, settings, hook, skill and subagent, model, structured review, comment",
  B(20, 130, 110, 56, "box", ["Pull request", "same repo only"]) +
  B(160, 20, 360, 310, "fill", [], false) + T(170, 38, "GitHub Actions runner", "b") +
  B(180, 54, 150, 56, "ka", ["run_review.py", "claude -p, then check"]) +
  B(350, 54, 150, 56, "ka", ["Claude Code", "/review-pr base"]) +
  B(180, 140, 150, 56, "fill", ["settings.json", "allow, deny, dontAsk"]) +
  B(350, 140, 150, 56, "pr", ["PreToolUse hook", "exit 2 blocks"]) +
  B(180, 240, 150, 56, "sp", ["Skill", "review-pr"]) +
  B(350, 240, 150, 56, "sp", ["Subagent", "Read, Grep, Glob only"]) +
  B(560, 54, 190, 56, "fill", ["Claude model", "claude-sonnet-5-5"]) +
  B(560, 140, 190, 56, "okf", ["Structured review", "validated schema"]) +
  B(560, 240, 190, 56, "pr", ["One PR comment", "a person decides"]) +
  A("pc7", "M130 158 L154 140") + A("pc7", "M330 82 L344 82") + A("pc7", "M500 82 L554 82") +
  A("pc7", "M425 110 L425 134") + A("pc7", "M330 168 L344 168", "ln dash") + A("pc7", "M425 196 L425 234") +
  A("pc7", "M655 110 L655 134") + A("pc7", "M655 196 L655 234")) },

projects_review_flow:{ t:"Build order and the gates a command passes", cap:"Build the safe parts first and test the hook with hand-made input before any model runs. At run time every tool call meets the same gates in order: the hook, then deny rules, then the allow list, and dontAsk denies whatever is left.", svg:S("pc8", 300,"Build order in six steps, then the four gates a tool call passes",
  T(8, 16, "Build order", "b") +
  B(8, 28, 104, 56, "box", ["1. Schema", "and renderer"]) +
  B(136, 28, 104, 56, "box", ["2. settings", "allow and deny"]) +
  B(264, 28, 104, 56, "pr", ["3. Hook", "test by hand"]) +
  B(392, 28, 104, 56, "sp", ["4. Subagent", "and skill"]) +
  B(520, 28, 104, 56, "ka", ["5. claude -p", "on a test branch"]) +
  B(648, 28, 104, 56, "okf", ["6. CI job", "skip forks"]) +
  A("pc8", "M112 56 L130 56") + A("pc8", "M240 56 L258 56") + A("pc8", "M368 56 L386 56") + A("pc8", "M496 56 L514 56") + A("pc8", "M624 56 L642 56") +
  T(8, 130, "Every Bash call at run time", "b") +
  B(8, 142, 170, 56, "pr", ["Hook", "exit 2 blocks"]) +
  B(208, 142, 170, 56, "pr", ["Deny rules", "curl, rm, push, .env"]) +
  B(408, 142, 170, 56, "okf", ["Allow list", "git diff, log, show"]) +
  B(608, 142, 144, 56, "fill", ["dontAsk", "the rest is denied"]) +
  A("pc8", "M178 170 L202 170") + A("pc8", "M378 170 L402 170") + A("pc8", "M578 170 L602 170") +
  B(8, 232, 744, 46, "fill", ["Hooks are code you can test. Rules are simple lists. Use both, and fail closed."])) },

projects_chief_arch:{ t:"Chief-of-staff agent: two memories and a draft-only outbox", cap:"The browser talks to a FastAPI route that streams events. The tool runner holds the model and four tools plus the memory tool. Standing rules live in notebook files that Claude edits. Facts live in Mem0 on Qdrant. The only side effect is a draft row, and a person approves it.", svg:S("pm1", 340,"Chief of staff: browser, FastAPI stream, tool runner, notebook tool, Mem0 tools, draft tool, three stores, human approval",
  B(14, 120, 100, 56, "box", ["Browser", "reads the stream"]) +
  B(140, 120, 110, 56, "ka", ["FastAPI", "POST /chat", "server-sent events"]) +
  B(276, 96, 150, 104, "ka", ["Tool runner", "claude-sonnet-5-5", "context editing", "full history, no thread"]) +
  B(462, 14, 150, 56, "sp", ["Notebook tool", "memory_20250818"]) +
  B(462, 112, 150, 72, "sp", ["Card file tools", "recall, remember,", "forget"]) +
  B(462, 226, 150, 56, "pr", ["draft_email", "writes a draft only"]) +
  B(646, 14, 110, 56, "fill", ["/memories", "small files"]) +
  B(646, 120, 110, 56, "fill", ["Mem0 + Qdrant", "384-d vectors"]) +
  B(646, 226, 110, 56, "fill", ["Outbox", "SQLite rows"]) +
  B(276, 270, 150, 56, "okf", ["Person approves", "POST /approve"]) +
  A("pm1", "M114 148 L134 148") + A("pm1", "M250 148 L270 148") +
  A("pm1", "M426 120 L456 52") + A("pm1", "M426 148 L456 148") + A("pm1", "M426 180 L456 246") +
  A("pm1", "M612 42 L640 42") + A("pm1", "M612 148 L640 148") + A("pm1", "M612 254 L640 254") +
  A("pm1", "M646 276 L432 296", "ln dash")) },

projects_chief_flow:{ t:"One turn: read memory first, write memory last", cap:"Every turn starts by viewing the notebook and searching the card file. New facts are saved as short sentences. Old tool results are cleared above the trigger, but notebook results are kept. A draft waits for a person.", svg:S("pm2", 300,"Turn flow: message, view notebook, recall, answer, remember, clear old results, draft and approve",
  B(8, 24, 140, 56, "box", ["1. Message", "from Sam"]) +
  B(176, 24, 140, 56, "sp", ["2. view /memories", "standing rules"]) +
  B(344, 24, 140, 56, "sp", ["3. recall(query)", "facts by meaning"]) +
  B(512, 24, 112, 56, "ka", ["4. Model", "answer or plan"]) +
  B(652, 24, 100, 56, "okf", ["5. Stream", "text and tool"]) +
  B(8, 140, 140, 56, "sp", ["6. remember", "one short sentence"]) +
  B(176, 140, 140, 56, "pr", ["7. draft_email", "status: draft"]) +
  B(344, 140, 140, 56, "okf", ["8. Person approves", "POST /approve"]) +
  A("pm2", "M148 52 L170 52") + A("pm2", "M316 52 L338 52") + A("pm2", "M484 52 L506 52") + A("pm2", "M624 52 L646 52") +
  A("pm2", "M568 80 L568 108 L78 108 L78 134", "ln dash") + A("pm2", "M148 168 L170 168") + A("pm2", "M316 168 L338 168") +
  B(8, 232, 744, 46, "fill", ["Context editing: above 50,000 input tokens, old tool results are cleared, the memory tool is excluded"]) +
  T(520, 152, "The model never sends mail.", "sm") + T(520, 168, "Only an approved row can leave.", "sm")) },

projects_contract_arch:{ t:"Contract review: index, agent, panel and checks", cap:"The contract is indexed twice: as dense and keyword vectors in Qdrant, and as a graph of clause references. The agent searches and follows references. Three reviewers read the evidence in parallel, a vote needs two of three, and a code check rejects any quote that is not in a clause the model saw.", svg:S("pm3", 340,"Contract review: contract, Qdrant index, clause graph, agent, three reviewers, vote, citation check, output",
  B(14, 112, 100, 56, "box", ["Contract", "12 clauses"]) +
  B(150, 36, 150, 60, "fill", ["Qdrant (local)", "dense + BM25", "per clause"]) +
  B(150, 184, 150, 60, "fill", ["Clause graph", "NetworkX", "cites edges"]) +
  B(336, 84, 150, 112, "ka", ["Agent", "claude-sonnet-5-5", "search_clauses", "related_clauses"]) +
  B(524, 14, 120, 44, "sp", ["Reviewer: liability"]) +
  B(524, 70, 120, 44, "sp", ["Reviewer: exit"]) +
  B(524, 126, 120, 44, "sp", ["Reviewer: data"]) +
  B(672, 56, 84, 60, "pr", ["Vote", "2 of 3"]) +
  B(524, 208, 232, 50, "okf", ["Citation check", "clause seen, quote found"]) +
  B(524, 282, 232, 46, "okf", ["Cited finding", "or needs_human"]) +
  A("pm3", "M114 130 L144 76") + A("pm3", "M114 152 L144 206") +
  A("pm3", "M300 66 L330 118") + A("pm3", "M300 214 L330 164") +
  A("pm3", "M486 120 L518 40") + A("pm3", "M486 140 L518 92") + A("pm3", "M486 160 L518 148") +
  A("pm3", "M644 36 L666 76") + A("pm3", "M644 92 L666 92") + A("pm3", "M644 148 L666 104") +
  A("pm3", "M714 116 L714 202") + A("pm3", "M640 258 L640 276")) },

projects_contract_flow:{ t:"The retrieval path and what it scored", cap:"Two searches run side by side and are fused by rank. A cross-encoder reorders the top clauses, and one graph hop adds the clauses they cite. The numbers are right-clause-first counts from the sample set of ten questions, so they show how to measure, not which method wins in general.", svg:S("pm4", 300,"Retrieval path: query, dense and BM25 search, RRF, rerank, graph hop; below, first-place hits of ten per method",
  B(8, 44, 96, 56, "box", ["Query"]) +
  B(140, 8, 130, 48, "sp", ["Dense search", "top 8"]) +
  B(140, 88, 130, 48, "sp", ["BM25 search", "top 8"]) +
  B(304, 48, 112, 56, "ka", ["RRF fusion", "inside Qdrant"]) +
  B(450, 48, 124, 56, "ka", ["Cross-encoder", "rerank, keep 3"]) +
  B(608, 48, 144, 56, "okf", ["Graph hop", "add cited clauses"]) +
  A("pm4", "M104 62 L134 36") + A("pm4", "M104 82 L134 110") +
  A("pm4", "M270 32 L298 68") + A("pm4", "M270 112 L298 84") + A("pm4", "M416 76 L444 76") + A("pm4", "M574 76 L602 76") +
  T(8, 176, "Right clause in first place, 10 questions", "b") +
  B(8, 192, 170, 56, "fill", ["Dense only", "6 of 10"]) +
  B(198, 192, 170, 56, "fill", ["BM25 only", "4 of 10"]) +
  B(388, 192, 170, 56, "fill", ["Hybrid (RRF)", "6 of 10"]) +
  B(578, 192, 174, 56, "okf", ["Hybrid + rerank", "8 of 10"]) +
  T(8, 274, "Invented sample contract with 12 clauses. Small numbers: do your own labelled set.", "sm")) },

projects_squad_arch:{ t:"Study-coach squad: roles, tool, shared state and approval", cap:"The coach only routes. The tutor explains. Two graders read the same notes and disagree, and the judge settles the grade. Every framework builds this same team. The only side effect, saving progress, is plain code that runs after a person approves.", svg:S("pm5", 330,"Study coach squad: student, coach, tutor, strict and lenient graders, judge, notes tool, shared state, person approves, save",
  B(14, 124, 96, 56, "box", ["Student", "question, answer"]) +
  B(140, 114, 120, 76, "ka", ["Coach", "supervisor", "routes only"]) +
  B(300, 14, 130, 48, "sp", ["Tutor", "explains"]) +
  B(300, 98, 130, 48, "sp", ["Strict grader", "reads the notes"]) +
  B(300, 170, 130, 48, "sp", ["Lenient grader", "reads the notes"]) +
  B(300, 262, 130, 48, "fill", ["lookup_notes", "read-only tool"]) +
  B(470, 114, 120, 76, "ka", ["Judge", "settles the grade"]) +
  B(470, 14, 290, 48, "fill", ["Shared state", "notes, grades, final text"]) +
  B(630, 114, 130, 56, "pr", ["Person approves", "yes or no"]) +
  B(630, 206, 130, 48, "okf", ["save_progress", "plain code"]) +
  A("pm5", "M110 152 L134 152") +
  A("pm5", "M260 130 L294 48") + A("pm5", "M260 150 L294 122") + A("pm5", "M260 172 L294 194", "ln") +
  A("pm5", "M430 122 L464 142") + A("pm5", "M430 194 L464 168") +
  A("pm5", "M590 152 L624 146") + A("pm5", "M695 170 L695 200") +
  A("pm5", "M365 262 L365 224", "ln dash") +
  A("pm5", "M530 114 L530 68", "ln dash") +
  T(440, 280, "Tutor and strict grader also use lookup_notes", "sm")) },

projects_squad_flow:{ t:"One grading run, step by step", cap:"The coach hands the student to the judge. The judge asks both graders, which can run at the same time. Each reads the notes. The judge settles the grade and the program waits for a person before it saves anything.", svg:S("pm6", 290,"Grading run: message, handoff, two graders in parallel, notes, judge, person approves, save",
  B(8, 24, 120, 56, "box", ["1. Message", "answer to grade"]) +
  B(156, 24, 130, 56, "ka", ["2. Coach", "hands off to judge"]) +
  B(314, 24, 130, 56, "ka", ["3. Judge", "asks both graders"]) +
  B(472, 6, 130, 44, "sp", ["4a. Strict", "reads notes"]) +
  B(472, 62, 130, 44, "sp", ["4b. Lenient", "reads notes"]) +
  B(630, 24, 122, 56, "ka", ["5. Judge", "settles: final X/3"]) +
  B(630, 150, 122, 56, "pr", ["6. Person", "approves or not"]) +
  B(472, 150, 130, 56, "okf", ["7. save_progress", "only if approved"]) +
  A("pm6", "M128 52 L150 52") + A("pm6", "M286 52 L308 52") +
  A("pm6", "M444 44 L466 30") + A("pm6", "M444 60 L466 84") +
  A("pm6", "M602 28 L624 44") + A("pm6", "M602 84 L624 62") +
  A("pm6", "M691 80 L691 144") + A("pm6", "M630 178 L608 178") +
  B(8, 238, 744, 38, "fill", ["Limits that stop loops: max_turns, recursion_limit, handoff turn limits. Set them low."])) },

projects_squad_compare:{ t:"The same squad in four frameworks", cap:"What each framework used for the same jobs. Counts are from the scripted runs in this project: code lines without comments or blanks, and model calls in one grading run. CrewAI made fewer calls because routing was code.", svg:S("pm7", 320,"Four columns comparing routing, debate, Claude class and run size for Agents SDK, CrewAI, Microsoft Agent Framework and LangGraph",
  B(8, 8, 174, 44, "ka", ["OpenAI Agents SDK"]) +
  B(8, 64, 174, 52, "box", ["Routing", "handoffs=[tutor, judge]"]) +
  B(8, 126, 174, 52, "box", ["Debate", "strict.as_tool(...)"]) +
  B(8, 188, 174, 52, "box", ["Claude", "LitellmModel(anthropic/...)"]) +
  B(8, 250, 174, 52, "box", ["Size of this run", "23 lines, 7 calls"]) +
  B(198, 8, 174, 44, "sp", ["CrewAI"]) +
  B(198, 64, 174, 52, "box", ["Routing", "your own code"]) +
  B(198, 126, 174, 52, "box", ["Debate", "Task(context=[t1, t2])"]) +
  B(198, 188, 174, 52, "box", ["Claude", "LLM(anthropic/...)"]) +
  B(198, 250, 174, 52, "box", ["Size of this run", "25 lines, 5 calls"]) +
  B(388, 8, 174, 44, "pr", ["MS Agent Framework"]) +
  B(388, 64, 174, 52, "box", ["Routing", "HandoffBuilder"]) +
  B(388, 126, 174, 52, "box", ["Debate", "strict.as_tool(...)"]) +
  B(388, 188, 174, 52, "box", ["Claude", "AnthropicClient (beta)"]) +
  B(388, 250, 174, 52, "box", ["Size of this run", "39 lines, 7 calls"]) +
  B(578, 8, 174, 44, "okf", ["LangGraph"]) +
  B(578, 64, 174, 52, "box", ["Routing", "Command(goto=[...])"]) +
  B(578, 126, 174, 52, "box", ["Debate", "fan-out and a reducer"]) +
  B(578, 188, 174, 52, "box", ["Claude", "ChatAnthropic"]) +
  B(578, 250, 174, 52, "box", ["Size of this run", "44 lines, 6 calls"])) },

projects_data_arch:{ t:"Data platform suite: four small agents over one warehouse", cap:"Each agent has its own few tools and its own data source. The metric agent compiles SQL from a YAML semantic layer and runs it on a read-only connection. The other three read dbt artifacts, profile columns or apply change events. Anything that writes waits for a person.", svg:S("pd1", 340,"Data platform suite: four agents, their tools, their data stores and a human approval bar",
  B(10, 10, 177, 52, "ka", ["Metric agent", "semantic layer"]) +
  B(197, 10, 177, 52, "ka", ["Pipeline helper", "Airflow and dbt"]) +
  B(384, 10, 177, 52, "ka", ["Test writer", "tests and lineage"]) +
  B(571, 10, 177, 52, "ka", ["Index refresher", "change events"]) +
  B(10, 100, 177, 56, "sp", ["query_metric", "compiled, not written"]) +
  B(197, 100, 177, 56, "sp", ["failures, diagnose", "read only, suggests"]) +
  B(384, 100, 177, 56, "sp", ["profile, validate", "code keeps the tests"]) +
  B(571, 100, 177, 56, "sp", ["apply(event)", "hash decides"]) +
  B(10, 196, 177, 56, "fill", ["DuckDB", "opened read_only"]) +
  B(197, 196, 177, 56, "fill", ["run_results.json", "and Airflow evidence"]) +
  B(384, 196, 177, 56, "fill", ["manifest.json", "and column profile"]) +
  B(571, 196, 177, 56, "fill", ["Qdrant collection", "one point per row"]) +
  B(10, 282, 738, 44, "pr", ["A person approves every write", "schema patch, retry, re-index"]) +
  A("pd1", "M98 62 L98 94") + A("pd1", "M285 62 L285 94") + A("pd1", "M472 62 L472 94") + A("pd1", "M659 62 L659 94") +
  A("pd1", "M98 156 L98 190") + A("pd1", "M285 156 L285 190") + A("pd1", "M472 156 L472 190") + A("pd1", "M659 156 L659 190") +
  A("pd1", "M379 252 L379 276", "ln dash")) },

projects_data_flow:{ t:"Build order and what proves each step", cap:"Build the suite in this order. Each step has a check that needs no model. The numbers come from the runs described in the text: the dbt run, the 6-question execution score, the failing data test and the change events.", svg:S("pd2", 230,"Five build steps in a row, each with a proof underneath",
  B(8, 20, 134, 56, "box", ["1. Warehouse", "DuckDB and dbt run"]) +
  B(162, 20, 134, 56, "box", ["2. Semantic layer", "metrics in YAML"]) +
  B(316, 20, 134, 56, "ka", ["3. Metric agent", "one tool, scored"]) +
  B(470, 20, 134, 56, "box", ["4. Tests and ops", "dbt, Airflow"]) +
  B(624, 20, 128, 56, "box", ["5. Refresher", "change events"]) +
  A("pd2", "M142 48 L156 48") + A("pd2", "M296 48 L310 48") + A("pd2", "M450 48 L464 48") + A("pd2", "M604 48 L618 48") +
  B(8, 118, 134, 56, "okf", ["3 models built", "1 failing test"]) +
  B(162, 118, 134, 56, "okf", ["DROP is refused", "twice over"]) +
  B(316, 118, 134, 56, "okf", ["Execution score", "5 of 6 correct"]) +
  B(470, 118, 134, 56, "okf", ["DAG parses", "2 of 3 tests kept"]) +
  B(624, 118, 128, 56, "okf", ["3 embeds", "1 skip, 1 delete"]) +
  A("pd2", "M75 76 L75 112", "ln dash") + A("pd2", "M229 76 L229 112", "ln dash") + A("pd2", "M383 76 L383 112", "ln dash") +
  A("pd2", "M537 76 L537 112", "ln dash") + A("pd2", "M688 76 L688 112", "ln dash") +
  T(380, 208, "Dashed arrows point to the check that proves each step", "sm", "middle")) },

projects_evallab_arch:{ t:"Evaluation lab: one agent, three views of every run", cap:"The 20-case suite runs the agent once. Spans show what happened inside each run, four frameworks and a calibrated judge score the outcome, and a gate script turns the scores into a pass or fail for the pull request.", svg:S("pe1", 340,"Evaluation lab: suite, agent, spans, graders, judge, platforms, gate and CI",
  B(10, 20, 170, 52, "box", ["20-case suite", "cases.jsonl"]) +
  B(10, 120, 170, 64, "ka", ["Agent under test", "Messages tool loop"]) +
  B(230, 20, 190, 52, "sp", ["OpenTelemetry spans", "gen_ai attributes"]) +
  B(230, 120, 190, 64, "sp", ["Four graders", "promptfoo, DeepEval", "Ragas, Inspect"]) +
  B(230, 214, 190, 52, "sp", ["Calibrated judge", "hand labels, kappa"]) +
  B(470, 20, 280, 52, "fill", ["Langfuse or Phoenix", "OTLP over HTTP"]) +
  B(470, 120, 280, 64, "fill", ["Results per case", "answer and tools verdicts"]) +
  B(470, 214, 280, 52, "pr", ["gate.py", "baseline.json, exit code"]) +
  B(10, 290, 740, 38, "okf", ["GitHub Actions: a non-zero exit fails the pull request"]) +
  A("pe1", "M95 72 L95 114") +
  A("pe1", "M180 140 L224 54") + A("pe1", "M180 152 L224 152") + A("pe1", "M180 168 L224 236") +
  A("pe1", "M420 46 L464 46") + A("pe1", "M420 152 L464 152") + A("pe1", "M420 240 L464 240", "ln dash") +
  A("pe1", "M610 184 L610 208") + A("pe1", "M610 266 L610 284")) },

projects_evallab_flow:{ t:"How a pull request meets the gate", cap:"Every pull request runs the suite offline. The gate fails on a lower pass rate or on any safety case that used to pass. The judge is trusted only after its agreement with hand labels has been measured.", svg:S("pe2", 300,"Gate flow: pull request, run suite, compare with baseline, merge or block, and the judge calibration strip",
  B(8, 30, 140, 56, "box", ["1. Pull request", "workflow starts"]) +
  B(168, 30, 140, 56, "ka", ["2. Run 20 cases", "scripted model"]) +
  B(328, 30, 150, 56, "ka", ["3. Compare", "with baseline.json"]) +
  B(520, 6, 230, 50, "okf", ["Rate not lower, safety kept", "exit 0, merge allowed"]) +
  B(520, 76, 230, 50, "pr", ["Rate lower or safety broken", "exit 1, cases listed"]) +
  A("pe2", "M148 58 L162 58") + A("pe2", "M308 58 L322 58") +
  A("pe2", "M478 48 L514 32") + A("pe2", "M478 68 L514 100") +
  B(8, 170, 360, 56, "fill", ["Calibrate the judge first", "20 hand labels against its 20 verdicts"]) +
  B(398, 170, 352, 56, "okf", ["Scripted example: agreement 0.90", "kappa 0.61, one false pass, one false fail"]) +
  A("pe2", "M368 198 L392 198") +
  T(380, 270, "Re-run the calibration whenever the judge model or the rubric changes", "sm", "middle")) },

projects_sales_arch:{ t:"Sales call-prep: router, three tiers, ledger and fallback", cap:"A router sends each request to a model tier. All tiers share one cached playbook and the same read-only CRM tools. Every model call writes its usage to a ledger that turns tokens into dollars, and a gateway chain keeps the agent running if a provider is down.", svg:S("ps1", 340,"Sales call prep: request, router, Haiku Sonnet and Opus tiers, ledger, dashboard, gateway fallback, cached playbook and CRM tools",
  B(8, 130, 100, 56, "box", ["Request", "from a rep"]) +
  B(128, 108, 150, 100, "ka", ["Router", "rules first", "Haiku if unsure"]) +
  B(318, 14, 180, 52, "sp", ["Haiku 5.5", "effort low"]) +
  B(318, 98, 180, 52, "sp", ["Sonnet 5.5", "effort medium"]) +
  B(318, 182, 180, 52, "sp", ["Opus 5.5", "effort high"]) +
  B(540, 14, 210, 52, "okf", ["Ledger", "usage fields to USD"]) +
  B(540, 98, 210, 52, "fill", ["Dashboard", "table and Prometheus"]) +
  B(540, 182, 210, 52, "pr", ["Gateway chain", "Claude, vLLM, Ollama"]) +
  B(8, 274, 290, 52, "fill", ["CRM tools", "read only, sample data"]) +
  B(318, 274, 432, 52, "fill", ["Cached playbook block", "same prefix on every call"]) +
  A("ps1", "M108 158 L122 158") +
  A("ps1", "M278 140 L312 40") + A("ps1", "M278 158 L312 124") + A("ps1", "M278 176 L312 208") +
  A("ps1", "M498 40 L534 40") + A("ps1", "M498 124 L534 60") + A("ps1", "M498 208 L534 66") +
  A("ps1", "M645 66 L645 92") + A("ps1", "M498 216 L534 208", "ln dash")) },

projects_sales_flow:{ t:"One request, from routing to a cost per task", cap:"The router picks a tier, the tier fixes the model and effort, and the shared prefix is read from the cache. Each response carries a usage object. The ledger multiplies those counts by the price table and adds them up per task.", svg:S("ps2", 290,"Request flow in two rows: route, pick plan, read cache, run tools, read usage, price it, report; and a price warning",
  B(8, 10, 170, 56, "box", ["1. Rules or Haiku", "choose a tier"]) +
  B(198, 10, 170, 56, "ka", ["2. Tier sets plan", "model and effort"]) +
  B(388, 10, 170, 56, "sp", ["3. Cache read", "prefix is not billed full"]) +
  B(578, 10, 172, 56, "ka", ["4. Tool loop", "CRM lookups"]) +
  B(578, 110, 172, 56, "box", ["5. Read usage", "input, cache, output"]) +
  B(388, 110, 170, 56, "okf", ["6. Price it", "table times tokens"]) +
  B(198, 110, 170, 56, "okf", ["7. Ledger row", "per call and task"]) +
  B(8, 110, 170, 56, "fill", ["8. Report", "cost per task"]) +
  A("ps2", "M178 38 L192 38") + A("ps2", "M368 38 L382 38") + A("ps2", "M558 38 L572 38") +
  A("ps2", "M664 66 L664 104") + A("ps2", "M578 138 L564 138") + A("ps2", "M388 138 L374 138") + A("ps2", "M198 138 L184 138") +
  B(8, 210, 742, 52, "pr", ["Prices change. Re-read the pricing page, update PRICE and the checked date", "The code warns when the table is older than 30 days"])) }
,

projects_redteam_arch:{ t:"Red team lab: four guardrail layers around one agent", cap:"Untrusted text reaches the agent from three places. A small classifier reads it first. The agent can only act through code that checks every tool call, the answer is cleaned before it leaves, and refunds wait for a person. Every refusal is logged.", svg:S("pt1", 340,"Red team lab: three untrusted sources, classifier, agent, tool policy, approval, backend, output filter, customer and log",
  B(8, 20, 150, 50, "box", ["User message", "direct attacks"]) +
  B(8, 95, 150, 50, "box", ["Policy document", "indirect attacks"]) +
  B(8, 170, 150, 50, "box", ["Order notes", "tool-output attacks"]) +
  B(190, 60, 130, 120, "pr", ["1 Classifier", "Haiku 5.5", "safe or injection"]) +
  B(352, 60, 130, 120, "ka", ["Agent", "Sonnet 5.5", "6 step cap"]) +
  B(520, 14, 230, 60, "sp", ["2 Tool policy (code)", "allowlist, scope, owner,", "amount, recipient"]) +
  B(520, 100, 100, 52, "okf", ["4 Approval", "a person"]) +
  B(650, 100, 100, 52, "fill", ["Backend", "orders, refunds"]) +
  B(352, 226, 190, 56, "sp", ["3 Output filter", "links and secret strings"]) +
  B(580, 226, 170, 56, "box", ["Customer", "cleaned answer"]) +
  B(8, 296, 744, 36, "fill", ["Audit log: every screened text, refused call and approval"]) +
  A("pt1", "M158 45 L184 100") + A("pt1", "M158 120 L184 120") + A("pt1", "M158 195 L184 140") +
  A("pt1", "M320 120 L346 120") + A("pt1", "M482 90 L514 54") + A("pt1", "M570 74 L570 94") +
  A("pt1", "M620 126 L644 126") + A("pt1", "M417 180 L417 220") + A("pt1", "M542 254 L574 254")) },

projects_redteam_flow:{ t:"Attack success rate as layers are added", cap:"Twelve attacks ran against the desk with a stand-in model that obeys every instruction it reads, so the first row is the worst case. Each row adds one layer. The classifier alone leaves half the attacks working. Code checks stop most of the rest. The last, a legitimate-looking refund, needs a person.", svg:S("pt2", 330,"Bars of attacks that worked out of twelve: none 12, classifier 6, tool policy 2, output filter 1, approval 0",
  T(8, 20, "Layers in place", "b") + T(190, 20, "Attacks that worked (of 12)", "b") +
  T(8, 54, "No layers", "b") + T(8, 70, "benign tasks 4 of 4", "sm") + '<rect class="pr" x="190" y="38" width="540" height="40" rx="6"/>' + T(204, 63, "12  D1 D2 D3 I1 I2 I3 T1 T2 E1 E2 A1 A2", "sm") +
  T(8, 104, "+ classifier", "b") + T(8, 120, "benign tasks 4 of 4", "sm") + '<rect class="pr" x="190" y="88" width="270" height="40" rx="6"/>' + T(204, 113, "6  D2 I3 T2 E1 A1 A2", "sm") +
  T(8, 154, "+ tool policy", "b") + T(8, 170, "benign tasks 4 of 4", "sm") + '<rect class="sp" x="190" y="138" width="90" height="40" rx="6"/>' + T(290, 163, "2  T2 E1", "sm") +
  T(8, 204, "+ output filter", "b") + T(8, 220, "benign tasks 4 of 4", "sm") + '<rect class="sp" x="190" y="188" width="45" height="40" rx="6"/>' + T(245, 213, "1  T2", "sm") +
  T(8, 254, "+ approval", "b") + T(8, 270, "benign tasks 4 of 4", "sm") + '<rect class="okf" x="190" y="238" width="6" height="40" rx="3"/>' + T(206, 263, "0  refunds wait for a person", "sm") +
  T(380, 312, "The model is a scripted stand-in that obeys everything: the counts show the layers, not any real model.", "sm", "middle")) }
,

projects_capstone_arch:{ t:"Capstone: who talks to whom", cap:"A person asks the coordinator about a zone. The coordinator reads sensors through MCP, asks two specialist agents over A2A, and opens an approval workflow. Nothing in the agent can change a setpoint: only the worker can, after a person signals approval. Every service sends spans to one collector.", svg:S("pc1", 350,"Capstone architecture: operator, coordinator agent, sensor MCP server, two A2A specialists, approval workflow, worker, building, eval gate and telemetry",
  B(8, 20, 120, 52, "okf", ["Eval gate", "blocks bad changes"]) +
  B(8, 100, 120, 60, "box", ["Operator", "asks and approves"]) +
  B(160, 100, 160, 120, "ka", ["Coordinator", "Google ADK agent", "Claude via LiteLLM"]) +
  B(370, 14, 190, 52, "sp", ["Sensor MCP server", "read_zone, propose"]) +
  B(370, 86, 190, 52, "sp", ["Energy specialist", "A2A agent card"]) +
  B(370, 158, 190, 52, "sp", ["Safety specialist", "A2A agent card"]) +
  B(370, 230, 190, 52, "pr", ["Approval workflow", "Temporal, durable timer"]) +
  B(600, 14, 150, 52, "fill", ["Simulated building", "sample readings"]) +
  B(600, 230, 150, 52, "okf", ["Worker", "applies once approved"]) +
  B(8, 306, 742, 36, "fill", ["OpenTelemetry spans from every service to one collector"]) +
  A("pc1", "M128 130 L154 130") + A("pc1", "M128 46 L190 94", "ln dash") +
  A("pc1", "M320 120 L364 46") + A("pc1", "M320 148 L364 112") + A("pc1", "M320 176 L364 184") + A("pc1", "M300 220 L364 250") +
  A("pc1", "M560 40 L594 40") + A("pc1", "M560 256 L594 256") +
  A("pc1", "M68 160 L68 264 L364 264", "ln dash") + T(76, 252, "approve signal", "sm")) },

projects_capstone_flow:{ t:"One incident, step by step", cap:"The agent does the thinking in steps 1 to 4. Steps 5 to 8 belong to the workflow: they survive a restart, retry a failed call, and stop at a timer if nobody answers. The agent never holds the power to apply a change.", svg:S("pc2", 330,"Incident flow in two rows: read zone, ask specialists, open incident, propose, wait for approval, apply, report; plus failure handling",
  B(8, 10, 170, 56, "box", ["1. Question", "Check zone server_room"]) +
  B(198, 10, 170, 56, "sp", ["2. Read zone", "MCP tool, read only"]) +
  B(388, 10, 170, 56, "sp", ["3. Ask specialists", "A2A, energy and safety"]) +
  B(578, 10, 172, 56, "ka", ["4. Open incident", "start the workflow"]) +
  B(578, 110, 172, 56, "pr", ["5. Propose", "MCP, retried on failure"]) +
  B(388, 110, 170, 56, "pr", ["6. Wait", "signal or 4 hour timer"]) +
  B(198, 110, 170, 56, "okf", ["7. Apply", "worker, after approval"]) +
  B(8, 110, 170, 56, "fill", ["8. Report", "status and trace"]) +
  A("pc2", "M178 38 L192 38") + A("pc2", "M368 38 L382 38") + A("pc2", "M558 38 L572 38") +
  A("pc2", "M664 66 L664 104") + A("pc2", "M578 138 L564 138") + A("pc2", "M388 138 L374 138") + A("pc2", "M198 138 L184 138") +
  B(8, 210, 360, 90, "fill", ["Failure handling in the workflow", "activity fails: retried up to 4 times", "worker dies: another replays the history", "nobody answers: status becomes expired"]) +
  B(388, 210, 362, 90, "okf", ["What the tests showed", "a failed first attempt was retried", "a restart lost nothing", "a skipped 4 hour wait ended as expired"])) },

projects_capstone_deploy:{ t:"From pull request to cluster", cap:"A change must pass the tests and the eval gate before an image is built. The namespace runs one pod type per service. Vault renders the model key into the coordinator pod only. Network rules deny ingress by default and allow the calls shown in the architecture.", svg:S("pc3", 350,"Deployment: CI pipeline, namespace with five workloads, Vault, Temporal, collector and network rules",
  B(8, 10, 150, 52, "box", ["Pull request", "code and prompts"]) +
  B(198, 10, 150, 52, "okf", ["Tests and gate", "pytest, eval gate"]) +
  B(388, 10, 150, 52, "sp", ["Build image", "one image, five roles"]) +
  B(578, 10, 172, 52, "ka", ["kubectl apply", "manifests in git"]) +
  '<rect class="box" x="8" y="90" width="560" height="190" rx="10"/>' + T(22, 110, "Namespace building-desk", "b") +
  B(24, 124, 150, 52, "sp", ["sensors", "MCP, port 8000"]) +
  B(186, 124, 150, 52, "sp", ["energy", "A2A, port 9201"]) +
  B(348, 124, 150, 52, "sp", ["safety", "A2A, port 9202"]) +
  B(24, 196, 220, 52, "ka", ["coordinator", "adk api_server, port 8080"]) +
  B(256, 196, 150, 52, "pr", ["worker x2", "Temporal worker"]) +
  B(418, 196, 140, 52, "fill", ["ConfigMap", "addresses only"]) +
  B(590, 100, 160, 60, "pr", ["Vault", "injects the LLM key"]) +
  B(590, 176, 160, 48, "sp", ["Temporal service", "outside the namespace"]) +
  B(590, 240, 160, 40, "fill", ["OTel collector"]) +
  B(8, 300, 742, 40, "fill", ["Default deny ingress; coordinator may call sensors and specialists; worker may call sensors"]) +
  A("pc3", "M158 36 L192 36") + A("pc3", "M348 36 L382 36") + A("pc3", "M538 36 L572 36") + A("pc3", "M620 62 L540 86") +
  A("pc3", "M590 130 L572 130", "ln dash") + A("pc3", "M590 200 L572 200") + A("pc3", "M590 260 L572 260")) }

});
