This section is for the data engineer who has built a text-to-SQL agent and a pipeline agent from [Agents for data engineering](#dataagents) and now meets the products the big data platforms sell for the same job. Snowflake, Databricks and Microsoft Fabric each ship a managed agent that already knows their catalog, their permissions and their query engines. The section also covers two kinds of agent that sit beside the warehouse: agents that do data-science work in a notebook, and agents that live inside a stream of events. It assumes the tool loop from [Tool use and function calling](#tools) and the ideas of semantic layers and governed access from [Agents for data engineering](#dataagents).

**What you will be able to do afterwards**

- Describe what a Snowflake Cortex Agent, a Databricks Genie Agent and a Microsoft Fabric data agent each do, how each decides who may see what, and how each is tested.
- Choose between building an agent yourself and using a platform product, and say what the product removes and what it hides.
- Build a stateful analysis loop in which Claude writes Python into a restricted sandbox, and check its answer with independent code before reporting it.
- Build a small event-driven agent that decides, event by event, whether a model call is worth its cost, and count the cost and latency.
- Say which parts of the streaming agent products are released and which are still pre-release.

**How the evidence is labelled.** Snowflake, Databricks and Fabric are paid platforms, so their code cannot be run here. Snippets in the platform topics are copied or reduced from the vendor documentation and carry the label "checked against the documentation, not run". The two runnable examples (a notebook analysis loop and a streaming agent) use the real `anthropic` Python package against a scripted local server, so no key was used and no paid call was made.

> **Tip:** How the examples were checked. The two Python programs in this section were run on 2026-12-29 with Python 3.12.13 and `anthropic` 2.25.0 against a small scripted server that speaks the Anthropic Messages API on localhost port 29011 (`fake_claude.py`, in the `examples/rosetta` folder of this site's GitHub repository, [gdsdheemanth/gdsdheemanth.github.io](https://github.com/gdsdheemanth/gdsdheemanth.github.io/tree/master/examples/rosetta), with two extra scenarios, `analysis_loop` and `event_agent`). The request building, tool loop and response parsing are real. The model is a script, so the printed answers show control flow and counters, not how Claude would answer, and the token counts and latencies are the script's. To use the real API, remove the `base_url` argument and set `ANTHROPIC_API_KEY`. The platform documentation pages were read on the same date; the section says where a page did not give a fact.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Platform agent products

The three topics in this group describe products you cannot run on a laptop, so each one is read from its documentation: what the agent is made of, how a request reaches it, how access is decided, and how it is tested. Read them side by side. They solve the same problem (answer questions over governed data without a separate agent stack) with different building blocks, and the differences matter when a customer asks which one to pick.

### Snowflake Cortex Agents

::: plain
A Cortex Agent is an assistant that lives inside Snowflake. You give it a model, a list of tools, and some instructions. When someone asks a question, it plans, calls the tools it needs (a tool that writes SQL, a tool that searches documents, a stored procedure of yours), looks at the results and answers. Because it runs inside the account, the data never leaves Snowflake and the asking person's role decides what it may touch.
:::

**What it is.** Snowflake's documentation calls Cortex Agents a fully managed agentic platform that runs inside Snowflake's governed environment. Each request goes through a loop the page names Plan, Use tools, Reflect and respond. The main pieces are:

- **Agent.** A schema-level object that bundles the model, tools, orchestration settings and instructions. A permanent agent stays until dropped, a temporary agent lasts for the session, and a secure agent hides its specification from roles other than the owner.
- **Thread.** Stored conversation context across turns. A thread is created first, and its id is passed on later requests.
- **Run.** One request through the `agent:run` API. The agent streams events for its reasoning, tool calls and reflections.
- **Model.** The page recommends the value `auto`, which lets Snowflake pick the highest-quality model available to the account.

[[fig:dataplatforms_cortex]]

**The tools.** The overview page lists them: Cortex Analyst generates SQL over structured data from natural language using a semantic view (the same idea as the semantic layers in [Agents for data engineering](#dataagents)); Cortex Search retrieves from unstructured data; analytical search (labelled Public Preview) answers counts and trends over large document sets; a code execution tool runs Python in an isolated sandbox; Data to Chart makes visualisations and is available by default; custom tools are stored procedures and UDFs; agent skills are packaged instruction bundles; MCP connectors reach tools on remote Model Context Protocol servers; agent toolsets reference other agents; and web search must be enabled by an account administrator. For the protocol itself see [Model Context Protocol](#mcp).

**Defining an agent.** The page on creating agents shows `CREATE OR REPLACE AGENT` with a `COMMENT`, a `PROFILE` and a `FROM SPECIFICATION` block between `$$` markers. The specification has these sections, with the field names as the page lists them:

| Section | Fields named on the page |
|---|---|
| `models` | the orchestration model, such as `auto` |
| `orchestration` | `tool_not_accessible`, `budget` with `seconds` and `tokens`, `capabilities.analytical_search` |
| `instructions` | `response`, `orchestration`, `sample_questions` |
| `tools` | each with a `tool_spec` holding `type`, `name`, `description`; types shown: `cortex_analyst_text_to_sql`, `cortex_search`, `data_to_chart`, `web_search`, `generic` |
| `tool_resources` | keyed by tool name: `semantic_view` for Analyst; `search_service`, `max_results`, `filter` and others for Search; a warehouse for custom tools |

The exact nesting is on the Create and manage agents page and is not reproduced here.

**Threads and runs.** The Run API takes a `thread_id` and a `parent_message_id`. The first message of a thread uses `parent_message_id` 0. The reply streams a `metadata` event with the assistant `message_id`, which becomes the `parent_message_id` of the next request; passing an older assistant message id forks the conversation. The request body excerpt on the page (checked against the documentation, not run):

```json
{
  "thread_id": 0,
  "parent_message_id": 0,
  "messages": [ ... ],
  "background": false,
  "stream": false,
  "tool_choice": { "type": "auto", "name": [ "analyst_tool", "search_tool" ] }
}
```

The documented endpoints are `POST /api/v2/databases/{database}/schemas/{schema}/agents/{name}:run` for an agent object and `POST /api/v2/cortex/agent:run` for one without. Streamed events include `response.text.delta`, `response.tool_use`, `response.tool_result`, `metadata` and a final `done`; the page warns to handle unknown event types. A synchronous run times out after 15 minutes and a background run (which needs threads) after 6 hours. Threads are deleted after 180 days without an update or 365 days after creation, and long threads are compacted into summary messages.

**Roles, budgets and cost.** Calling an agent needs the `SNOWFLAKE.CORTEX_USER` or `SNOWFLAKE.CORTEX_AGENT_USER` database role plus privileges on the agent and on the objects its tools use. If the role cannot use some tool, the run can continue with the others. Budgets are set in the specification: `tokens` counts orchestration output tokens only, `seconds` runs from the first orchestration step, and whichever limit is hit first ends the request. The default account rate limit is 1,000 requests per minute with a burst of 500, shared by all agents, and excess requests may return HTTP 429, for which the page advises exponential backoff. Orchestration is charged by tokens, Cortex Search by index size and time, custom tools by warehouse use.

**Slack, Teams and MCP.** The Slack integration page describes Snowflake for Slack as a Preview. An account administrator installs it from Snowsight, and roles need `USAGE` on the integration:

```sql
GRANT USAGE ON INTEGRATION SNOWFLAKE_SLACK_APP TO ROLE <role_name>;
```

Direct messages run as the Snowflake user who signed in, so masking and row access policies apply; channel runs use a bound service role. A separate Teams page exists but was not read. In the other direction, Snowflake can expose an agent through a Snowflake-managed MCP server: a `CREATE MCP SERVER` object lists the agent as a `CORTEX_AGENT_RUN` tool, access goes through OAuth, and the docs recommend exposing the agent, not raw SQL execution, because a raw SQL tool on the same server can bypass the agent's controls.

**Evaluations.** Evaluations score an agent against a table with two columns, `input_query` and `ground_truth`. System metrics named on the page are `answer_correctness`, `logical_consistency`, `tool_selection_accuracy` and `tool_execution_accuracy`; the last two are labelled Public Preview. Custom metrics are YAML with a `name`, a `prompt` and `score_ranges`. A run is started from Snowsight or from SQL (checked against the documentation, not run):

```sql
CALL EXECUTE_AI_EVALUATION(
  'START',
  OBJECT_CONSTRUCT('run_name', 'run-1'),
  '@eval_db.eval_schema.metrics/agent_evaluation_config.yaml'
);
```

Answer correctness and tool selection are the two questions asked of any agent in [Evaluation and observability](#eval).

> **Pitfall:** The docs say unset budgets get high default limits that can change, and that budgets do not apply in Snowflake CoWork. Set explicit `seconds` and `tokens` on every agent real users can reach.

> **Tip:** Checked against the official documentation on 2026-12-29: the Cortex Agents overview, "Create and manage agents", the Run API and Threads pages, the evaluations page, the Slack integration page and the Snowflake-managed MCP server page. Nothing was run. The overview gave no general availability label, only the Public Preview labels quoted above.

::: deeper
**What the platform removes, what it hides.** You do not host a loop, write tool schemas by hand, build a thread store or wire roles to data. You give up control of the loop: the model is chosen with `auto`, and a quality problem is fixed by changing instructions, semantic views and tool descriptions rather than code. That suits question answering over Snowflake data and a custom multi-step workflow less; for that, use your own loop from [Agent design patterns](#patterns) and call Snowflake as a tool. Failures are usually those of a text-to-SQL agent (a thin semantic view, overlapping tool descriptions), so put every failure found in use into the evaluation table. 

> **Interview:** "A customer on Snowflake wants a chat assistant over sales tables and contracts. How would you start?" Create a semantic view and a Cortex Search service, define one agent with an Analyst and a Search tool, set explicit budgets, give a small role only the privileges those tools need, and build an evaluation table of real questions with expected answers and tools before widening access to Slack or MCP.
:::

::: check
?? What do `seconds` and `tokens` in an agent's orchestration budget do?
They limit one run: the request ends when either limit is hit first. `tokens` counts orchestration output tokens only.

?? A user's role cannot use one of an agent's tools. What happens?
According to the overview page the run can continue with the tools the role can use, so the answer may be less complete rather than an error. Test this case on purpose.

?? Why expose an agent over MCP instead of a raw SQL tool?
The docs recommend the agent as the client-facing tool for governed data, and warn that a raw SQL execution tool on the same server can bypass the agent's controls.
:::

::: resources
- Docs: [Snowflake Cortex Agents](https://docs.snowflake.com/en/user-guide/snowflake-cortex/cortex-agents) · overview, tools, access control, rate limits
- Docs: [Create and manage agents](https://docs.snowflake.com/en/user-guide/snowflake-cortex/cortex-agents-manage) · CREATE AGENT and the specification
- Docs: [Agent run API](https://docs.snowflake.com/en/user-guide/snowflake-cortex/cortex-agents-run) · endpoints, events, budgets
- Docs: [Use threads with agents](https://docs.snowflake.com/en/user-guide/snowflake-cortex/cortex-agents-threads) · message ids, compaction, retention
- Docs: [Cortex Agent evaluations](https://docs.snowflake.com/en/user-guide/snowflake-cortex/cortex-agents-evaluations) · metrics and datasets
- Docs: [Cortex Agents for Slack](https://docs.snowflake.com/en/user-guide/snowflake-cortex/cortex-agents-slack-integration) · install, identity, limits
- Docs: [Snowflake-managed MCP server](https://docs.snowflake.com/en/user-guide/snowflake-cortex/cortex-agents-mcp) · setup and privileges
- Video: [Getting Started With Cortex Agents](https://www.youtube.com/watch?v=SDqyB-yWaAE) · Snowflake Developers, getting started with Cortex Agents
- Video: [Building Cortex Agents On Snowflake: Why It Matters And Best Practices](https://www.youtube.com/watch?v=WP3OtjzeheE) · Snowflake Developers, building Cortex Agents and best practices
:::

### Databricks Agent Bricks, Genie and Unity governance

::: plain
Databricks sells several agent products, and the names overlap, so start with the jobs. Genie lets business users ask questions of governed tables in plain language. Agent Bricks is the place where developers build, run and debug their own agents. Unity Catalog and Unity Gateway decide who and what may touch data, models and tools, and MLflow Tracing records what the agent did. The documentation says every Genie answer is grounded in the organisation's data and governed through Unity Catalog.
:::

**Agent Bricks.** The Agent Bricks overview describes it as the Databricks agent developer platform for building and deploying agents. The pieces it lists, with the page's own names, are:

- **Agent Bricks CLI** to scaffold, run and deploy agents.
- **Agent Runtime**, which hosts agents built with any framework, stateful or stateless.
- **AgentKit**, which adds durable execution so runs survive restarts and crashes, served by **Agent Server** and **DurableAgentServer** for synchronous, streaming and background runs. Compare [Durable execution and long-running agents](#production).
- **Databricks Sandbox**, an isolated environment where agents run code they write; access is governed by Unity Catalog permissions.
- **Agent memory and sessions**, storing conversation state and long-term memory, backed by Lakebase.
- **MCP servers and agent tools**, including a Genie One MCP server for natural-language questions over governed data.
- **AI Search** for retrieval and **AI Functions** for applying models to data from SQL.
- **Unity Gateway** for governing access to models, MCP servers and skills.
- **MLflow Tracing**, which records each step an agent takes.

The overview page does not give a Beta or GA label for these, and it has no prerequisites section, so check each linked page before promising a feature to a customer.

[[fig:dataplatforms_databricks]]

**Genie.** The Genie page names several things: Genie One (a simplified interface for business users), Genie Agents (domain-specific environments where data teams configure trusted data, metrics and business rules), Genie Code (an AI coding and data assistant with chat, inline suggestions and agentic tasks across notebooks, pipelines and dashboards) and Genie ZeroOps (which monitors jobs, pipelines and tables, finds failures and proposes fixes). The set-up page says Genie Agents were formerly called Genie Spaces. Setup facts from that page:

- Data must be in Unity Catalog, and an agent can include up to 50 tables, views or metric views. It uses only the sources attached to it, even if its instructions mention others.
- It needs a pro or serverless SQL warehouse. The author's compute credentials give all users warehouse access, but data access is still checked against each end user's Unity Catalog permissions.
- Quality is built from instructions, example SQL queries, metric views and "verified answers". The Agent Overview marks an agent Ready when it has at least five benchmark questions and the latest full run answers at least 80% correctly.
- Subagents are labelled Beta: up to 50 per agent, nested up to 5 levels, up to 20 subagent runs per question.
- Limits: 200,000 conversations per agent and 10,000 messages per conversation. Agent events appear in audit logs.

The Conversation API page names `GET /api/2.0/genie/spaces/{space_id}/conversations` and the matching `DELETE`, states that statuses are `COMPLETED`, `FAILED` and `CANCELLED`, advises polling every 1 to 5 seconds and stopping after 10 minutes, and recommends client-side exponential backoff because the API does not retry for you. It did not document the request and response fields of a message call, which are in the linked API reference (not read).

**Unity governance.** The Unity Gateway page calls it the Databricks governance solution for enterprise AI, built on Unity Catalog. It lists governance of models (served foundation models, external providers, custom models), MCP servers registered as Unity Catalog securables, and agents registered as Unity Catalog models whose tools are governed as MCP services, Unity Catalog functions and HTTP connections. Features listed include rate limits, traffic splitting and fallbacks, budgets, guardrails called service policies, suspend and resume, usage tracking through system tables, cost analysis and inference tables that log requests and responses to Delta tables. The only status label on that page is Beta, next to a custom guardrail in one tutorial. The page does not mention skills even though the Agent Bricks overview does, so the skills claim is not verified here.

**Tracing with MLflow.** The MLflow Tracing page says it records inputs, outputs, latency, token usage and cost for each step, shown as a tree of spans (agent, LLM call, tool call), and that traces can be stored as Unity Catalog Delta tables with SQL access. The page's own example enables it for LangChain and LangGraph (checked against the documentation, not run):

```python
mlflow.langchain.autolog()
mlflow.set_tracking_uri("databricks")
mlflow.set_experiment("/Shared/my-first-trace")
```

**What is production-ready.** Two older products, Knowledge Assistant (a document question-and-answer builder with citations) and Supervisor Agent (a coordinator of other agents, with a sandboxed code tool that needs approval for each run by default), are both labelled Legacy on their own pages, which recommend Genie Agents for new low-code agents. Their SDK management section was labelled Beta. A reader choosing today should therefore start from Genie Agents for data questions and Agent Bricks for code-first agents, and read the status label on every page before committing. On pricing, the Genie page says account administrators manage Genie budgets, and describes a change of Genie Code to pay-as-you-go and a promotional period for Genie One and Genie Agents with dates; those dates will pass, so read the current page.

> **Pitfall:** Product names move. Genie Spaces became Genie Agents, and two earlier agent builders are now Legacy. When an interviewer or customer uses an older name, ask which product they mean before comparing features.

> **Tip:** Checked against the official documentation on 2026-12-29: the Agent Bricks overview, the Genie overview, Genie Agent set-up and Conversation API pages, the Knowledge Assistant and Supervisor Agent pages, the Unity Gateway page and the MLflow Tracing page. Nothing in this topic was run.

::: deeper
**Genie versus your own text-to-SQL agent.** A Genie Agent is the platform's answer to the five stages in [Agents for data engineering](#dataagents): it has the catalog, example queries, metric definitions and a benchmark loop built in. Build your own only when you need a custom loop, a different model, or answers that mix SQL with other systems. When you do, call Genie through its MCP server or API as one tool.

**Governance in two layers.** Unity Catalog decides what a user may read, Unity Gateway decides which models and tools an agent may call and how often. Both matter: a correct SQL permission does nothing if an agent can call any external model with the data.

> **Interview:** "How do you stop a Genie agent from exposing data a user should not see?" Attach only the tables the domain needs, rely on Unity Catalog permissions (the docs say access is checked against each end user's permissions, not the author's), grant `SELECT` and agent access to groups rather than individuals, review audit logs, and use benchmark questions that include permission edge cases.
:::

::: check
?? Genie Agents were formerly called what?
Genie Spaces, according to the set-up page.

?? Whose permissions decide which rows a user sees in Genie?
The end user's Unity Catalog permissions, even though the author's compute credentials supply the warehouse.

?? Which two older Databricks agent builders are labelled Legacy?
Knowledge Assistant and Supervisor Agent; the pages recommend Genie Agents for new low-code agents.
:::

::: resources
- Docs: [Databricks Agent Bricks](https://docs.databricks.com/aws/en/generative-ai/agent-bricks/) · Agent Runtime, AgentKit, Sandbox, memory
- Docs: [Genie](https://docs.databricks.com/aws/en/genie/) · Genie One, Agents, Code, ZeroOps
- Docs: [Set up a Genie Agent](https://docs.databricks.com/aws/en/genie/set-up) · data, instructions, benchmarks, permissions
- Docs: [Genie Conversation API](https://docs.databricks.com/aws/en/genie/conversation-api) · endpoints and polling advice
- Docs: [Unity Gateway](https://docs.databricks.com/aws/en/ai-gateway/) · governing models, MCP servers and tools
- Docs: [MLflow Tracing on Databricks](https://docs.databricks.com/aws/en/mlflow3/genai/tracing/) · spans, cost, Unity Catalog storage
- Docs: [Knowledge Assistant](https://docs.databricks.com/aws/en/generative-ai/agent-bricks/knowledge-assistant) · Legacy status and limits
- Video: [Building Enterprise-Ready Agents using Agent Bricks](https://www.youtube.com/watch?v=sjXgUdovOdM) · Databricks, building enterprise agents with Agent Bricks
- Video: [Building Production-Ready AI Agents on Databricks | Agent Bricks Demo](https://www.youtube.com/watch?v=etraUMrmXzE) · Databricks, production AI agents on Databricks, Agent Bricks demo
- Video: [Curating a Genie Space](https://www.youtube.com/watch?v=DkbvI81fHp4) · Databricks, curating a Genie space
:::

### Microsoft Fabric data agents and Purview

::: plain
A Fabric data agent is a question-answering assistant you configure inside Microsoft Fabric. You choose up to five data sources (lakehouses, warehouses, Power BI semantic models, KQL databases and more), write instructions, add a few example questions with their correct queries, and publish it. When someone asks a question, the agent picks the right source, writes a query in SQL, DAX or KQL, runs it with that person's own permissions, and explains the result. Microsoft Purview adds the compliance layer: auditing, data-loss prevention and access policies.
:::

**What it is and its status.** The concept page, updated 2026-12-11, says the data agent in Microsoft Fabric is a generally available feature for building conversational question-and-answer systems over data in OneLake. Within larger agent applications it is the conversational analytics component, connected through lakehouses, warehouses, semantic models and KQL databases.

**How one question is answered.** The page describes these stages:

1. **Parse and validate.** The agent, built on the Azure OpenAI Assistant APIs, checks the question against security, responsible AI policy and the user's permissions. It respects Purview governance, including data loss prevention (DLP) and access restriction policies, and keeps read-only connections to all sources.
2. **Identify the source.** Using the user's credentials it reads the schema it may see and decides which source fits, guided by the instructions you wrote. For Power BI semantic models it needs the user's Read permission, not Build.
3. **Generate the query.** It picks a tool: NL2SQL for lakehouses and warehouses, NL2DAX for semantic models, NL2KQL for KQL databases (which can use KQL user-defined functions, and Eventhouse for live and historical event data), or Microsoft Graph queries.
4. **Validate and run.** The query is checked, executed, and the result is formatted as a table, summary or insights.

[[fig:dataplatforms_fabric]]

**Configuration.** Setup is: select data sources (up to five in any combination), choose the relevant tables from each (for lakehouses, tables and not loose files), then add context. Context has two parts. **Instructions** guide source choice and define terms; the page's own example routes financial-metric questions to a semantic model, raw exploration to the lakehouse and log analysis to the KQL database. **Example queries** are question and query pairs, up to 100 per data source; in preview, a matching example runs the authored query directly instead of generating a new one. Semantic-model example queries and templates are labelled preview and need the model to have no "Prep data for AI" settings or to import them first; verified answers are not imported automatically.

**Governance layers.** The page lists four layers of intent from highest to lowest precedence: organisational (tenant policies, cannot be overridden), role-based (workspace governance and permissions), developer (your instructions and examples) and user (the questions asked). If an instruction conflicts with a higher layer, for example one that tries to bypass read-only behaviour, the agent refuses or redirects. It uses the requesting user's identity, so configuring or sharing the agent does not grant access to the sources, and row-level and column-level security on Power BI models still apply.

**Purview.** The Purview section says these controls are currently in preview: prompts and responses can be subject to risk discovery and auditing, Data Security Posture Management risk assessments can surface sensitive data in the sources agents use, Insider Risk Management can flag unusual agent use, and Audit, eDiscovery and retention policies apply to agent interactions. Purview DLP or access policies can also block a query or make an answer incomplete.

**Lifecycle (ALM).** The page lists built-in diagnostics for query generation problems, Git integration to version instructions, example queries and source choices, and deployment pipelines to promote an agent from development to production workspaces. It suggests logging, human escalation for sensitive requests and periodic review of instructions.

**Limits worth knowing.** The page states that the agent generates read queries only; it does not support unstructured files such as PDF, Word or text; it supports English only; you cannot change its model; conversation history may be reset; responses are capped at 25 rows and 25 columns; the data's capacity region must match the agent's; and a paid F2 or higher capacity (or Power BI Premium P1 or higher) is a prerequisite, with cross-geo AI processing enabled by tenant settings. The page lists no code or API for creating an agent, so none is shown here.

> **Pitfall:** The 25-row cap and the carried-over chat history interact. The docs give the example that asking to "show all rows for this year" still returns 25 rows, and later questions build on that limited context, so start a new chat when results look cut.

> **Tip:** Checked against the official documentation on 2026-12-29: the Fabric data agent concept page (updated 2026-12-11). The Fabric semantic-model and tenant-settings pages it links were not read. Nothing in this topic was run.

::: deeper
**Same shape, different parts.** Compare with the other two products: the semantic layer is the semantic model (DAX) or table selection plus instructions; the example queries play the role of Genie's SQL examples; the evaluation page here is thin (the docs describe product-team benchmark testing, not a customer-run scoring tool), so build your own question set with expected queries, as in [Evaluation and observability](#eval).

**Read-only is a feature.** Because the agent cannot write, the risk is wrong or leaked answers, not wrong changes. That is why the precedence model and Purview controls matter more than guardrails on actions. Actions belong to a different agent with approval, as in [Production engineering, security and cost](#production).

> **Interview:** "A user asks the Fabric data agent for salaries and gets a partial answer. Why?" The agent runs with that user's identity, so row or column security and Purview DLP or access restriction policies on the source can hide data; the docs say such policies can prevent queries or give incomplete answers. Check the user's permissions and the policies before touching the agent's instructions.
:::

::: check
?? Which query language does the agent use for a Power BI semantic model?
DAX, through the NL2DAX tool.

?? Which layer wins when an instruction conflicts with a tenant policy?
Organisational intent: it has the highest precedence and cannot be overridden by developer instructions or user prompts.

?? Can a Fabric data agent answer questions about PDFs in a lakehouse?
No. The page says unstructured data such as PDF, DOCX and TXT is not supported.
:::

::: resources
- Docs: [Fabric data agent concept](https://learn.microsoft.com/en-us/fabric/data-science/concept-data-agent) · how it works, configuration, limits
- Docs: [Use Microsoft Purview to protect Microsoft Fabric](https://learn.microsoft.com/en-us/fabric/governance/microsoft-purview-fabric) · governance controls
- Docs: [Fabric data agent tenant settings](https://learn.microsoft.com/en-us/fabric/data-science/data-agent-tenant-settings) · cross-geo AI settings
- Docs: [Configure semantic model sources](https://learn.microsoft.com/en-us/fabric/data-science/data-agent-semantic-model-sources) · example queries preview
- Docs: [Data loss prevention for Fabric and Power BI](https://learn.microsoft.com/en-us/purview/dlp-powerbi-get-started) · DLP policies
- Video: [Fabric Data Agents 101](https://www.youtube.com/watch?v=ul16PjHNiVs) · Microsoft Fabric, introduction to Fabric data agents
- Video: [Build a Microsoft Fabric Data Agent (Step by Step)](https://www.youtube.com/watch?v=mFoSVcj6tLw) · Guy in a Cube, step-by-step Fabric data agent build
- Video: [AI and Agent Data Security Controls in Microsoft Purview](https://www.youtube.com/watch?v=4BcVWkSTZ3I) · Microsoft Mechanics, Purview security controls for AI and agent data
:::

## Data science and streaming agents

The two topics here leave the vendor products and build the agent yourself. The first puts a model in front of a notebook-style Python session, which is how analysis and modelling work is done by hand. The second puts a model inside a stream of events, where the main question changes from "can the model do it" to "can the pipeline afford to ask it". Both come with a program that was run against the scripted server.

### Data-science and notebook agents

::: plain
A data analyst does not write one perfect query. They open a notebook, look at the data, try something, see an error, fix it, and keep going with the variables they already have. A notebook agent works the same way: the model writes a small piece of Python, a sandbox runs it and keeps the variables, and the printed output goes back to the model for the next step. The risk is that the model sounds sure and is wrong, so the last step is a check in plain code.
:::

**Why a sandbox with memory.** A SQL agent ([Agents for data engineering](#dataagents)) answers one question with one query. Exploratory analysis needs many small steps that build on each other: count the rows, look at the odd column, join the tables, compute the number. If every step started from nothing, the model would have to repeat all earlier code. So the tool keeps one namespace alive across calls, the way a notebook kernel does. The stateful sandbox idea is described for tools in [Tool use and function calling](#tools); this topic uses it for analysis.

**Code as the action.** The `smolagents` library pushes this idea to its limit. Its documentation argues that letting the model write actions as code is better than JSON tool calls because code composes (functions inside functions), stores objects between steps and expresses anything a computer can do. Its `CodeAgent` runs the generated code in your own environment by default, which the page calls inherently risky, listing plain model error, supply-chain attack, prompt injection and exposed public agents as the ways harm can occur.

**Restricting the executor.** The docs describe a `LocalPythonExecutor` that walks the code's syntax tree and executes it operation by operation. By default imports are refused unless authorised (and submodules need authorising too, for example `numpy.*`), the number of elementary operations is capped to stop infinite loops, and any operation not explicitly implemented raises an error. The page also warns that no local Python sandbox is completely secure: an allowed package can still be abused, and the only way to get robust isolation is remote execution. Its options are `executor_type="blaxel"`, `"e2b"`, `"modal"` or `"docker"` (checked against the documentation, not run):

```python
from smolagents import InferenceClientModel, CodeAgent

with CodeAgent(model=InferenceClientModel(), tools=[], executor_type="docker") as agent:
    agent.run("Can you give me the 100th Fibonacci number?")
```

The page's guidance for sandboxes is to set memory and CPU limits, use timeouts, run with minimal privileges, disable unneeded network access, keep secrets in environment variables, and always clean up. It also says that running only the code snippets in a sandbox does not support multi-agent setups, and that running the whole system in a sandbox may mean passing API keys in.

**The same job on the platforms.** Snowflake's Cortex Agents list a code execution tool that runs Python in an isolated sandbox, and Databricks' Genie Code offers agentic tasks across notebooks, pipelines and dashboards, as covered in [Platform agent products](#dataplatforms). The platform products give you the sandbox; the checking step below is still yours.

**An analysis loop you can run.** The program below uses the course's small shop dataset (three customers, five orders) and one tool, `run_python`. The sandbox here is deliberately small and in-process, so it is a teaching sandbox, not a security boundary: before each run an `ast` walk rejects imports, any attribute starting with an underscore, and a few dangerous names; code runs with a short list of allowed built-ins; and one dictionary of variables lives across calls. There is a step cap of six turns. When Claude answers, `verified` recomputes the EMEA completed-order revenue directly from the rows and compares it with the numbers in the reply.

```python
import ast, io, contextlib, os, re, sys
import anthropic

# ---- the course's small shop dataset (same rows as the text-to-SQL topic) ----
customers = [{"customer_id": 1, "name": "Acme", "region": "EMEA"},
             {"customer_id": 2, "name": "Globex", "region": "AMER"},
             {"customer_id": 3, "name": "Initech", "region": "EMEA"}]
orders = [{"order_id": 10, "customer_id": 1, "status": "completed", "amount_eur": 120.0},
          {"order_id": 11, "customer_id": 2, "status": "completed", "amount_eur": 80.0},
          {"order_id": 12, "customer_id": 3, "status": "refunded",  "amount_eur": 50.0},
          {"order_id": 13, "customer_id": 3, "status": "completed", "amount_eur": 200.0},
          {"order_id": 14, "customer_id": 1, "status": "completed", "amount_eur": 40.0}]

# ---- a restricted sandbox: one namespace that lives across tool calls ----
import builtins
SAFE = {n: getattr(builtins, n) for n in ("len", "sum", "min", "max", "sorted", "round", "range", "enumerate", "zip",
        "print", "abs", "float", "int", "str", "list", "dict", "set", "tuple", "any", "all")}

def check_code(code):
    for node in ast.walk(ast.parse(code)):
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            raise ValueError("imports are not allowed in this sandbox")
        if isinstance(node, ast.Attribute) and node.attr.startswith("_"):
            raise ValueError("attributes starting with an underscore are not allowed")
        if isinstance(node, ast.Name) and node.id in {"open", "eval", "exec", "compile", "__import__", "globals", "getattr"}:
            raise ValueError(f"the name {node.id} is not allowed")

class Sandbox:
    def __init__(self, **data):
        self.ns = {"__builtins__": SAFE, **data}      # state survives between runs
    def run(self, code):
        buf = io.StringIO()
        try:
            check_code(code)
            with contextlib.redirect_stdout(buf):
                exec(compile(code, "<agent>", "exec"), self.ns)
            return buf.getvalue()[:2000] or "(no output)", False
        except Exception as e:
            return f"{type(e).__name__}: {e}", True

TOOLS = [{"name": "run_python", "description": "Run Python in a sandbox. Variables `orders` and `customers` (lists of dicts) "
          "exist, and variables you set stay for later calls. No imports. Use print to see values.",
          "input_schema": {"type": "object", "properties": {"code": {"type": "string"}}, "required": ["code"]}}]

def analyse(question, scenario):
    client = anthropic.Anthropic(base_url=f"http://127.0.0.1:29011/s/{scenario}", api_key="dummy")
    box = Sandbox(orders=orders, customers=customers)
    messages = [{"role": "user", "content": question}]
    for step in range(1, 7):                              # step cap
        r = client.messages.create(model="claude-sonnet-5-6", max_tokens=1024, tools=TOOLS, messages=messages)
        if r.stop_reason != "tool_use":
            return "".join(b.text for b in r.content if b.type == "text"), box
        messages.append({"role": "assistant", "content": r.content})
        results = []
        for b in r.content:
            if b.type == "tool_use":
                out, is_err = box.run(b.input["code"])
                print(f"step {step}: {'ERROR ' if is_err else ''}{out.strip()[:90]}")
                results.append({"type": "tool_result", "tool_use_id": b.id, "content": out, "is_error": is_err})
        messages.append({"role": "user", "content": results})
    raise RuntimeError("step cap reached")

def verified(reply):
    expected = sum(o["amount_eur"] for o in orders if o["status"] == "completed"
                   and {c["customer_id"]: c["region"] for c in customers}[o["customer_id"]] == "EMEA")
    claimed = [float(x) for x in re.findall(r"\d+(?:\.\d+)?", reply.replace(",", ""))]
    return expected, expected in claimed

for scenario in ("analysis_loop", "analysis_wrong"):
    print("==", scenario)
    reply, box = analyse("What was the revenue from completed EMEA orders?", scenario)
    expected, ok = verified(reply)
    print("reply:", reply); print("independent check:", expected, "-> match" if ok else "-> MISMATCH, do not report")
```

Output, from the run on 2026-12-29 (the scripted server supplies Claude's messages; everything after "step" was produced by the sandbox):

```text
== analysis_loop
step 1: 5 orders; 3 customers
{'order_id': 10, 'customer_id': 1, 'status': 'completed', 'amount_eu
step 2: ERROR ValueError: imports are not allowed in this sandbox
step 3: 3 orders, total 360.0
step 4: 360.0
reply: EMEA completed revenue is 360.0 EUR across 3 orders.
independent check: 360.0 -> match
== analysis_wrong
step 1: 490.0
reply: EMEA completed revenue is 490.0 EUR.
independent check: 360.0 -> MISMATCH, do not report
```

Read the output as a story. The first turn looks at the data. The second tries `import os` and gets an error, which goes back as an ordinary `tool_result` with `is_error` set so the model can adapt. The third turn builds `region`, `emea` and `answer`; the fourth reads `answer` back, which only works because the namespace kept it. The second scenario is the point of the check: the script answers 490.0 (all completed orders, no region filter), the independent computation says 360.0, and the program refuses to report it. To use a real model, delete the `base_url` argument and set `ANTHROPIC_API_KEY`; the real model's code will differ, but the loop, the sandbox and the check stay the same.

**Modelling experiments.** The same pattern extends to fitting models: give the sandbox a training table, allow a small set of libraries explicitly, and have the agent report a metric on a held-out split. Two rules keep this honest. The split and the metric are computed by your code, not by the model, so the agent cannot quietly score itself on training rows. And every experiment writes its parameters and score to a log, so a good-looking result can be reproduced and a bad one can be compared. This section runs no modelling example, so treat it as a design rule and not as a tested recipe.

> **Pitfall:** A check that reuses the agent's own code is not a check. Here `verified` re-derives the number from the raw rows with different code. If both paths share the same helper, they share the same bug.

> **Pitfall:** In-process `exec` with a filtered syntax tree can be escaped by a determined attacker, and the smolagents page says the same about its far more careful executor. For anything beyond your own laptop, run the code in a container or a hosted sandbox with no network and resource limits, as in [Prompt injection and agent security](#production).

> **Tip:** Checked against the official documentation on 2026-12-29: the smolagents "Secure code execution" page, the Snowflake Cortex Agents overview and the Databricks Genie overview. The Python program was run with Python 3.12.13 and `anthropic` 2.25.0 against the scripted server on port 29011. `smolagents` itself was not installed or run. No dedicated data-science-agent documentation was found, so the modelling paragraph is a design rule.

::: deeper
**What to log.** Keep every snippet, its output and the check result, as in [Evaluation and observability](#eval). The loop above could be one SQL query; the sandbox pays off for questions SQL cannot answer.

**What the check cannot catch.** It confirms the arithmetic, not the question. If the model answers "EMEA revenue" with refunded orders included and your check also includes them, both are wrong together. The definition of revenue must come from the semantic layer, as in [Agents for data engineering](#dataagents).

> **Interview:** "How do you let an agent run code on production data safely?" Give it a read-only copy or a narrow view, run the code in an isolated sandbox with no network, CPU, memory and time limits and no secrets, allow only named libraries, cap the number of steps, return errors as results, and verify the final numbers with independent code. Log every snippet.
:::

::: check
?? Why does the sandbox keep variables between calls?
Analysis is a series of steps that build on each other. A kept namespace works like a notebook kernel, so step four can read what step three computed.

?? The agent reports 490.0 and the check says 360.0. What should the program do?
Refuse to report the number, log both values and the code that produced the claim, and send the mismatch back to the model or a person. Never show an unverified figure as a result.

?? Why is an AST filter not enough for untrusted code?
It blocks known bad patterns but not every escape. The smolagents docs say no local Python sandbox is completely secure and recommend remote execution such as Docker or E2B for strong isolation.
:::

::: resources
- Docs: [smolagents: secure code execution](https://huggingface.co/docs/smolagents/en/tutorials/secure_code_execution) · CodeAgent, local executor, Docker, E2B, Modal
- Docs: [Snowflake Cortex Agents](https://docs.snowflake.com/en/user-guide/snowflake-cortex/cortex-agents) · code execution tool
- Docs: [Databricks Genie](https://docs.databricks.com/aws/en/genie/) · Genie Code agentic tasks
- Docs: [Claude: handle tool calls](https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls) · tool_result and is_error
- Paper: [Executable Code Actions Elicit Better LLM Agents](https://huggingface.co/papers/2402.01030) · the code-as-action idea cited by smolagents
:::

### Agents on streaming data: Flink Agents, Kafka and Structured Streaming

::: plain
In a warehouse an agent waits to be asked. In a stream, events keep arriving whether anyone asks or not: payments, clicks, sensor readings. An event-driven agent reacts to each event, remembers something about the customer or device it belongs to, and sometimes calls a model to make a judgement. The trouble is that a model call takes seconds and costs money while a stream may carry thousands of events a second, so the design question is when not to call the model.
:::

**Two ways to put an agent near a stream.** The first keeps the stream engine as it is and calls an agent from it. In Spark Structured Streaming, `foreachBatch` runs a function on every micro-batch, taking the batch DataFrame and a batch id, and the docs state that by default it gives only at-least-once write guarantees, so the batch id should be used to deduplicate. Triggers decide when a batch runs: unspecified means as soon as the last one finishes, `processingTime` sets an interval, `availableNow` processes everything available and stops (the docs encourage it instead of the deprecated `once`), and `continuous` is marked experimental and does not work with `foreachBatch`. The course's Kafka material covers the engine side in [PySpark, Streaming and Kafka](pyspark-streaming-kafka-topic-map.html). The second way puts the agent inside the stream engine, which is what Apache Flink Agents does.

**Flink Agents and its status.** The Flink Agents overview describes it as an "Agent OS" for streaming and a sub-project under the Apache Flink umbrella, where an agent is a first-class operator in a real-time datastream. It inherits Flink's distributed, fault-tolerant processing and state, and supports Java, Python and YAML APIs. Its status needs care: the page says version 0.x releases are preview releases that may contain known or unknown issues, including potential security risks, and that the APIs are experimental and may change in backward-incompatible ways before 1.0. The documentation read was for v0.4.0.

**How an agent is written.** An agent is a class. Actions are methods decorated with `@action`, each reacting to one event type, and they are connected only by the events they send, never by calling each other. This is the documentation's example (checked against the documentation, not run; imports are omitted on the page):

```python
class ReviewSummaryAgent(Agent):
    @chat_model_setup
    @staticmethod
    def review_model() -> ResourceDescriptor:
        return ResourceDescriptor(
            clazz=ResourceName.ChatModel.OLLAMA_SETUP,
            connection="ollama_server",
            model="qwen3:8b",
        )

    @action(EventType.InputEvent)
    @staticmethod
    def request_summary(event: Event, ctx: RunnerContext) -> None:
        review = InputEvent.from_event(event).input
        ctx.send_event(
            ChatRequestEvent(
                model="review_model",
                messages=[ChatMessage.user(f"Summarize this review: {review}")],
            )
        )

    @action(EventType.ChatResponseEvent)
    @staticmethod
    def emit_summary(event: Event, ctx: RunnerContext) -> None:
        response = ChatResponseEvent.from_event(event).response
        ctx.send_event(OutputEvent(output=response.text))
```

Each input record becomes an `InputEvent`, which triggers `request_summary`; that sends a `ChatRequestEvent`, which a built-in action turns into a `ChatResponseEvent`; `emit_summary` then sends the `OutputEvent` that leaves the agent. To attach it to a job, wrap the Flink environment with `AgentsExecutionEnvironment` and call `from_datastream(input=..., key_selector=...)`, then `.apply(agent)` and `.to_datastream()`. The input stream must be keyed: an explicit key selector is always used, an existing keyed stream keeps its key, and otherwise the call fails instead of keying by the whole record. Table input must be insert-only and also needs a key selector.

[[fig:dataplatforms_stream]]

**State.** The memory page defines three kinds, each visible only to one key: sensory memory lasts for a single run; short-term memory persists across runs in Flink state; long-term memory is compacted and searched semantically in an external vector store. State for customer 3 is never mixed with customer 1.

**Recovery and duplicates.** The consistency page lays out three modes. Without checkpointing, the job loses agent progress on restart. With Flink checkpointing, state is restored and input replayed, so actions and external calls may repeat and the model may answer differently. With checkpointing plus an Action State Store (Kafka or Fluss), completed actions are replayed from saved results without rerunning their bodies. Even then, an operation and its saved result cannot be committed atomically, so external side effects need idempotency or a reconciler. This is the same problem as in [Durable execution and long-running agents](#production), and the same remedy: make the side effect safe to repeat.

**Latency and cost, the design rule.** The Flink pages read here do not give latency figures, and none are invented. The rule that holds on any engine is to put a cheap filter in front of the model. The program below is a plain Python generator standing in for a Kafka topic (it is not Kafka and not Flink), with state per customer, a duplicate check on `event_id` because brokers can deliver twice, a rule that decides whether an event needs judgement, and counters for events, model calls, tokens and seconds spent waiting. The price constants are placeholders; use your provider's price page.

```python
import json, time, collections
import anthropic

# ---- stand-in for Kafka: a plain generator of events (one JSON-like dict per message) ----
def scripted_stream():
    rows = [("e1", 1, "completed", 120.0), ("e2", 2, "completed", 80.0), ("e3", 3, "refunded", 50.0),
            ("e4", 3, "refunded", 65.0), ("e5", 1, "completed", 40.0), ("e4", 3, "refunded", 65.0),  # e4 delivered twice
            ("e6", 2, "completed", 410.0), ("e7", 3, "refunded", 30.0), ("e8", 1, "completed", 95.0)]
    for event_id, customer, status, amount in rows:
        yield {"event_id": event_id, "customer_id": customer, "status": status, "amount_eur": amount}

client = anthropic.Anthropic(base_url="http://127.0.0.1:29011/s/event_agent", api_key="dummy")
PRICE_IN, PRICE_OUT = 3.0, 15.0     # placeholder dollars per million tokens: use your real price page

seen, refunds = set(), collections.Counter()           # state, kept per customer key
stats = {"events": 0, "duplicates": 0, "rule_only": 0, "model_calls": 0, "in_tok": 0, "out_tok": 0, "latency_s": 0.0}

def worth_a_model_call(ev):
    """Cheap rules first: only these cases need judgement."""
    if ev["status"] == "refunded" and refunds[ev["customer_id"]] >= 2:
        return "repeat refunds"
    if ev["status"] == "completed" and ev["amount_eur"] > 300:
        return "large order"
    return None

def ask_claude(ev, why):
    t0 = time.perf_counter()
    r = client.messages.create(model="claude-haiku-5-5", max_tokens=200, messages=[{"role": "user", "content":
        f"Event {json.dumps(ev)}. Reason it was selected: {why}; refunds so far for this customer: {refunds[ev['customer_id']]}. "
        'Reply with JSON only: {"action": "flag" or "hold_for_review", "reason": "..."}'}])
    stats["latency_s"] += time.perf_counter() - t0
    stats["model_calls"] += 1; stats["in_tok"] += r.usage.input_tokens; stats["out_tok"] += r.usage.output_tokens
    return json.loads(r.content[0].text)

for ev in scripted_stream():
    stats["events"] += 1
    if ev["event_id"] in seen:                 # at-least-once delivery: skip repeats
        stats["duplicates"] += 1; continue
    seen.add(ev["event_id"])
    if ev["status"] == "refunded":
        refunds[ev["customer_id"]] += 1
    why = worth_a_model_call(ev)
    if why is None:
        stats["rule_only"] += 1; continue
    print(ev["event_id"], "->", ask_claude(ev, why))

cost = (stats["in_tok"] * PRICE_IN + stats["out_tok"] * PRICE_OUT) / 1e6
print({k: (round(v, 4) if isinstance(v, float) else v) for k, v in stats.items()}, "cost_usd", round(cost, 6))
```

Output, from the run on 2026-12-29 (token counts and latency are from the scripted server, so only the call counts are meaningful):

```text
e4 -> {'action': 'hold_for_review', 'reason': 'repeated refunds from one customer'}
e6 -> {'action': 'flag', 'reason': 'unusually large completed order'}
e7 -> {'action': 'hold_for_review', 'reason': 'repeated refunds from one customer'}
{'events': 9, 'duplicates': 1, 'rule_only': 5, 'model_calls': 3, 'in_tok': 75, 'out_tok': 36, 'latency_s': 0.0078} cost_usd 0.000765
```

Nine events arrived. One was a repeat of `e4`, five were handled by rules alone, and only three reached the model: the second refund from customer 3, the 410 EUR order, and the third refund. A model call on every event would have meant eight calls after dropping the duplicate. With a real model, per-call latency is what to watch: a slow call delays everything behind it on the same key, so slow decisions often go to a side queue. The `hold_for_review` outcome here is only a label; any real action, such as blocking a payment, should go through the approval rules in [Production engineering, security and cost](#production).

> **Pitfall:** Treating the stream as exactly-once and the model as free. The Spark docs say `foreachBatch` is at-least-once by default and the Flink docs say recovery can repeat actions and external calls, so a model call and any action after it must tolerate being run twice. Deduplicate on an event or batch id, as the program does.

> **Tip:** Checked against the official documentation on 2026-12-29: the Apache Flink Agents documentation (overview, create-agent, integrate-with-Flink, memory and consistency pages, version 0.4.0) and the Spark Structured Streaming guide (foreachBatch and triggers). The Flink code was not run. The Python generator program was run with Python 3.12.13 and `anthropic` 2.25.0 against the scripted server. Kafka and Flink were not installed. The Fabric page says Eventhouse KQL databases can be a data agent source for event data; that queries events after they land and is not an agent inside the stream.

::: deeper
**Where to put the agent.** Three placements, from cheapest to most reactive: after the stream, over landed tables (the warehouse agents above); beside the stream, called from `foreachBatch` or a consumer for the few events that need judgement (this topic's program); inside the stream, as a Flink operator. The deeper you go, the more ordering, duplicates and backpressure matter, so start with the shallowest placement that meets the latency need. Keep the model for cases that need reading text or weighing a reason, not arithmetic on numeric fields. Flink Agents 0.x and the `continuous` trigger are experimental; use released pieces in production.

> **Interview:** "How would you add an LLM to a Kafka stream of payment events?" Filter first with rules and state per customer so only ambiguous events reach the model, deduplicate on event id because delivery is at least once, call the model asynchronously or from a side path so a slow call does not stall the partition, make any resulting action idempotent, count calls, tokens and latency, and cap spend with a budget that falls back to rules. Say plainly which parts are released software.
:::

::: check
?? Why must the input stream to a Flink agent be keyed?
So that each agent's memory belongs to one key, such as one customer. Memory is single-key and is not shared across keys.

?? What guarantee does `foreachBatch` give by default, and what fixes the gap?
At-least-once writes. Use the batch id to deduplicate output.

?? In the program, which events reached the model and why?
Only the second and third refunds from one customer and the order over 300 EUR; the rest were handled by rules, and the repeated `e4` was dropped as a duplicate.
:::

::: resources
- Docs: [Apache Flink Agents documentation](https://nightlies.apache.org/flink/flink-agents-docs-latest/) · pre-release; overview and development guide
- Docs: [Flink Agents: integrate with Flink](https://nightlies.apache.org/flink/flink-agents-docs-release-0.4/docs/development/integrate_with_flink/) · DataStream, Table, keying
- Docs: [Flink Agents: consistency](https://nightlies.apache.org/flink/flink-agents-docs-release-0.4/docs/operations/consistency/) · checkpoints and Action State Store
- Docs: [Spark Structured Streaming guide](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html) · foreachBatch, triggers
- Course: [PySpark, Streaming and Kafka](pyspark-streaming-kafka-topic-map.html) · the engine side of this topic
- Docs: [Fabric data agent concept](https://learn.microsoft.com/en-us/fabric/data-science/concept-data-agent) · Eventhouse KQL sources
- Video: [Flink Agents: The Agentic AI Framework based on Apache Flink](https://www.youtube.com/watch?v=iEA3Slzo74w) · Flink Forward, Flink Agents framework on Apache Flink
- Video: [What are Streaming Agents on Apache Flink?](https://www.youtube.com/watch?v=YN0UzvSwcaM) · Confluent Developer, streaming agents on Apache Flink
:::

## Wrap-up

### Cheat sheet

| Task or situation | What to remember |
|---|---|
| Snowflake agent | `CREATE AGENT ... FROM SPECIFICATION`; tools: Cortex Analyst (semantic view), Cortex Search, custom procedures and UDFs, MCP connectors, code execution; model `auto` |
| Snowflake conversation | thread id plus `parent_message_id` (0 for the first message); reuse the assistant `message_id` from the `metadata` event; threads deleted after 180 days idle or 365 days old |
| Snowflake limits and cost | orchestration `budget` in `seconds` and `tokens`; default 1,000 requests per minute per account; role needs `SNOWFLAKE.CORTEX_USER` or `CORTEX_AGENT_USER` |
| Snowflake testing | evaluation table with `input_query` and `ground_truth`; metrics `answer_correctness`, `logical_consistency`, `tool_selection_accuracy`, `tool_execution_accuracy`; run with `EXECUTE_AI_EVALUATION` |
| Databricks pieces | Genie Agents (formerly Spaces) for data questions; Agent Bricks (Agent Runtime, AgentKit, Sandbox, Lakebase memory) for code-first agents; Unity Gateway for models and MCP; MLflow Tracing |
| Databricks status | Knowledge Assistant and Supervisor Agent are labelled Legacy; Genie subagents are Beta; read each page's label |
| Fabric data agent | up to 5 sources; NL2SQL, NL2DAX, NL2KQL; instructions plus up to 100 example queries per source; read-only; 25 rows by 25 columns; no unstructured files |
| Fabric governance | precedence: organisational, role-based, developer, user; user's own identity; Purview controls (preview) for audit, DLP, insider risk; Git and deployment pipelines for ALM |
| Notebook agent | one sandbox namespace kept across tool calls; AST filter and allowed built-ins as a first layer; a container for real isolation; independent check of every reported number |
| smolagents | `CodeAgent` with `executor_type` of `blaxel`, `e2b`, `modal` or `docker`; `LocalPythonExecutor` caps operations and blocks unauthorised imports |
| Streaming agent | rules first, state per key, deduplicate on event id, model call only when needed, count calls, tokens and seconds |
| Flink Agents | 0.x preview, experimental APIs; `@action` methods connected by events; keyed input; memory is per key; Action State Store (Kafka or Fluss) for action-level recovery |
| Spark Structured Streaming | `foreachBatch` is at-least-once by default; deduplicate on batch id; `availableNow` instead of `once` |

### Practice

::: try
**1. Choose a platform.** A company keeps sales data in Snowflake, finance models in Power BI, and clickstream events in a Fabric Eventhouse. A manager asks for one chat assistant over all three. Name the product you would use for each, one risk of the combination, and what you would check first.
:::

?? Answer to 1

Snowflake Cortex Agents for the sales tables (Analyst over a semantic view), a Fabric data agent for the semantic model (DAX) and the Eventhouse (KQL), both read-only and run with the user's identity. Risk: two agents with different permission systems give inconsistent answers to the same question, for example two definitions of revenue. First check: whether the metric definitions live in one place, and which permissions each product uses for the same person. A third orchestrating agent (see [Agents for data engineering](#dataagents)) could call both, but only after the definitions agree.

::: try
**2. Spot the status.** For each item, say whether the documentation read for this section calls it released, preview, Beta or Legacy: Cortex analytical search, Genie subagents, Knowledge Assistant, Fabric Purview controls for data agents, Flink Agents 0.x.
:::

?? Answer to 2

Analytical search: Public Preview. Genie subagents: Beta. Knowledge Assistant: Legacy. Purview controls for Fabric data agents: preview (the data agent itself is described as generally available). Flink Agents 0.x: preview releases with experimental APIs. Check the page again before relying on any of these.

::: try
**3. Break the sandbox check.** In the notebook example, add a scenario in which Claude's code reads the answer from `customers` by mistake and answers 3.0. Does `verified` catch it? Then change `verified` so that it also fails when the reply contains no number at all.
:::

?? A solution to 3

A reply of 3.0 is not 360.0, so `verified` reports a mismatch. A reply with no number gives an empty `claimed` list and the current code reports a mismatch because `expected in claimed` is false; make that explicit so the log says why:

```python
claimed = [float(x) for x in re.findall(r"\d+(?:\.\d+)?", reply.replace(",", ""))]
if not claimed:
    return expected, False          # no number to check: treat as unverified
return expected, expected in claimed
```

::: try
**4. Build: a budgeted stream agent.** Extend the streaming program with a spend cap: after the estimated cost passes a limit you choose, stop calling the model and let rules decide alone, while still counting what was skipped. Add a test with a stream of 20 events in which every event would qualify, set the cap to allow only two calls, and assert that exactly two calls were made and eighteen were skipped.
:::

?? A solution to 4

Keep the cost in `stats` and check it before each call. The skipped events are counted so the operator can see what the cap cost in coverage.

```python
LIMIT_USD = 0.0004          # two scripted calls fit under it, a third does not start

def spent():
    return (stats["in_tok"] * PRICE_IN + stats["out_tok"] * PRICE_OUT) / 1e6

# inside the loop, replacing the direct call:
why = worth_a_model_call(ev)
if why is None:
    stats["rule_only"] += 1; continue
if spent() >= LIMIT_USD:
    stats["skipped_over_budget"] = stats.get("skipped_over_budget", 0) + 1
    continue                      # rules only: queue for a person or the next day's batch
print(ev["event_id"], "->", ask_claude(ev, why))
```

With the scripted server each call costs 0.000255 dollars at the placeholder prices (25 input and 12 output tokens), so after one call the total (0.000255) is under the limit, after two (0.00051) it is over it and the third is skipped; adjust `LIMIT_USD` to your own call cost. The test builds the 20 events, runs the loop, and asserts `stats["model_calls"] == 2` and `stats["skipped_over_budget"] == 18`.

### What comes next

You can now read a platform agent product for what it is made of, who may use it and how it is tested, build a stateful analysis loop with an independent check, and build an event-driven agent that counts what each model call costs. The next section, [Evaluation and observability](#eval), turns to measuring any of these agents: test sets, scoring, tracing and the monitoring that tells you when a fix helped.
