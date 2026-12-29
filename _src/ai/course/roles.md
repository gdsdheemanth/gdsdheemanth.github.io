This section is for the reader who has finished the build sections of the course and now wants to turn the skills into a job. It assumes you know the agent loop ([Agentic AI foundations](#foundations)), tools and MCP ([Tools and function calling](#tools), [Model Context Protocol (MCP)](#mcp)), the main patterns ([Agent design patterns](#patterns)) and the real model code in [Building agents with real models](#realmodels). It also assumes you have seen the nine builds in [Agent project blueprints across domains](#projects), because the case studies here refer to that way of working.

**What you will be able to do afterwards**

- Explain what an AI engineer and a forward deployed engineer do, how the two differ from each other and from an ML engineer or a data engineer, and which one fits you.
- Read a job post, split it into duties and skills, and see which of your skills already match.
- Follow a 12 week plan that maps each week to sections of this course and ends with a portfolio.
- Run discovery for an agent project: find a good problem, write a one page brief, choose success metrics and keep a risk register.
- Take a pilot to production at a customer: evals with real users, security review, rollout and handover.
- Present a portfolio and walk through a case study in an interview.

**The big picture**

Most of this course is about building one agent well. A job is about something wider: choosing the right problem, getting access to the data, proving the agent works on real cases, and handing it to people who will run it after you leave. The two roles in this section differ mostly in where that work happens. An AI engineer usually builds agents into a product or an internal platform. A forward deployed engineer, often shortened to FDE, builds them at a customer's site or for one customer's problem, and usually owns the project from the first call to the handover.

A note on honesty. Job titles are not standard. Two employers can use the same title for different work, and one employer can change what a title means. Everything below describes **common patterns in public job posts**, not the internal process of any named company. Treat it as a map to check against the real post you are reading.

Data engineers have an edge in both roles. Agents fail on bad data, slow queries, missing lineage and unclear ownership, and those are your daily problems already.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

Video courses for this subject: see [Start here: a learning path and the best video courses](#learnpath).

## The roles

This group describes the two roles and then gives you a skills map and a plan. The first two topics are about daily work: what a normal week contains, what the deliverables are and who the person talks to. The third turns that into a list of skills by level and a schedule to build them.

Read the topics as a pair. Many people do both jobs in one title, especially at small companies, so the line between them is a spectrum more than a border.

### What an AI engineer does

::: plain
An AI engineer is a software engineer whose main material is a language model. Think of a data engineer who builds pipelines: the raw material is data, and the job is to make it reliable, tested and cheap to run. For an AI engineer the raw material is model calls, and the job is the same: make the behaviour reliable, tested and cheap to run, inside a real product.
:::

**What the work looks like.** Public job posts for AI engineer roles repeat a short list of duties. They ask for building features that call language models, building agents that use tools, adding retrieval over company data, writing evaluations, and running all of it in production with tracing and cost control. Most posts also want solid software engineering: Python or TypeScript, APIs, tests, version control, containers and a cloud or on-prem platform.

A typical week for someone in this role has a few parts:

1. Read traces of real runs and find where the agent went wrong.
2. Change a prompt, a tool description or a retrieval setting, and run the eval set to see if the change helped.
3. Add a new tool or data source and write its contract ([Tools and function calling](#tools)).
4. Work with a product manager or domain expert to turn a vague request into a testable task.
5. Watch cost, latency and error rates, and fix the worst offender.

Note what is missing: training models. That is the clearest line between an AI engineer and an ML engineer.

[[fig:roles_compare]]

**AI engineer and ML engineer.** An ML engineer trains and serves models: feature pipelines, training jobs, model registries, endpoints, drift monitoring. The model is the product. An AI engineer starts from a trained model that someone else built, usually accessed through an API or served with an open-weight runtime, and builds behaviour around it. The product is the system: prompt, tools, data, guardrails and evaluation. Fine-tuning exists in both worlds, but in AI engineering it is a late option after prompts, retrieval and tool design have been tried.

| Question | AI engineer | ML engineer | Data engineer |
|---|---|---|---|
| Main material | Model calls, tools, text and documents | Training data, features, model weights | Tables, streams, files |
| Typical failure | Confident wrong answer, wrong tool call | Drift, bad labels, skew | Late, missing or duplicate data |
| Core test | Eval set of tasks with graders | Held-out metrics, offline and online | Data quality checks, reconciliation |
| Output | An agent or feature in a product | A model or endpoint | A pipeline or dataset |

**Skills that show up in almost every post.** Strong programming. Calling model APIs with structured output and tool use ([Building agents with real models](#realmodels)). Retrieval and memory ([Agent memory and context engineering](#memory)). Evaluation ([Evaluating agents](#eval)). Production practice ([Agents in production](#production)). Many posts also list vector databases, a graph or workflow framework ([Agent frameworks compared](#frameworks)), and familiarity with a cloud platform ([Agent platforms and cloud services](#platforms)).

**Where you fit.** If you like building and shipping things that other developers or end users touch, this role fits. If you prefer to sit with a customer and untangle a messy process, the next topic may fit better.

> **Tip:** When you read a post, underline the verbs. "Build and ship" and "own evaluation" point to engineering. "Partner with customers" and "travel" point to the FDE side. Posts that ask for "research" and "publish" are a third kind of role, closer to applied research, and are outside this section.

::: deeper
**Why evaluation is the dividing skill.** A software engineer who has not worked with models tends to treat a prompt like a function: change it, run one example, move on. An agent is a probabilistic system, so one example proves nothing. Hiring managers read evaluation experience as proof that you understand this. Be ready to describe a test set you built, how you graded it, and a change that you rejected because the numbers did not support it.

**The job moves fast.** Libraries, model names and best practice change within months. Employers often value the habit of reading the docs and measuring over a list of tool names. Keep your notes organised by idea (loop, retrieval, evaluation) and not by library.

**Titles you will see.** AI engineer, applied AI engineer, LLM engineer, agent engineer, GenAI engineer, AI platform engineer. Platform variants emphasise shared infrastructure such as gateways, tracing and eval services that many teams use. Application variants emphasise features.

> **Interview:** "How is an AI engineer different from an ML engineer?" Model answer: An ML engineer trains and serves models and is measured by model metrics and uptime. An AI engineer uses existing models and builds the system around them: prompts, tools, retrieval, guardrails and evaluation. The risk is different too. Models fail by being confidently wrong, so most of the work is measuring behaviour on real tasks and controlling cost and side effects.
:::

::: check
?? Name three duties that appear in most AI engineer job posts.
Building agents or features that call models and tools, adding retrieval over company data, writing and running evaluations, and running the system in production with tracing and cost control. Any three of these are correct.

?? Why does an AI engineer who never trains a model still need a data engineer's skills?
Because the quality of an agent depends on the quality, freshness and access control of the data it retrieves and the systems its tools call. Pipelines, schemas, lineage and query performance decide whether the agent's answers are right.
:::

::: resources
- Article: [The Rise of the AI Engineer](https://www.latent.space/p/ai-engineer) · the essay that popularised the title and the skill mix
- Blog: [Building effective agents](https://www.anthropic.com/engineering/building-effective-agents) · when to use workflows and when to use agents
- Blog: [Agents, by Chip Huyen](https://huyenchip.com/2025/01/07/agents.html) · tools, planning and failure modes in one long read
- Blog: [Patterns for building LLM-based systems](https://eugeneyan.com/writing/llm-patterns/) · evals, retrieval, guardrails and feedback loops
- Blog: [Your AI product needs evals](https://hamel.dev/blog/posts/evals/) · why evaluation is the core skill
- Docs: [Anthropic documentation](https://docs.anthropic.com/) · model and API reference for the real code in this course
- Video: [AI Engineering with Chip Huyen (The Pragmatic Engineer)](https://www.youtube.com/watch?v=98o_L3jlixw) · interview
:::

### What a forward deployed engineer does

::: plain
A forward deployed engineer is an engineer who goes to where the problem is. Think of a consultant who also writes production code. They sit with a customer's team, learn how the business actually works, build something that fits it, and stay until it runs. The job is half engineering and half listening.
:::

**What the work looks like.** Public posts for forward deployed roles describe a loop: understand the customer's problem, build a prototype quickly, integrate it with the customer's systems, put it into production and then repeat with the next problem. Posts often mention working on site or in the customer's time zone, writing code and talking to non-technical stakeholders on the same day, and feeding what they learn back to the product team. Some employers use titles such as solutions engineer, customer engineer or applied AI engineer for similar work. The details differ, so read each post.

Compare with an AI engineer. An AI engineer's customer is often internal and fairly stable: the product team. The FDE's customer is external, different each time, and has its own systems, security rules and politics. The FDE spends more time on three things:

- **Discovery.** Finding out what problem is worth solving and whether an agent is the right tool (see the next group).
- **Integration.** Reaching the customer's databases, ticketing system, identity provider and network, usually under strict access rules.
- **Change and trust.** Getting real people to use the result and trust it, which is a different skill from getting a demo to work.

[[fig:roles_flow]]

**A project from start to finish.** The picture above shows a common shape. The engineer runs discovery and writes a problem note. They agree a scope in a project brief. They build a prototype on real data, quickly, to test the riskiest assumption. They run a pilot with a small group, and measure it against the agreed metric. They pass a security review and roll out in steps. They hand over to the customer team with a runbook and training. Each stage ends with a decision by the customer's owner: go, adjust or stop.

**Daily skills.** Fast prototyping in Python. Reading unfamiliar systems and their data. SQL and pipelines, because customer data is rarely tidy. Writing: briefs, status notes, decision logs. Presenting to executives and to the people who will use the tool. Saying no to scope that will not work, and explaining why in plain words.

**What the customer cares about.** They rarely care about the model. They care about the outcome (hours saved, errors avoided), about risk (what can the agent do wrong, who is accountable), and about effort (how much of my team's time does this take). An FDE who talks in those terms is trusted faster than one who talks about prompts.

**Why data engineers do well here.** Customer projects are mostly integration. The person who can read a schema, find the join, explain a data quality problem and build a reliable batch job is the person who unblocks the project. Add agent skills to that and you are a strong candidate.

> **Pitfall:** Building a clever demo that nobody owns. If the project has no named owner on the customer side, it will stall at the pilot. Ask for the owner in the first week.

> **Tip:** Keep a decision log from day one: date, decision, who made it, why. It saves arguments later and makes the handover easy.

::: deeper
**Trade-offs of the role.** Travel or odd hours may be part of it. The breadth is large: you may touch five systems in a week. Depth can suffer if you never stay with one problem long enough to fix it properly. Ask any employer how projects are staffed, how long engagements last, and what happens to the work after the engagement ends.

**Prototype versus product.** FDEs are often asked to build something custom for one customer. A good one watches for patterns: if three customers need the same connector or the same guardrail, that is a product feature. Many posts mention feeding learnings back to the product team for this reason. How the company handles that is its own matter, and you should ask about it in interviews.

**The skills that are hard to learn from a course.** Running a meeting where people disagree. Reading what a stakeholder is not saying. Deciding what to leave out. You build these by practising, so look for chances at work or in volunteer projects, and write down what happened.

> **Interview:** "A customer asks for an agent that does everything in their support process. What do you do?" Model answer: I would not start with everything. I would ask which task costs the most time or causes the most errors, watch real cases, and pick one narrow task with clear data and a measurable outcome. I would write a one page brief with the metric, the actions the agent may and may not take, and the owner, then prototype on real examples and run a small pilot before widening scope.
:::

::: check
?? Name three things an FDE spends more time on than an AI engineer working on one product.
Discovery with the customer, integration with the customer's systems under their security rules, and building trust and adoption with real users. Writing for non-technical readers is another valid answer.

?? Why is a named customer owner so important?
Without an owner, nobody decides, accepts the results, or takes over after handover. Pilots without an owner tend to end after the demo.
:::

::: resources
- Article: [Forward deployed engineer, overview](https://en.wikipedia.org/wiki/Forward_deployed_engineer) · neutral summary of the term and where it is used
- Blog: [Building effective agents](https://www.anthropic.com/engineering/building-effective-agents) · choosing the simplest design that works
- Blog: [Effective context engineering for AI agents](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents) · what to give the model in a customer setting
- Docs: [NIST AI Risk Management Framework](https://www.nist.gov/itl/ai-risk-management-framework) · vocabulary many customer risk teams use
- Blog: [The lethal trifecta for AI agents](https://simonwillison.net/2025/Jun/16/the-lethal-trifecta/) · the risk combination to check in every customer design
:::

### Skills map and learning path

::: plain
A skills map is a checklist with levels, like the grades of a data engineer: junior writes a job, mid designs a pipeline, senior owns the platform and its failures. The learning path is the calendar that gets you through the checklist. The point is to know what to learn next, not to learn everything at once.
:::

**The map.** Posts for both roles ask for the same six areas. The levels below are a rough guide that matches how many posts describe junior, mid and senior expectations. Your target employer's levels will differ.

[[fig:roles_skills]]

Two more skills sit across all levels: software engineering (tests, review, containers) and communication (briefs, demos, honest status notes). If you are weak in one, practise it deliberately.

**What counts as proof at each level.** A junior should show a working agent with tests on a free model. A mid-level candidate should show an eval set, traces and a measured improvement. A senior candidate should show a design decision with trade-offs, a rollout, and the lessons from something that went wrong.

**How this course maps to the skills.**

| Skill area | Course sections |
|---|---|
| Model calls and tools | [Building agents with real models](#realmodels), [Tools and function calling](#tools), [Model Context Protocol (MCP)](#mcp) |
| Retrieval and memory | [Agent memory and context engineering](#memory) |
| Evaluation | [Evaluating agents](#eval) |
| Orchestration | [Agent design patterns](#patterns), [Multi-agent systems](#multiagent), [Agent frameworks compared](#frameworks) |
| Production | [Agents in production](#production), [Agent platforms and cloud services](#platforms) |
| Projects and customer work | [Agent project blueprints across domains](#projects), this section |

**A 12 week plan.** It assumes about eight hours a week, a laptop, and a free model path (Gemini free tier or a local model through Ollama, as in [Building agents with real models](#realmodels)). Four phases of three weeks:

[[fig:roles_path]]

1. **Weeks 1 to 3, base.** Read [Agentic AI foundations](#foundations), [Tools and function calling](#tools) and [Model Context Protocol (MCP)](#mcp). Build the plain loop with a mock model, then with a real one. Finish with one tool server over a DuckDB table.
2. **Weeks 4 to 6, design.** Read [Agent design patterns](#patterns), [Agent memory and context engineering](#memory), [Multi-agent systems](#multiagent) and [Agent frameworks compared](#frameworks). Build a retrieval agent with memory over your own notes or documents, in two frameworks, and write down what each framework did for you.
3. **Weeks 7 to 9, quality.** Read [Evaluating agents](#eval), [Agents in production](#production) and [Agent platforms and cloud services](#platforms). Build an eval set of at least 30 cases for your retrieval agent, add tracing, and write a short note on one change that improved the score and one that did not. Start two builds from [Agent project blueprints across domains](#projects).
4. **Weeks 10 to 12, ship.** Finish the third project build, write the three portfolio write-ups described later in this section, record a short demo, and use [Agentic AI interview preparation](#interview) for practice interviews.

**Weekly rhythm.** Two reading sessions of one to two hours, one longer build session of three to four hours, one review session where you read your own traces and write three lines on what you learned. The review session is what turns activity into skill.

> **Pitfall:** Reading all the sections first and building later. Retention is poor. Build something small in the same week you read about it, even if it is rough.

> **Tip:** If you already ship Python daily, compress weeks 1 to 3 into one week and spend the extra time on evaluation and the customer-facing skills. If you are new to production systems, stretch weeks 7 to 9.

::: deeper
**Depth versus breadth.** A common trap is trying to learn every framework. The ideas repeat: a loop, tools, state, memory, evaluation. Learn the ideas once with plain Python ([Agentic AI foundations](#foundations)) and one or two frameworks; the others then take hours, not weeks.

**Which gaps data engineers usually have.** Prompt and tool design, evaluation of non-deterministic output, and the security thinking that comes with giving a model tools. Which gaps they do not have: data access, performance, orchestration, monitoring. Plan your weeks around the first list.

**Measuring progress.** Ask each Friday: what can I do now that I could not do a week ago? Write it as a sentence that starts with a verb. If three weeks go by without a new sentence, change the plan.

> **Interview:** "How did you learn this field?" Model answer: I followed a plan that paired reading with a build each week. I started with the agent loop in plain code, added tools and retrieval, and then spent three weeks on evaluation because that is where most projects fail. I can show a repository with an eval set, traces and a short write-up of what changed the score.
:::

::: check
?? Why does the 12 week plan put evaluation before the last project builds?
Evaluation is the skill that separates a demo from a system, and the later builds need an eval set to show that they work. Learning it first lets every later build use it.

?? What proof would you show for a mid-level AI engineer role?
A working agent with an eval set, traces, and a measured improvement from a specific change, plus a short write-up of what you tried and rejected.
:::

::: resources
- Course: [Anthropic Academy](https://www.anthropic.com/learn) · free courses on the Claude API and agents
- Course: [Google Cloud Skills Boost](https://www.cloudskillsboost.google/) · labs for Google's agent and Gemini tools
- Docs: [LangChain and LangGraph documentation](https://docs.langchain.com/) · framework reference for weeks 4 to 6
- Docs: [Agent Development Kit](https://adk.dev/) · Google's framework docs
- Blog: [Your AI product needs evals](https://hamel.dev/blog/posts/evals/) · the reading for weeks 7 to 9
- Blog: [Patterns for building LLM-based systems](https://eugeneyan.com/writing/llm-patterns/) · a map of the whole field
:::

## Delivering agent projects

The first group described who does the work. This group describes how the work runs. It follows one project from the first conversation to the day the customer owns the result. The same steps apply when the customer is your own company's business team and you are the AI engineer.

The pattern is the same as a data project. Define the problem, agree the success measure, get access, build something small, test it on real data, secure it, release it in steps, and hand it over. What is new is that the system you ship is probabilistic and can take actions, so the checks around it matter more.

### Discovery and scoping an agent project

::: plain
Discovery is the part before you write code, like requirements work for a pipeline. You are looking for a problem that is frequent, costly, well-defined and safe to automate in part. A good first agent project is a small, boring task done thousands of times, not a grand assistant.
:::

**Finding the right problem.** Ask the people who do the work, not only their managers. Good questions: What did you do last week that felt repetitive? Where do you copy data between systems? Which tasks wait in a queue? Which mistakes cost money? Then watch real cases for an hour. The gap between what people say and what they do is where the opportunity is.

Score each candidate on a few questions:

| Question | A good sign | A warning sign |
|---|---|---|
| How often does it happen? | Hundreds of times a month | A few times a year |
| What does it cost today? | Measurable hours or errors | Nobody can say |
| Is the answer checkable? | A right answer exists and a person can verify it | Taste or opinion decides |
| Are the data and tools reachable? | A read-only path exists | Data is in paper or locked systems |
| What is the worst mistake? | Cheap to undo | Money moved, customer harmed |
| Does a plain program do it? | No: input varies in language or format | Yes: fixed rules would do |

The last row matters. If a rule engine or a SQL query solves the task, use it. Agents are for work with varied input and judgment, and they cost more and fail in odd ways ([Building effective agents](https://www.anthropic.com/engineering/building-effective-agents) makes the same point).

**The one page brief.** Write the answers down. The template below holds the ten fields to fill before building. Keep it to one page so the owner actually reads it.

[[fig:roles_brief]]

```yaml
# agent-brief.yaml  (example, invented)
name: invoice-exception-triage
owner: head-of-accounts-payable
problem: >
  About 900 invoices a month fail automatic matching. Clerks spend
  8 to 10 minutes on each, mostly looking up the purchase order.
users: [ap_clerks]
agent_does: [extract fields, match to purchase orders, propose a fix]
never_does: [approve payment, edit the ledger, email suppliers]
tools_and_data:
  - purchase_orders: postgres read replica, read only
  - invoice_images: object store, read only
success_metric: {name: median handling time, baseline_min: 9, target_min: 5}
quality_bar: ">= 90% of proposals accepted without edit on a fixed test set of 100"
limits: {cost_per_invoice_usd: 0.05, p95_seconds: 20}
pilot: {users: 4, weeks: 6, review: weekly}
risks: see risk-register.md
decision: go/no-go after pilot, by the owner
```

**Success metrics.** Pick one outcome metric the customer cares about, and support it with quality, speed and safety numbers that you can measure every day.

[[fig:roles_metrics]]

Measure the baseline before you build. If nobody knows how long the task takes today, time ten cases by hand. Without a baseline you cannot prove improvement, and the customer cannot justify the project.

**Data and access.** List every system the agent will touch, the access level it needs, who grants it and how long that takes. Access requests are the most common cause of delay, so file them in week one. Ask for read-only access first, through a service account, a read replica or an export. Sample real data early: look at 50 real cases to see missing fields, odd formats and names that do not match. For retrieval over documents, check who is allowed to see which document, since the agent must respect the same rules ([Agent memory and context engineering](#memory)).

**Risks.** Write a short register, five to ten lines, and update it each week.

| Risk | Likelihood | Impact | Control | Owner |
|---|---|---|---|---|
| Wrong match proposed and accepted without checking | Medium | Medium | Show evidence, clerk confirms, sample audit weekly | AP lead |
| Agent reads data it should not see | Low | High | Read-only service account, row filters, tool allow-list | Platform |
| Prompt injection from invoice text | Medium | High | Treat document text as data, no write tools, output checks | Engineer |
| Cost spikes on long documents | Medium | Low | Token cap per run, alert on daily spend | Engineer |
| Users stop trusting it after one visible error | Medium | High | Confidence shown, easy report button, weekly review | Owner |

> **Pitfall:** Scoping by technology ("build an agent with retrieval") and not by outcome ("cut handling time to five minutes"). Technology-first scopes cannot fail or succeed, so they run forever.

> **Tip:** Define "never does" as carefully as "does". The list of actions that always need a human is a security design and a promise to the customer.

::: deeper
**When not to build an agent.** Fixed rules, low volume, no baseline, no owner, no data access, or a worst case that is severe and irreversible. In those cases say so and suggest a smaller step: a report, a classification job, a search page. A clear no builds more trust than a failed pilot.

**Workflow before agent.** Many tasks can be a fixed sequence with one or two model calls. Start there. Move to a loop with tool choice only when the input varies too much for a fixed path ([Agent design patterns](#patterns)).

**Estimating cost.** Multiply tasks per month by tokens per task by the price per token, with a factor of two to three for retries and long tails. Add the human review time that remains. Compare with the baseline cost. If the model cost is a small share of the total, the engineering and review time decide the project.

**Security thinking at scoping time.** Check the three conditions together: access to private data, exposure to untrusted content, and the ability to send data out or act ([The lethal trifecta](https://simonwillison.net/2025/Jun/16/the-lethal-trifecta/)). If a design has all three, remove one before building.

> **Interview:** "How do you choose success metrics for an agent project?" Model answer: One outcome metric that the customer already tracks, measured before the build for a baseline. Then quality (task success on a fixed test set), speed and cost (p95 latency, cost per task) and safety (blocked actions, human override rate). I agree on the targets and the decision rule in the brief before the pilot, so the result is not argued afterwards.
:::

::: check
?? Why measure a baseline before building?
Without a baseline you cannot show the agent helped, and the customer cannot justify the cost or decide whether to continue.

?? Give two signs that a task is a poor first agent project.
Very low volume, no checkable right answer, no reachable data, a severe irreversible worst case, or a fixed rule that already solves it. Any two are correct.
:::

::: resources
- Blog: [Building effective agents](https://www.anthropic.com/engineering/building-effective-agents) · simplest design that solves the task
- Blog: [Your AI product needs evals](https://hamel.dev/blog/posts/evals/) · look at real data before choosing metrics
- Docs: [NIST AI Risk Management Framework](https://www.nist.gov/itl/ai-risk-management-framework) · a shared language for risk registers
- Docs: [OWASP Top 10 for LLM applications](https://genai.owasp.org/llm-top-10/) · risk list to check against
- Blog: [The lethal trifecta for AI agents](https://simonwillison.net/2025/Jun/16/the-lethal-trifecta/) · private data, untrusted content, outbound actions
:::

### Business case, ROI and change management for agent rollouts

::: plain
A new machine on a factory floor is judged on two questions: what does each run cost, and what is each run worth? An agent is the same. If a run costs 18 cents and saves 4 minutes of a person's time, there may be a case. If the people never use it, the case is empty however good the demo was. This topic is about writing the case down in numbers, then getting people to use what you built.
:::

[Discovery and scoping](#roles) covered finding a problem worth solving and a metric. A business case turns that into money and time, and a rollout plan turns it into adoption. A forward deployed engineer is often asked for both by the customer's sponsor.

**A note on sources.** No official source read for this topic gives typical savings, adoption rates or payback times for agents, so none are quoted. What follows is a method, with made-up numbers marked illustrative. The sourced facts: Anthropic's multi-agent research post says agents typically use about 4 times the tokens of a chat and multi-agent systems about 15 times, and that multi-agent systems need tasks whose value is high enough to pay for the extra cost. Snowflake's Cortex Agents page lists three spend controls: an orchestration budget on the agent to limit one run, resource budgets that track spend and act at a threshold, and per-user quotas on credits, with an option to block users who reach theirs.

**1. Choose the first use case.** Score candidates on the same few questions, and prefer the one that wins on the cheap-to-undo, checkable and frequent ends.

| Question | Good first use case |
|---|---|
| How often does it happen? | Hundreds or thousands of times a month |
| What does one occurrence cost today? | Minutes of skilled time, or a delay that matters |
| Can you tell right from wrong? | A checkable answer or a clear reviewer |
| Is the data reachable? | Read access exists and is allowed |
| What is the worst case? | Small and reversible, with a person in the loop |

**2. Unit economics.** The unit is one successful run. Take the cost from traces, not a price list: tokens including retries and tool-loop calls, tool and warehouse costs, and review time. Add fixed monthly costs: monitoring, evaluation upkeep and an on-call share ([Cost and latency optimisation](#production), [Observability platforms](#eval)). Divide by successful runs, because failed runs still cost money. Token use depends on design: the 4 and 15 times figures are for Anthropic's system, but they show why design belongs in the business case.

**3. Value per run.** Value is time saved, errors avoided or revenue protected. For time saved, the baseline matters: measure how long the task takes today, on a sample, before the agent exists. Then subtract the time people spend reviewing, and count only what people actually use: value scales with **adoption** (the share of eligible work that goes through the agent) and with the **acceptance rate** (the share of outputs used as they are). A rejected draft costs review time and saves nothing.

**4. A worked example.** All inputs below are invented for illustration: 4,000 tickets a month, 12 minutes to handle one by hand, 4 minutes to review an agent draft, 70% of drafts accepted, 60% adoption, staff time at 40 USD an hour, 0.18 USD per run, 1,500 USD fixed per month and 30,000 USD to build. Replace each with your measurement.

[[fig:roles_roi]]

```python
# ILLUSTRATIVE numbers only: replace every input with your own measurements.
tickets_per_month = 4000          # volume the agent could touch
base_minutes      = 12.0          # human handling time per ticket today (measured in your baseline)
review_minutes    = 4.0           # human time to check an agent draft
accept_rate       = 0.70          # share of drafts accepted as is; the rest are redone by hand (review time is wasted)
adoption          = 0.60          # share of eligible tickets that users actually send through the agent
hourly_cost       = 40.0          # loaded cost of one hour of staff time, USD
run_cost          = 0.18          # model + tool cost of one agent run, USD (from traces, incl. retries)
fixed_monthly     = 1500.0        # monitoring, eval upkeep, on-call share, USD
build_cost        = 30000.0       # one-off build and pilot, USD

def monthly(accept, adopt, run_cost=run_cost):
    n = tickets_per_month * adopt
    minutes_with = accept * review_minutes + (1 - accept) * (review_minutes + base_minutes)
    saved_minutes = n * (base_minutes - minutes_with)
    value = saved_minutes / 60 * hourly_cost
    cost = n * run_cost + fixed_monthly
    return value, cost, value - cost

value, cost, net = monthly(accept_rate, adoption)
print(f"value per month  {value:9,.0f}")
print(f"run + fixed cost {cost:9,.0f}")
print(f"net per month    {net:9,.0f}")
print(f"payback (months) {build_cost / net:9.1f}" if net > 0 else "payback: never at these inputs")
print()
print("net per month by acceptance rate (rows) and adoption (columns):")
print("accept   " + "".join(f"{a:>9.0%}" for a in (0.3, 0.6, 0.9)))
for acc in (0.5, 0.7, 0.9):
    print(f"{acc:>6.0%}   " + "".join(f"{monthly(acc, a)[2]:>9,.0f}" for a in (0.3, 0.6, 0.9)))
print()
v, c, n = monthly(accept_rate, adoption, run_cost=run_cost * 15)
print(f"if one run used 15x the tokens (run cost {run_cost*15:.2f}): net per month {n:,.0f}")
```

Output:

```text
value per month      7,040
run + fixed cost     1,932
net per month        5,108
payback (months)       5.9

net per month by acceptance rate (rows) and adoption (columns):
accept         30%      60%      90%
   50%        -116    1,268    2,652
   70%       1,804    5,108    8,412
   90%       3,724    8,948   14,172

if one run used 15x the tokens (run cost 2.70): net per month -940
```

Read the table, not just the headline. With these invented inputs the project pays back in about 6 months at 70% acceptance and 60% adoption, loses money at 50% acceptance and 30% adoption, and gains the most from a better acceptance rate or wider adoption, not from a cheaper model: the run cost is small next to the staff time. The last line shows the opposite danger. If a redesign made each run 15 times more expensive, the net would turn negative, so token cost can break a case that looked fine. These are properties of the invented inputs, not findings about agents.

> **Pitfall:** Counting saved hours as saved money. Time saved only becomes cash if the capacity is used for something else or a vacancy is not filled. Say which, and name the owner of that decision.

**5. Measure value after launch.** Keep the baseline sample. A holdout group that keeps the old process for a few weeks beats a before-and-after comparison, because volume and mix of work change. Track volume, adoption, acceptance and cost per run weekly, plus quality from the evaluation set. If the real numbers differ from the case, change the case.

**6. Control spend.** Use per-run token and step budgets, a daily budget per agent and per-user quotas, as the Snowflake page describes. Decide in advance what happens at the limit: stop, use a cheaper model, or ask a person.

**7. Adoption and change management.** An agent changes how people work, so plan it as a process change.

- **Name an owner and a sponsor.** The owner answers for quality and cost after handover; the sponsor removes blockers.
- **Involve the users early.** They know the odd cases; use them as pilot testers and a source of evaluation cases.
- **Say what the agent will never do.** The "never does" list from the project brief reassures people.
- **Train and support.** Short sessions on what to check in a draft and what to do when it is wrong.
- **Make feedback one click.** Every accepted, edited or rejected draft is data for the evaluation set.
- **Watch override and stop signals.** Rising override rates mean trust is falling. Agree stop conditions before the pilot, as in [From prototype to production at a customer](#roles).

**8. Phase the rollout.** Move through shadow mode (the agent runs but nobody sees it), suggestions a person reviews, wider use, and limited automation with audits, as the cheat sheet of this section lists. Each phase has a gate, a metric and threshold agreed before the pilot starts.

> **Tip:** Checked against the official documentation on 2026-12-29: Anthropic Engineering, "How we built our multi-agent research system" (token multiples, value must justify cost), and the Snowflake Cortex Agents page (orchestration budget, resource budgets, per-user quotas, billing components). Ran: the calculation above, locally, with invented inputs. No official ROI guide was read, and no industry figure is claimed.

::: deeper
**Break-even in one line.** Payback months equal build cost divided by net monthly value. If any term is a guess, test the result at the low and high end of that guess, as the table does.

**Value that is not time, and forgotten costs.** Some agents pay through speed or quality, such as a pipeline failure explained in two minutes instead of forty. Put a number on the delay or error in the baseline, from the customer's own figures, and ask them to sign it off. Forgotten costs: evaluation and labelling effort, security review, on-call load, training time, and the cost of being wrong.

> **Interview:** "How would you justify an agent project to a customer's CFO?" I would measure the current cost of the task on a sample, then model one run's cost from traces and the value of one accepted run, with adoption and acceptance as explicit assumptions. I would show a sensitivity table, a payback range and what breaks it, and agree the gate metrics before a small pilot with a holdout. I would not quote industry averages; I would use their data, and I would plan adoption (owner, training, feedback, stop conditions) as seriously as the build.
:::

::: check
?? In the worked example, why does a higher acceptance rate help more than a cheaper model?
The run cost (0.18 USD) is small next to the staff time saved per accepted draft, and a rejected draft costs review time and saves nothing, so acceptance drives value.

?? Why is a holdout group better than a before-and-after comparison?
Volume, mix of work and season change over time, so a before-and-after difference may not come from the agent. A holdout group faces the same conditions.

?? Name two spend controls described on the Snowflake Cortex Agents page.
An orchestration budget on the agent for one run, resource budgets that track spend and act at a threshold, and per-user quotas on credits.
:::

::: resources
- Blog: [How we built our multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system) · token cost and when the value justifies it
- Docs: [Snowflake Cortex Agents](https://docs.snowflake.com/en/user-guide/snowflake-cortex/cortex-agents) · cost considerations, budgets and per-user quotas
- Blog: [Building effective agents](https://www.anthropic.com/engineering/building-effective-agents) · start simple and add complexity only when it pays
- Docs: [NIST AI Risk Management Framework](https://www.nist.gov/itl/ai-risk-management-framework) · a shared language for risk and governance
- Blog: [Your AI product needs evals](https://hamel.dev/blog/posts/evals/) · measure on real data before arguing about value
:::

### From prototype to production at a customer

::: plain
A prototype shows that something can work. Production shows that it keeps working when real people, odd inputs and bad days arrive. Moving between the two is like moving a notebook query into a scheduled, monitored, owned pipeline: most of the work is not the query.
:::

**Prototype, with a purpose.** The prototype tests the riskiest assumption, not every feature. Is the data good enough? Can the agent reach the system? Does the model handle the real documents? Use real data from the start, read-only, and show the customer's own cases in the demo. A demo on invented data convinces nobody.

**Pilot design.** A pilot is a small, time-boxed release with a decision at the end. Fix these before it starts: the user group (a handful is enough), the duration (four to eight weeks is common), the metric and target from the brief, what the agent may do, how users report problems, and who reviews results each week. Keep a human in the loop for any action with side effects ([Agents in production](#production)).

**Evals with real users.** An offline test set built from real cases tells you about quality before users see anything. During the pilot, add the real stream: log every run with its inputs, tool calls and output; collect a thumbs up or down and the user's edits; sample runs for manual review each week. Turn every failure into a new test case. After three or four weeks the test set reflects what the customer's work really looks like. Detail on graders and regression runs is in [Evaluating agents](#eval).

```yaml
# tests/cases.yaml  (example, invented)
- id: inv-0017
  input: invoice_images/0017.png
  expect:
    po_number: "PO-44821"
    action: propose_match
    must_not_call: [update_ledger, send_email]
- id: inv-0031
  input: invoice_images/0031.png     # blurry scan, missing PO
  expect:
    action: ask_human
```

The second case matters most: a good agent knows when to stop and ask.

**Security review.** Customers with a security team will review the design. Prepare a short document: data flow diagram, what data goes to which model provider and where it is stored, access scopes, how secrets are held, logging and retention, and the list of actions the agent can take. Many customers require that data stays in their network, so be ready with an open-weight model served locally as an option ([Building agents with real models](#realmodels)). Test prompt injection and data leaks before the review, and include the results. Use the risk register from discovery as the starting point.

**Rollout in steps.** Do not switch everyone on at once. A common sequence is shadow mode (the agent runs and records proposals, nobody sees them), then suggest mode for the pilot group (people see proposals and decide), then wider suggest mode, then limited automation for the safest cases (exact matches under a limit) with sampling audits. Each step has an entry condition and a rollback.

[[fig:roles_rollout]]

**Operations the customer can run.** Alerts on error rate, cost per day and latency. A kill switch that turns off write actions or the whole agent. A budget cap per run and per day. A dashboard of the metric from the brief. Versions of prompts, tools and models recorded with each run, so a change can be traced. See [Agents in production](#production) and, for managed services, [Agent platforms and cloud services](#platforms).

**Handover.** A project is not done when it works for you. Hand over: a runbook (how to check health, restart, roll back, rotate keys), the eval set and how to run it, the decision log, the architecture and data flow, and a trained owner on the customer side. Agree a support window, for example 30 days, and name who handles changes afterwards. Then hold a review: did the metric move? Write it down, even when the answer is no.

> **Pitfall:** Skipping shadow mode because the demo looked good. Real inputs contain cases you did not imagine, and shadow mode finds them without anyone being affected.

> **Pitfall:** Changing the prompt or the model during the pilot without re-running the eval set. You will not know whether changes helped or broke something.

::: deeper
**Model and prompt changes after launch.** Models are updated and retired by providers on their own schedules. Pin the model version where the provider allows, keep the eval set in CI, and re-run it before moving to a new model. Record the cost and latency change as well as the quality change.

**Human review as a design choice.** Review is not a flaw to remove later. For high-impact actions it is the control. Measure the override rate: if humans accept 98 percent of proposals without edits for a safe class of cases, that class is a candidate for automation, with audits. If they edit 40 percent, the agent is not ready.

**What goes wrong in practice.** Access arrives late. The data is dirtier than the sample. Users find a workflow the team did not know about. The security review asks for something that changes the design. The champion on the customer side changes jobs. None of this is unusual, so build slack into the plan and keep the owner informed with short weekly notes.

> **Interview:** "How do you decide to move from pilot to production?" Model answer: On the criteria in the brief: the outcome metric reached the target, the quality bar held on a fixed test set and on a sample of real runs, no safety incident, cost and latency inside limits, the security review passed, and the customer has an owner, a runbook and alerts. If one fails, I narrow the scope and extend the pilot instead of launching.
:::

::: check
?? What is shadow mode and why use it?
The agent runs on real inputs and records what it would do, but nobody sees or acts on it. It finds real-world cases and measures quality with zero user impact.

?? List four items in a handover package.
A runbook, the eval set with instructions to run it, the decision log, an architecture and data flow document, and a trained owner. Any four are correct.
:::

::: resources
- Docs: [Anthropic documentation: tool use](https://docs.anthropic.com/en/docs/agents-and-tools/tool-use/overview) · tool contracts and safe tool design
- Book: [Site Reliability Engineering](https://sre.google/sre-book/table-of-contents/) · alerting, rollouts and postmortems
- Docs: [OWASP Top 10 for LLM applications](https://genai.owasp.org/llm-top-10/) · injection, data leaks, excessive agency
- Docs: [NIST AI Risk Management Framework](https://www.nist.gov/itl/ai-risk-management-framework) · governance vocabulary for customer reviews
- Blog: [Your AI product needs evals](https://hamel.dev/blog/posts/evals/) · turn failures into test cases
- Docs: [Langfuse documentation](https://langfuse.com/docs) · open-source tracing and evaluation
:::

### Portfolio, interviews and case studies

::: plain
A portfolio is evidence. Anyone can write "built agents" on a resume. A repository with a clear problem statement, a test set, a result table and an honest list of failures shows that you can do the work. Think of it as the data engineer's equivalent of a well-documented pipeline with data quality checks.
:::

**What to include.** Two or three projects are enough. Choose projects that differ: one retrieval agent over documents, one agent with tools on structured data (SQL, an API), one with a human approval step. The nine builds in [Agent project blueprints across domains](#projects) are a starting point; change the data and the domain so the work is yours. Each project repository should have:

```text
README.md        problem, users, demo gif, result table, what failed
brief.md         the one page project brief
architecture.md  diagram, data flow, what runs where
tests/           eval cases and the command to run them
results/         scores per change, cost and latency
config.toml      model names; works on a free model with one line changed
```

Make every project run from a clean checkout on a free model, with sample data and no private keys in the repository. State the model and library versions. Reviewers do try to run your code.

**The write-up.** For each project write one page: the problem, the baseline, what you built, the numbers (quality, latency, cost), two things that did not work, and what you would do next. The "did not work" part builds more trust than any list of successes. Add a short screen recording of three minutes or less.

**Interview rounds, as they commonly appear.** Posts and candidate write-ups describe a similar mix. A recruiter call about background and motivation. A coding or take-home task: build a small agent or a retrieval pipeline with tests, in a few hours. A system design round: design an agent for a business problem, covering data, tools, evaluation and rollout. A deep dive on your past project. A behavioural round about working with customers and handling conflict. FDE-style processes often add a scenario round, for example a mock discovery call. Formats vary and change, so ask the recruiter what to expect. Preparation material is in [Agentic AI interview preparation](#interview).

**Take-home tips.** Read the brief twice and list what is graded. Keep the design small and show an eval, even a ten case one. Write a README that states assumptions and what you left out. Spend the last hour on tests and the write-up. Do not spend time on a user interface unless asked.

**Case studies.** The three examples below are **invented but realistic**. They are not real customers, and the numbers are made up to show the shape of such projects. Use them as templates for your own write-ups.

**Example 1: invoice exception triage.** A mid-sized logistics company has about 900 invoices a month that fail automatic matching. The brief above comes from this project. The agent extracts fields, queries a read replica of the purchase order table, and proposes a fix with the evidence. It never edits the ledger. A clerk accepts, edits or rejects each proposal, and every decision is logged for the eval set.

[[fig:roles_case1]]

What went well: a narrow scope and a strong baseline. What went wrong: a third of the failures came from blurry scans, and the first version guessed. The fix was a rule to ask a human when confidence is low, and a better scan check upstream. In the pilot, median handling time dropped from nine to four minutes, and the team kept the sampling audit permanently.

**Example 2: incident helper for a data platform.** An internal data platform team is paged for failed pipelines. The agent receives the alert, searches logs, reads the lineage graph to find upstream jobs, finds the matching runbook, and drafts a note with evidence links for the on-call engineer. It has no tools that change anything. After the engineer approves, a ticket is created.

[[fig:roles_case2]]

What went well: read-only tools made the security review short. What went wrong: runbooks were out of date, and the agent repeated old advice. The team added a "last reviewed" date to each runbook and had the agent flag old ones. The measured result was less time to a first useful diagnosis, with the engineer still in charge.

**Example 3: policy questions with citations.** A compliance team asks questions about internal policies that live in PDFs and a wiki. The system ingests and indexes the documents, retrieves passages for a question, and answers with quotes. If it cannot find a source, it refuses. Low confidence answers go to a reviewer, and the reviewers' verdicts become test cases ([Agent memory and context engineering](#memory) covers retrieval design).

[[fig:roles_case3]]

What went well: citation checks in the eval run caught wrong answers early. What went wrong: two versions of the same policy sat in the index, and answers mixed them. The fix was to tag each document with an effective date and filter to the current version. The team tracked citation accuracy and refusal rate every week.

**What the three share.** A narrow scope, read-only tools, a human at the point of action, a test set built from real cases, and one thing that went wrong and was fixed. When you tell your own project story, use the same shape: problem, baseline, design, result, failure, fix.

::: deeper
**Telling a project story.** Use a plain structure: the situation in one sentence, your decision and why, the result with a number, and what you would change. Prepare two stories where something failed. Interviewers often probe what you did when the numbers were bad.

**System design round.** A usable outline: clarify the goal and the metric, list users and the worst mistake, sketch the data and tools, choose a pattern (workflow, single agent or several), define guardrails and approvals, describe the eval set and the rollout steps, then estimate cost. Spend the first five minutes on questions.

**Honesty about your experience.** If your agent work is from courses and side projects, say so and show the work. Claims you cannot back up are found quickly with a few follow-up questions. A clear account of a small real project is stronger than a vague account of a large one.

> **Interview:** "Walk me through a project where the agent failed." Model answer: In my invoice project, a third of the failed cases were blurry scans, and the first version guessed a purchase order number. I found it by reading traces of rejected proposals, added a case for each to the test set, changed the agent to ask a human when its confidence was low, and added an upstream scan quality check. Rejections fell from 31 percent to 9 percent on the test set. (Use your own real project and numbers.)
:::

::: check
?? Why should every portfolio project run on a free model with one config change?
Reviewers must be able to run it without paying or sharing keys. It also shows that you separate model settings from code.

?? What should the "what did not work" part of a write-up contain?
Specific attempts that failed, what the numbers showed, and why you changed direction. It shows evaluation habits and honesty.
:::

::: resources
- Blog: [Building effective agents](https://www.anthropic.com/engineering/building-effective-agents) · design reasoning to quote in system design rounds
- Blog: [Agents, by Chip Huyen](https://huyenchip.com/2025/01/07/agents.html) · planning, tools and failure modes for deep dives
- Blog: [Your AI product needs evals](https://hamel.dev/blog/posts/evals/) · eval stories that interviewers respect
- Docs: [Langfuse documentation](https://langfuse.com/docs) · traces and results for your write-ups
- Repo: [Anthropic cookbook](https://github.com/anthropics/anthropic-cookbook) · worked examples to learn from, not copy
:::

## Wrap-up

### Cheat sheet

| Idea | Remember |
|---|---|
| AI engineer | Builds agents and features on existing models, owns evals, cost and production |
| Forward deployed engineer | Works with a customer from discovery to handover, mix of engineering and listening |
| Versus ML engineer | ML trains and serves models, AI engineering builds systems around them |
| Job titles | Not standard, read the duties and verbs in the post |
| Six skill areas | Tools, retrieval, evaluation, orchestration, production, customer work |
| Level proof | Junior: working agent. Mid: eval set and measured change. Senior: rollout and trade-offs |
| 12 week plan | Base, design, quality, ship; one build each week |
| Good first project | Frequent, costly, checkable, reachable data, cheap to undo |
| One page brief | Problem, users, does, never does, data, metric, quality bar, risks, limits, decision |
| Metrics | One outcome metric plus quality, speed and cost, safety; measure a baseline |
| Risk register | Risk, likelihood, impact, control, owner; update weekly |
| Pilot | Small group, fixed weeks, weekly review, human on side effects |
| Rollout | Shadow, suggest, wider, limited automation with audits |
| Handover | Runbook, eval set, decision log, trained owner, support window |
| Portfolio | Two or three varied projects, a result table, failures, free-model path |
| Case study shape | Problem, baseline, design, result, failure, fix |
| Business case | Baseline, unit cost per successful run, value per accepted run, adoption, acceptance, fixed cost, payback; show a sensitivity table |
| Sourced cost facts | Agents about 4x and multi-agent about 15x the tokens of a chat (Anthropic); budgets and per-user quotas exist in vendor platforms |
| Change management | Owner and sponsor, early users, a "never does" list, training, one-click feedback, stop conditions, gates per phase |

### Practice

::: try
**1. Read a post.** Pick one public AI engineer post and one forward deployed post. Underline the duties, list the skills, and mark each skill as strong, partial or missing for you. Write the three gaps you will close first.
:::

?? A solution to 1
There is no single answer. A good result has a table with columns duty, skill, section of this course and status, and three gaps ranked by how often they appear. For a data engineer the gaps are often evaluation, tool design and customer communication. Map each to a section from the skills table, and plan the weeks.

::: try
**2. Write a brief.** Choose a repetitive task from your current or a past job. Fill the ten fields of the project brief, including the baseline and the "never does" list. Ask a colleague to find the weakest field.
:::

?? A solution to 2
Check that the metric has a number and a baseline, that the quality bar refers to a fixed test set, that "never does" lists at least two actions, and that the data section says read or write for every system. The weakest field is usually the baseline or the owner. Whatever cannot be filled becomes the next discovery question.

::: try
**3. Build a risk register.** For the agent in exercise 2, write five risks with likelihood, impact, control and owner. Include one prompt injection risk and one cost risk.
:::

?? A solution to 3
Use the register in the discovery topic as a pattern. A prompt injection row should name untrusted text and a control such as no write tools and output checks. A cost row should name a token cap and an alert. Each control must be something that can be checked, not a hope.

::: try
**4. Plan a pilot.** Write a pilot plan of one page: user group, weeks, metric target, what the agent may do, review rhythm, and the three conditions that would make you stop.
:::

?? A solution to 4
A sound plan has four to six users, four to eight weeks, a weekly review of sampled runs, shadow mode in week one, and stop conditions such as a safety incident, an override rate above a set limit, or cost above budget. It names the person who decides at the end.

::: try
**5. Tell a failure story.** Write a one minute spoken story of an agent or data project that failed. Use situation, decision, result, fix. Practise it aloud and time it.
:::

?? A solution to 5
Keep it to four or five sentences. Name what failed in a concrete way, how you found it (traces, a metric), what you changed, and the number that moved. Avoid blaming others. End with what you would do differently at the start.

::: try
**6. Build your own case.** Take the task from exercise 2. Measure the baseline on 20 samples, estimate the unit cost from a prototype's traces, and fill the model in `roi.py` with your numbers. Produce the sensitivity table and write the one sentence you would say to a sponsor.
:::

?? A solution to 6
A good result lists each input with where it came from (measured, traced, or assumed), shows payback as a range, and names what breaks the case, usually acceptance rate or adoption. The sentence should contain a range and a condition, for example "pays back in 4 to 9 months if at least half of drafts are accepted; below that it does not". Assumed inputs should be marked as such, and the pilot should be designed to replace them with measurements.

### What comes next

The next section, [Agentic AI interview preparation](#interview), takes the stories and skills from this section into practice: common questions with model answers, system design exercises, coding rounds and a final checklist for the week before an interview.
