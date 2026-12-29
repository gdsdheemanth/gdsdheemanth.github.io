This section is for the reader who has followed the course so far: you can write an agent loop with tools, expose a database through MCP behind a read-only role and an `EXPLAIN` guard ([Model Context Protocol and agent interoperability](#mcp)), build a RAG pipeline on pgvector ([Context engineering, memory and RAG](#memory)), and deploy the result on your own Kubernetes cluster ([Deploying and serving agents: on-prem and cloud](#platforms)). Now the course turns to your own job. It is also the section closest to a **Data Engineer + Agentic AI** interview, so every topic ends with the questions you are likely to be asked and the answers a strong candidate gives.

The examples run on an on-premises, open-source stack: PostgreSQL, Trino and DuckDB for queries, dbt and MetricFlow or Cube for metrics, OpenMetadata or DataHub for the catalog, Airflow, Spark and Kafka for pipelines, Debezium and pgvector for fresh embeddings, Docling and Unstructured for documents. BigQuery and Snowflake appear only as short notes.

**What you will be able to do afterwards**

- Build a text-to-SQL agent with schema linking, few-shot examples, SQL validation and self-correction, and explain why accuracy on real warehouses is much lower than on demos (BIRD, Spider 2.0).
- Put a semantic layer and a catalog in front of the model so that "revenue" means what the finance dashboard means.
- Connect agents safely to PostgreSQL, Trino and DuckDB, and know what BigQuery and Snowflake offer as managed equivalents.
- Build an end-to-end data analyst agent (question to SQL to chart to answer) and measure it with execution accuracy.
- Design pipeline operations agents for Airflow, dbt, Spark and Kafka, and state where auto-remediation must stop.
- Use agents for profiling, test generation, documentation and lineage questions.
- Build the data pipelines that agents depend on: document parsing and chunking, CDC-driven embeddings, re-embedding, and governance with row and column security, PII controls and audit.

**The big picture**

Data engineering and agents meet in two directions. In the first, **agents work on data**: they answer questions over the warehouse, watch pipelines, write tests and documentation. In the second, **data engineering works for agents**: agents are only as good as the context they get, and that context (parsed documents, fresh embeddings, metric definitions, catalog metadata, access policies) is produced by pipelines you build and run. The three groups follow that split: data agents that answer questions, agents that run data platforms, and the data engineering that agents need.

One idea runs through all of it: **the model is the least reliable component, so everything around it is deterministic and checked.** Schema linking narrows what the model sees; validators check what it writes; the database enforces what it may read; an evaluation set tells you whether a change made it better or worse. That is also what interviewers listen for. "I would let the model write SQL" is a weak answer; "I would give it a semantic layer for governed metrics, guarded SQL for exploration, and measure execution accuracy on fifty real questions" is a strong one.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** From-scratch examples run with plain `python3` and the standard library's `sqlite3`, with real Claude calls through the `anthropic` SDK where a model is involved. Their printed outputs came from a scripted local HTTP transport under the real SDK, so no key, network or bill was involved; running them live needs `ANTHROPIC_API_KEY`. Library snippets were run in a virtual environment with duckdb 2.0.1, sqlglot 30.35.0, psycopg 3.3.9, trino 0.340.0, docling 2.154.0 and unstructured 0.18.32.

## Data agents

A **data agent** answers questions with data: it finds the right tables, writes and runs queries, and explains the result. It is the most requested agent in data teams and the one most likely to come up in your interview, because it touches everything a data engineer cares about: schemas, SQL dialects, metric definitions, performance and access control.

This group starts with the core technique (text-to-SQL), adds the context that makes it reliable (semantic layers and metadata), connects it to real engines (PostgreSQL, Trino, DuckDB), and ends with a complete analyst agent and its evaluation harness. The [MCP section](#mcp) already showed how to expose a database to an agent safely; here the focus is on getting the **right answer**.

[[fig:dataagents_t2sql]]

### Text-to-SQL agents

::: plain
Text-to-SQL turns a question such as "what was revenue from EMEA last month?" into a SQL query, runs it and reports the result. Think of a new analyst on their first day: they can write SQL, but they do not know which of five `orders` tables is the real one, that revenue excludes refunds, or that the region column says `EMEA` and not `Europe`. A good text-to-SQL agent gives the model what a good onboarding gives the analyst (the right tables, their meaning, a few worked examples), then checks the work before anyone trusts the number.
:::

**Why it is hard.** Models write fluent SQL. The errors are rarely syntax; they are meaning. The model joins on the wrong key, counts refunded orders as revenue, uses `order_date` when finance uses `invoice_date`, filters on `region = 'Europe'` when the data says `EMEA`, or double counts after a one-to-many join. These queries run and return a plausible number, which makes them worse than an error. Every technique in this topic attacks one of these failure modes.

**The pipeline.** Production text-to-SQL systems share the same five stages, shown in the figure above:

| Stage | What it does | Failure it prevents |
|---|---|---|
| Schema linking | Picks the few tables, columns and values relevant to the question | Wrong or deprecated table; context flooded by a 2,000-column schema |
| Few-shot examples | Adds verified question and SQL pairs similar to the question | House conventions ignored (status filters, date logic, fiscal calendar) |
| Generation | The model writes SQL in the right dialect | Dialect errors (`DATE_TRUNC` versus `strftime`) |
| Validation | Parses and plans without running: one statement, `SELECT` only, allowed tables, cost | Writes, hidden statements, unknown columns, huge scans |
| Self-correction | Feeds the error back to the model, a bounded number of times | One typo ending the conversation |

**Schema linking** is the most important stage. A real warehouse has thousands of columns; pasting all of them into the prompt costs tokens and lowers accuracy, because the model picks plausible-looking wrong columns. Linking uses everything you know about the schema: table and column names, descriptions (`COMMENT ON` in PostgreSQL, a catalog such as OpenMetadata), synonyms ("sales" means `amount_eur`), and **sampled values**, so the word "EMEA" in a question points to `customers.region`. In production, linking is retrieval: embed table and column descriptions in pgvector, retrieve candidates with hybrid search, then let the model or a reranker keep the best (the [RAG topics](#memory) apply directly).

**Few-shot examples** are verified question and SQL pairs from your own warehouse, retrieved by similarity to the new question. They teach conventions that no schema states, such as "revenue always filters `status = 'completed'`". Keep them in a table, review them like code, and add one every time the agent gets a question wrong.

**From scratch.** The program below has all five stages over a small SQLite warehouse. The catalog marks `orders_legacy` as deprecated, so linking never offers it; the value index connects "EMEA" to `customers.region`; validation runs SQLite's `EXPLAIN`, which parses and plans the query without running it (on PostgreSQL you would use the `EXPLAIN (FORMAT JSON)` guard from the [MCP section](#mcp)). The model is Claude Sonnet 5.6 through the Messages API. In the shown run its first try makes a typical mistake (a column that does not exist) and it fixes the query after seeing the error.

Only the model call changes: the first tab is the whole program, and each other tab replaces `claude_sql` (with its imports) while the catalog, linking, validation and retry loop stay as they are.

::: tabs
@@ Claude SDK
The original: `client.messages.create` returns the SQL as text.

```python
import re, sqlite3
import anthropic

# ---- a tiny warehouse: the same shape as a PostgreSQL mart ----
db = sqlite3.connect(":memory:")
db.executescript("""
CREATE TABLE customers (customer_id INTEGER PRIMARY KEY, name TEXT, region TEXT);
CREATE TABLE orders (order_id INTEGER PRIMARY KEY, customer_id INTEGER, order_date TEXT,
                     status TEXT, amount_eur REAL);
CREATE TABLE orders_legacy (id INTEGER, cust INTEGER, dt TEXT, total REAL);
INSERT INTO customers VALUES (1,'Acme','EMEA'),(2,'Globex','AMER'),(3,'Initech','EMEA');
INSERT INTO orders VALUES (10,1,'2026-10-03','completed',120.0),(11,2,'2026-10-05','completed',80.0),
  (12,3,'2026-10-09','refunded',50.0),(13,3,'2026-10-20','completed',200.0),(14,1,'2026-11-02','completed',40.0);
""")

# ---- the catalog: what a data catalog or COMMENT ON gives you ----
CATALOG = {
  "customers": {"desc": "one row per customer; region is the sales region",
                "cols": {"customer_id": "key", "name": "customer name",
                         "region": "sales region: EMEA, AMER, APAC"}},
  "orders": {"desc": "one row per order; revenue = sum of amount_eur where status = 'completed'",
             "cols": {"order_id": "key", "customer_id": "joins customers", "order_date": "ISO date",
                      "status": "completed, refunded, cancelled", "amount_eur": "order value in euros, revenue"}},
  "orders_legacy": {"desc": "DEPRECATED copy from the old shop, do not use", "cols": {}},
}
VALUES = {("customers", "region"): {"emea", "amer", "apac"}}   # sampled distinct values
SYNONYMS = {"revenue": "amount_eur", "sales": "amount_eur", "client": "customer", "clients": "customers"}

def words(s):
    return {SYNONYMS.get(w, w) for w in re.findall(r"[a-z_]+", s.lower())}

def link_schema(question, k=2):
    """Score each table by word overlap with its name, description, columns and values."""
    q = words(question)
    scored = []
    for t, meta in CATALOG.items():
        if "DEPRECATED" in meta["desc"]:
            continue                                   # never offer deprecated tables
        text = t + " " + meta["desc"] + " " + " ".join(f"{c} {d}" for c, d in meta["cols"].items())
        score = len(q & words(text)) + sum(2 for (tt, c), vals in VALUES.items() if tt == t and q & vals)
        scored.append((score, t))
    return [t for s, t in sorted(scored, reverse=True)[:k] if s > 0]

EXAMPLES = [
  ("How many orders were refunded?", "SELECT COUNT(*) FROM orders WHERE status = 'refunded'"),
  ("Revenue per customer", "SELECT c.name, SUM(o.amount_eur) FROM orders o JOIN customers c "
                           "ON c.customer_id = o.customer_id WHERE o.status = 'completed' GROUP BY c.name"),
]

def pick_examples(question, n=1):
    q = words(question)
    return sorted(EXAMPLES, key=lambda e: -len(q & words(e[0])))[:n]

def build_prompt(question):
    tables = link_schema(question)
    ddl = "\n".join(f"-- {t}: {CATALOG[t]['desc']}\n" +
                    "\n".join(f"--   {c}: {d}" for c, d in CATALOG[t]["cols"].items()) for t in tables)
    shots = "\n".join(f"Q: {q}\nSQL: {s}" for q, s in pick_examples(question))
    return tables, f"Dialect: SQLite. Use only these tables.\n{ddl}\n\nExamples:\n{shots}\n\nQ: {question}\nSQL:"

def validate(sql, allowed):
    """Cheap checks first, then let the database parse and plan it (never execute)."""
    s = sql.strip().rstrip(";")
    if ";" in s:
        return None, "only one statement is allowed"
    if not re.match(r"(?is)^\s*(select|with)\b", s):
        return None, "only SELECT queries are allowed"
    used = {t.lower() for t in re.findall(r"(?i)\b(?:from|join)\s+([a-z_]+)", s)}
    if used - allowed:
        return None, f"tables not allowed: {sorted(used - allowed)}"
    try:
        db.execute("EXPLAIN " + s)                   # PostgreSQL: EXPLAIN (FORMAT JSON) as in #mcp
    except sqlite3.Error as e:
        return None, f"database error: {e}"
    if not re.search(r"(?i)\blimit\s+\d+\s*$", s):
        s += " LIMIT 200"                              # cap rows returned to the model
    return s, None

# ---- the model: one real Claude call that turns the prompt into one SQL statement ----
client = anthropic.Anthropic()          # reads ANTHROPIC_API_KEY

def claude_sql(prompt):
    resp = client.messages.create(
        model="claude-sonnet-5-6", max_tokens=500,
        system="You write one SQLite SELECT statement. Reply with the SQL only, no code fence, no comments.",
        messages=[{"role": "user", "content": prompt}])
    return resp.content[0].text.strip()

def text_to_sql(question, max_tries=3):
    tables, prompt = build_prompt(question)
    for attempt in range(1, max_tries + 1):
        sql = claude_sql(prompt)
        safe, err = validate(sql, set(tables))
        if err is None:
            return attempt, safe, db.execute(safe).fetchall()
        print(f"attempt {attempt} rejected: {err}")
        prompt += f" {sql}\n-- Error: {err}\n-- Fix the query. Use only the columns listed above.\nSQL:"
    raise RuntimeError("no valid SQL after retries")

q = "What was completed revenue from EMEA clients?"
print("linked tables:", link_schema(q))      # linked tables: ['customers', 'orders']
attempt, sql, rows = text_to_sql(q)          # attempt 1 rejected: database error: no such column: o.total
print(f"attempt {attempt} ok: {rows}")       # attempt 2 ok: [('EMEA', 360.0)]
```
@@ Claude Agent SDK
`query()` with `tools=[]` and `max_turns=1` is one plain model call. The SDK takes no `max_tokens`, so the system prompt alone asks for short output.

```python
import asyncio
from claude_agent_sdk import ClaudeAgentOptions, AssistantMessage, TextBlock, query

SQL_SYSTEM = "You write one SQLite SELECT statement. Reply with the SQL only, no code fence, no comments."

def claude_sql(prompt):
    options = ClaudeAgentOptions(model="claude-sonnet-5-6", system_prompt=SQL_SYSTEM, tools=[], max_turns=1)
    async def ask():
        parts = []
        async for message in query(prompt=prompt, options=options):
            if isinstance(message, AssistantMessage):
                parts += [b.text for b in message.content if isinstance(b, TextBlock)]
        return "".join(parts).strip()
    return asyncio.run(ask())
```
@@ LangGraph
`ChatAnthropic.invoke` takes the system and user messages as tuples, and `.text` is the reply.

```python
from langchain_anthropic import ChatAnthropic

llm = ChatAnthropic(model="claude-sonnet-5-6", max_tokens=500)    # reads ANTHROPIC_API_KEY
SQL_SYSTEM = "You write one SQLite SELECT statement. Reply with the SQL only, no code fence, no comments."

def claude_sql(prompt):
    return llm.invoke([("system", SQL_SYSTEM), ("user", prompt)]).text.strip()
```
@@ Google ADK
An ADK agent runs through a `Runner` and a session, so each call opens a fresh session and keeps the final response text.

```python
import asyncio
from google.adk.agents import Agent
from google.adk.models.lite_llm import LiteLlm
from google.adk.runners import InMemoryRunner
from google.genai import types

agent = Agent(name="sql_writer", model=LiteLlm(model="anthropic/claude-sonnet-5-6"),   # reads ANTHROPIC_API_KEY
              instruction="You write one SQLite SELECT statement. Reply with the SQL only, no code fence, no comments.")

def claude_sql(prompt):
    async def ask():
        runner = InMemoryRunner(agent=agent, app_name="t2s")
        session = await runner.session_service.create_session(app_name="t2s", user_id="u1")
        message = types.Content(role="user", parts=[types.Part(text=prompt)])
        answer = ""
        async for event in runner.run_async(user_id="u1", session_id=session.id, new_message=message):
            if event.is_final_response() and event.content:
                answer = event.content.parts[0].text
        return answer.strip()
    return asyncio.run(ask())
```
@@ OpenAI Agents SDK
`Runner.run_sync` runs an agent with no tools, and tracing is switched off because it expects an OpenAI key.

```python
from agents import Agent, ModelSettings, Runner, set_tracing_disabled
from agents.extensions.models.litellm_model import LitellmModel

set_tracing_disabled(True)           # no OpenAI key here, so skip trace upload
agent = Agent(name="SQL writer", model=LitellmModel(model="anthropic/claude-sonnet-5-6"),   # reads ANTHROPIC_API_KEY
              model_settings=ModelSettings(max_tokens=500),
              instructions="You write one SQLite SELECT statement. Reply with the SQL only, no code fence, no comments.")

def claude_sql(prompt):
    return Runner.run_sync(agent, prompt).final_output.strip()
```
@@ CrewAI
`LLM.call` is CrewAI's direct model call with no agent or crew around it; the native Anthropic provider needs `pip install "crewai[anthropic]"`.

```python
from crewai import LLM

llm = LLM(model="anthropic/claude-sonnet-5-6", max_tokens=500)      # reads ANTHROPIC_API_KEY
SQL_SYSTEM = "You write one SQLite SELECT statement. Reply with the SQL only, no code fence, no comments."

def claude_sql(prompt):
    return llm.call([{"role": "system", "content": SQL_SYSTEM}, {"role": "user", "content": prompt}]).strip()
```
@@ PydanticAI
`Agent.run_sync` with no tools is one model request, and `.output` is the reply text.

```python
from pydantic_ai import Agent

agent = Agent("anthropic:claude-sonnet-5-6", model_settings={"max_tokens": 500},   # reads ANTHROPIC_API_KEY
              instructions="You write one SQLite SELECT statement. Reply with the SQL only, no code fence, no comments.")

def claude_sql(prompt):
    return agent.run_sync(prompt).output.strip()
```
@@ Microsoft Agent Framework
`Agent.run` is awaited on one shared event loop, and `.text` of the result is the reply.

```python
import asyncio
from agent_framework import Agent
from agent_framework.anthropic import AnthropicClient

agent = Agent(client=AnthropicClient(model="claude-sonnet-5-6"), name="sql_writer",     # reads ANTHROPIC_API_KEY
              instructions="You write one SQLite SELECT statement. Reply with the SQL only, no code fence, no comments.")
loop = asyncio.new_event_loop()         # one loop for every call, so the client's connections close cleanly

def claude_sql(prompt):
    return loop.run_until_complete(agent.run(prompt)).text.strip()
```
:::

Needs `ANTHROPIC_API_KEY`. The three printed lines are real output of this code on `anthropic` 2.14.0 against a scripted local HTTP transport (two `claude-sonnet-5-6` requests; the second request carried the failed SQL and the error text back in the prompt), so no key or network was used. The first reply was scripted to use the wrong column on purpose; a live Sonnet that sees the catalog descriptions will often get it right on the first try, and the loop then never fires. For a free run, replace `claude_sql` with a call to a Gemini or Ollama model through `make_model` in [Building agents with real models](#realmodels).

Read the self-correction loop carefully, because interviewers ask about it. The error message goes back **into the prompt**, with the failed SQL and a hint. The loop is **bounded** (three tries), because a model that cannot fix a query in three attempts usually needs a different context, not a fourth try. And only errors are corrected this way: a query that runs and returns a wrong number never triggers the loop. That is why the next topics add semantic layers and evaluation.

> **Pitfall:** Treating "it ran" as "it is right". Self-correction fixes queries that fail. The dangerous queries are the ones that succeed with the wrong meaning: a missing `status` filter, a fan-out join that double counts. Catch those with conventions in few-shot examples, a semantic layer for core metrics, and an evaluation set.

> **Tip:** Return the SQL with every answer. Analysts trust a number they can check, and a wrong query is found in seconds when it is visible. It also makes your logs useful for building the next round of few-shot examples.

::: deeper
**Validation with a real parser.** Regular expressions are fine for a demo but miss comments, quoted identifiers and CTEs. In Python, **sqlglot** (open source) parses more than 20 dialects into a syntax tree, so you can check the statement type, list every table and add a `LIMIT` without string surgery. It also **transpiles** between dialects, which helps when examples were written for PostgreSQL and the agent targets Trino or DuckDB:

```python
import sqlglot
from sqlglot import exp

ALLOWED = {"mart.orders", "mart.customers"}

def check(sql: str, dialect: str = "trino") -> str:
    trees = sqlglot.parse(sql, read=dialect)          # raises ParseError on bad SQL
    if len(trees) != 1:
        raise ValueError("exactly one statement")
    tree = trees[0]
    if not isinstance(tree, exp.Query):                # SELECT, UNION, or WITH ... SELECT
        raise ValueError(f"not a query: {type(tree).__name__}")
    if any(tree.find_all(exp.Insert, exp.Update, exp.Delete, exp.Drop, exp.Create)):
        raise ValueError("writes are not allowed")
    ctes = {c.alias_or_name for c in tree.find_all(exp.CTE)}
    tables = {f"{t.db}.{t.name}" for t in tree.find_all(exp.Table) if t.name not in ctes}
    if tables - ALLOWED:
        raise ValueError(f"tables not allowed: {sorted(tables - ALLOWED)}")
    if not tree.args.get("limit"):
        tree = tree.limit(200)
    return tree.sql(dialect=dialect)

print(check("SELECT region, SUM(amount_eur) FROM mart.orders o JOIN mart.customers c "
            "ON c.customer_id = o.customer_id GROUP BY region"))
# SELECT region, SUM(amount_eur) FROM mart.orders AS o JOIN mart.customers AS c
#   ON c.customer_id = o.customer_id GROUP BY region LIMIT 200
try:
    check("SELECT * FROM hr.salaries")
except ValueError as e:
    print(e)                                           # tables not allowed: ['hr.salaries']
print(sqlglot.transpile("SELECT DATE_TRUNC('month', order_date) FROM orders", read="postgres", write="duckdb")[0])
# SELECT DATE_TRUNC('MONTH', order_date) FROM orders
```

A parser check is a second layer. The database role and the `EXPLAIN` plan remain the controls, as the [MCP section](#mcp) explains, because only the database knows what a query really touches (views, functions, permissions).

**What the research says.** The benchmarks tell you how far to trust the technique:

- **Spider** (2018) has cross-domain questions over small, clean databases. Modern models score above 90% execution accuracy, so it no longer separates good from great.
- **BIRD** (2023) uses 12,751 question and SQL pairs over 95 real databases (33.4 GB) across 37 domains, with dirty values and "external knowledge" hints (for example, what "eligible" means). The paper reported ChatGPT at 40.08% execution accuracy against 92.96% for human experts. Systems have improved a lot since, but the gap to humans has not closed.
- **Spider 2.0** (ICLR 2025) uses 632 enterprise workflow tasks on BigQuery, Snowflake, SQLite and dbt projects, often with more than 1,000 columns and answers that need 100-line SQL. An o1-preview based code agent solved 21.3% of tasks, against 91.2% on Spider 1.0 and 73.0% on BIRD with the same approach. Its message: real warehouses need an agent that explores metadata and documentation, not a single prompt.

The well-known methods map onto the pipeline: **DIN-SQL** decomposes the question and self-corrects; **DAIL-SQL** studies how to select and format few-shot examples; **CHESS** uses separate steps for retrieving values, pruning the schema, generating candidates and testing them, and reports about five times fewer tokens from schema pruning. A common production trick from these papers is **candidate selection**: generate several queries, run them, and pick the answer most of them agree on (self-consistency), at the cost of more model calls.

**Accuracy limits you should state honestly.** Expect high accuracy on well-modelled marts with good descriptions and examples, and poor accuracy on raw, undocumented schemas. Ambiguous questions ("best customers") have no single right SQL; the agent should ask a clarifying question or state its interpretation. Time logic (fiscal weeks, time zones, "last month" at month start) is a frequent silent error; put it in examples or a date dimension.

> **Interview:** "How would you build a text-to-SQL agent for our warehouse, and how accurate will it be?" I would not paste the schema. I would link the schema with retrieval over table and column descriptions and sampled values, add verified few-shot examples that encode our conventions, generate in the target dialect, validate with a parser and `EXPLAIN` under a read-only role, and self-correct on errors at most three times. Core metrics would go through a semantic layer so the numbers match dashboards. Accuracy depends on the data model: benchmarks like BIRD and Spider 2.0 show large drops on messy, wide schemas, so I would measure execution accuracy on fifty real questions before launch and keep that set in CI.

> **Interview:** "The agent returned a wrong revenue number but the query ran fine. What do you do?" Treat it as a data bug. Add the question and correct SQL to the evaluation set, find the cause (missing filter, fan-out join, wrong date column), and fix it at the right layer: a description or example for a convention, a semantic layer metric for a core number, a view that hides a dangerous raw table. Then rerun the evaluation to check nothing else regressed.
:::

::: check
?? What is schema linking and why does it matter more than prompt wording?
Choosing the few tables, columns and values relevant to a question before generation. Large schemas confuse the model and cost tokens; the right context with descriptions, synonyms and sampled values prevents wrong-table and wrong-value errors that no prompt wording fixes.

?? Why must the self-correction loop be bounded, and what can it not fix?
Repeated failures usually mean missing context, so more tries waste cost and time; three is typical. It only fixes queries that fail. Queries that run with the wrong meaning (missing filter, double counting) need conventions, a semantic layer and evaluation.

?? What did Spider 2.0 show compared with Spider 1.0 and BIRD?
On enterprise workflows with very wide schemas, dialects and dbt projects, an o1-preview based agent solved 21.3% of tasks, against 91.2% on Spider 1.0 and 73.0% on BIRD. Real warehouses are much harder than classic benchmarks.
:::

::: resources
- Paper: [BIRD: A Big Bench for Large-Scale Database Grounded Text-to-SQLs](https://arxiv.org/abs/2305.03111) · dirty values, external knowledge and execution accuracy
- Docs: [BIRD benchmark and leaderboard](https://bird-bench.github.io/) · current results and the evaluation scripts
- Paper: [Spider 2.0: Real-World Enterprise Text-to-SQL Workflows](https://arxiv.org/abs/2411.07763) · why wide enterprise schemas need agents
- Paper: [CHESS: Contextual Harnessing for Efficient SQL Synthesis](https://arxiv.org/abs/2405.16755) · value retrieval, schema pruning, candidates and unit tests
- Paper: [DIN-SQL: Decomposed In-Context Learning of Text-to-SQL with Self-Correction](https://arxiv.org/abs/2304.11015) · decomposition and self-correction
- Repo: [sqlglot](https://github.com/tobymao/sqlglot) · SQL parser, optimizer and transpiler for validation
- Video: [Text to SQL Agent for Data Visualization](https://www.youtube.com/watch?v=LRcjlXL9hPA) · LangChain, text-to-SQL agent producing data visualizations
- Video: [Build a Text-to-SQL Agent for Smarter Database Queries](https://www.youtube.com/watch?v=U2TP0pTsSlw) · IBM Technology, building a text-to-SQL agent for database queries
:::

### Semantic layers and metadata for agents

::: plain
A semantic layer is the company dictionary for numbers. Instead of every analyst (or agent) working out how to calculate revenue from raw tables, the definition is written once: "revenue is the sum of completed order amounts in euros, by order date". Ask the semantic layer for "revenue by month" and it writes the SQL for you, the same way every time. Metadata (descriptions, owners, contracts) is the rest of the onboarding pack: which table is trusted, who owns it, and what it promises.
:::

**Why agents need it.** Text-to-SQL makes the model responsible for business logic. A semantic layer takes that responsibility away for the metrics that matter. The agent no longer writes `SUM(CASE WHEN status = 'completed' ...)`; it asks for `revenue` grouped by `metric_time__month`, and the layer compiles the SQL, joins and filters. Two good things follow. Numbers match the dashboards, because both use the same definition. And the agent's choices are narrow and checkable: a metric name that does not exist is an error, not a plausible wrong query.

**The open-source options.**

| Tool | What you define | How an agent uses it |
|---|---|---|
| dbt Semantic Layer with **MetricFlow** | Semantic models (entities, dimensions, simple metrics) and derived, ratio and cumulative metrics in dbt YAML | `mf query` from the CLI, the dbt MCP server, or MetricFlow as a Python library that compiles requests to SQL for your engine |
| **Cube** (Apache 2.0 core) | Cubes with measures, dimensions, joins and pre-aggregations in YAML or JavaScript | REST and GraphQL APIs, and a SQL API on the PostgreSQL wire protocol |
| Views and a metrics table | `CREATE VIEW mart.revenue_daily` plus documented columns | Plain SQL over a few trusted views; the low-tech version, and often enough |

MetricFlow is the engine behind the dbt Semantic Layer. dbt Labs relicensed it under Apache 2.0 in October 2025 and contributed it as a reference implementation of the Open Semantic Interchange specification, now an Apache project called **Ossie**, so it runs fully on-premises against PostgreSQL, Trino, DuckDB, Spark and others. In dbt 1.12 and later the semantic model lives next to the model it describes:

```yaml
models:
  - name: fct_orders
    description: "One row per order. Grain: order_id."
    semantic_model:
      enabled: true
    agg_time_dimension: order_date
    columns:
      - name: order_id
        entity: {type: primary, name: order}
      - name: customer_id
        entity: {type: foreign, name: customer}
      - name: order_date
        granularity: day
        dimension: {type: time}
      - name: status
        dimension: {type: categorical}
    metrics:
      - name: revenue
        description: "Completed order value in EUR. Matches the finance dashboard."
        type: simple
        label: Revenue
        agg: sum
        expr: "case when status = 'completed' then amount_eur end"
```

```bash
mf query --metrics revenue --group-by metric_time__month,customer__region
```

Older projects use the previous spec with a top-level `semantic_models:` list and `measures`; dbt documents the migration, and the ideas are the same.

**From scratch: what a semantic layer does for an agent.** The program below defines models and metrics once (the same facts as the YAML), compiles a metric request into SQL and runs it. The agent sees one tool whose description lists the metrics and dimensions, never the raw schema. A request for an unknown metric fails with a helpful error, which is exactly what you want the model to see.

```python
import sqlite3

db = sqlite3.connect(":memory:")
db.executescript("""
CREATE TABLE customers (customer_id INTEGER, region TEXT);
CREATE TABLE orders (order_id INTEGER, customer_id INTEGER, order_date TEXT, status TEXT, amount_eur REAL);
INSERT INTO customers VALUES (1,'EMEA'),(2,'AMER'),(3,'EMEA');
INSERT INTO orders VALUES (10,1,'2026-10-03','completed',120),(11,2,'2026-10-05','completed',80),
  (12,3,'2026-10-09','refunded',50),(13,3,'2026-10-20','completed',200),(14,1,'2026-11-02','completed',40);
""")

# ---- the semantic model, defined once (the same facts a MetricFlow or Cube YAML file holds) ----
MODELS = {
  "orders":    {"table": "orders", "primary": "order_id", "foreign": {"customer": "customer_id"},
                "time": "order_date",
                "dims": {"status": "status"}},
  "customers": {"table": "customers", "primary": "customer_id", "entity": "customer",
                "dims": {"region": "region"}},
}
METRICS = {
  "revenue":      {"model": "orders", "agg": "SUM", "expr": "amount_eur", "filter": "status = 'completed'",
                   "desc": "Completed order value in EUR. Matches the finance dashboard."},
  "order_count":  {"model": "orders", "agg": "COUNT", "expr": "order_id", "filter": None,
                   "desc": "All orders, any status."},
  "refund_rate":  {"ratio": ("refunded_orders", "order_count"), "desc": "Refunded orders / all orders."},
  "refunded_orders": {"model": "orders", "agg": "COUNT", "expr": "order_id", "filter": "status = 'refunded'",
                      "desc": "Orders with status refunded."},
}
GRAINS = {"day": "%Y-%m-%d", "month": "%Y-%m"}

def measure_sql(name, alias="o"):
    m = METRICS[name]
    if "ratio" in m:
        num, den = m["ratio"]
        return f"1.0 * {measure_sql(num)} / NULLIF({measure_sql(den)}, 0)"
    expr = f"{alias}.{m['expr']}"
    if m["filter"]:
        expr = f"CASE WHEN {alias}.{m['filter']} THEN {expr} END"
    return f"{m['agg']}({expr})"

def compile_query(metrics, group_by=(), where=None):
    """Turn a metric request into SQL. Unknown names fail loudly, which is the point."""
    for m in metrics:
        if m not in METRICS:
            raise ValueError(f"unknown metric {m!r}; known: {sorted(METRICS)}")
    select, groups, joins = [], [], []
    for g in group_by:
        if g.startswith("metric_time__"):
            grain = g.split("__")[1]
            col = f"strftime('{GRAINS[grain]}', o.{MODELS['orders']['time']})"
        elif g.startswith("customer__"):
            dim = g.split("__")[1]
            col = f"c.{MODELS['customers']['dims'][dim]}"
            if not joins:
                joins.append("JOIN customers c ON c.customer_id = o.customer_id")
        else:
            raise ValueError(f"unknown dimension {g!r}")
        select.append(f"{col} AS {g}")
        groups.append(col)
    select += [f"{measure_sql(m)} AS {m}" for m in metrics]
    sql = " ".join([f"SELECT {', '.join(select)} FROM orders o", *joins])
    if where:
        sql += f" WHERE {where}"
    if groups:
        sql += f" GROUP BY {', '.join(groups)} ORDER BY {', '.join(groups)}"
    return sql

# ---- the agent sees one tool, not the schema ----
TOOL = {"name": "query_metrics",
        "description": "Get governed business metrics. Metrics: " +
                       "; ".join(f"{k}: {v['desc']}" for k, v in METRICS.items()) +
                       ". Dimensions: metric_time__day, metric_time__month, customer__region.",
        "input_schema": {"type": "object", "properties": {
            "metrics": {"type": "array", "items": {"type": "string"}},
            "group_by": {"type": "array", "items": {"type": "string"}}},
            "required": ["metrics"]}}

call = {"metrics": ["revenue", "refund_rate"], "group_by": ["metric_time__month"]}   # what the model asks
sql = compile_query(**call)
print(db.execute(sql).fetchall())    # [('2026-10', 400.0, 0.25), ('2026-11', 40.0, 0.0)]
try:
    compile_query(["net_revenue"])
except ValueError as e:
    print("tool error:", e)
# tool error: unknown metric 'net_revenue'; known: ['order_count', 'refund_rate', 'refunded_orders', 'revenue']
```

**Metadata as agent context.** A semantic layer covers metrics; a **catalog** covers everything else. OpenMetadata and DataHub (both open source) store descriptions, owners, tags (PII, tier), glossary terms, usage, lineage and data-quality results for every table. For an agent, the catalog answers the questions a new analyst asks: which table is certified, which is deprecated, who owns it, when it was last refreshed, and what the column means. Pull it in two ways: as a **tool** (`search_catalog("customer churn")` calling the catalog's search API) and as **context** added during schema linking (the description, tier and freshness of each linked table). Both catalogs also ship MCP servers, so an agent can browse metadata directly.

**Data contracts** go one step further: a producer team promises a schema, semantics, quality rules and a freshness SLA for a dataset, in a machine-readable file. The Open Data Contract Standard (ODCS, a Linux Foundation project from Bitol) is the common YAML format. For agents, a contract is gold: it says which columns are stable, what values are allowed, and what the data means, and a contract breach is a reason to warn the user rather than answer.

> **Pitfall:** Letting the agent compute governed metrics with free SQL "because it can". The first time its revenue differs from the finance dashboard by 3%, trust in the whole agent is gone. Route every metric that appears on an official dashboard through the semantic layer, and let free SQL handle exploration.

> **Tip:** Write descriptions for the model as you would for a new hire: grain ("one row per order"), keys, units ("EUR, gross"), filters that always apply, and traps ("`created_at` is UTC; finance reports in Europe/Berlin"). In dbt, these go into `description:` and flow into the catalog with `dbt docs` or the catalog's dbt ingestion.

::: deeper
**Semantic layer or text-to-SQL? Both.** A semantic layer answers only what it defines. Questions outside it ("which customers ordered sensors and then cancelled?") need SQL. The usual design is a router: the agent tries the metrics tool first, and falls back to guarded text-to-SQL over curated marts when no metric fits, telling the user which path it took. Some teams let the agent propose new metrics as dbt pull requests, which a human reviews: the agent improves the layer instead of bypassing it.

**Cube specifics.** Cube models data as cubes with measures and dimensions, joins between cubes, and pre-aggregations it builds and refreshes in its own store (Cube Store), which makes repeated agent questions cheap. An agent calls the REST API with a JSON query such as `{"measures": ["orders.revenue"], "dimensions": ["customers.region"], "timeDimensions": [{"dimension": "orders.order_date", "granularity": "month"}]}`. Its SQL API speaks the PostgreSQL protocol, so any SQL tool (including a text-to-SQL agent) can query cubes as if they were tables, with the definitions enforced underneath.

**Why semantic layers help accuracy.** Research and vendor reports agree on the direction: when models query a well-defined semantic model instead of raw tables, accuracy rises sharply, because the hard parts (joins, filters, grain) are no longer generated. Treat any specific percentage you hear with care; what you can measure yourself is execution accuracy on your own question set with and without the layer.

**Catalog freshness is a pipeline.** The catalog is itself data: ingestion jobs pull schemas from PostgreSQL and Trino, dbt manifests, Airflow lineage and quality results. If ingestion stops, the agent reasons from stale descriptions. Schedule it in Airflow, monitor it like any other pipeline, and include "last ingested" in the context you give the agent.

**On Google Cloud and Snowflake.** Knowledge Catalog (formerly Dataplex Universal Catalog) and Looker's semantic layer play these roles on Google Cloud; Snowflake has semantic views used by Cortex Analyst. Both follow the same principle: the model asks for governed metrics, not raw columns.

> **Interview:** "Why put a semantic layer in front of an LLM?" It moves business logic out of the model. The agent picks from a list of defined metrics and dimensions, and the layer generates correct joins, filters and grain, so numbers match BI dashboards and invalid requests fail with a clear error. It also shrinks the context (a few metric descriptions instead of hundreds of columns) and gives one place to change a definition. I would use MetricFlow or Cube on-prem, route governed metrics through it, and keep guarded text-to-SQL as the fallback for exploration.

> **Interview:** "What metadata would you feed a data agent?" Table and column descriptions with grain, keys and units; certification or tier; deprecation flags; owners; freshness and last quality-check results; sampled values for categorical columns; glossary terms and synonyms; and verified example queries. I would source it from the catalog (OpenMetadata or DataHub) and dbt docs, retrieve only what is relevant to the question, and monitor the ingestion jobs that keep it current.
:::

::: check
?? What does a semantic layer remove from the model's job?
Writing business logic: joins, filters such as `status = 'completed'`, grain and aggregation. The model only chooses metrics and dimensions; the layer compiles correct SQL, so results match dashboards.

?? How should an agent behave when a question is not covered by the semantic layer?
Fall back to guarded text-to-SQL over curated, documented marts, tell the user that the answer did not come from a governed metric, and log the question as a candidate for a new metric.

?? What is a data contract, and why is it useful to an agent?
A machine-readable promise from a data producer about schema, meaning, quality and freshness (for example in ODCS YAML). It tells the agent which columns are stable and what values mean, and a breach is a signal to warn rather than answer.
:::

::: resources
- Docs: [Semantic models in dbt](https://docs.getdbt.com/docs/build/semantic-models) · the current YAML spec for entities, dimensions and metrics
- Repo: [MetricFlow](https://github.com/dbt-labs/metricflow) · the open-source metric engine behind the dbt Semantic Layer
- Blog: [Open sourcing MetricFlow](https://www.getdbt.com/blog/dbt-labs-affirms-commitment-to-open-semantic-interchange-by-open-sourcing-metricflow) · the Apache 2.0 relicense and Open Semantic Interchange
- Docs: [Cube documentation](https://cube.dev/docs) · data modelling, pre-aggregations and the REST and SQL APIs
- Docs: [OpenMetadata](https://docs.open-metadata.org/) · open-source catalog with descriptions, lineage, quality and glossary
- Docs: [DataHub](https://docs.datahub.com/) · open-source metadata platform and its APIs
- Spec: [Open Data Contract Standard](https://bitol-io.github.io/open-data-contract-standard/) · the YAML format for data contracts
:::

### Data agents on open-source and cloud warehouses

::: plain
The same question can land on very different engines. PostgreSQL is the well-organised shop counter: fast for precise lookups, but it should not be asked to scan the whole warehouse. Trino is the courier who fetches from many warehouses (the lake, PostgreSQL, Kafka) and combines the results. DuckDB is the analyst's own desk: everything runs inside the program, on local files. A data agent has to know which engine it is talking to, speak its dialect, and respect its limits, just as an analyst would.
:::

**One interface, several engines.** Give the agent the same small set of tools whatever the engine: `describe` (tables, columns, comments), `explain` (parse and plan without running), and `run` (execute with limits). Behind each tool sits an adapter that knows the engine's dialect, catalog queries and safety settings. The tool description tells the model the dialect, because `DATE_TRUNC`, `strftime` and `date_trunc('month', ...)` behave differently, and a wrong function is the most common first error.

| Engine | Where it fits for agents | Safety and cost controls | Dialect notes |
|---|---|---|---|
| PostgreSQL | Curated marts, operational reporting, pgvector next to relational data | Read replica, `SELECT`-only role, row-level security, `statement_timeout`, `EXPLAIN` guard | `date_trunc`, `::` casts, `ILIKE` |
| Trino | Federated queries over Iceberg or Hive tables on MinIO or HDFS, plus PostgreSQL, Kafka and other catalogs | Resource groups selected by `source` or user, `query_max_execution_time`, `query_max_scan_physical_bytes`, Ranger or OPA access control, `EXPLAIN (TYPE IO)` for input sizes | Three-part names `catalog.schema.table`, ANSI-style functions, no implicit casts |
| DuckDB | In-process analytics on Parquet, CSV and Iceberg files, laptops, embedded agents, CI tests | Read-only connection, `enable_external_access = false`, `allowed_directories`, `memory_limit`, `threads` | PostgreSQL-like, plus `read_parquet`, `QUALIFY`, friendly `GROUP BY ALL` |
| Spark SQL | Very large batch questions, the same tables as Trino | Spark Connect or Thrift server with a dedicated queue (YARN or Kubernetes) and timeouts | Hive and Spark functions, slow start, better for jobs than chat |

**DuckDB, verified.** DuckDB is the easiest engine to embed in an agent: no server, fast on files, and a strong security model for a process that runs model-written SQL. The example builds a small lake of Parquet files, opens the database **read-only**, limits memory and threads, allows reads only from the lake folder, then turns off all other external access. `EXPLAIN` binds the query, so a wrong column fails before anything runs, and both a write and a read of `/etc/hosts` are refused:

```python
import os, tempfile
import duckdb

# ---- set-up: a small "lake" of Parquet files, as on MinIO or HDFS ----
lake = tempfile.mkdtemp()
setup = duckdb.connect()
setup.execute(f"""
  COPY (SELECT * FROM (VALUES (10, 1, DATE '2026-10-03', 'completed', 120.0),
                              (11, 2, DATE '2026-10-05', 'completed', 80.0),
                              (13, 3, DATE '2026-10-20', 'completed', 200.0))
        AS t(order_id, customer_id, order_date, status, amount_eur))
  TO '{lake}/orders.parquet' (FORMAT parquet)""")
db_path = os.path.join(lake, "mart.duckdb")
w = duckdb.connect(db_path)
w.execute(f"CREATE VIEW orders AS SELECT * FROM read_parquet('{lake}/orders.parquet')")
w.execute("COMMENT ON VIEW orders IS 'one row per order; revenue = completed amount_eur'")
w.close()

# ---- the agent's connection: read-only file, no new file access, bounded resources ----
con = duckdb.connect(db_path, read_only=True)
con.execute("SET memory_limit = '1GB'")
con.execute("SET threads = 2")
con.execute(f"SET allowed_directories = ['{lake}']")    # only the lake folder may be read
con.execute("SET enable_external_access = false")      # then no other files, URLs or extensions

def describe():
    rows = con.execute("""SELECT table_name, column_name, data_type FROM information_schema.columns
                          WHERE table_schema = 'main' ORDER BY table_name, ordinal_position""").fetchall()
    notes = dict(con.execute("SELECT view_name, comment FROM duckdb_views() WHERE NOT internal").fetchall())
    return rows, notes

def explain_ok(sql):
    try:
        con.execute("EXPLAIN " + sql)                  # parses and binds: bad columns fail here
        return None
    except duckdb.Error as e:
        return f"{type(e).__name__}: {str(e).splitlines()[0]}"

cols, notes = describe()
print(cols[0], notes)
# ('orders', 'order_id', 'INTEGER') {'orders': 'one row per order; revenue = completed amount_eur'}
print(explain_ok("SELECT SUM(amount) FROM orders"))
# BinderException: Binder Error: Referenced column "amount" not found in FROM clause!
print(con.execute("SELECT status, SUM(amount_eur) FROM orders GROUP BY status").fetchall())
# [('completed', Decimal('400.0'))]
for attack in ["CREATE TABLE x AS SELECT 1", "SELECT * FROM read_csv('/etc/hosts')"]:
    try:
        con.execute(attack)
    except duckdb.Error as e:
        print(type(e).__name__)     # InvalidInputException (read-only), then PermissionException
```

`SET enable_external_access = false` must come after `allowed_directories`, and once set it cannot be turned back on in that connection. DuckDB's security guide also suggests `SET lock_configuration = true` so later statements cannot change any setting, which matters when the model writes SQL.

**PostgreSQL and Trino adapters.** The same three tools over the two engines you are most likely to meet on-prem. PostgreSQL runs every query in a read-only transaction with `SET LOCAL statement_timeout` (the [MCP section](#mcp) explains why the role, not the transaction, is the real control). Trino sets a `source` that resource-group selectors match, so agent queries get their own queue and memory share, plus session limits on run time and bytes scanned:

```python
import json
import psycopg                      # psycopg 3.3
import trino                        # trino-python-client 0.340

class PostgresWarehouse:
    """Agent tools over a PostgreSQL read replica, as the agent's own SELECT-only role."""
    dialect = "postgres"
    def __init__(self, dsn: str):
        self.dsn = dsn              # e.g. from Vault; application_name tags every agent query
    def _conn(self):
        return psycopg.connect(self.dsn, application_name="analyst-agent", autocommit=False)
    def describe(self, schema: str) -> list[tuple]:
        sql = """SELECT c.table_name, c.column_name, c.data_type,
                        col_description(format('%I.%I', c.table_schema, c.table_name)::regclass,
                                        c.ordinal_position)
                 FROM information_schema.columns c WHERE c.table_schema = %s
                 ORDER BY c.table_name, c.ordinal_position"""
        with self._conn() as conn:
            return conn.execute(sql, (schema,)).fetchall()
    def explain(self, sql: str) -> dict:
        with self._conn() as conn:
            conn.execute("SET TRANSACTION READ ONLY")
            return conn.execute("EXPLAIN (FORMAT JSON) " + sql).fetchone()[0][0]["Plan"]
    def run(self, sql: str, max_rows: int = 200) -> list[tuple]:
        with self._conn() as conn:
            conn.execute("SET TRANSACTION READ ONLY")
            conn.execute("SET LOCAL statement_timeout = '15s'")
            return conn.execute(sql).fetchmany(max_rows)

class TrinoWarehouse:
    """Agent tools over Trino: one catalog.schema, a hard time limit, a resource group by source."""
    dialect = "trino"
    def __init__(self, host: str, user: str, catalog: str, schema: str):
        self.kw = dict(host=host, port=8080, user=user, catalog=catalog, schema=schema,
                       source="analyst-agent",           # resource group selectors match on this
                       session_properties={"query_max_execution_time": "60s",
                                           "query_max_scan_physical_bytes": "50GB"})
    def describe(self, schema: str) -> list[tuple]:
        return self._q("SELECT table_name, column_name, data_type, comment "
                       "FROM information_schema.columns WHERE table_schema = ?", (schema,))
    def explain(self, sql: str) -> dict:
        (plan,), = self._q("EXPLAIN (TYPE IO, FORMAT JSON) " + sql)
        return json.loads(plan)                           # input tables with estimated sizes
    def run(self, sql: str, max_rows: int = 200) -> list[tuple]:
        return self._q(sql, limit=max_rows)
    def _q(self, sql, params=None, limit=None):
        with trino.dbapi.connect(**self.kw) as conn:
            cur = conn.cursor()
            cur.execute(sql, params)
            return cur.fetchmany(limit) if limit else cur.fetchall()

pg = PostgresWarehouse("postgresql://agent_ro@replica:5432/analytics")
tr = TrinoWarehouse("trino.internal", "agent_ro", "iceberg", "mart")
print(pg.dialect, tr.dialect, tr.kw["session_properties"])
```

The Postgres `describe` pulls column comments with `col_description`, so your `COMMENT ON COLUMN` work reaches the model. Trino's `EXPLAIN (TYPE IO, FORMAT JSON)` lists the input tables with estimated row counts and sizes, which makes a good cost guard: refuse a query that would scan a whole fact table without a partition filter, and tell the model to add one.

> **Pitfall:** Pointing the agent at the primary database. Model-written queries are unpredictable: one missing join condition creates a huge Cartesian product. Use a read replica or a separate Trino resource group, so the worst case slows the agent down, not your production workload.

> **Tip:** Give the model a dialect cheat sheet in the tool description: three or four lines such as "Trino: use `date_trunc('month', ts)`, `CAST(x AS varchar)`, three-part table names; no `LIMIT` inside subqueries without `ORDER BY`". It is cheap and removes a whole class of self-correction rounds.

::: deeper
**Long queries and asynchronous tools.** Trino and Spark queries can take minutes. Do not block the agent's model call on them. Return a query id immediately (`status: running`), let the agent poll a `query_status` tool, or run the question as a background task that notifies the user. Trino's client protocol already works this way (the client follows `nextUri` until the query finishes), so the adapter can expose progress and a cancel tool.

**Result size.** The model should see small results: aggregates, the top rows, or a sample with a row count. Put large results in a temporary table or a Parquet file on MinIO and return a handle, so a follow-up query or a chart tool can use them without passing thousands of rows through the context window.

**Caching.** Many agent questions repeat ("revenue last week"). Cache by normalised SQL and data freshness (for example, the last load time of the tables involved), not by the question text. Trino and PostgreSQL have no general result cache, so a small cache in the adapter, or Cube pre-aggregations, saves real compute.

**Federation risks.** Trino makes it easy to join PostgreSQL, the lake and Kafka in one query. For an agent this is power and danger: cross-catalog joins can pull large tables over the network. Restrict which catalogs the agent's user can see with Ranger or OPA policies, and use `EXPLAIN (TYPE IO)` to refuse unbounded scans.

**Managed warehouses, briefly.** If your company also uses a cloud warehouse, know the names:

- **BigQuery**: Conversational Analytics, generally available since June 2026, lets data teams author data agents grounded in chosen tables, views and functions, with Looker's semantic layer for governed metrics, and exposes them through the Conversational Analytics API to custom applications and Gemini Enterprise.
- **Snowflake**: Cortex Analyst answers questions over a semantic model or semantic view through a REST API, and Snowflake Intelligence is the chat interface over Cortex agents.

Both are the same architecture as this section (semantic layer, schema context, generated SQL, guardrails), run as a managed service inside the warehouse's own security model. On-prem you assemble it from the open-source parts.

> **Interview:** "How would you connect an agent to Trino safely?" A dedicated Trino user mapped to the requesting person or a service identity, with catalog and table access defined in Ranger or OPA; a `source` tag that routes agent queries to a resource group with limited concurrency and memory; session properties for maximum run time and scanned bytes; `EXPLAIN (TYPE IO)` before running to refuse full scans of large fact tables; results capped and summarised before they reach the model; and every query logged with the user and question. For long queries, an asynchronous tool that returns a query id.

> **Interview:** "Why would you use DuckDB in an agent system?" It runs in-process with no server, reads Parquet, CSV and Iceberg directly, and is very fast for the medium-sized analytics an agent does on extracts. Its security settings (read-only databases, disabling external access, allowed directories, locked configuration) suit a process that executes model-written SQL. I would use it for local analysis tools, sandboxed exploration on exported data, and fast evaluation runs in CI.
:::

::: check
?? Why give the agent the same three tools for every engine?
The model learns one workflow (describe, explain, run) and the adapters hide engine differences, while the tool description still states the dialect. It also makes evaluation and logging uniform across PostgreSQL, Trino and DuckDB.

?? Which DuckDB settings make it safer for model-written SQL?
Open the database `read_only`, set `allowed_directories` to the data folder, then `enable_external_access = false`, limit `memory_limit` and `threads`, and `lock_configuration = true` so later statements cannot change any of it.

?? How do you keep agent queries from hurting other Trino users?
Route them by `source` to a resource group with limited concurrency and memory, set `query_max_execution_time` and `query_max_scan_physical_bytes`, and reject plans that scan too much using `EXPLAIN (TYPE IO)`.
:::

::: resources
- Docs: [Securing DuckDB](https://duckdb.org/docs/stable/operations_manual/securing_duckdb/overview) · external access, allowed directories and locked configuration
- Docs: [Trino EXPLAIN](https://trino.io/docs/current/sql/explain.html) · `TYPE IO`, `TYPE VALIDATE` and plan formats
- Docs: [Trino resource groups](https://trino.io/docs/current/admin/resource-groups.html) · queues and limits selected by user or source
- Docs: [PostgreSQL client connection defaults](https://www.postgresql.org/docs/current/runtime-config-client.html) · `statement_timeout` and related settings
- Repo: [Trino Python client](https://github.com/trinodb/trino-python-client) · DB-API connection, session properties and auth
- Docs: [BigQuery conversational analytics](https://docs.cloud.google.com/bigquery/docs/conversational-analytics) · the managed data agent option on Google Cloud
- Docs: [Snowflake Cortex Analyst](https://docs.snowflake.com/en/user-guide/snowflake-cortex/cortex-analyst) · semantic-model-based text-to-SQL in Snowflake
:::

### Building an end-to-end data analyst agent

::: plain
Now put the pieces together into one assistant: an analyst asks a question, the agent finds the right tables, writes and checks SQL, fixes its own mistakes, draws a chart when it helps, and answers with numbers it can show came from the query. Then comes the part most demos skip: a test that tells you how often the answers are right. It is the same discipline as testing a pipeline: no one ships a transformation without checking its output against known values.
:::

[[fig:dataagents_analyst]]

**The design.** The agent is a tool-use loop (from [Tool use and function calling](#tools)) with three tools and a step budget:

| Tool | Does | Guard |
|---|---|---|
| `search_schema(query)` | Returns descriptions of relevant tables (schema linking as a tool) | Only curated, documented tables are indexed |
| `run_sql(sql)` | Validates, runs and returns columns and rows | One `SELECT`, `EXPLAIN` first, row cap, read-only role, timeout |
| `make_chart(title, labels, values)` | Returns a Vega-Lite spec for the UI and a text rendering for the transcript | Charts only data already returned by `run_sql` |

Tool errors go back as `tool_result` blocks with `is_error: true`, so the model sees the database's message and can correct itself. The final answer must be **grounded**: every number in it must appear in a query result. And the whole agent runs over an evaluation set on every change.

**The complete program.** The SQLite warehouse, the guarded tools, the grounding check and the evaluation run locally; the model is Claude Sonnet 5.6 through the Messages API (`tools=`, `tool_use` and `tool_result` blocks), so running it live needs `ANTHROPIC_API_KEY` and a few cents. The tests inject a scripted client so the program runs offline. Its script calls `search_schema` first, then sends fixed SQL for each question (some first attempts are wrong on purpose, and the October query forgets the `status` filter), charts multi-row results and writes the answer. That is why the output below is exactly reproducible, and why a live model will score differently: expect it to avoid the first mistake and perhaps the second, and measure it with this same evaluation. For a free run, swap in a Gemini or Ollama model through the router in [Building agents with real models](#realmodels); the loop and the guards do not change.

The first tab is the whole program; each other tab replaces section 4 with the framework's own agent run, keeps sections 1, 2, 3 and 5 as they are (calling `run_agent(q)` without `client`), and prints the same lines.

::: tabs
@@ Claude SDK
The original: a hand-written loop over `client.messages.create`.

```python
import json, re, sqlite3
from collections import Counter
import anthropic

# ======== 1. the warehouse (a PostgreSQL mart in production) ========
db = sqlite3.connect(":memory:")
db.executescript("""
CREATE TABLE customers (customer_id INTEGER PRIMARY KEY, name TEXT, region TEXT);
CREATE TABLE products  (product_id INTEGER PRIMARY KEY, name TEXT, category TEXT);
CREATE TABLE orders (order_id INTEGER PRIMARY KEY, customer_id INTEGER, product_id INTEGER,
                     order_date TEXT, status TEXT, amount_eur REAL);
INSERT INTO customers VALUES (1,'Acme','EMEA'),(2,'Globex','AMER'),(3,'Initech','EMEA'),(4,'Umbrella','APAC');
INSERT INTO products VALUES (1,'Sensor','hardware'),(2,'Gateway','hardware'),(3,'Cloud plan','software');
INSERT INTO orders VALUES
 (10,1,1,'2026-09-14','completed',300),(11,2,3,'2026-09-20','completed',150),
 (12,3,2,'2026-10-02','refunded',90),(13,1,3,'2026-10-11','completed',120),
 (14,4,1,'2026-10-15','completed',210),(15,2,2,'2026-10-28','completed',80),
 (16,3,3,'2026-11-03','completed',200),(17,4,3,'2026-11-09','cancelled',60),
 (18,1,2,'2026-11-21','completed',40);
""")
SCHEMA_DOCS = {
  "customers": "customers(customer_id, name, region: EMEA|AMER|APAC)",
  "products":  "products(product_id, name, category: hardware|software)",
  "orders":    "orders(order_id, customer_id, product_id, order_date ISO text, "
               "status: completed|refunded|cancelled, amount_eur). Revenue = SUM(amount_eur) "
               "WHERE status = 'completed'.",
}

# ======== 2. tools: what the agent can do ========
def search_schema(query):
    q = set(re.findall(r"[a-z]+", query.lower())) | {"orders"}        # orders is the fact table
    hits = [doc for t, doc in SCHEMA_DOCS.items() if q & set(re.findall(r"[a-z]+", doc.lower()))]
    return "\n".join(hits)

def run_sql(sql):
    s = sql.strip().rstrip(";")
    if ";" in s or not re.match(r"(?i)^\s*(select|with)\b", s):
        raise ValueError("only a single SELECT statement is allowed")
    try:
        db.execute("EXPLAIN " + s)
    except sqlite3.Error as e:
        raise ValueError(f"{e}. Check column names with search_schema.")
    cur = db.execute(s + ("" if re.search(r"(?i)limit\s+\d+$", s) else " LIMIT 200"))
    cols = [d[0] for d in cur.description]
    return {"columns": cols, "rows": cur.fetchall()}

def make_chart(title, labels, values):
    """Return a Vega-Lite spec for the UI plus a text rendering for the transcript."""
    spec = {"$schema": "https://vega.github.io/schema/vega-lite/v5.json", "title": title,
            "data": {"values": [{"x": l, "y": v} for l, v in zip(labels, values)]},
            "mark": "bar", "encoding": {"x": {"field": "x", "type": "nominal"},
                                        "y": {"field": "y", "type": "quantitative"}}}
    top = max(values) or 1
    text = "\n".join(f"{str(l):>8} {'#' * round(20 * v / top)} {v:g}" for l, v in zip(labels, values))
    CHARTS.append(spec)
    return text

TOOLS = {"search_schema": search_schema, "run_sql": run_sql, "make_chart": make_chart}
CHARTS = []

# ======== 3. tool definitions the model sees, and the real model call ========
TOOL_SPECS = [
  {"name": "search_schema", "description": "Describe the tables relevant to a question. Call this first.",
   "input_schema": {"type": "object", "properties": {"query": {"type": "string"}}, "required": ["query"]}},
  {"name": "run_sql", "description": "Run ONE read-only SELECT on the warehouse (SQLite dialect). "
   "Returns columns and rows, or an error message you can fix.",
   "input_schema": {"type": "object", "properties": {"sql": {"type": "string"}}, "required": ["sql"]}},
  {"name": "make_chart", "description": "Draw a bar chart of values already returned by run_sql.",
   "input_schema": {"type": "object", "properties": {"title": {"type": "string"},
       "labels": {"type": "array", "items": {"type": "string"}},
       "values": {"type": "array", "items": {"type": "number"}}}, "required": ["title", "labels", "values"]}},
]
SYSTEM = ("You are a data analyst agent. Use search_schema first, then run_sql. Revenue means completed "
          "orders only. Chart multi-row results with make_chart. Answer in one line that starts with "
          "the question, then a colon, then the numbers, and use only numbers from query results.")

# ======== 4. the agent loop ========
def run_agent(question, client, model="claude-sonnet-5-6", max_steps=8, verbose=False):
    messages = [{"role": "user", "content": question}]
    trace = {"sql": None, "rows": None, "retries": 0}
    for _ in range(max_steps):
        resp = client.messages.create(model=model, max_tokens=2048, system=SYSTEM,
                                      tools=TOOL_SPECS, messages=messages)
        messages.append({"role": "assistant", "content": resp.content})
        if resp.stop_reason != "tool_use":
            return "".join(b.text for b in resp.content if b.type == "text"), trace
        results = []
        for block in resp.content:
            if block.type != "tool_use":
                continue
            try:
                out = TOOLS[block.name](**block.input)
                if block.name == "run_sql":
                    trace.update(sql=block.input["sql"], rows=out["rows"])
                content, err = (json.dumps(out) if isinstance(out, dict) else out), False
            except ValueError as e:
                content, err = f"Error: {e}", True
                trace["retries"] += 1
            if verbose:
                print(f"  {block.name} -> {content.replace(chr(10), ' | ')[:72]}")
            results.append({"type": "tool_result", "tool_use_id": block.id,
                            "content": content, "is_error": err})
        messages.append({"role": "user", "content": results})
    raise RuntimeError("step budget exhausted")

def grounded(answer, rows):
    """Every number in the answer must come from the query result."""
    found = {float(x) for x in re.findall(r"\d+(?:\.\d+)?", answer.split(":", 1)[1])}
    allowed = {float(v) for r in rows for v in r if isinstance(v, (int, float))}
    allowed |= {float(x) for r in rows for v in r if isinstance(v, str) for x in re.findall(r"\d+", v)}
    return found <= allowed

client = anthropic.Anthropic()
answer, trace = run_agent("Revenue by region", client, verbose=True)
print(answer, "| retries:", trace["retries"], "| grounded:", grounded(answer, trace["rows"]))
print(json.dumps(CHARTS[-1]["data"]["values"]))      # what the UI renders as a bar chart

# ======== 5. evaluation: execution accuracy against gold SQL ========
GOLD = {
  "Revenue by region": "SELECT c.region, SUM(o.amount_eur) FROM orders o JOIN customers c USING (customer_id) "
                       "WHERE o.status = 'completed' GROUP BY 1 ORDER BY 2 DESC",
  "How many orders were refunded?": "SELECT COUNT(*) FROM orders WHERE status = 'refunded'",
  "Revenue in October 2026": "SELECT SUM(amount_eur) FROM orders WHERE status = 'completed' "
                             "AND order_date >= '2026-10-01' AND order_date < '2026-11-01'",
  "Top customer by revenue": "SELECT c.name, SUM(o.amount_eur) FROM orders o JOIN customers c USING (customer_id) "
                             "WHERE o.status = 'completed' GROUP BY 1 ORDER BY 2 DESC LIMIT 1",
  "Software revenue per month": "SELECT substr(order_date, 1, 7), SUM(amount_eur) FROM orders "
                                "WHERE product_id IN (SELECT product_id FROM products WHERE category = 'software') "
                                "AND status = 'completed' GROUP BY 1 ORDER BY 1",
  "Average completed order value": "SELECT ROUND(AVG(amount_eur), 2) FROM orders WHERE status = 'completed'",
}

def same_result(pred, gold, ordered):
    norm = lambda rows: [tuple(round(v, 2) if isinstance(v, float) else v for v in r) for r in rows]
    p, g = norm(pred), norm(gold)
    return p == g if ordered else Counter(p) == Counter(g)

def evaluate():
    scores = []
    for q, gold_sql in GOLD.items():
        gold_rows = db.execute(gold_sql).fetchall()
        try:
            answer, trace = run_agent(q, client)
            ok = same_result(trace["rows"], gold_rows, ordered="order by" in gold_sql.lower())
            ok_ground = grounded(answer, trace["rows"])
        except Exception as e:
            ok, ok_ground, trace = False, False, {"retries": 0}
        scores.append((q, ok, ok_ground, trace["retries"]))
        print(f"{'PASS' if ok else 'FAIL'}  retries={trace['retries']}  grounded={ok_ground}  {q}")
        if not ok:
            print(f"      predicted {trace.get('rows')}  expected {gold_rows}")
    ex = sum(s[1] for s in scores) / len(scores)
    print(f"execution accuracy: {ex:.0%} ({sum(s[1] for s in scores)}/{len(scores)})")

evaluate()
```
@@ Claude Agent SDK
Each entry of `TOOL_SPECS` becomes an in-process MCP tool that the model sees as `mcp__analyst__<name>`, and `max_turns=8` is the step budget. The runtime passes numbers on as JSON, so the chart values print as `660` instead of `660.0`.

```python
import asyncio
from claude_agent_sdk import (ClaudeAgentOptions, ResultMessage, create_sdk_mcp_server, query, tool)

trace = {"sql": None, "rows": None, "retries": 0}

def reply(name, **args):
    """Run one tool from section 2. An error becomes text the model can read; run_sql results are kept for the checks."""
    try:
        out = TOOLS[name](**args)
    except ValueError as e:
        trace["retries"] += 1
        return f"Error: {e}"
    if name == "run_sql":
        trace.update(sql=args["sql"], rows=out["rows"])
    return json.dumps(out) if isinstance(out, dict) else out

def reset():
    trace.update(sql=None, rows=None, retries=0)

def sdk_tool(spec):
    """One in-process MCP tool per entry of TOOL_SPECS (section 3); the model sees it as mcp__analyst__<name>."""
    @tool(spec["name"], spec["description"], spec["input_schema"])
    async def run(args):
        return {"content": [{"type": "text", "text": reply(spec["name"], **args)}]}
    return run

options = ClaudeAgentOptions(
    model="claude-sonnet-5-6", system_prompt=SYSTEM, tools=[], max_turns=8,
    mcp_servers={"analyst": create_sdk_mcp_server("analyst", tools=[sdk_tool(s) for s in TOOL_SPECS])},
    allowed_tools=[f"mcp__analyst__{s['name']}" for s in TOOL_SPECS],
)

def run_agent(question):
    reset()
    async def go():
        answer = ""
        async for message in query(prompt=question, options=options):
            if isinstance(message, ResultMessage):
                answer = message.result
        return answer
    return asyncio.run(go()), trace

answer, trace = run_agent("Revenue by region")
print(answer, "| retries:", trace["retries"], "| grounded:", grounded(answer, trace["rows"]))
print(json.dumps(CHARTS[-1]["data"]["values"]))
# Revenue by region: EMEA 660; AMER 230; APAC 210 | retries: 1 | grounded: True
# [{"x": "EMEA", "y": 660.0}, {"x": "AMER", "y": 230.0}, {"x": "APAC", "y": 210.0}]
```
@@ LangGraph
`create_agent` runs the loop, and `recursion_limit` counts graph steps, so 17 allows about 8 model calls. `reply` turns a database error into text, which is what lets the model fix its SQL.

```python
# Section 1 opens SQLite with check_same_thread=False, because this framework runs sync tools in worker threads.
from langchain.agents import create_agent
from langchain.tools import tool
from langchain_anthropic import ChatAnthropic

trace = {"sql": None, "rows": None, "retries": 0}

def reply(name, **args):
    """Run one tool from section 2. An error becomes text the model can read; run_sql results are kept for the checks."""
    try:
        out = TOOLS[name](**args)
    except ValueError as e:
        trace["retries"] += 1
        return f"Error: {e}"
    if name == "run_sql":
        trace.update(sql=args["sql"], rows=out["rows"])
    return json.dumps(out) if isinstance(out, dict) else out

def reset():
    trace.update(sql=None, rows=None, retries=0)

@tool
def search_schema(query: str) -> str:
    """Describe the tables relevant to a question. Call this first."""
    return reply("search_schema", query=query)

@tool
def run_sql(sql: str) -> str:
    """Run ONE read-only SELECT on the warehouse (SQLite dialect). Returns columns and rows, or an error message you can fix."""
    return reply("run_sql", sql=sql)

@tool
def make_chart(title: str, labels: list[str], values: list[float]) -> str:
    """Draw a bar chart of values already returned by run_sql."""
    return reply("make_chart", title=title, labels=labels, values=values)

agent = create_agent(model=ChatAnthropic(model="claude-sonnet-5-6"),      # reads ANTHROPIC_API_KEY
                     tools=[search_schema, run_sql, make_chart], system_prompt=SYSTEM)

def run_agent(question):
    reset()
    result = agent.invoke({"messages": [{"role": "user", "content": question}]},
                          config={"recursion_limit": 17})                 # about 8 model calls
    return result["messages"][-1].text, trace

answer, trace = run_agent("Revenue by region")
print(answer, "| retries:", trace["retries"], "| grounded:", grounded(answer, trace["rows"]))
print(json.dumps(CHARTS[-1]["data"]["values"]))
# Revenue by region: EMEA 660; AMER 230; APAC 210 | retries: 1 | grounded: True
# [{"x": "EMEA", "y": 660.0}, {"x": "AMER", "y": 230.0}, {"x": "APAC", "y": 210.0}]
```
@@ Google ADK
Plain functions are the tools, and `RunConfig(max_llm_calls=8)` is the budget. A `Runner` and a session run the agent, and the final event holds the answer.

```python
import asyncio
from google.adk.agents import Agent
from google.adk.agents.run_config import RunConfig
from google.adk.models.lite_llm import LiteLlm
from google.adk.runners import InMemoryRunner
from google.genai import types

trace = {"sql": None, "rows": None, "retries": 0}

def reply(name, **args):
    """Run one tool from section 2. An error becomes text the model can read; run_sql results are kept for the checks."""
    try:
        out = TOOLS[name](**args)
    except ValueError as e:
        trace["retries"] += 1
        return f"Error: {e}"
    if name == "run_sql":
        trace.update(sql=args["sql"], rows=out["rows"])
    return json.dumps(out) if isinstance(out, dict) else out

def reset():
    trace.update(sql=None, rows=None, retries=0)


def search_schema(query: str) -> str:
    """Describe the tables relevant to a question. Call this first."""
    return reply("search_schema", query=query)


def run_sql(sql: str) -> str:
    """Run ONE read-only SELECT on the warehouse (SQLite dialect). Returns columns and rows, or an error message you can fix."""
    return reply("run_sql", sql=sql)


def make_chart(title: str, labels: list[str], values: list[float]) -> str:
    """Draw a bar chart of values already returned by run_sql."""
    return reply("make_chart", title=title, labels=labels, values=values)

analyst = Agent(name="analyst", model=LiteLlm(model="anthropic/claude-sonnet-5-6"),   # reads ANTHROPIC_API_KEY
                instruction=SYSTEM, tools=[search_schema, run_sql, make_chart])

def run_agent(question):
    reset()
    async def go():
        runner = InMemoryRunner(agent=analyst, app_name="analyst")
        session = await runner.session_service.create_session(app_name="analyst", user_id="u1")
        message = types.Content(role="user", parts=[types.Part(text=question)])
        answer = ""
        async for event in runner.run_async(user_id="u1", session_id=session.id, new_message=message,
                                            run_config=RunConfig(max_llm_calls=8)):
            if event.is_final_response() and event.content:
                answer = event.content.parts[0].text
        return answer
    return asyncio.run(go()), trace

answer, trace = run_agent("Revenue by region")
print(answer, "| retries:", trace["retries"], "| grounded:", grounded(answer, trace["rows"]))
print(json.dumps(CHARTS[-1]["data"]["values"]))
# Revenue by region: EMEA 660; AMER 230; APAC 210 | retries: 1 | grounded: True
# [{"x": "EMEA", "y": 660.0}, {"x": "AMER", "y": 230.0}, {"x": "APAC", "y": 210.0}]
```
@@ OpenAI Agents SDK
`@function_tool` builds each schema from the type hints and docstring, and `max_turns=8` is the budget. Tracing is switched off because it expects an OpenAI key.

```python
# Section 1 opens SQLite with check_same_thread=False, because this framework runs sync tools in worker threads.
from agents import Agent, Runner, function_tool, set_tracing_disabled
from agents.extensions.models.litellm_model import LitellmModel

set_tracing_disabled(True)           # no OpenAI key here, so skip trace upload

trace = {"sql": None, "rows": None, "retries": 0}

def reply(name, **args):
    """Run one tool from section 2. An error becomes text the model can read; run_sql results are kept for the checks."""
    try:
        out = TOOLS[name](**args)
    except ValueError as e:
        trace["retries"] += 1
        return f"Error: {e}"
    if name == "run_sql":
        trace.update(sql=args["sql"], rows=out["rows"])
    return json.dumps(out) if isinstance(out, dict) else out

def reset():
    trace.update(sql=None, rows=None, retries=0)

@function_tool
def search_schema(query: str) -> str:
    """Describe the tables relevant to a question. Call this first."""
    return reply("search_schema", query=query)

@function_tool
def run_sql(sql: str) -> str:
    """Run ONE read-only SELECT on the warehouse (SQLite dialect). Returns columns and rows, or an error message you can fix."""
    return reply("run_sql", sql=sql)

@function_tool
def make_chart(title: str, labels: list[str], values: list[float]) -> str:
    """Draw a bar chart of values already returned by run_sql."""
    return reply("make_chart", title=title, labels=labels, values=values)

analyst = Agent(name="Analyst", instructions=SYSTEM, tools=[search_schema, run_sql, make_chart],
                model=LitellmModel(model="anthropic/claude-sonnet-5-6"))     # reads ANTHROPIC_API_KEY

def run_agent(question):
    reset()
    result = Runner.run_sync(analyst, question, max_turns=8)
    return result.final_output, trace

answer, trace = run_agent("Revenue by region")
print(answer, "| retries:", trace["retries"], "| grounded:", grounded(answer, trace["rows"]))
print(json.dumps(CHARTS[-1]["data"]["values"]))
# Revenue by region: EMEA 660; AMER 230; APAC 210 | retries: 1 | grounded: True
# [{"x": "EMEA", "y": 660.0}, {"x": "AMER", "y": 230.0}, {"x": "APAC", "y": 210.0}]
```
@@ CrewAI
The role, goal and backstory act as the system prompt, so `SYSTEM` goes into the goal, and `max_iter=8` is the budget. `expected_output` asks for the one-line answer format.

```python
# Section 1 opens SQLite with check_same_thread=False, because this framework runs sync tools in worker threads.
from crewai import Agent, Crew, LLM, Task
from crewai.tools import tool

trace = {"sql": None, "rows": None, "retries": 0}

def reply(name, **args):
    """Run one tool from section 2. An error becomes text the model can read; run_sql results are kept for the checks."""
    try:
        out = TOOLS[name](**args)
    except ValueError as e:
        trace["retries"] += 1
        return f"Error: {e}"
    if name == "run_sql":
        trace.update(sql=args["sql"], rows=out["rows"])
    return json.dumps(out) if isinstance(out, dict) else out

def reset():
    trace.update(sql=None, rows=None, retries=0)

@tool("search_schema")
def search_schema(query: str) -> str:
    """Describe the tables relevant to a question. Call this first."""
    return reply("search_schema", query=query)

@tool("run_sql")
def run_sql(sql: str) -> str:
    """Run ONE read-only SELECT on the warehouse (SQLite dialect). Returns columns and rows, or an error message you can fix."""
    return reply("run_sql", sql=sql)

@tool("make_chart")
def make_chart(title: str, labels: list[str], values: list[float]) -> str:
    """Draw a bar chart of values already returned by run_sql."""
    return reply("make_chart", title=title, labels=labels, values=values)

analyst = Agent(
    role="Data analyst agent", goal=SYSTEM, backstory="You answer from query results only.",
    llm=LLM(model="anthropic/claude-sonnet-5-6"),                            # reads ANTHROPIC_API_KEY
    tools=[search_schema, run_sql, make_chart], max_iter=8)

def run_agent(question):
    reset()
    task = Task(description=question, agent=analyst,
                expected_output="One line that starts with the question, then a colon, then the numbers.")
    return Crew(agents=[analyst], tasks=[task]).kickoff().raw, trace

answer, trace = run_agent("Revenue by region")
print(answer, "| retries:", trace["retries"], "| grounded:", grounded(answer, trace["rows"]))
print(json.dumps(CHARTS[-1]["data"]["values"]))
# Revenue by region: EMEA 660; AMER 230; APAC 210 | retries: 1 | grounded: True
# [{"x": "EMEA", "y": 660.0}, {"x": "AMER", "y": 230.0}, {"x": "APAC", "y": 210.0}]
```
@@ PydanticAI
`@analyst.tool_plain` registers each function, and `UsageLimits(request_limit=8)` is the budget.

```python
# Section 1 opens SQLite with check_same_thread=False, because this framework runs sync tools in worker threads.
from pydantic_ai import Agent
from pydantic_ai.usage import UsageLimits

trace = {"sql": None, "rows": None, "retries": 0}

def reply(name, **args):
    """Run one tool from section 2. An error becomes text the model can read; run_sql results are kept for the checks."""
    try:
        out = TOOLS[name](**args)
    except ValueError as e:
        trace["retries"] += 1
        return f"Error: {e}"
    if name == "run_sql":
        trace.update(sql=args["sql"], rows=out["rows"])
    return json.dumps(out) if isinstance(out, dict) else out

def reset():
    trace.update(sql=None, rows=None, retries=0)

analyst = Agent("anthropic:claude-sonnet-5-6", instructions=SYSTEM)         # reads ANTHROPIC_API_KEY

@analyst.tool_plain
def search_schema(query: str) -> str:
    """Describe the tables relevant to a question. Call this first."""
    return reply("search_schema", query=query)

@analyst.tool_plain
def run_sql(sql: str) -> str:
    """Run ONE read-only SELECT on the warehouse (SQLite dialect). Returns columns and rows, or an error message you can fix."""
    return reply("run_sql", sql=sql)

@analyst.tool_plain
def make_chart(title: str, labels: list[str], values: list[float]) -> str:
    """Draw a bar chart of values already returned by run_sql."""
    return reply("make_chart", title=title, labels=labels, values=values)

def run_agent(question):
    reset()
    result = analyst.run_sync(question, usage_limits=UsageLimits(request_limit=8))
    return result.output, trace

answer, trace = run_agent("Revenue by region")
print(answer, "| retries:", trace["retries"], "| grounded:", grounded(answer, trace["rows"]))
print(json.dumps(CHARTS[-1]["data"]["values"]))
# Revenue by region: EMEA 660; AMER 230; APAC 210 | retries: 1 | grounded: True
# [{"x": "EMEA", "y": 660.0}, {"x": "AMER", "y": 230.0}, {"x": "APAC", "y": 210.0}]
```
@@ Microsoft Agent Framework
`@tool` marks the functions and `max_iterations` on the client is the budget. `never_require` skips approval, which is acceptable here because all three tools are read-only.

```python
# Section 1 opens SQLite with check_same_thread=False, because this framework runs sync tools in worker threads.
import asyncio
from agent_framework import Agent, tool
from agent_framework.anthropic import AnthropicClient

trace = {"sql": None, "rows": None, "retries": 0}

def reply(name, **args):
    """Run one tool from section 2. An error becomes text the model can read; run_sql results are kept for the checks."""
    try:
        out = TOOLS[name](**args)
    except ValueError as e:
        trace["retries"] += 1
        return f"Error: {e}"
    if name == "run_sql":
        trace.update(sql=args["sql"], rows=out["rows"])
    return json.dumps(out) if isinstance(out, dict) else out

def reset():
    trace.update(sql=None, rows=None, retries=0)

@tool(approval_mode="never_require")
def search_schema(query: str) -> str:
    """Describe the tables relevant to a question. Call this first."""
    return reply("search_schema", query=query)

@tool(approval_mode="never_require")
def run_sql(sql: str) -> str:
    """Run ONE read-only SELECT on the warehouse (SQLite dialect). Returns columns and rows, or an error message you can fix."""
    return reply("run_sql", sql=sql)

@tool(approval_mode="never_require")
def make_chart(title: str, labels: list[str], values: list[float]) -> str:
    """Draw a bar chart of values already returned by run_sql."""
    return reply("make_chart", title=title, labels=labels, values=values)

client = AnthropicClient(model="claude-sonnet-5-6")                        # reads ANTHROPIC_API_KEY
client.function_invocation_configuration["max_iterations"] = 8             # tool-loop rounds per run
analyst = Agent(client=client, name="analyst", instructions=SYSTEM, tools=[search_schema, run_sql, make_chart])
loop = asyncio.new_event_loop()         # one loop for every call, so the client's connections close cleanly

def run_agent(question):
    reset()
    return loop.run_until_complete(analyst.run(question)).text, trace

answer, trace = run_agent("Revenue by region")
print(answer, "| retries:", trace["retries"], "| grounded:", grounded(answer, trace["rows"]))
print(json.dumps(CHARTS[-1]["data"]["values"]))
# Revenue by region: EMEA 660; AMER 230; APAC 210 | retries: 1 | grounded: True
# [{"x": "EMEA", "y": 660.0}, {"x": "AMER", "y": 230.0}, {"x": "APAC", "y": 210.0}]
```
:::

Output:

```text
  search_schema -> customers(customer_id, name, region: EMEA|AMER|APAC) | orders(order_id, 
  run_sql -> Error: no such column: o.amount. Check column names with search_schema.
  run_sql -> {"columns": ["region", "revenue"], "rows": [["EMEA", 660.0], ["AMER", 23
  make_chart ->     EMEA #################### 660 |     AMER ####### 230 |     APAC ####
Revenue by region: EMEA 660; AMER 230; APAC 210 | retries: 1 | grounded: True
[{"x": "EMEA", "y": 660.0}, {"x": "AMER", "y": 230.0}, {"x": "APAC", "y": 210.0}]
PASS  retries=1  grounded=True  Revenue by region
PASS  retries=0  grounded=True  How many orders were refunded?
FAIL  retries=0  grounded=True  Revenue in October 2026
      predicted [(500.0,)]  expected [(410.0,)]
PASS  retries=0  grounded=True  Top customer by revenue
PASS  retries=0  grounded=True  Software revenue per month
PASS  retries=0  grounded=True  Average completed order value
execution accuracy: 83% (5/6)
```

Three lessons are in that output. First, **self-correction worked**: the first query used a column that does not exist, the database error went back to the model, and the second query succeeded. Second, the October question **failed silently**: the model forgot `status = 'completed'` and counted a refunded order, and nothing in the run itself noticed. Only the comparison with gold SQL caught it. Third, the failed answer was still **grounded**: every number came from a query. Groundedness checks that the answer reports the query faithfully; it says nothing about whether the query was right. You need both checks.

**Execution accuracy (EX)** is the standard metric from Spider and BIRD: run the predicted and gold SQL on the same database and compare the results, not the SQL text. Two different queries (a join or an `IN` subquery, as in the "Software revenue" case) are equally right if they return the same rows. Compare as **multisets** (order-insensitive) unless the gold query has `ORDER BY`, round floats, and ignore column names.

> **Pitfall:** An evaluation set made of questions the developer invented while building. It tests what the agent already does well. Take questions from real users (the Slack channel where people ask the data team, or the agent's own logs), have an analyst write the gold SQL, and include ambiguous and unanswerable questions with the expected behaviour ("ask which region", "say the data does not exist").

> **Tip:** Keep the evaluation runnable in CI against a small, fixed snapshot of the warehouse (a DuckDB or PostgreSQL dump with the same schema), so results do not change because data changed. Run it on every prompt, model, schema-description or few-shot change, and block the merge when EX drops.

::: deeper
**Making the harness production grade.**

- **Test suites, not single databases.** A wrong query can return the right answer by luck on one database (a missing filter that happens not to matter today). Spider's test-suite evaluation runs each pair on several database variants to remove these false passes. On your warehouse, add a few rows designed to break common mistakes (a refunded order, a customer with no orders, a duplicate key) to the test snapshot.
- **Categories of failure.** Tag each failure: schema linking (wrong table), value (`'Europe'` vs `'EMEA'`), logic (missing filter, wrong join), time (wrong date range), aggregation (double count), and ambiguity. The category tells you which layer to fix: descriptions, the value index, examples, the semantic layer, or a clarifying question.
- **More than EX.** Track retries per question, model calls, tokens and latency (an agent that reaches the right answer after four retries is slow and expensive), the share of questions answered through the semantic layer, and clarification rate. The [Evaluation and observability](#eval) section covers traces, LLM judges for the written part of the answer and online monitoring with Langfuse or Phoenix.
- **Variance.** Real models are not deterministic. Run each question several times (three to five) and report the mean and the spread; a change of two questions out of fifty is often noise.

**Answer quality beyond the number.** A good answer states the interpretation ("revenue means completed orders, in EUR, by order date"), shows the SQL, gives the number with its unit and period, and adds a caveat when data is incomplete (today's partition still loading). Put these rules in the system prompt and check them with a rubric in evaluation.

**Charts.** Let the model choose the chart type from a short list (bar for categories, line for time, table for many columns) and produce a Vega-Lite spec, which the UI renders. Never let it invent data for the chart: the chart tool should take a result handle from `run_sql`, not raw numbers typed by the model. In the example the model passes the values, which keeps it short; a real system passes the handle.

**Clarifying questions.** "Who are our best customers?" has no single SQL. A good agent asks one short question ("by revenue or by order count, and over what period?") or states a default and its assumption. Include such questions in the evaluation set with the expected behaviour.

> **Interview:** "Walk me through an end-to-end analyst agent you would build." A tool-use loop with three tools: schema search over a catalog index, guarded SQL (single `SELECT`, `EXPLAIN`, read-only role, timeout, row cap) and a chart tool that takes result handles. Governed metrics through MetricFlow or Cube first, text-to-SQL as fallback. Errors return as tool results so the model self-corrects, bounded by a step budget. The answer must be grounded in query results and include the SQL. Before launch, fifty to a hundred real questions with analyst-written gold SQL, scored by execution accuracy on a fixed snapshot in CI, with failures categorised; after launch, traces and user feedback feed new questions into the set.

> **Interview:** "What is execution accuracy and what are its weaknesses?" Run predicted and gold SQL and compare result sets. It accepts any correct SQL, unlike exact match. Its weaknesses: false passes when a wrong query returns the right result on the current data (use several database variants or adversarial rows), sensitivity to row order and float rounding (normalise), and no view on the written answer, cost or latency, which need separate checks.
:::

::: check
?? Why compare result sets rather than SQL text?
Many different queries are correct for the same question (a join or a subquery, different aliases). Comparing results accepts all of them and rejects any that compute something different.

?? The agent's answer is grounded (every number came from a query) but wrong. How can that happen?
The query itself was wrong, for example a missing `status = 'completed'` filter. Groundedness checks that the answer reports the query faithfully, not that the query answers the question; execution accuracy against gold SQL is needed for that.

?? Why run the evaluation on a fixed snapshot of the warehouse?
So results change only when the agent changes. Gold answers computed on live data drift as data loads, which makes scores noisy and failures hard to reproduce.
:::

::: resources
- Docs: [Tool use with Claude](https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview) · `tool_use`, `tool_result` and `is_error` blocks
- Repo: [Test-suite SQL evaluation](https://github.com/taoyds/test-suite-sql-eval) · execution accuracy over distilled database variants
- Docs: [Spider 2.0](https://spider2-sql.github.io/) · enterprise text-to-SQL tasks, including dbt and Snowflake variants
- Blog: [Your AI product needs evals](https://hamel.dev/blog/posts/evals/) · Hamel Husain on building evaluation from real failures
- Docs: [Vega-Lite](https://vega.github.io/vega-lite/) · the chart grammar the chart tool emits
- Blog: [Building effective agents](https://www.anthropic.com/engineering/building-effective-agents) · when a workflow is enough and when an agent loop helps
- Video: [AI Data Agent with Gemini API | Build with Google AI](https://www.youtube.com/watch?v=pj5mRDy9lG8) · Google for Developers, a data agent built on the Gemini API
:::

## Agents that run data platforms

The second kind of data agent does not answer business questions; it helps run the platform. Pipelines fail at 3 a.m., tests break after a source change, tables lack documentation, and nobody remembers which dashboard reads which model. These are tasks with clear inputs (logs, run artifacts, metadata) and well-known procedures (runbooks), which makes them good ground for agents, as long as the agent's power to change things is tightly limited.

The two topics follow the order of an on-call week: first incidents (triage, log analysis, remediation), then the slower work that prevents them (profiling, tests, documentation and lineage).

### Agents for pipeline operations

::: plain
A pipeline operations agent is a very fast on-call assistant. When a DAG fails, it reads the logs, checks whether other pipelines failed the same way, looks up the runbook and tells the engineer: "five loads failed because the database host timed out; one retry is safe, the rest need you". It does the reading and the first diagnosis, which takes humans most of the time, and leaves risky decisions to people. Like a junior on-call engineer, it may restart a task, but it may not drop a table.
:::

**What the agent does in an incident.** The figure shows the flow. Each step uses read-only tools, until the last:

[[fig:dataagents_triage]]

1. **Collect.** Failed task instances and their logs from the Airflow REST API, `run_results.json` from dbt, failed stages from the Spark History Server REST API (`/api/v1/applications/{app_id}/stages?status=failed`), consumer lag from Kafka (`kafka-consumer-groups.sh --describe`, or the Admin API), and recent deploys from Git.
2. **Reduce to a signature.** Strip variable parts (IPs, counts, timestamps, ids) from the error line, so the same fault in five DAGs becomes one group. This is log analysis's oldest trick, and it does more for on-call load than any model.
3. **Classify.** Match the signature against the team's runbook rules: transient infrastructure, data quality, schema change, resource limits, upstream late. The model helps with unknown signatures by summarising the log and proposing a class, with the evidence.
4. **Act within policy.** Only allowlisted, idempotent actions run automatically (retry a task that has retries left); everything else becomes an approval request or a ticket with the evidence attached.

**From scratch: the deterministic core.** The program groups failures by signature and classifies them with runbook rules. Notice that `load_orders` already used all its retries, so even a "transient" fault goes to a human: the same host has failed three times, and a fourth retry will not help.

```python
import re
from collections import defaultdict

# ---- what the Airflow API returns for failed task instances (trimmed) ----
FAILED = [
  {"dag_id": "orders_daily", "task_id": "load_orders", "try_number": 3, "max_tries": 3,
   "log": "INFO Starting load\nERROR psycopg.OperationalError: connection to server at "
          "\"10.0.4.17\", port 5432 failed: Connection timed out\nINFO Task failed"},
  {"dag_id": "billing_daily", "task_id": "load_invoices", "try_number": 1, "max_tries": 3,
   "log": "INFO Starting load\nERROR psycopg.OperationalError: connection to server at "
          "\"10.0.4.17\", port 5432 failed: Connection timed out"},
  {"dag_id": "orders_daily", "task_id": "dbt_build", "try_number": 1, "max_tries": 1,
   "log": "Failure in test not_null_orders_customer_id (models/marts/schema.yml)\n"
          "  Got 1312 results, configured to fail if != 0"},
  {"dag_id": "events_hourly", "task_id": "spark_sessionize", "try_number": 2, "max_tries": 2,
   "log": "ERROR org.apache.spark.sql.AnalysisException: [UNRESOLVED_COLUMN] "
          "A column with name `device_id` cannot be resolved. Did you mean `deviceId`?"},
]

def signature(log):
    """The error line with variable parts removed, so the same fault groups together."""
    lines = [l for l in log.splitlines() if re.search(r"ERROR|Failure|Exception", l)]
    line = lines[-1] if lines else log.splitlines()[-1]
    line = re.sub(r'"[\d.]+"|\b\d+\b', "<n>", line)          # IPs, counts, ports, ids
    return re.sub(r"^\s*(ERROR|INFO)\s+", "", line)[:120]

# ---- known failure classes: the runbook, written by the team ----
RULES = [
  (r"Connection timed out|connection reset|could not connect", "transient-infra", "retry"),
  (r"Failure in test|Got <n> results", "data-quality", "quarantine-and-page"),
  (r"UNRESOLVED_COLUMN|AnalysisException|does not exist", "schema-change", "open-ticket"),
]
SAFE_AUTO = {"retry"}               # the only action the agent may take without a human

def triage(failures):
    groups = defaultdict(list)
    for f in failures:
        groups[signature(f["log"])].append(f)
    plan = []
    for sig, items in groups.items():
        cls, action = next(((c, a) for p, c, a in RULES if re.search(p, sig)), ("unknown", "page-human"))
        for f in items:
            auto = action in SAFE_AUTO and f["try_number"] < f["max_tries"]
            plan.append({"task": f"{f['dag_id']}.{f['task_id']}", "class": cls,
                         "action": action if auto or action not in SAFE_AUTO else "page-human",
                         "needs_approval": not auto, "signature": sig, "shared_by": len(items)})
    return plan

for p in triage(FAILED):
    flag = "auto" if not p["needs_approval"] else "APPROVAL"
    print(f"{p['task']:<32} {p['class']:<16} {p['action']:<20} {flag:<8} x{p['shared_by']}")
print(triage(FAILED)[0]["signature"])
```

```text
orders_daily.load_orders         transient-infra  page-human           APPROVAL x2
billing_daily.load_invoices      transient-infra  retry                auto     x2
orders_daily.dbt_build           data-quality     quarantine-and-page  APPROVAL x1
events_hourly.spark_sessionize   schema-change    open-ticket          APPROVAL x1
psycopg.OperationalError: connection to server at <n>, port <n> failed: Connection timed out
```

The model's role sits around this core: it writes the incident summary from the grouped evidence ("two loads failed against PostgreSQL host 10.0.4.17 with connection timeouts since 02:10; the billing load can retry; orders exhausted its retries; check the host"), proposes a class for signatures no rule matches, and drafts the ticket. The rules decide what may happen automatically. That split (model for reading and writing, rules for acting) is the pattern to explain in an interview.

**Real tools.** Airflow 3 serves its stable REST API at `/api/v2` and authenticates with a JWT obtained from the API server's `/auth/token` endpoint. These are the calls an operations agent needs; the write call is dry-run first, and its result is shown to a human before running it for real. The dbt part parses `run_results.json`, which every `dbt build` writes to `target/`:

```python
import json, urllib.request

AIRFLOW = "http://airflow-api.internal:8080/api/v2"   # Airflow 3 API server

def af(method, path, token, body=None):
    req = urllib.request.Request(AIRFLOW + path, method=method,
                                 data=json.dumps(body).encode() if body else None,
                                 headers={"Authorization": f"Bearer {token}",
                                          "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=10) as r:
        return json.load(r)

# read-only tools: the agent may call these freely
def failed_tasks(dag_id, run_id, token):
    return af("GET", f"/dags/{dag_id}/dagRuns/{run_id}/taskInstances?state=failed", token)

def task_log(dag_id, run_id, task_id, try_number, token):
    return af("GET", f"/dags/{dag_id}/dagRuns/{run_id}/taskInstances/{task_id}/logs/{try_number}", token)

# a write tool: always dry_run first, show the result to a human, then run for real
def clear_failed(dag_id, run_id, task_ids, token, dry_run=True):
    return af("POST", f"/dags/{dag_id}/clearTaskInstances", token,
              {"dag_run_id": run_id, "task_ids": task_ids, "only_failed": True, "dry_run": dry_run})

# dbt writes target/run_results.json after every run; failed tests and models are in it
RUN_RESULTS = json.loads("""{"results": [
  {"unique_id": "model.shop.fct_orders", "status": "success", "message": "SELECT 48210", "failures": null},
  {"unique_id": "test.shop.not_null_orders_customer_id.5f2a", "status": "fail",
   "message": "Got 1312 results, configured to fail if != 0", "failures": 1312},
  {"unique_id": "model.shop.fct_sessions", "status": "skipped", "message": null, "failures": null}]}""")
bad = [(r["unique_id"], r["status"], r["message"]) for r in RUN_RESULTS["results"]
       if r["status"] in ("error", "fail", "warn", "skipped")]
for b in bad:
    print(b)
```

```text
('test.shop.not_null_orders_customer_id.5f2a', 'fail', 'Got 1312 results, configured to fail if != 0')
('model.shop.fct_sessions', 'skipped', None)
```

dbt Labs also publishes an MCP server (`dbt-mcp`) that exposes project metadata, lineage, the Semantic Layer and CLI commands such as `dbt build` and `dbt test`; community MCP servers wrap the Airflow API. Read their code before installing them, and give their credentials the same limits you would give a junior engineer.

> **Pitfall:** Auto-remediation that hides problems. An agent that retries every failure until it passes turns a broken source into a silent data gap, and a retry of a non-idempotent task (an append without deduplication) duplicates data. Retry only tasks that are idempotent and have retries left, cap automatic actions per hour, and always report what was done.

> **Tip:** Write the runbook as data, not prose: a table of signature patterns, class, owner, allowed action and link to the human runbook. The agent reads it, the on-call engineer reads it, and every incident that needed a human becomes a new row.

::: deeper
**Where auto-remediation must stop.** A useful rule is **reversible, idempotent and bounded**. Retrying an idempotent task, clearing a sensor, pausing a DAG that is failing in a loop, or scaling a Kafka consumer group within limits are reversible. Backfills, deleting partitions, changing schemas, rotating credentials and editing dbt models are not; they go through approval or a pull request. The [Production engineering, security and cost](#production) section covers approval flows and blast-radius limits in general; for data platforms the specific risks are duplicated or deleted data and silent gaps.

**Log analysis at scale.** Logs are large and noisy. Do not send a whole task log to the model. Extract the last error block and its stack trace, the first lines that mention `ERROR` or `Exception`, and the task's parameters; cap the size; and redact secrets (connection strings, tokens) before anything goes to a model, especially a hosted one. On-prem, logs usually already flow to OpenSearch or Loki; the agent's tool queries them by DAG, task and time window instead of reading files.

**Correlation is the valuable part.** Incidents rarely have one symptom. A slow Kafka consumer, late files and failing loads may all come from one disk-full broker. Give the agent tools that look across systems for the same time window (Prometheus alerts, Kafka lag, Airflow failures, recent deploys), and ask it for a timeline and the first event, not just a summary of one log.

**Assistants for building, not only operating.** The same tools help engineers write pipelines: generating an Airflow DAG from a description, converting cron jobs, writing a dbt model from a sample query, or explaining a slow Spark stage from its event log. Treat generated code like any other contribution: a pull request with tests, reviewed by a person, deployed by CI.

**Evaluate the triage agent.** Replay past incidents: give the agent the logs and artifacts from each one and compare its class, group and proposed action with what the on-call engineer actually did. Measure precision of automatic actions (they must almost never be wrong) more strictly than recall.

> **Interview:** "Would you let an agent auto-fix failed pipelines?" Only for a small allowlist of reversible, idempotent actions, such as retrying a task with retries left or clearing a stuck sensor, with a rate limit and a report of everything it did. The agent's main value is triage: collecting logs and artifacts through read-only tools, grouping failures by signature, matching the runbook and writing a summary with evidence. Anything that changes data or code (backfills, deletes, schema or model changes) goes to a human approval or a pull request. I would evaluate it by replaying past incidents.

> **Interview:** "How would you build an Airflow and dbt incident assistant?" Read-only tools over the Airflow REST API (failed task instances, logs), dbt's `run_results.json` and `manifest.json` for failed tests and downstream impact, and the log store. A deterministic layer for signatures and runbook rules, the model for summaries and unknown errors, and a dry-run-first clear action behind approval. It posts one message per incident, not per failed task, to the on-call channel with the evidence, the impacted downstream models and dashboards, and the proposed next step.
:::

::: check
?? Why reduce errors to signatures before involving a model?
The same fault often breaks many tasks. Removing variable parts (IPs, counts, ids) groups them into one incident, which cuts noise and cost, and lets runbook rules match reliably. The model then works on a few groups instead of hundreds of logs.

?? What makes an action safe to automate?
It is reversible, idempotent and bounded: retrying an idempotent task with retries left, clearing a sensor, pausing a looping DAG. Backfills, deletes, schema changes and code changes need human approval.

?? Why should the clear-task call use `dry_run` first?
It returns which task instances would be cleared, including downstream ones, without changing anything, so a human (or a policy) can check the scope before the real call.
:::

::: resources
- Docs: [Airflow REST API reference](https://airflow.apache.org/docs/apache-airflow/stable/stable-rest-api-ref.html) · task instances, logs and clearing in the v2 API
- Docs: [dbt run_results.json](https://docs.getdbt.com/reference/artifacts/run-results-json) · status, timing and failures of every node
- Repo: [dbt MCP server](https://github.com/dbt-labs/dbt-mcp) · project metadata, lineage, Semantic Layer and CLI commands over MCP
- Docs: [Spark monitoring and REST API](https://spark.apache.org/docs/latest/monitoring.html) · History Server endpoints for jobs, stages and executors
- Docs: [Kafka operations: consumer groups](https://kafka.apache.org/documentation/#basic_ops_consumer_group) · checking lag and group state
- Book: [Site Reliability Engineering: Emergency Response](https://sre.google/sre-book/emergency-response/) · how incidents are handled, which agents should support, not replace
:::

### Data quality, documentation and lineage agents

::: plain
Every data team has the same backlog: tables without tests, columns without descriptions, and nobody sure what breaks if a column changes. Agents are good at this kind of patient, repetitive work, provided the facts come from the data itself. Think of a careful intern with a profiling tool: it measures each column, suggests tests and descriptions, and traces dependencies, and a senior engineer reviews the pull request.
:::

**Profiling first, model second.** A data quality agent must not guess what a column contains; it measures. Profiling is plain SQL: row counts, null rates, distinct counts, minimum and maximum, the top values of low-cardinality columns. The model then reasons over the profile, the column names and the SQL that builds the table. This order matters: a model asked "what tests should `stg_orders` have?" without a profile invents plausible tests; with a profile, it proposes tests the data supports.

**From scratch: profile, propose tests, document, trace lineage.** The program profiles a staging table, turns the profile into dbt test proposals with simple rules, checks a model-drafted description against the profile, and walks dbt's lineage to find which dashboards depend on the table.

Only `draft_docs` changes: the first tab is the whole program, and each other tab swaps the model call for the framework's own structured-output feature, with a Pydantic class in place of the JSON schema.

::: tabs
@@ Claude SDK
The original: `output_config` with a JSON schema on `client.messages.create`.

```python
import json, sqlite3
from collections import deque
import anthropic

db = sqlite3.connect(":memory:")
db.executescript("""
CREATE TABLE stg_orders (order_id INTEGER, customer_id INTEGER, status TEXT, amount_eur REAL, coupon TEXT);
INSERT INTO stg_orders VALUES (1,10,'completed',120,NULL),(2,11,'completed',80,'AUTUMN'),
  (3,10,'refunded',50,NULL),(4,12,'completed',200,NULL),(5,NULL,'cancelled',60,NULL),(6,13,'completed',40,'AUTUMN');
""")

def profile(table):
    """The facts a data-quality agent reasons from. Computed by SQL, never guessed by the model."""
    n = db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
    out = {}
    for _, col, typ, *_ in db.execute(f"PRAGMA table_info({table})"):
        nulls, distinct, lo, hi = db.execute(
            f"SELECT SUM({col} IS NULL), COUNT(DISTINCT {col}), MIN({col}), MAX({col}) FROM {table}").fetchone()
        top = db.execute(f"SELECT {col}, COUNT(*) FROM {table} WHERE {col} IS NOT NULL "
                         f"GROUP BY 1 ORDER BY 2 DESC LIMIT 5").fetchall()
        out[col] = {"type": typ, "null_pct": round(100 * nulls / n, 1), "distinct": distinct,
                    "min": lo, "max": hi, "values": [v for v, _ in top] if distinct <= 5 else None}
    return n, out

def propose_tests(n, prof):
    """Rules turn the profile into dbt test proposals; a human reviews the pull request."""
    tests = {}
    for col, p in prof.items():
        t = []
        if p["null_pct"] == 0:
            t.append("not_null")
        if col.endswith("_id") and p["distinct"] == n and p["null_pct"] == 0:
            t.append("unique")
        if p["type"] == "TEXT" and p["values"] and p["null_pct"] == 0:
            t.append({"accepted_values": {"arguments": {"values": sorted(p["values"])}}})
        if p["type"] in ("REAL", "INTEGER") and col.startswith("amount") and p["min"] >= 0:
            t.append({"dbt_utils.expression_is_true": {"arguments": {"expression": ">= 0"}}})
        tests[col] = t
    return tests

n, prof = profile("stg_orders")
print(n, prof["customer_id"])
for col, t in propose_tests(n, prof).items():
    print(f"  - name: {col}\n    data_tests: {t}")

# ---- lineage: dbt's manifest.json has parent and child maps; exposures are dashboards ----
CHILD_MAP = {
  "source.shop.raw.orders": ["model.shop.stg_orders"],
  "model.shop.stg_orders": ["model.shop.fct_orders", "test.shop.not_null_stg_orders_order_id"],
  "model.shop.fct_orders": ["model.shop.agg_revenue_daily", "model.shop.customer_ltv"],
  "model.shop.agg_revenue_daily": ["exposure.shop.finance_dashboard"],
  "model.shop.customer_ltv": ["exposure.shop.churn_model"],
}

def downstream(node):
    seen, queue, order = set(), deque([(node, 0)]), []
    while queue:
        cur, depth = queue.popleft()
        for child in CHILD_MAP.get(cur, []):
            if child not in seen and not child.startswith("test."):
                seen.add(child); order.append((depth + 1, child)); queue.append((child, depth + 1))
    return order

print([c for d, c in downstream("model.shop.stg_orders") if c.startswith("exposure.")])

# ---- documentation: the model drafts, a check rejects claims the evidence does not support ----
import re
client = anthropic.Anthropic()          # reads ANTHROPIC_API_KEY
DRAFT = {"format": {"type": "json_schema", "schema": {
    "type": "object", "additionalProperties": False,
    "properties": {"customer_id": {"type": "string"}, "coupon": {"type": "string"}},
    "required": ["customer_id", "coupon"]}}}

def draft_docs(n, prof):
    """Haiku drafts one-sentence column descriptions from the measured profile; it is not asked to know the history."""
    facts = json.dumps({c: prof[c] for c in ("customer_id", "coupon")})
    resp = client.messages.create(
        model="claude-haiku-5-5", max_tokens=300, output_config=DRAFT,
        messages=[{"role": "user", "content": f"Table stg_orders has {n} rows. Column profiles: {facts}. "
                   "Write one sentence per column for the data catalog. Use only these facts."}])
    return json.loads(resp.content[0].text)

def unsupported(text, p, n):
    facts = {str(p["null_pct"]), str(p["distinct"]), str(n)} | {str(v) for v in (p["values"] or [])}
    facts |= {str(round(p["null_pct"] * n / 100))}                  # "4 of 6" is a count of nulls
    claims = set(re.findall(r"\b[A-Z]{3,}\b|\d+(?:\.\d+)?", text))
    return sorted(claims - facts)

for col, text in draft_docs(n, prof).items():
    print(col, "unsupported:", unsupported(text, prof[col], n))
```
@@ Claude Agent SDK
`output_format` takes the JSON schema and the data arrives as `structured_output` on the result message. The runtime returns it through a tool call, so `max_turns` is 5 rather than 1.

```python
import asyncio
from claude_agent_sdk import ClaudeAgentOptions, ResultMessage, query
from pydantic import BaseModel

class ColumnDocs(BaseModel):
    customer_id: str
    coupon: str

def draft_docs(n, prof):
    """Haiku drafts one-sentence column descriptions from the measured profile; it is not asked to know the history."""
    facts = json.dumps({c: prof[c] for c in ("customer_id", "coupon")})
    prompt = (f"Table stg_orders has {n} rows. Column profiles: {facts}. "
              "Write one sentence per column for the data catalog. Use only these facts.")
    options = ClaudeAgentOptions(
        model="claude-haiku-5-5", tools=[], max_turns=5,
        output_format={"type": "json_schema", "schema": ColumnDocs.model_json_schema()})
    async def ask():
        docs = {}
        async for message in query(prompt=prompt, options=options):
            if isinstance(message, ResultMessage):
                docs = ColumnDocs.model_validate(message.structured_output).model_dump()
        return docs
    return asyncio.run(ask())
```
@@ LangGraph
`response_format=ColumnDocs` on `create_agent`; the parsed object is `result["structured_response"]`.

```python
from langchain.agents import create_agent
from langchain_anthropic import ChatAnthropic
from pydantic import BaseModel

class ColumnDocs(BaseModel):
    customer_id: str
    coupon: str

writer = create_agent(model=ChatAnthropic(model="claude-haiku-5-5", max_tokens=300),   # reads ANTHROPIC_API_KEY
                      tools=[], response_format=ColumnDocs)

def draft_docs(n, prof):
    """Haiku drafts one-sentence column descriptions from the measured profile; it is not asked to know the history."""
    facts = json.dumps({c: prof[c] for c in ("customer_id", "coupon")})
    prompt = (f"Table stg_orders has {n} rows. Column profiles: {facts}. "
              "Write one sentence per column for the data catalog. Use only these facts.")
    result = writer.invoke({"messages": [{"role": "user", "content": prompt}]})
    return result["structured_response"].model_dump()
```
@@ Google ADK
`output_schema=ColumnDocs` makes the final reply a JSON string, which the class then validates.

```python
import asyncio
from google.adk.agents import Agent
from google.adk.models.lite_llm import LiteLlm
from google.adk.runners import InMemoryRunner
from google.genai import types
from pydantic import BaseModel

class ColumnDocs(BaseModel):
    customer_id: str
    coupon: str

writer = Agent(name="doc_writer", model=LiteLlm(model="anthropic/claude-haiku-5-5"),   # reads ANTHROPIC_API_KEY
               instruction="Write catalog descriptions using only the facts given.", output_schema=ColumnDocs)

def draft_docs(n, prof):
    """Haiku drafts one-sentence column descriptions from the measured profile; it is not asked to know the history."""
    facts = json.dumps({c: prof[c] for c in ("customer_id", "coupon")})
    prompt = (f"Table stg_orders has {n} rows. Column profiles: {facts}. "
              "Write one sentence per column for the data catalog. Use only these facts.")
    async def ask():
        runner = InMemoryRunner(agent=writer, app_name="docs")
        session = await runner.session_service.create_session(app_name="docs", user_id="u1")
        message = types.Content(role="user", parts=[types.Part(text=prompt)])
        docs = {}
        async for event in runner.run_async(user_id="u1", session_id=session.id, new_message=message):
            if event.is_final_response():
                docs = ColumnDocs.model_validate_json(event.content.parts[0].text).model_dump()
        return docs
    return asyncio.run(ask())
```
@@ OpenAI Agents SDK
`output_type=ColumnDocs`; the final output is already a `ColumnDocs` object.

```python
from agents import Agent, ModelSettings, Runner, set_tracing_disabled
from agents.extensions.models.litellm_model import LitellmModel
from pydantic import BaseModel

set_tracing_disabled(True)           # no OpenAI key here, so skip trace upload

class ColumnDocs(BaseModel):
    customer_id: str
    coupon: str

writer = Agent(name="Doc writer", instructions="Write catalog descriptions using only the facts given.",
               model=LitellmModel(model="anthropic/claude-haiku-5-5"),      # reads ANTHROPIC_API_KEY
               model_settings=ModelSettings(max_tokens=300), output_type=ColumnDocs)

def draft_docs(n, prof):
    """Haiku drafts one-sentence column descriptions from the measured profile; it is not asked to know the history."""
    facts = json.dumps({c: prof[c] for c in ("customer_id", "coupon")})
    prompt = (f"Table stg_orders has {n} rows. Column profiles: {facts}. "
              "Write one sentence per column for the data catalog. Use only these facts.")
    return Runner.run_sync(writer, prompt).final_output.model_dump()
```
@@ CrewAI
`output_pydantic=ColumnDocs` on the `Task`; the object is on `result.pydantic`.

```python
from crewai import Agent, Crew, LLM, Task
from pydantic import BaseModel

class ColumnDocs(BaseModel):
    customer_id: str
    coupon: str

writer = Agent(role="Catalog writer", goal="Write catalog descriptions using only the facts given.",
               backstory="You document warehouse tables.",
               llm=LLM(model="anthropic/claude-haiku-5-5", max_tokens=300))     # reads ANTHROPIC_API_KEY

def draft_docs(n, prof):
    """Haiku drafts one-sentence column descriptions from the measured profile; it is not asked to know the history."""
    facts = json.dumps({c: prof[c] for c in ("customer_id", "coupon")})
    prompt = (f"Table stg_orders has {n} rows. Column profiles: {facts}. "
              "Write one sentence per column for the data catalog. Use only these facts.")
    task = Task(description=prompt,
                expected_output="One sentence per column.", agent=writer, output_pydantic=ColumnDocs)
    return Crew(agents=[writer], tasks=[task]).kickoff().pydantic.model_dump()
```
@@ PydanticAI
`output_type=ColumnDocs`; the reply is validated before it is returned.

```python
from pydantic import BaseModel
from pydantic_ai import Agent

class ColumnDocs(BaseModel):
    customer_id: str
    coupon: str

writer = Agent("anthropic:claude-haiku-5-5", output_type=ColumnDocs, model_settings={"max_tokens": 300},   # reads ANTHROPIC_API_KEY
               instructions="Write catalog descriptions using only the facts given.")

def draft_docs(n, prof):
    """Haiku drafts one-sentence column descriptions from the measured profile; it is not asked to know the history."""
    facts = json.dumps({c: prof[c] for c in ("customer_id", "coupon")})
    prompt = (f"Table stg_orders has {n} rows. Column profiles: {facts}. "
              "Write one sentence per column for the data catalog. Use only these facts.")
    return writer.run_sync(prompt).output.model_dump()
```
@@ Microsoft Agent Framework
`options={"response_format": ColumnDocs}` on `run`; the parsed object is `result.value`.

```python
import asyncio
from agent_framework import Agent
from agent_framework.anthropic import AnthropicClient
from pydantic import BaseModel

class ColumnDocs(BaseModel):
    customer_id: str
    coupon: str

writer = Agent(client=AnthropicClient(model="claude-haiku-5-5"), name="doc_writer",     # reads ANTHROPIC_API_KEY
               instructions="Write catalog descriptions using only the facts given.")
loop = asyncio.new_event_loop()         # one loop for every call, so the client's connections close cleanly

def draft_docs(n, prof):
    """Haiku drafts one-sentence column descriptions from the measured profile; it is not asked to know the history."""
    facts = json.dumps({c: prof[c] for c in ("customer_id", "coupon")})
    prompt = (f"Table stg_orders has {n} rows. Column profiles: {facts}. "
              "Write one sentence per column for the data catalog. Use only these facts.")
    result = loop.run_until_complete(writer.run(prompt,
                                                options={"response_format": ColumnDocs}))
    return result.value.model_dump()
```
:::

```text
6 {'type': 'INTEGER', 'null_pct': 16.7, 'distinct': 4, 'min': 10, 'max': 13, 'values': [10, 13, 12, 11]}
  - name: order_id
    data_tests: ['not_null', 'unique']
  - name: customer_id
    data_tests: []
  - name: status
    data_tests: ['not_null', {'accepted_values': {'arguments': {'values': ['cancelled', 'completed', 'refunded']}}}]
  - name: amount_eur
    data_tests: ['not_null', {'dbt_utils.expression_is_true': {'arguments': {'expression': '>= 0'}}}]
  - name: coupon
    data_tests: []
['exposure.shop.finance_dashboard', 'exposure.shop.churn_model']
customer_id unsupported: ['2024']
coupon unsupported: []
```

The description draft is a Claude Haiku 5.5 call with a structured reply and needs `ANTHROPIC_API_KEY`; the last two lines are real output of this code on `anthropic` 2.14.0 against a scripted local HTTP transport (one `claude-haiku-5-5` request), so no key or network was used. The reply was scripted to include a claim with no evidence ("since 2024"); a live Haiku told to use only the facts may not, and then the check passes silently. The profile, test rules and lineage lines are plain SQL and Python and do not depend on the model.

Look at the details. `customer_id` gets no `not_null` test, because 16.7% of rows are null today; that is a finding for a human (is it a bug or are these guest orders?), not something to encode as a test. `unique` is proposed only for `_id` columns, because in a small sample every amount is distinct too, and "unique amounts" is a classic false test. The description check rejects "since 2024", a fact the model added without evidence. And the lineage walk answers the question every engineer asks before a change: changing `stg_orders` reaches the finance dashboard and the churn model.

**Test generation in practice.** The agent writes the proposals into the model's YAML (`data_tests:`, with `arguments:` as in dbt 1.10 and later) and opens a pull request. CI runs `dbt build` on the branch; a reviewer accepts, edits or rejects each test. Beyond dbt's built-in tests, the same profile can feed Great Expectations expectations, Soda checks or OpenMetadata's test suites, all open source.

**Documentation generation.** Good documentation needs facts from four places: the profile (values and nulls), the SQL that builds the column (dbt's compiled code), lineage (where it comes from and who uses it), and existing documentation for similar columns. Ask the model to write descriptions in a fixed template (meaning, grain or unit, allowed values, caveats), check claims against the evidence, and publish through dbt `description:` fields, which flow into the catalog.

**Lineage questions.** "What breaks if I drop this column?", "where does this dashboard's revenue come from?", "which pipelines read PII?". Lineage lives in dbt's `manifest.json` (`parent_map`, `child_map`, exposures for dashboards and ML models) and, at run time, in **OpenLineage** events emitted by Airflow, Spark and dbt and collected by Marquez, OpenMetadata or DataHub. Give the agent a graph tool (`downstream(node, depth)`, `upstream(node)`, `column_lineage(table, column)`) rather than the raw manifest, which is often tens of megabytes.

> **Tip:** How the framework tabs were checked. All eight tabs of each of the three examples (the SQL-writing call, the analyst agent and the description draft) printed the same lines as the original, except that the Claude Agent SDK tab prints the chart values as `660` rather than `660.0`. Every tab was run against the scripted local Messages API server from [Same task, every framework](#rosetta) (no key, no paid call), so request building and response parsing are real while the replies are scripted. The framework calls are the ones checked against the official documentation on 2026-12-29 in that section. Python 3.12.13 with `anthropic` 2.25.0, `claude-agent-sdk` 0.2.205, `langchain` 1.7.1, `langchain-anthropic` 1.9.3, `langgraph` 1.3.6, `google-adk` 2.17.1, `litellm` 1.115.1, `openai-agents` 0.30.0, `pydantic-ai` 2.85.0 and `agent-framework-core` 1.29.0; CrewAI 1.15.56 ran in its own environment. Tabs run with the real API need `ANTHROPIC_API_KEY`.

> **Pitfall:** Encoding today's data as tomorrow's rules. A profile shows what the data is, not what it should be. Five distinct statuses today does not mean a sixth is wrong next month. Treat generated tests as proposals that a person who knows the source approves.

> **Tip:** Start with the tables that matter most: those behind exposures (dashboards and ML models) in the lineage graph. An agent that documents and tests the 50 tables feeding the finance dashboard creates more value than one that touches all 5,000.

::: deeper
**Anomaly detection versus rules.** Tests catch known failure modes; anomalies catch the rest: a row count 40% below the usual Monday, a null rate jumping from 0.1% to 12%. Compute metrics per load (counts, null rates, distinct counts, sums) into a table, and flag values outside the seasonal range. The agent's job is the explanation: which upstream table changed, which load was late, which deploy touched the model. Open-source options include Elementary for dbt, Soda and the profiler and test features of OpenMetadata.

**Column-level lineage.** Table lineage says `fct_orders` reads `stg_orders`; column lineage says `fct_orders.revenue` comes from `stg_orders.amount_eur` filtered on `status`. dbt does not compute column lineage in dbt Core, but you can derive it by parsing compiled SQL with sqlglot (its `lineage` module traces a column through CTEs and joins), and OpenLineage carries column lineage facets from Spark. For an agent, column lineage turns "what breaks?" from a list of tables into a list of affected metrics.

**PII discovery.** The same profile helps find personal data: column names, value patterns (emails, phone numbers, IBANs) and open-source classifiers such as Microsoft Presidio. The agent proposes tags (`pii.email`) in the catalog, a human confirms them, and the tags drive masking policies, as the governance topic shows.

**Keep the model away from raw rows when it can.** Profiles, schemas and aggregated statistics are usually enough. If sample rows are needed (to infer formats), take a small sample, mask PII first, and prefer a self-hosted model for tables tagged as sensitive.

> **Interview:** "How would you use an agent to raise test coverage across a dbt project?" Rank models by importance using exposures and lineage. For each, profile the columns with SQL, propose tests from the profile with deterministic rules (not null, unique keys, accepted values, ranges, relationships), let the model add tests implied by the SQL and descriptions (for example, a relationship test for a join key), and open a pull request per model. CI runs the tests; an owner reviews. Track coverage and the share of accepted proposals.

> **Interview:** "A stakeholder asks where the churn dashboard's numbers come from. How can an agent answer?" With a lineage tool over dbt's manifest and OpenLineage events: walk upstream from the dashboard exposure to the models and sources, then use column lineage from parsed SQL to explain the metric's inputs and filters, and attach owners and freshness from the catalog. The answer is a short path with links, generated from metadata rather than the model's memory.
:::

::: check
?? Why should a data-quality agent profile the data before proposing tests?
So proposals rest on facts (null rates, distinct values, ranges) rather than plausible guesses. The model then adds judgement on top, and a human reviews.

?? Why was no `not_null` test proposed for `customer_id`, and what should happen next?
Because 16.7% of rows are null today, so the test would fail immediately. It is a finding to raise with the owner: either a bug to fix upstream or expected nulls to document.

?? Where does lineage come from in an open-source stack?
dbt's `manifest.json` (parent and child maps, exposures) for model lineage, OpenLineage events from Airflow, Spark and dbt at run time, collected in Marquez, OpenMetadata or DataHub, and parsed SQL (for example with sqlglot) for column lineage.
:::

::: resources
- Docs: [dbt data tests](https://docs.getdbt.com/docs/build/data-tests) · generic and singular tests and their YAML
- Docs: [dbt manifest.json](https://docs.getdbt.com/reference/artifacts/manifest-json) · nodes, parent and child maps, exposures
- Docs: [OpenLineage](https://openlineage.io/docs/) · the open standard for run-time lineage events
- Docs: [Marquez](https://marquezproject.ai/) · reference OpenLineage metadata server
- Repo: [Elementary](https://github.com/elementary-data/elementary) · data observability and anomaly tests for dbt
- Docs: [Great Expectations](https://docs.greatexpectations.io/docs/) · expectation-based data quality in Python
:::

## Data engineering for agents

The last group turns the direction around. Agents read documents, search embeddings and query tables, and every one of those inputs is produced by a pipeline. If parsing drops the tables from a PDF, the agent cannot answer from them; if embeddings lag a day behind the source, the agent answers from yesterday's policy; if access rules live only in the BI tool, the agent leaks data. This is the part of agent work that belongs most clearly to data engineers, and in interviews it is where your experience counts most.

The [memory section](#memory) built RAG and compared vector databases, and the data engineering course covers embeddings and vector indexes in depth ([AI and ML for data engineers](index.html#aiml)). Here the focus is the **pipelines**: parsing and chunking at scale, keeping embeddings fresh with CDC, and governing what agents may see.

### Unstructured data pipelines for agents

::: plain
Most company knowledge is not in tables: it is in PDFs, Word files, slide decks, wiki pages and emails. Before an agent can use it, a pipeline has to read each file, understand its structure (headings, tables, lists), cut it into pieces of a useful size, and label every piece with where it came from and who may see it. It is ETL for documents: extract with a parser, transform by chunking and enriching, load into a table and an index.
:::

**The pipeline in four stages.**

| Stage | What happens | Open-source tools | What goes wrong |
|---|---|---|---|
| Extract | Fetch files from shares, MinIO buckets, wikis, mail; detect type and changes | Airflow sensors, MinIO bucket notifications to Kafka, Apache Tika for type detection | Re-processing unchanged files; missing deletes |
| Parse | Turn each file into structured elements: titles, headers, paragraphs, tables, lists, figures, with page numbers | **Docling** (layout and table models, MIT licence), **Unstructured** (open-source partitioners), Tesseract or EasyOCR for scans | Tables flattened into word soup; headers and footers repeated in every chunk; two-column layouts read across columns |
| Chunk and enrich | Split by structure, then by size; add heading path, document title, page range, ACL, version and hashes | Docling `HybridChunker`, Unstructured `chunk_by_title`, your own code | Chunks that make no sense alone; tables split in half |
| Load | Write chunks and metadata to a governed table, then embed and index | PostgreSQL or Iceberg tables, pgvector, Qdrant, OpenSearch | Index and table out of sync; no way to delete one document |

**Parsing is the step that decides quality.** A naive text extractor reads a PDF as a stream of characters: tables come out as numbers without columns, and a two-column page mixes sentences from both columns. Layout-aware parsers detect regions on the page (title, text, table, figure, header, footer) and their reading order, and recover table structure as rows and cells. Docling does this with its own layout and table-structure models (DocLayNet and TableFormer) on ordinary CPUs, which suits on-prem and air-gapped work: download the models once with `docling-tools models download` and point the pipeline at the local copy.

Both libraries, verified on `runbook.md`, a Markdown file with the runbook's title, two `##` sections and one paragraph each (Docling and Unstructured accept PDF, DOCX, PPTX, HTML and images the same way):

```python
from docling.document_converter import DocumentConverter     # docling 2.154
from docling.chunking import HierarchicalChunker

result = DocumentConverter().convert("runbook.md")            # a PDF path or URL works the same way
doc = result.document                                         # a DoclingDocument: texts, tables, pages
print(doc.export_to_markdown().splitlines()[0])
for ch in HierarchicalChunker().chunk(doc):
    print(ch.meta.headings, "|", ch.text[:45])
```

```text
# Orders pipeline runbook
['Orders pipeline runbook', 'Late files'] | If the orders file is late, wait two hours, t
['Orders pipeline runbook', 'Reprocessing'] | Run the backfill DAG with the date range. It 
```

```python
from unstructured.partition.auto import partition      # unstructured 0.18
from unstructured.chunking.title import chunk_by_title

elements = partition(filename="runbook.md")               # picks the Markdown partitioner
for el in elements[:3]:
    print(el.category, "|", el.text[:40], "|", el.metadata.filename)
chunks = chunk_by_title(elements, max_characters=800, new_after_n_chars=600, combine_text_under_n_chars=0)
for c in chunks:
    print(len(c.text), c.text.splitlines()[0])
```

```text
Title | Orders pipeline runbook | runbook.md
Title | Late files | runbook.md
NarrativeText | If the orders file is late, wait two hou | runbook.md
23 Orders pipeline runbook
82 Late files
73 Reprocessing
```

Docling returns a `DoclingDocument` (a typed tree of texts, tables and pictures with page and position data) that exports to Markdown, HTML or JSON; its chunkers attach the heading path to every chunk. Unstructured returns a flat list of typed elements (`Title`, `NarrativeText`, `Table`, `ListItem`) with metadata such as file name and page number; `chunk_by_title` starts a new chunk at each title. The Unstructured base package needs extras per format (`unstructured[md]`, `unstructured[pdf]`), and its PDF path pulls in OCR and layout dependencies.

**From scratch: structure-aware chunking with metadata.** What the libraries do, in a form you can adapt. The input is the element list a parser returns. The chunker drops page boilerplate, keeps tables whole as Markdown, splits by section first and size second, and gives every chunk the metadata an agent pipeline needs: heading path, page range, access list, parser version, a stable chunk id and a content hash.

```python
import hashlib, json

# ---- a parsed document: the element list a parser such as Docling or Unstructured returns ----
DOC = {"doc_id": "runbook-orders", "uri": "s3://docs/runbooks/orders.pdf", "acl": ["data-eng", "oncall"],
       "parser": "docling-2", "elements": [
  {"type": "title", "page": 1, "text": "Orders pipeline runbook"},
  {"type": "section_header", "level": 1, "page": 1, "text": "Late files"},
  {"type": "text", "page": 1, "text": "If the orders file is late, wait two hours, then page the source team. " * 3},
  {"type": "section_header", "level": 1, "page": 2, "text": "Reprocessing"},
  {"type": "text", "page": 2, "text": "Run the backfill DAG for the date range. It is idempotent."},
  {"type": "table", "page": 2, "rows": [["Step", "Command"], ["Pause", "airflow dags pause orders_daily"],
                                         ["Backfill", "airflow backfill create --dag-id orders_daily"]]},
  {"type": "page_footer", "page": 2, "text": "Confidential - page 2"},
]}

def table_md(rows):
    head, *body = rows
    lines = ["| " + " | ".join(head) + " |", "|" + "---|" * len(head)]
    return "\n".join(lines + ["| " + " | ".join(r) + " |" for r in body])

def chunk(doc, max_words=60):
    """Structure first (sections), size second; tables stay whole; every chunk carries its context."""
    title, path, buf, pages, chunks = "", [], [], set(), []
    def flush():
        if not buf:
            return
        body = "\n".join(buf)
        context = " > ".join([title] + path)
        text = f"{context}\n\n{body}"                    # the heading path makes the chunk stand alone
        chunks.append({
            "chunk_id": hashlib.sha1(f"{doc['doc_id']}|{context}|{len(chunks)}".encode()).hexdigest()[:12],
            "doc_id": doc["doc_id"], "uri": doc["uri"], "section": context,
            "pages": [min(pages), max(pages)], "acl": doc["acl"], "parser": doc["parser"],
            "content_hash": hashlib.sha256(text.encode()).hexdigest()[:16], "text": text})
        buf.clear(); pages.clear()
    for el in doc["elements"]:
        if el["type"] in ("page_header", "page_footer"):
            continue                                       # boilerplate repeats on every page
        if el["type"] == "title":
            title = el["text"]; continue
        if el["type"] == "section_header":
            flush(); path[el["level"] - 1:] = [el["text"]]; continue
        piece = table_md(el["rows"]) if el["type"] == "table" else el["text"].strip()
        words_now = sum(len(b.split()) for b in buf)
        if buf and words_now + len(piece.split()) > max_words and el["type"] != "table":
            flush()
        buf.append(piece); pages.add(el["page"])
    flush()
    return chunks

chunks = chunk(DOC)
for c in chunks:
    print(c["chunk_id"], c["section"], c["pages"], len(c["text"].split()), "words")
print(json.dumps({k: v for k, v in chunks[-1].items() if k != "text"}))
print(chunks[-1]["text"])
```

```text
35bf18985447 Orders pipeline runbook > Late files [1, 1] 48 words
409357d9ce2c Orders pipeline runbook > Reprocessing [2, 2] 39 words
{"chunk_id": "409357d9ce2c", "doc_id": "runbook-orders", "uri": "s3://docs/runbooks/orders.pdf", "section": "Orders pipeline runbook > Reprocessing", "pages": [2, 2], "acl": ["data-eng", "oncall"], "parser": "docling-2", "content_hash": "42835c3398974578"}
Orders pipeline runbook > Reprocessing

Run the backfill DAG for the date range. It is idempotent.
| Step | Command |
|---|---|
| Pause | airflow dags pause orders_daily |
| Backfill | airflow backfill create --dag-id orders_daily |
```

The metadata is not decoration. `acl` lets retrieval filter by the user's groups, which is how a document agent avoids showing HR files to everyone. `content_hash` lets the embedding pipeline skip unchanged chunks (next topic). `parser` records which parser version produced the chunk, so a parser upgrade can be rolled out and compared like any other change. `pages` and `section` let the agent cite its source precisely.

> **Pitfall:** Chunking by a fixed number of characters. It cuts tables in half and separates a heading from its paragraph. Split on document structure first (sections, tables, list blocks), then by size only within a section, and keep the heading path in the chunk text.

> **Tip:** Store parsed elements and chunks in a table (PostgreSQL, or Iceberg on MinIO queried with Trino or Spark) before embedding. Re-chunking with a new strategy then means re-reading a table, not re-parsing thousands of PDFs, which is the slow and expensive step.

::: deeper
**Scaling the pipeline.** Parsing is CPU or GPU heavy (layout models, OCR) and embarrassingly parallel per document. Run it as a batch job that fans out by file: Spark with a `mapPartitions` that loads the parser once per partition, Ray Data on Kubernetes, or plain Kubernetes jobs fed from a Kafka topic of new files. Keep the parser model loaded per worker, not per file. Track each file's state (`discovered`, `parsed`, `chunked`, `embedded`, `failed`) in a table so the job is restartable and failures are visible, exactly as you would for any ingestion.

**Change detection.** Hash each file's bytes. Unchanged hash: skip. Changed: re-parse and replace that document's chunks atomically (delete old chunk rows and insert new ones in one transaction). Deleted at the source: delete its chunks and vectors, which many first versions forget, leaving agents to cite documents that no longer exist.

**Tables and figures.** Tables deserve special care because agents are asked about numbers. Keep each table as one chunk with its caption and heading path, in Markdown or HTML; for very large tables, also load them into a real table and let the agent query them with SQL. Figures can be described by a vision model at parse time (Docling supports picture description with a local model), but treat those descriptions as lower-trust text.

**Enrichment with a model.** Adding a one-sentence context to each chunk ("This section of the orders runbook explains reprocessing") improves retrieval, as Anthropic's contextual retrieval work showed. At scale this is a batch inference job: run it with a self-hosted model on vLLM, cache by content hash, and budget it like any other compute.

**Quality checks for documents.** Measure what you can: pages with no extracted text (scans that need OCR), the share of chunks above the size limit, tables per document, OCR confidence, and a small set of documents with known content to compare after parser upgrades.

> **Interview:** "How would you build the document pipeline behind an internal knowledge agent?" Ingest from sources with change detection by file hash; parse with a layout-aware parser such as Docling, self-hosted, to keep table structure and reading order; drop headers and footers; chunk by section then size, tables whole, heading path in every chunk; attach metadata (source URI, page range, ACL groups, version, parser version, content hash); store chunks in a governed table, then embed and index with ACL filters. Run parsing as a parallel batch job on Spark or Ray with per-file state, and handle updates and deletes as first-class events.

> **Interview:** "Why do agents give wrong answers from PDFs, and how do you fix it in the pipeline?" Usually parsing and chunking, not the model: tables extracted without structure, two-column pages read across, headers repeated, chunks without context, or stale versions. Fix it with a layout-aware parser, structure-aware chunking with heading paths, table-preserving chunks, version metadata with deletes, and an evaluation set of questions per document type.
:::

::: check
?? Why is a layout-aware parser better than plain text extraction for agents?
It recovers structure: reading order, headings, and tables as rows and cells. Plain extraction mixes columns, flattens tables into numbers without meaning and repeats headers and footers, so the chunks the agent retrieves are wrong or confusing.

?? Which metadata should every chunk carry, and what is each for?
Source URI, page range and heading path for citations; ACL groups for permission filtering at retrieval; document version and content hash for incremental updates and deletes; parser version for rollouts and comparisons.

?? Why store chunks in a table before embedding?
Re-chunking, re-embedding and audits then read a table instead of re-parsing every file, which is the slowest step; the vector index becomes a rebuildable copy, and deletes and permissions work like any governed data.
:::

::: resources
- Docs: [Docling](https://docling-project.github.io/docling/) · conversion, `DoclingDocument`, chunkers and offline model use
- Paper: [Docling Technical Report](https://arxiv.org/abs/2408.09869) · the layout and table-structure models behind it
- Docs: [Unstructured open source](https://docs.unstructured.io/open-source/introduction/overview) · partitioners, element types and chunking
- Docs: [Ray Data](https://docs.ray.io/en/latest/data/data.html) · distributed batch processing for parsing and embedding
- Docs: [Apache Tika](https://tika.apache.org/) · content type detection and text extraction for many formats
- Blog: [Introducing Contextual Retrieval](https://www.anthropic.com/news/contextual-retrieval) · adding context to chunks before embedding
:::

### Embedding pipelines and keeping knowledge fresh

::: plain
An embedding index is a materialised view of your documents. Like any materialised view, it is only useful if it is fresh: when a policy changes, the agent should know within minutes, and when a document is deleted, the agent should stop quoting it. Keeping it fresh is a classic data engineering problem (change data capture, idempotent upserts, backfills) with one new twist: changing the embedding model means recomputing everything.
:::

**Batch or streaming.** Both are normal, and many teams run both:

| Approach | How | Freshness | Best for |
|---|---|---|---|
| Batch | An Airflow DAG reads changed rows or files since the last run (watermark on `updated_at`), embeds and upserts | Hours | Document shares, wikis, nightly exports; initial loads and backfills |
| Streaming with CDC | Debezium reads the PostgreSQL write-ahead log into Kafka; a consumer embeds and upserts | Seconds to minutes | Product catalogues, tickets, knowledge-base articles edited all day |
| In the write path | The application embeds when it writes | Immediate | Small systems; couples the app to the embedding server, so usually avoided |

[[fig:dataagents_cdc]]

**Why CDC rather than polling.** A watermark query (`WHERE updated_at > :last_run`) misses deletes, misses updates that do not touch `updated_at`, and loads the source with repeated scans. Debezium reads the write-ahead log through a logical replication slot, so it sees every committed insert, update and delete, in order, with the log position (LSN) of each. Each event has the operation (`c` create, `u` update, `d` delete, `r` snapshot read), the row `before` and `after`, and source metadata. Key the Kafka topic by document id so all changes to one document are processed in order by one consumer.

**From scratch: an idempotent embedding worker.** The worker below applies Debezium-style events to a vector table. It re-chunks each changed document, **skips chunks whose content hash is unchanged** (an edit to one paragraph should not re-embed the whole document), deletes chunks for removed paragraphs, and keeps a **version row per document** with the last applied LSN. That row is what makes the worker safe under Kafka's at-least-once delivery: a duplicate or late event is skipped. The stream includes a duplicated update and, worse, a replay of the creation event after the delete; without the version row (a tombstone), that replay would bring a deleted document back.

```python
import hashlib, json, math, sqlite3

# ---- the target: a vector table (pgvector in production: embedding vector(768)) ----
vs = sqlite3.connect(":memory:")
vs.execute("""CREATE TABLE doc_chunks (chunk_id TEXT, model TEXT, doc_id INTEGER, content_hash TEXT,
              source_lsn INTEGER, embedding TEXT, PRIMARY KEY (chunk_id, model))""")
vs.execute("CREATE TABLE doc_versions (doc_id INTEGER PRIMARY KEY, last_lsn INTEGER, deleted INTEGER)")

CALLS = {"embed": 0}
def embed(text, model):
    """Stand-in for an embedding server (vLLM, TEI or Ollama). Counts calls: they cost money and time."""
    CALLS["embed"] += 1
    v = [0.0] * 8
    for w in text.lower().split():
        v[int(hashlib.md5((model + w).encode()).hexdigest(), 16) % 8] += 1
    n = math.sqrt(sum(x * x for x in v)) or 1
    return [round(x / n, 3) for x in v]

def chunks_of(row):
    paras = [p for p in row["body"].split("\n\n") if p.strip()]
    return [(f"{row['id']}-{i}", f"{row['title']}\n{p}") for i, p in enumerate(paras)]

def apply(event, model="emb-v1"):
    """Handle one Debezium change event. Safe to replay: at-least-once delivery is the norm."""
    op, lsn = event["op"], event["source"]["lsn"]
    row = event["after"] if op in ("c", "u", "r") else event["before"]
    seen = vs.execute("SELECT last_lsn FROM doc_versions WHERE doc_id = ?", (row["id"],)).fetchone()
    if seen and lsn <= seen[0]:
        return "stale-skip"                                  # an older event arrived late or twice
    vs.execute("INSERT OR REPLACE INTO doc_versions VALUES (?, ?, ?)", (row["id"], lsn, op == "d"))
    if op == "d":                                            # the version row is the tombstone
        vs.execute("DELETE FROM doc_chunks WHERE doc_id = ?", (row["id"],))
        return "deleted"
    new = chunks_of(row)
    keep = {cid for cid, _ in new}
    vs.execute(f"DELETE FROM doc_chunks WHERE doc_id = ? AND model = ? AND chunk_id NOT IN "
               f"({','.join('?' * len(keep))})", (row["id"], model, *keep))   # paragraphs removed
    embedded = 0
    for cid, text in new:
        h = hashlib.sha256(text.encode()).hexdigest()[:16]
        old = vs.execute("SELECT content_hash FROM doc_chunks WHERE chunk_id = ? AND model = ?",
                         (cid, model)).fetchone()
        if old and old[0] == h:
            vs.execute("UPDATE doc_chunks SET source_lsn = ? WHERE chunk_id = ? AND model = ?", (lsn, cid, model))
            continue                                         # text unchanged: no new embedding
        vs.execute("INSERT INTO doc_chunks VALUES (?,?,?,?,?,?) ON CONFLICT (chunk_id, model) DO UPDATE SET "
                   "content_hash = excluded.content_hash, source_lsn = excluded.source_lsn, "
                   "embedding = excluded.embedding", (cid, model, row["id"], h, lsn, json.dumps(embed(text, model))))
        embedded += 1
    return f"upserted {len(new)} chunks, embedded {embedded}"

def ev(op, lsn, before=None, after=None):
    return {"op": op, "before": before, "after": after, "source": {"lsn": lsn, "table": "kb_articles"}}

A1 = {"id": 7, "title": "Refund policy", "body": "Refunds within 30 days.\n\nShipping is not refunded."}
A2 = {"id": 7, "title": "Refund policy", "body": "Refunds within 30 days.\n\nShipping is refunded for faulty items."}
B1 = {"id": 8, "title": "Late files", "body": "Wait two hours, then page the source team."}
stream = [ev("r", 100, after=A1), ev("c", 101, after=B1), ev("u", 102, A1, A2),
          ev("u", 102, A1, A2), ev("d", 103, before=B1), ev("c", 101, after=B1)]
for e in stream:
    print(e["op"], e["source"]["lsn"], "->", apply(e))
print("rows:", vs.execute("SELECT COUNT(*) FROM doc_chunks").fetchone()[0], "| embed calls:", CALLS["embed"])

# ---- re-embedding for a new model: build beside the old one, then switch ----
SOURCE = {7: A2}                                             # kb_articles as it is now

def reembed(new_model):
    rows = vs.execute("SELECT DISTINCT doc_id FROM doc_chunks WHERE model = 'emb-v1'").fetchall()
    for (doc_id,) in rows:                                   # in production: a Spark or Airflow backfill
        src = SOURCE[doc_id]                                 # re-read the source of truth, not old chunks
        for cid, text in chunks_of(src):
            h = hashlib.sha256(text.encode()).hexdigest()[:16]
            vs.execute("INSERT OR REPLACE INTO doc_chunks VALUES (?,?,?,?,?,?)",
                       (cid, new_model, doc_id, h, 102, json.dumps(embed(text, new_model))))
    return dict(vs.execute("SELECT model, COUNT(*) FROM doc_chunks GROUP BY model").fetchall())

print(reembed("emb-v2"))
```

```text
r 100 -> upserted 2 chunks, embedded 2
c 101 -> upserted 1 chunks, embedded 1
u 102 -> upserted 2 chunks, embedded 1
u 102 -> stale-skip
d 103 -> deleted
c 101 -> stale-skip
rows: 2 | embed calls: 4
{'emb-v1': 2, 'emb-v2': 2}
```

Count the embedding calls: four, not six. The duplicate update and the late replay cost nothing, and the update re-embedded only the paragraph that changed. In production the same logic runs as a Kafka consumer (or Spark Structured Streaming with `foreachBatch`) writing to pgvector with `INSERT ... ON CONFLICT (chunk_id, model) DO UPDATE`, inside one transaction per document, committing the Kafka offset after the database commit.

**Re-embedding when the model changes.** Embeddings from two models cannot be compared, so a new model means recomputing every vector. Do it the way you would migrate any derived table:

1. Add the new model as a new key (`model = 'emb-v2'`), a new column, or a new index, beside the old one. Never overwrite in place.
2. Backfill from the **source of truth** (the chunk table, or the documents), not from the old index, with a batch job on Spark or Ray calling your embedding server with large batches.
3. Let the streaming worker write both versions during the transition, so changes made during the backfill are not lost.
4. Run the retrieval evaluation (recall@k on your labelled questions, from the [memory section](#memory)) on both versions.
5. Switch the agent's retriever to the new version with a config flag or a view, keep the old one for rollback, and drop it later.

> **Pitfall:** Forgetting deletes. Watermark-based jobs never see deleted rows, and a vector index without deletes keeps answering from documents that were withdrawn, sometimes for legal reasons. Use CDC or a periodic full comparison of ids, and keep tombstones so late events cannot resurrect them.

> **Tip:** Treat the embedding server like any other dependency with a capacity limit. Self-hosted options include Text Embeddings Inference (TEI), vLLM's pooling models and Ollama. Batch requests, set timeouts and retries, and size the backfill so it does not starve the online query path that embeds user questions.

::: deeper
**Delivery guarantees.** Debezium and Kafka give at-least-once delivery: after a restart, events since the last committed offset are redelivered. Exactly-once end to end is achieved by making the sink idempotent (upsert by key, skip by version), which is what the example does. Store the last applied LSN per document in the same database transaction as the chunk changes, and the pipeline survives crashes at any point.

**Replication slots need care.** A PostgreSQL logical replication slot keeps WAL until the consumer confirms it. If Debezium stops for a day, WAL grows on the primary and can fill the disk. Monitor slot lag (`pg_replication_slots`), alert on it, and set `max_slot_wal_keep_size` so a dead consumer cannot take down the database. This is the question that separates people who have run CDC from people who have read about it.

**Snapshots and backfills.** When a connector starts, Debezium can snapshot the existing table (events with `op = 'r'`), then continue with live changes. Incremental snapshots let you re-snapshot a table without stopping the stream, which is handy after a chunking change. For very large corpora, a Spark backfill from an Iceberg copy of the table is often faster and easier to throttle.

**Freshness as an SLO.** Define it ("95% of document changes searchable within 5 minutes") and measure it: the time between the source commit timestamp (in the Debezium event) and the vector upsert. Export it to Prometheus and alert on it, as you would for any pipeline lag.

**Costs of re-embedding.** Re-embedding is the biggest compute event in a vector system's life. Estimate it: number of chunks times tokens per chunk, divided by the embedding server's throughput. Choose models with an eye on stability (how often you will want to change), and consider dimension-reduction options (Matryoshka embeddings, `halfvec` in pgvector) to control storage.

**On Google Cloud.** Datastream is the managed CDC service, and Managed Service for Apache Kafka can carry the events; the worker and the logic stay the same.

> **Interview:** "How do you keep a vector store in sync with a PostgreSQL source?" CDC with Debezium from the WAL into Kafka, keyed by document id. A consumer re-chunks changed documents, skips unchanged chunks by content hash, embeds the rest through a self-hosted embedding server, and upserts into pgvector by chunk id and model, deleting removed chunks, in one transaction with a per-document version row holding the last LSN. That makes it idempotent under at-least-once delivery and prevents deleted documents from coming back. I monitor replication slot lag and end-to-end freshness, and reconcile ids periodically.

> **Interview:** "We are switching embedding models. How do you migrate?" Like a table migration: build the new embeddings beside the old ones under a new model key, backfill from the source of truth with a throttled batch job, dual-write from the streaming worker during the backfill, compare retrieval quality on a labelled set, switch the retriever by configuration, keep the old version for rollback, then drop it. Queries and documents must always use the same model.
:::

::: check
?? Why does a per-document version row (tombstone) matter in a CDC embedding worker?
Kafka delivers at least once, so duplicates and late events arrive. Comparing each event's LSN with the last applied one skips them; after a delete, the version row stops a replayed create from resurrecting the document.

?? Why skip chunks whose content hash did not change?
Most edits touch one paragraph. Skipping unchanged chunks avoids re-embedding the whole document, which saves embedding cost and time and keeps the stream fast.

?? What is the risk of a stopped Debezium connector for PostgreSQL itself?
The logical replication slot keeps WAL until it is consumed, so WAL grows on the primary and can fill its disk. Monitor slot lag and set `max_slot_wal_keep_size`.
:::

::: resources
- Docs: [Debezium connector for PostgreSQL](https://debezium.io/documentation/reference/stable/connectors/postgresql.html) · event format, snapshots and replication slots
- Repo: [pgvector](https://github.com/pgvector/pgvector) · vector types, indexes and upserts in PostgreSQL
- Repo: [Text Embeddings Inference](https://github.com/huggingface/text-embeddings-inference) · a self-hosted embedding server
- Docs: [vLLM pooling models](https://docs.vllm.ai/en/latest/models/pooling_models.html) · serving embedding models with vLLM
- Docs: [PostgreSQL logical replication](https://www.postgresql.org/docs/current/logical-replication.html) · slots, publications and WAL retention
- Docs: [Spark Structured Streaming guide](https://spark.apache.org/docs/latest/structured-streaming-programming-guide.html) · `foreachBatch` sinks and checkpoints
:::

### Governance and access control for agents on data

::: plain
An agent that can query the warehouse is a new kind of user, and it must never see more than the person it is helping. The safe design is the one banks use for tellers: the teller acts for you, but the vault decides what can be opened, cameras record everything, and some things (another customer's account) are simply not reachable. For data agents, the vault is the database's own security (grants, row and column rules), the cameras are the audit log, and the guardrails around the agent catch what slips through.
:::

The [MCP section](#mcp) set up the foundations: one role per agent, `SELECT`-only grants on a read replica, an `EXPLAIN` guard, and delegated identity instead of token passthrough. This topic adds what data governance teams will ask about: row and column security, PII handling, audit, and agent-specific guardrails.

[[fig:dataagents_gov]]

**Rule one: the user's identity, enforced by the database.** If the agent queries with one powerful service account, every user of the agent sees everything that account sees. Instead, carry the user's identity (from your OIDC provider, such as Keycloak) to the data layer, and let the database apply that user's rules. In PostgreSQL, row-level security does this with policies on a session setting that the agent's connection sets from the verified identity, never from the model:

```sql
-- once, as the table owner
ALTER TABLE mart.customers ENABLE ROW LEVEL SECURITY;
CREATE POLICY region_scope ON mart.customers FOR SELECT TO agent_ro
  USING (region = ANY (string_to_array(current_setting('app.user_regions', true), ',')));

-- column security: grant only non-PII columns; expose PII through a masked view
REVOKE ALL ON mart.customers FROM agent_ro;
GRANT SELECT (customer_id, region, segment) ON mart.customers TO agent_ro;
-- the view runs with its owner's rights (it reads email for the agent), so it repeats the row filter
CREATE VIEW mart.customers_masked WITH (security_barrier) AS
  SELECT customer_id, region, segment, left(email, 1) || '***@' || split_part(email, '@', 2) AS email_masked
  FROM mart.customers
  WHERE region = ANY (string_to_array(current_setting('app.user_regions', true), ','));
GRANT SELECT ON mart.customers_masked TO agent_ro;

-- per request, in the agent's database adapter (values from the verified token, not from the model)
BEGIN READ ONLY;
SELECT set_config('app.user_regions', 'EMEA', true);   -- true: local to this transaction
SET LOCAL statement_timeout = '15s';
-- ... the validated query ...
COMMIT;
```

In Trino the same rules come from **Apache Ranger** or **Open Policy Agent** (OPA), both supported access-control plugins: row filters and column masks per user or group, evaluated by the coordinator for every query. The PostgreSQL Anonymizer extension offers declarative masking rules if you need more than views.

**From scratch: the layers working together.** SQLite has no RLS, but it has an **authorizer callback**: the engine asks your function about every column a statement reads, and you can allow it, deny the whole statement, or make the column read as NULL. That is database-enforced column security, enough to show every layer of the figure. Row scope comes from the user's identity, PII columns are masked for users without clearance, restricted columns are refused, small groups are suppressed, a regular-expression scan catches PII in an untagged free-text column, and every request is audited:

```python
import hashlib, json, re, sqlite3, time

db = sqlite3.connect(":memory:")
db.executescript("""
CREATE TABLE customers (customer_id INTEGER, name TEXT, email TEXT, region TEXT, segment TEXT, notes TEXT);
INSERT INTO customers VALUES
 (1,'Ann','ann@example.com','EMEA','smb',''),  (2,'Bo','bo@example.com','EMEA','smb',''),
 (3,'Cy','cy@example.com','EMEA','smb','prefers phone'), (4,'Di','di@example.com','AMER','enterprise',''),
 (5,'Ed','ed@example.com','EMEA','enterprise','escalate to ed.private@example.org');
CREATE TABLE payroll (employee_id INTEGER, salary REAL);
""")

# ---- policy: tags from the catalog, clearances and scope from the identity provider ----
TAGS = {("customers", "name"): "pii", ("customers", "email"): "pii", ("payroll", "salary"): "restricted"}
USERS = {"maria": {"clearances": set(), "regions": ["EMEA"]},
         "dpo":   {"clearances": {"pii"}, "regions": ["AMER", "EMEA"]}}
K_MIN = 3                                                  # hide groups smaller than this
PII = re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+")               # a real system uses Presidio or similar
AUDIT = []

def authorizer_for(user):
    """SQLite asks this for every column a statement reads. PII is masked (read as NULL),
    restricted data is refused. In PostgreSQL the same job is done by GRANTs, views and RLS."""
    def check(action, table, column, dbname, source):
        if action != sqlite3.SQLITE_READ or (table, column) not in TAGS:
            return sqlite3.SQLITE_OK
        tag = TAGS[(table, column)]
        if tag in USERS[user]["clearances"]:
            return sqlite3.SQLITE_OK
        return sqlite3.SQLITE_IGNORE if tag == "pii" else sqlite3.SQLITE_DENY
    return check

def governed_query(user, question, sql):
    regions = USERS[user]["regions"]                       # row scope from identity, never from the model
    scoped = (f"WITH customers AS (SELECT * FROM main.customers WHERE region IN "
              f"({','.join('?' * len(regions))})) {sql}")
    db.set_authorizer(authorizer_for(user))
    try:
        cur = db.execute(scoped, regions)
        cols, rows, decision = [d[0] for d in cur.description], cur.fetchall(), "allowed"
    except sqlite3.DatabaseError as e:
        cols, rows, decision = [], [], f"denied: {e}"
    finally:
        db.set_authorizer(None)
    if "n" in cols:                                        # small-cell suppression on counts
        i = cols.index("n")
        rows = [r if r[i] >= K_MIN else (*r[:i], f"<{K_MIN}", *r[i + 1:]) for r in rows]
    if "pii" not in USERS[user]["clearances"] and any(PII.search(str(v)) for r in rows for v in r):
        rows, decision = [], "blocked: PII found in an untagged column"
    AUDIT.append({"ts": int(time.time()), "user": user, "agent": "analyst-agent",
                  "question_sha": hashlib.sha256(question.encode()).hexdigest()[:12],
                  "sql": sql, "decision": decision, "rows": len(rows)})
    return decision, rows

print(governed_query("maria", "customers per segment",
                     "SELECT segment, COUNT(*) AS n FROM customers GROUP BY segment ORDER BY segment"))
print(governed_query("maria", "emails of enterprise customers",
                     "SELECT name, email FROM customers WHERE segment = 'enterprise'"))
print(governed_query("maria", "notes on enterprise customers",
                     "SELECT customer_id, notes FROM customers WHERE segment = 'enterprise'"))
print(governed_query("maria", "average salary", "SELECT AVG(salary) FROM payroll"))
print(governed_query("dpo", "emails of enterprise customers",
                     "SELECT name, email FROM customers WHERE segment = 'enterprise'"))
print(json.dumps({k: v for k, v in AUDIT[3].items() if k != "ts"}))
```

```text
('allowed', [('enterprise', '<3'), ('smb', 3)])
('allowed', [(None, None)])
('blocked: PII found in an untagged column', [])
('denied: access to payroll.salary is prohibited', [])
('allowed', [('Di', 'di@example.com'), ('Ed', 'ed@example.com')])
{"user": "maria", "agent": "analyst-agent", "question_sha": "5da27d8b8db4", "sql": "SELECT AVG(salary) FROM payroll", "decision": "denied: access to payroll.salary is prohibited", "rows": 0}
```

Each line shows one control. Maria sees only EMEA rows, and the enterprise count of 1 is suppressed because a group that small can identify a customer. Her request for emails runs but returns masked NULLs. The `notes` column was never tagged as PII, yet it contains an email address; the output scan catches it. The payroll query is refused by the engine, not by a prompt. The data protection officer, with clearance, sees the emails. And every attempt, allowed or not, is in the audit log, with a hash of the question instead of its text in case the question itself contains personal data.

> **Pitfall:** Enforcing access in the prompt. "Do not show salaries to non-HR users" in a system prompt is a request, not a control; a prompt injection in a document or a cleverly phrased question gets around it. Access rules belong in the database or query engine, where the model cannot reach them.

> **Tip:** Drive masking from catalog tags. When the PII classifier or a steward tags `customers.email` as `pii.email` in OpenMetadata or DataHub, a sync job updates the PostgreSQL grants or the Ranger policy. Tags then protect every consumer (BI, notebooks, agents) at once.

::: deeper
**PII and the model provider.** Two separate questions: what the agent may see (access control) and what may leave your network (data residency). With a hosted model, every row in a tool result is sent to the provider. Keep sensitive results away from hosted models: aggregate before returning, mask in the database, scan outputs with Microsoft Presidio (open source) before they enter the context, or route requests that touch sensitive tags to a self-hosted model on vLLM. Log which model saw which data classification.

**Agent-specific guardrails.**

- **Aggregation thresholds and row caps**: return aggregates by default and suppress groups below a minimum size, so an agent cannot be used to single people out by asking narrow questions.
- **Purpose and scope**: an agent built for sales analytics gets the sales marts, not HR, even if the user has HR access elsewhere. The agent's own grants intersect with the user's.
- **Query budget**: limits per user per hour on queries, scanned bytes and rows returned, both for cost and to slow down extraction.
- **The lethal trifecta**: an agent that reads private data, reads untrusted content (documents, web pages, ticket text) and can send data out (email, HTTP, chart URLs) can be tricked into leaking. Remove one of the three for any given agent, as the [production section](#production) explains.

**Audit.** Log every request with the user identity, the agent and model version, the SQL, the tables and columns touched, the policy decision, the number of rows returned, and a trace id linking to the full agent trace. On PostgreSQL, `pgaudit` writes statement-level audit records from inside the database, and `application_name` plus a per-request comment (`/* trace_id=... */`) joins database logs to agent traces. Keep audit logs in append-only storage the agent cannot write to.

**Right to erasure.** When a person asks to be deleted, their data must disappear from tables, from chunks and vectors, and from long-term agent memory. Design for it: keep subject ids on chunks and memories, so one delete job can find every copy.

**Regulation, briefly.** Under the GDPR and the EU AI Act, you need to know what personal data a system processes, on what basis, and where it goes; the audit log and tag-driven policies are your evidence. Your legal team decides the rules; the data platform makes them enforceable and provable.

> **Interview:** "How do you stop a data agent from showing a user data they are not allowed to see?" The agent never has more rights than the user. The user's verified identity travels to the database, which enforces it with grants, row-level security and masking views in PostgreSQL, or Ranger or OPA row filters and column masks in Trino. The agent's own scope is intersected with the user's. Session settings come from the token, never from the model. On top: query guards, aggregation thresholds, row caps, an output PII scan, and an audit log of every query. The prompt states the policy for good behaviour, but is never the control.

> **Interview:** "What would you log for an agent querying production data?" For every request: the user and agent identity, agent and model versions, the question (or its hash if it may contain personal data), the generated SQL, tables and columns accessed, the policy decision and reason, rows returned, latency and cost, and a trace id. Database-side audit with pgaudit or Trino event listeners, joined by trace id, in append-only storage with retention set by policy.
:::

::: check
?? Why must session settings such as `app.user_regions` come from the verified token and not from the model?
The model's output can be influenced by the user or by injected text. If the model could set the scope, a question could widen it; the adapter sets it from the authenticated identity, so the database enforces the real user's rules.

?? The `notes` column was not tagged as PII but contained an email address. Which layer caught it, and why is that layer needed?
The output scan of the result. Tags are always incomplete, especially for free-text columns, so a pattern or classifier scan (for example Presidio) on results is a second line of defence before data reaches the model or the user.

?? Why suppress small groups in aggregate results?
A count of one or two can identify a person when combined with other filters. Suppressing groups below a minimum size stops an agent from being used to single out individuals through narrow questions.
:::

::: resources
- Docs: [PostgreSQL row security policies](https://www.postgresql.org/docs/current/ddl-rowsecurity.html) · `CREATE POLICY`, `USING` clauses and bypass rules
- Docs: [Trino Open Policy Agent access control](https://trino.io/docs/current/security/opa-access-control.html) · row filters and column masks from OPA
- Docs: [Apache Ranger](https://ranger.apache.org/) · central policies, masking and audit for Trino, Hive and more
- Docs: [Microsoft Presidio](https://microsoft.github.io/presidio/) · open-source PII detection and anonymisation
- Repo: [pgaudit](https://github.com/pgaudit/pgaudit) · statement and object audit logging for PostgreSQL
- Docs: [PostgreSQL Anonymizer](https://postgresql-anonymizer.readthedocs.io/) · declarative masking rules inside PostgreSQL
- Spec: [OWASP Top 10 for LLM Applications](https://genai.owasp.org/llm-top-10/) · sensitive information disclosure and excessive agency
:::

## Wrap-up

### Cheat sheet

| Task | How |
|---|---|
| Narrow the schema for text-to-SQL | Schema linking: retrieve tables and columns by description, synonyms and sampled values |
| Teach house conventions | Verified few-shot examples retrieved by similarity, reviewed like code |
| Validate generated SQL | One statement, `SELECT` only, allowed tables (sqlglot), then `EXPLAIN` under a read-only role |
| Self-correct | Return the error as a tool result with a hint; at most three tries |
| Governed metrics | MetricFlow (Apache 2.0) or Cube; agent calls a metrics tool, not raw SQL |
| Context from the catalog | OpenMetadata or DataHub: descriptions, owners, tier, freshness, glossary |
| Protect PostgreSQL | Replica, `SELECT`-only role, RLS, `SET LOCAL statement_timeout`, `application_name` |
| Protect Trino | `source` to a resource group, `query_max_execution_time`, `query_max_scan_physical_bytes`, `EXPLAIN (TYPE IO)`, Ranger or OPA |
| Protect DuckDB | `read_only=True`, `allowed_directories`, `enable_external_access = false`, `lock_configuration = true` |
| Measure a data agent | Execution accuracy on real questions with gold SQL, on a fixed snapshot, in CI |
| Check answers | Grounded (numbers from results) and correct (EX); they are different checks |
| Triage pipeline failures | Signatures, runbook rules, model summaries; auto only for reversible idempotent actions |
| Airflow 3 API | `/api/v2/dags/{dag_id}/dagRuns/{run_id}/taskInstances`, logs by try number, `clearTaskInstances` with `dry_run` |
| Propose tests and docs | Profile with SQL first; rules plus model; pull request reviewed by an owner |
| Lineage questions | dbt `manifest.json`, OpenLineage events in Marquez or a catalog, sqlglot for columns |
| Parse documents | Docling or Unstructured, self-hosted; structure-aware chunks with heading path and ACL |
| Fresh embeddings | Debezium CDC to Kafka, hash-skip unchanged chunks, idempotent upsert, version rows as tombstones |
| Change embedding model | Build beside, backfill from source, dual-write, evaluate, switch, keep rollback |
| Govern agent access | User identity to the database, RLS and masking, k-min suppression, PII scan, audit |
| Benchmarks to cite | BIRD (dirty values, external knowledge), Spider 2.0 (enterprise workflows, 21.3% for an o1-preview agent) |

### Practice

::: try
**1. Add a value index.** Extend the text-to-SQL example so that `link_schema` also matches product categories: add a `products` table with a `category` column (`hardware`, `software`), sample its distinct values into `VALUES`, and check that "software revenue" links `products` and `orders`.
:::

?? A solution to 1

Add the table and catalog entry, then read the values from the database instead of hard-coding them:

```python
db.executescript("CREATE TABLE products (product_id INTEGER, category TEXT);"
                 "INSERT INTO products VALUES (1,'hardware'),(2,'software');")
CATALOG["products"] = {"desc": "one row per product", "cols": {"product_id": "key",
                       "category": "product category: hardware, software"}}
VALUES[("products", "category")] = {v for (v,) in db.execute("SELECT DISTINCT lower(category) FROM products")}
print(link_schema("software revenue"))   # ['products', 'orders']
```

Reading values with `SELECT DISTINCT` (sampled and capped for large tables) keeps the index current; refresh it with the catalog ingestion job.

::: try
**2. Break the evaluation on purpose.** In the analyst agent, the gold query for "Revenue by region" and the predicted one return the same rows today. Add one row to the test snapshot that makes a query without `status = 'completed'` give a different answer for every revenue question, and explain why such rows belong in an evaluation database.
:::

?? Answer to 2
A refunded or cancelled order in each region, for example `INSERT INTO orders VALUES (19,2,3,'2026-10-12','refunded',999)`. Any query that forgets the status filter now returns a visibly different total. Adversarial rows turn "right by luck on today's data" into a failure, which is the idea behind test-suite evaluation.

::: try
**3. Make triage smarter.** In the triage program, two DAGs failed against the same PostgreSQL host. Change `triage` so that when a `transient-infra` signature is shared by two or more DAGs, no task is retried automatically and one incident ("database host unreachable") is raised instead.
:::

?? A solution to 3

```python
for sig, items in groups.items():
    cls, action = next(((c, a) for p, c, a in RULES if re.search(p, sig)), ("unknown", "page-human"))
    widespread = cls == "transient-infra" and len({f["dag_id"] for f in items}) >= 2
    for f in items:
        auto = action in SAFE_AUTO and f["try_number"] < f["max_tries"] and not widespread
        ...
```

A shared infrastructure fault is not fixed by retries; retrying many tasks at once can even add load to a struggling host. One incident with all affected tasks is what the on-call engineer needs.

::: try
**4. Resurrection test.** Remove the `doc_versions` check from the CDC worker and run the stream again. What happens to document 8, and what would users of the agent see?
:::

?? Answer to 4
The replayed `c` event at LSN 101 arrives after the delete at LSN 103; with no version row, the worker treats it as new and re-inserts document 8's chunks. The agent would keep citing a deleted document. Version rows (tombstones) with the last applied LSN prevent this.

::: try
**5. Write the policy.** For the governance example, write the PostgreSQL statements that give the role `agent_ro` region-scoped access to `mart.orders` (which has a `region` column) and no access to `mart.payroll`, with the region list set per transaction.
:::

?? A solution to 5

```sql
ALTER TABLE mart.orders ENABLE ROW LEVEL SECURITY;
CREATE POLICY orders_region ON mart.orders FOR SELECT TO agent_ro
  USING (region = ANY (string_to_array(current_setting('app.user_regions', true), ',')));
GRANT USAGE ON SCHEMA mart TO agent_ro;
GRANT SELECT ON mart.orders TO agent_ro;
REVOKE ALL ON mart.payroll FROM agent_ro;
-- per request, from the verified identity:
-- BEGIN READ ONLY; SELECT set_config('app.user_regions', 'EMEA,AMER', true); ...; COMMIT;
```

With `current_setting(..., true)`, a missing setting returns NULL, the policy matches no rows, and the agent sees nothing: a safe default.

### What comes next

You can now build the data agents a data team actually asks for: text-to-SQL with schema linking, validation and self-correction; a semantic layer and catalog that keep numbers consistent; adapters for PostgreSQL, Trino and DuckDB; an analyst agent with charts and an execution-accuracy harness; triage and quality agents with tight limits on what they change; and the document, embedding and governance pipelines that agents depend on. Several times this section said "measure it": execution accuracy, recall@k, freshness, accepted proposals. The next section, **Evaluation and observability**, makes that systematic: how to build evaluation sets, grade agents with code and model judges, trace every step with OpenTelemetry, Langfuse and Phoenix, and monitor agents in production.
