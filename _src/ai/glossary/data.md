Terms for agents that work with data: text-to-SQL and its safeguards, semantic layers and catalogs as context, agents for pipelines and data quality, and the data pipelines that feed retrieval.

## A to Z

### Auto-remediation

An agent fixing a pipeline failure on its own, such as clearing and rerunning a task. Allow it only for reversible, idempotent actions with a known signature; everything else goes to a person with a diagnosis.

Learn more: [Agents for pipeline operations](agentic-ai-guide.html#dataagents:1.0)

### Change data capture (CDC)

Streaming every insert, update and delete from a database's log, for example with Debezium into Kafka. Used to keep a vector index in step with the source rows.

Learn more: [Embedding pipelines and keeping knowledge fresh](agentic-ai-guide.html#dataagents:2.1)

### Column masking

Hiding or transforming sensitive column values, such as showing only the last four digits, based on who is querying. A database-level control an agent cannot talk its way around.

Learn more: [Governance and access control for agents on data](agentic-ai-guide.html#dataagents:2.2)

### Cortex Analyst

The Snowflake Cortex Agents tool that generates SQL over structured data from a natural-language question, using a semantic view. It plays the role of the semantic layer in a text-to-SQL agent.

Learn more: [Snowflake Cortex Agents](agentic-ai-guide.html#dataplatforms:0.0)

### Cortex Search

The Snowflake Cortex Agents tool that retrieves from unstructured data through a search service. Its resources set options such as the maximum results and filters.

Learn more: [Snowflake Cortex Agents](agentic-ai-guide.html#dataplatforms:0.0)

### Data agent

An agent that answers questions or does work over data: writes and runs SQL, reads catalogs, checks quality or triages pipelines, under read-only access and with guards in the database.

Learn more: [Data agents on open-source and cloud warehouses](agentic-ai-guide.html#dataagents:0.2)

### Data analyst agent

A data agent that turns a business question into SQL, runs it, draws a chart and explains the answer with the numbers it used. The course's worked end-to-end project.

Learn more: [Building an end-to-end data analyst agent](agentic-ai-guide.html#dataagents:0.3)

### Data catalog

A system that records what data exists, what it means, who owns it and how fresh it is, such as OpenMetadata or DataHub. A data agent's best source of context about tables.

Learn more: [Semantic layers and metadata for agents](agentic-ai-guide.html#dataagents:0.1)

### Data contract

An agreed specification of a dataset's schema, meaning and quality guarantees between producer and consumer. Agents can use it as trusted context and as a test to check against.

Learn more: [Semantic layers and metadata for agents](agentic-ai-guide.html#dataagents:0.1)

### Data profiling

Computing statistics about a table, such as null rates, distinct counts, ranges and patterns. Profile with SQL first, then let a model propose tests and docs from the profile.

Learn more: [Data quality, documentation and lineage agents](agentic-ai-guide.html#dataagents:1.1)

### Database MCP server

An MCP server that gives agents access to a database, such as Postgres MCP Pro, a DuckDB server or MCP Toolbox for Databases. Put it behind a read-only role and database-level limits.

Learn more: [MCP for data platforms](agentic-ai-guide.html#mcp:0.4)

### Debezium

An open-source CDC platform that reads database change logs and publishes change events to Kafka. Common in pipelines that keep embeddings fresh.

Learn more: [Embedding pipelines and keeping knowledge fresh](agentic-ai-guide.html#dataagents:2.1)

### Document parsing

Turning PDFs, Office files and HTML into clean text with structure (headings, tables, page numbers) before chunking. Self-hosted options include Docling and Unstructured.

Learn more: [Unstructured data pipelines for agents](agentic-ai-guide.html#dataagents:2.0)

### EXPLAIN check

Running the database's `EXPLAIN` on generated SQL before executing it, to catch errors and estimate cost without touching data. On Trino, `EXPLAIN (TYPE IO)` also shows how much will be scanned.

Learn more: [Text-to-SQL agents](agentic-ai-guide.html#dataagents:0.0)

### Flink Agents

An Apache Flink sub-project where an agent is an operator in a real-time stream. Agents are classes whose @action methods react to events, connected only by the events they send, with state kept per key; the docs describe the 0.x releases as a preview with experimental APIs.

Learn more: [Agents on streaming data: Flink Agents, Kafka and Structured Streaming](agentic-ai-guide.html#dataplatforms:1.1)

### foreachBatch

The Spark Structured Streaming hook that runs a function on every micro-batch, taking the batch DataFrame and a batch id. It is delivered at least once by default, so deduplicate on the batch id before calling an agent.

Learn more: [Agents on streaming data: Flink Agents, Kafka and Structured Streaming](agentic-ai-guide.html#dataplatforms:1.1)

### Genie Agent

A Databricks agent for questions over governed data, configured with trusted data, instructions, example SQL, metric views and verified answers. It uses only the sources attached to it and checks data access against each end user's Unity Catalog permissions.

Learn more: [Databricks Agent Bricks, Genie and Unity governance](agentic-ai-guide.html#dataplatforms:0.1)

### Independent check

A separate calculation that confirms a number an agent reports, such as recomputing a total directly from the data. It confirms the arithmetic but not the question, so the metric definition must still come from the semantic layer.

Learn more: [Data-science and notebook agents](agentic-ai-guide.html#dataplatforms:1.0)

### MCP Toolbox for Databases

Google's open-source MCP server for databases, configured in YAML with sources (PostgreSQL, Trino and many more) and fixed, parameterised SQL tools grouped into toolsets.

Learn more: [MCP for data platforms](agentic-ai-guide.html#mcp:0.4)

### MetricFlow

The open-source (Apache 2.0) metrics engine behind the dbt semantic layer. Agents ask it for a named metric by dimensions and it generates the correct SQL.

Learn more: [Semantic layers and metadata for agents](agentic-ai-guide.html#dataagents:0.1)

### NL2SQL, NL2DAX and NL2KQL

The query tools a Fabric data agent picks between: NL2SQL for lakehouses and warehouses, NL2DAX for Power BI semantic models and NL2KQL for KQL databases. The agent chooses the tool from the schema it may see and the instructions you wrote.

Learn more: [Microsoft Fabric data agents and Purview](agentic-ai-guide.html#dataplatforms:0.2)

### OpenLineage

An open standard for lineage events emitted by jobs (Airflow, Spark, dbt), collected by Marquez or a catalog. Agents use it to answer "what breaks if this table changes?".

Learn more: [Data quality, documentation and lineage agents](agentic-ai-guide.html#dataagents:1.1)

### Personally identifiable information (PII)

Data that identifies a person, such as names, emails and ID numbers. Detect and redact it before it reaches a model or a log, and keep it behind access controls.

Learn more: [Governance and access control for agents on data](agentic-ai-guide.html#dataagents:2.2)

### Read-only role

A database role that can only run `SELECT` on allowed tables, ideally on a replica. The first and most important guard for any agent that writes SQL.

Learn more: [Data agents on open-source and cloud warehouses](agentic-ai-guide.html#dataagents:0.2)

### Re-embedding

Recomputing all embeddings when you change embedding model or chunking. Build the new index beside the old, backfill from the source, dual-write, evaluate, then switch, with a rollback path.

Learn more: [Embedding pipelines and keeping knowledge fresh](agentic-ai-guide.html#dataagents:2.1)

### Row-level security (RLS)

A database feature that filters rows by who is querying, so an agent acting for a user sees only that user's rows. PostgreSQL supports it natively; Trino uses Ranger or OPA.

Learn more: [Governance and access control for agents on data](agentic-ai-guide.html#dataagents:2.2)

### Rules before the model

A stream design rule: put a cheap filter in front of the agent so rules handle most events and only the few that need judgement reach a model call. In the course example only three of nine events did.

Learn more: [Agents on streaming data: Flink Agents, Kafka and Structured Streaming](agentic-ai-guide.html#dataplatforms:1.1)

### Schema linking

Finding the tables and columns relevant to a question before writing SQL, by searching descriptions, synonyms and sample values. It keeps the prompt small and the SQL accurate.

Learn more: [Text-to-SQL agents](agentic-ai-guide.html#dataagents:0.0)

### Semantic layer

A layer that defines business metrics and dimensions once, such as "net revenue", so every tool computes them the same way. An agent that calls the semantic layer cannot invent its own formula.

Learn more: [Semantic layers and metadata for agents](agentic-ai-guide.html#dataagents:0.1)

### Semantic view

The Snowflake object that describes tables, metrics and meanings for Cortex Analyst, so the generated SQL follows agreed definitions. It is Snowflake's form of a semantic layer.

Learn more: [Snowflake Cortex Agents](agentic-ai-guide.html#dataplatforms:0.0)

### SQL validation

Checking generated SQL before it runs: one statement, `SELECT` only, allowed tables and columns, parsed with a library such as sqlglot, then `EXPLAIN` under a read-only role.

Learn more: [Text-to-SQL agents](agentic-ai-guide.html#dataagents:0.0)

### sqlglot

An open-source Python SQL parser and transpiler. Data agents use it to check statement type and referenced tables, translate dialects and extract column lineage.

Learn more: [Text-to-SQL agents](agentic-ai-guide.html#dataagents:0.0)

### statement_timeout

A PostgreSQL setting that cancels any query running longer than a limit. Set it per transaction for agent queries so one bad join cannot hold the database.

Learn more: [Data agents on open-source and cloud warehouses](agentic-ai-guide.html#dataagents:0.2)

### Text-to-SQL

Turning a natural-language question into a SQL query. The hard parts are picking the right tables, house conventions and ambiguous questions, not the syntax.

Learn more: [Text-to-SQL agents](agentic-ai-guide.html#dataagents:0.0)

### Unity Catalog

The Databricks governance layer that decides what a user may read. Genie data must live in it, and access is checked against each end user's permissions.

Learn more: [Databricks Agent Bricks, Genie and Unity governance](agentic-ai-guide.html#dataplatforms:0.1)

### Verified queries

Reviewed question and SQL pairs stored and retrieved as few-shot examples, so the model copies the house way of computing things. Review them like code.

Learn more: [Text-to-SQL agents](agentic-ai-guide.html#dataagents:0.0)
