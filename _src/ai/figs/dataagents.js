/* dataagents: Agents for data engineering, original drawings */
Object.assign(FIGS, {

dataagents_t2sql:{ t:"A text-to-SQL pipeline with self-correction", cap:"Schema linking and example retrieval shrink what the model sees to the few tables and patterns that matter. The model writes SQL, a validator parses and plans it without running it, and any parse, plan or runtime error goes back to the model with a hint, a bounded number of times. Only validated SQL runs, read-only and with a time limit.", svg:S("da1", 270, "Question flows through schema linking, prompt building and the model to a validator; errors loop back to the model; valid SQL executes read-only and becomes an answer. A catalog feeds schema linking and an example store feeds the prompt.",
  B(20, 40, 120, 50, "box", ["Question", "plain English"]) +
  B(165, 40, 150, 50, "st", ["Schema linking", "tables, columns, values"]) +
  B(340, 40, 140, 50, "st", ["Build prompt", "DDL, examples, rules"]) +
  B(505, 40, 110, 50, "sp", ["Model", "writes SQL"]) +
  B(640, 40, 110, 50, "ka", ["Validate", "parse, EXPLAIN"]) +
  B(165, 170, 150, 50, "pr", ["Catalog", "comments, values"]) +
  B(340, 170, 130, 50, "pr", ["Example store", "verified Q and SQL"]) +
  B(500, 170, 120, 50, "okf", ["Answer", "numbers + SQL"]) +
  B(640, 170, 110, 50, "ka", ["Execute", "read-only, timeout"]) +
  A("da1", "M140 65 L159 65") + A("da1", "M315 65 L334 65") + A("da1", "M480 65 L499 65") + A("da1", "M615 65 L634 65") +
  A("da1", "M695 90 L695 164") + A("da1", "M640 195 L626 195") +
  A("da1", "M240 170 L240 96") + A("da1", "M405 170 L405 96") +
  A("da1", "M690 40 L690 24 L560 24 L560 34", "kac") +
  T(625, 16, "error + hint, at most 3 tries", "sm", "middle") +
  T(380, 255, "Before the model: narrow what it sees. After the model: check what it wrote.", "sm", "middle")) },

dataagents_analyst:{ t:"The data analyst agent and its evaluation harness", cap:"At run time the agent loop calls three tools: schema search over the catalog or semantic layer, guarded SQL against the warehouse, and a chart tool that returns a Vega-Lite spec. Offline, the same code path runs over a question set with gold SQL, and results are compared as row sets to give execution accuracy.", svg:S("da2", 320, "An analyst asks the agent loop, which calls search_schema, run_sql and make_chart tools; run_sql goes through a guard to the warehouse. Below, an evaluation harness runs the agent over a question set, compares results with gold SQL and reports execution accuracy.",
  B(20, 45, 110, 50, "box", ["Analyst", "asks a question"]) +
  B(170, 35, 200, 70, "sp", ["Agent loop", "model + tool calls", "step budget"]) +
  B(420, 20, 150, 40, "st", ["search_schema"], false) +
  B(420, 70, 150, 40, "st", ["run_sql"], false) +
  B(420, 120, 150, 40, "st", ["make_chart"], false) +
  B(600, 15, 150, 50, "pr", ["Catalog", "semantic layer"]) +
  B(600, 75, 150, 40, "ka", ["Guard: EXPLAIN"], false) +
  B(600, 130, 150, 50, "box", ["Warehouse", "Postgres, Trino, DuckDB"]) +
  A("da2", "M130 60 L164 60") + A("da2", "M170 85 L136 85") +
  A("da2", "M370 55 L414 42") + A("da2", "M370 70 L414 90") + A("da2", "M370 88 L414 136") +
  A("da2", "M570 40 L594 40") + A("da2", "M570 92 L594 94") + A("da2", "M675 115 L675 124") +
  B(20, 225, 150, 50, "pr", ["Question set", "with gold SQL"]) +
  B(210, 225, 130, 50, "sp", ["Run agent", "same code path"]) +
  B(380, 225, 150, 50, "ka", ["Compare results", "row sets, rounding"]) +
  B(570, 225, 170, 50, "okf", ["Report", "EX, retries, grounded"]) +
  A("da2", "M170 250 L204 250") + A("da2", "M340 250 L374 250") + A("da2", "M530 250 L564 250") +
  A("da2", "M275 225 L275 111", "ln dash") +
  T(380, 305, "offline evaluation: in CI on every prompt, model or schema change", "sm", "middle")) },

dataagents_triage:{ t:"Pipeline incident triage", cap:"The agent collects evidence through read-only tools, reduces each failure to a signature so one fault in five DAGs becomes one incident, and classifies it with the team's runbook rules. Only allowlisted, idempotent actions run automatically; everything else goes to a human or a ticket with the evidence attached.", svg:S("da3", 270, "Airflow logs, dbt run results, Spark event logs and Kafka lag flow into a collect step, then a signature step, then classification, which leads to auto retry, human approval or a ticket.",
  B(20, 30, 140, 40, "box", ["Airflow task logs"], false) +
  B(20, 80, 140, 40, "box", ["dbt run_results"], false) +
  B(20, 130, 140, 40, "box", ["Spark event logs"], false) +
  B(20, 180, 140, 40, "box", ["Kafka consumer lag"], false) +
  B(200, 95, 120, 56, "st", ["Collect", "read-only tools"]) +
  B(350, 95, 130, 56, "st", ["Signature", "group one fault"]) +
  B(510, 95, 110, 56, "sp", ["Classify", "runbook rules"]) +
  B(650, 30, 100, 50, "okf", ["Auto retry", "allowlisted"]) +
  B(650, 98, 100, 50, "ka", ["Approval", "human decides"]) +
  B(650, 170, 100, 50, "pr", ["Ticket", "owner team"]) +
  A("da3", "M160 50 L194 110") + A("da3", "M160 100 L194 118") + A("da3", "M160 150 L194 130") + A("da3", "M160 200 L194 142") +
  A("da3", "M320 123 L344 123") + A("da3", "M480 123 L504 123") +
  A("da3", "M620 108 L644 62") + A("da3", "M620 123 L644 123") + A("da3", "M620 138 L644 186") +
  T(380, 255, "The agent reads everything. It writes only through allowlisted, idempotent, dry-run-first actions.", "sm", "middle")) },

dataagents_cdc:{ t:"Keeping a vector store fresh with CDC", cap:"Debezium turns every committed change in PostgreSQL into a Kafka event keyed by document id. The embedding worker re-chunks the document, skips chunks whose content hash is unchanged, embeds the rest and upserts them into pgvector, keeping a version row per document as a tombstone. A model change is a batch backfill built beside the old embeddings and switched over after evaluation.", svg:S("da4", 300, "PostgreSQL WAL is read by Debezium into a Kafka topic, consumed by an embedding worker that calls an embedding server and upserts into pgvector. Below, a Spark backfill re-reads the source to build model v2 embeddings, and an alias switch makes them live.",
  T(380, 20, "change path: seconds after the commit", "sm", "middle") +
  B(20, 40, 120, 50, "box", ["PostgreSQL", "commits to WAL"]) +
  B(170, 40, 110, 50, "st", ["Debezium", "reads the WAL"]) +
  B(310, 40, 120, 50, "ka", ["Kafka topic", "keyed by doc id"]) +
  B(460, 30, 150, 70, "st", ["Embedding worker", "chunk, hash, skip", "embed changed only"]) +
  B(640, 40, 110, 50, "sp", ["pgvector", "chunks, versions"]) +
  B(460, 140, 150, 50, "pr", ["Embedding server", "vLLM, TEI, Ollama"]) +
  A("da4", "M140 65 L164 65") + A("da4", "M280 65 L304 65") + A("da4", "M430 65 L454 65") + A("da4", "M610 65 L634 65") +
  A("da4", "M520 100 L520 134") + A("da4", "M550 140 L550 106") +
  T(300, 208, "re-embed path: a batch backfill", "sm", "middle") +
  B(170, 220, 180, 50, "box", ["Spark backfill", "re-read source, model v2"]) +
  B(420, 220, 170, 50, "sp", ["Embeddings v2", "built beside v1"]) +
  B(640, 220, 110, 50, "okf", ["Switch alias", "after eval"]) +
  A("da4", "M80 90 L80 245 L164 245") + A("da4", "M350 245 L414 245") + A("da4", "M590 245 L634 245") +
  A("da4", "M695 220 L695 96", "ln dash")) },

dataagents_gov:{ t:"Governance layers on a data agent's request", cap:"The user's identity travels with the request; the agent has no rights of its own. A query guard checks tables and cost, the database enforces grants, row-level security and masking, and an output filter suppresses small groups and catches PII in untagged columns. Every layer writes to one audit log.", svg:S("da5", 250, "A request flows from the user through the agent, a query guard, the database with role and row-level security, and an output filter, then back to the user. Every layer writes to an audit log below.",
  T(380, 28, "answer, only what this user may see", "sm", "middle") +
  B(20, 90, 110, 56, "box", ["User", "OIDC identity"]) +
  B(160, 90, 100, 56, "sp", ["Agent", "no own rights"]) +
  B(290, 90, 130, 56, "ka", ["Query guard", "tables, cost"]) +
  B(450, 80, 150, 76, "st", ["Database", "role, RLS policies", "masking, grants"]) +
  B(630, 90, 120, 56, "okf", ["Output filter", "k-min, PII scan"]) +
  A("da5", "M130 118 L154 118") + A("da5", "M260 118 L284 118") + A("da5", "M420 118 L444 118") + A("da5", "M600 118 L624 118") +
  A("da5", "M690 90 L690 40 L75 40 L75 84", "acc") +
  B(160, 190, 590, 40, "pr", ["Audit log: user, agent, SQL, decision, rows"], false) +
  A("da5", "M210 146 L210 184", "ln dash") + A("da5", "M355 146 L355 184", "ln dash") +
  A("da5", "M525 156 L525 184", "ln dash") + A("da5", "M690 146 L690 184", "ln dash")) }

});
