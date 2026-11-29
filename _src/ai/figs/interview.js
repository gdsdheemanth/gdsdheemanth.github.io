/* interview: Agentic AI interview preparation, original drawings */
Object.assign(FIGS, {

interview_rounds:{ t:"A typical interview loop", cap:"Five conversations, each scored by a different interviewer against the same signals. A committee reads the written evidence from all of them together, so a clear strength in a few rounds and no serious red flags matter more than being perfect everywhere. A combined data role usually adds one pure data engineering coding round.", svg:S("iv1", 300, "Five rounds in a row: screen, technical screen, coding, system design and experience, each with what it assesses, all feeding a hiring committee that weighs six signals.",
  B(20, 40, 130, 70, "box", ["Screen", "motivation,", "2-min summary"]) +
  B(165, 40, 130, 70, "box", ["Tech screen", "loop, tools,", "RAG, evals"]) +
  B(310, 40, 130, 70, "sp", ["Coding", "agent loop,", "tests, changes"]) +
  B(455, 40, 140, 70, "ka", ["System design", "requirements,", "eval, security"]) +
  B(610, 40, 130, 70, "box", ["Experience", "STAR stories,", "ownership"]) +
  A("iv1", "M150 75 L159 75") + A("iv1", "M295 75 L304 75") + A("iv1", "M440 75 L449 75") + A("iv1", "M595 75 L604 75") +
  B(250, 180, 260, 60, "pr", ["Hiring committee", "reads written evidence"]) +
  A("iv1", "M85 110 L260 174", "ln dash") + A("iv1", "M230 110 L300 174", "ln dash") + A("iv1", "M375 110 L380 174", "ln dash") +
  A("iv1", "M525 110 L460 174", "ln dash") + A("iv1", "M675 110 L500 174", "ln dash") +
  T(380, 270, "Signals: fundamentals, building, judgment, evaluation,", "sm", "middle") +
  T(380, 288, "production thinking and communication", "sm", "middle")) },

interview_loop:{ t:"The coding-round agent loop", cap:"The loop you write in the coding round. The model sees the whole history and the tool specs; if it asks for tools, each call runs through run_tool, which turns every failure into an error result, and all of one turn's results go back as a single user message. Guards around the loop stop runaway runs and gate risky tools.", svg:S("iv2", 310, "Messages flow into a model call; a decision checks for tool_use; if no, the text is the answer; if yes, run_tool executes each call and the results are appended as one user turn back to the messages. A guards box above limits steps, tokens and repeats and holds approvals.",
  B(20, 20, 330, 54, "pr", ["Guards", "max_steps, token budget, repeats, approvals"]) +
  B(20, 115, 150, 76, "box", ["messages", "user, assistant,", "tool results"]) +
  B(210, 115, 160, 76, "ka", ["Model call", "system, messages,", "tool specs"]) +
  B(410, 120, 140, 66, "sp", ["tool_use?", "check stop_reason"]) +
  B(600, 24, 140, 60, "okf", ["Answer", "join text blocks"]) +
  B(600, 200, 140, 76, "st", ["run_tool", "each call; errors", "become results"]) +
  B(210, 225, 220, 56, "fill", ["Append results", "one user turn, same ids"]) +
  A("iv2", "M170 153 L204 153") + A("iv2", "M370 153 L404 153") +
  A("iv2", "M550 135 L594 70") + T(585, 110, "no", "sm", "middle") +
  A("iv2", "M550 172 L594 222") + T(585, 186, "yes", "sm", "middle") +
  A("iv2", "M600 253 L436 253") +
  A("iv2", "M210 253 L95 253 L95 197") +
  A("iv2", "M290 74 L290 109", "ln dash")) },

interview_analyst:{ t:"Data analyst agent on an on-prem stack", cap:"The agent service runs the loop and four tools. Model calls go through a LiteLLM gateway to vLLM replicas. Knowledge comes from a pgvector index built from the catalog and dbt docs. Every query runs on Trino as the signed-in user, so Ranger or OPA policies apply exactly as in BI tools. Traces, audit records and the evaluation set close the loop.", svg:S("iv3", 360, "A user signs in through Keycloak and talks to the agent service on Kubernetes. The agent calls a LiteLLM gateway in front of vLLM replicas, and three data tools: search_knowledge over a pgvector index fed by the catalog, query_metric through the semantic layer, and run_sql with checks. Both query tools run on Trino as the user. Langfuse, OpenTelemetry and an audit table record every run.",
  B(20, 145, 100, 60, "box", ["User", "chat or web"]) +
  B(170, 30, 170, 52, "fill", ["Keycloak (OIDC)", "user identity"]) +
  B(170, 120, 170, 110, "sp", ["Agent service", "loop + 4 tools,", "grounding check,", "K8s, checkpoints"]) +
  B(400, 30, 150, 56, "ka", ["LiteLLM gateway", "budgets, fallback"]) +
  B(590, 30, 150, 56, "ka", ["vLLM replicas", "open-weight model"]) +
  B(400, 115, 150, 56, "box", ["search_knowledge", "pgvector index"]) +
  B(590, 115, 150, 56, "fill", ["Catalog + docs", "OpenMetadata, dbt"]) +
  B(400, 195, 150, 56, "box", ["query_metric", "MetricFlow or Cube"]) +
  B(400, 275, 150, 56, "box", ["run_sql", "sqlglot, EXPLAIN"]) +
  B(590, 225, 150, 80, "pr", ["Trino as user", "Ranger or OPA,", "Iceberg, PostgreSQL"]) +
  B(20, 285, 320, 50, "okf", ["Langfuse, OTel, audit table", "eval set in CI, feedback"]) +
  A("iv3", "M120 175 L164 175") +
  A("iv3", "M255 82 L255 114") +
  A("iv3", "M340 140 L394 70") + A("iv3", "M550 58 L584 58") +
  A("iv3", "M340 160 L394 143") + A("iv3", "M340 190 L394 223") + A("iv3", "M340 215 L394 295") +
  A("iv3", "M590 143 L556 143") +
  A("iv3", "M550 223 L584 252") + A("iv3", "M550 303 L584 285") +
  A("iv3", "M255 230 L255 279", "ln dash")) },

interview_support:{ t:"Multi-agent operations system", cap:"Tickets and alerts land in Kafka, where deterministic code groups alerts into incidents by lineage. A Temporal workflow per case runs the router, which calls or hands off to specialists, each with its own tools and permissions. All agents write to one case record. Any action that changes data or access waits for on-call approval and then runs once with an idempotency key.", svg:S("iv4", 350, "Tickets and alerts enter Kafka and a grouping service, then a router running in a Temporal workflow, which dispatches to four specialist agents: pipeline, data quality, knowledge and access. The router writes to a PostgreSQL case record and sends proposed actions to an approval step in chat, which triggers the action layer.",
  B(20, 40, 140, 60, "box", ["Tickets, chat", "Jira, Mattermost"]) +
  B(20, 120, 140, 70, "box", ["Alerts", "Alertmanager,", "Airflow callbacks"]) +
  B(185, 70, 140, 80, "fill", ["Kafka + grouping", "dedupe by lineage,", "set priority"]) +
  B(350, 55, 160, 110, "sp", ["Router", "Temporal workflow", "per case; owns", "termination"]) +
  B(550, 20, 190, 46, "ka", ["Pipeline agent", "Airflow, Spark logs"]) +
  B(550, 76, 190, 46, "ka", ["Data quality agent", "dbt tests, Soda"]) +
  B(550, 132, 190, 46, "ka", ["Knowledge agent", "runbooks, postmortems"]) +
  B(550, 188, 190, 46, "ka", ["Access agent", "prepares requests only"]) +
  B(185, 255, 200, 60, "pr", ["Case record", "PostgreSQL blackboard"]) +
  B(410, 255, 150, 60, "st", ["Approval", "on-call in chat"]) +
  B(590, 255, 150, 60, "okf", ["Action layer", "rerun, backfill, pause"]) +
  A("iv4", "M160 70 L179 95") + A("iv4", "M160 155 L179 128") +
  A("iv4", "M325 110 L344 110") +
  A("iv4", "M510 90 L544 43") + A("iv4", "M510 105 L544 99") + A("iv4", "M510 120 L544 155") + A("iv4", "M510 140 L544 208") +
  A("iv4", "M400 165 L330 249", "ln dash") +
  A("iv4", "M460 165 L478 249") +
  A("iv4", "M560 285 L584 285") +
  T(380, 340, "Every agent can escalate to a human; if agents are down, cases go to the human queue", "sm", "middle")) }

});
