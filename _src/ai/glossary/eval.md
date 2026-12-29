How to tell whether an agent works and keeps working: evaluation datasets and graders, LLM judges, trajectory metrics, public benchmarks, and the tracing and monitoring that show what agents do in production.

## A to Z

### AgentBench

A benchmark that tests one model as an agent in several environments such as an operating system shell, a database, a knowledge graph and web shopping. The newer FC version uses function calling and runs in Docker.

Learn more: [More agent benchmarks: GAIA, BFCL, AgentBench, WebArena, tau-bench in practice](agentic-ai-guide.html#eval:2.3)

### Annotation queue

A list of sampled production traces waiting for a person to label them. Labels feed judge calibration and new evaluation cases.

Learn more: [Observability platforms](agentic-ai-guide.html#eval:1.1)

### Answer-key leakage

An agent with web search finding a benchmark's answers in public sources, or even its source code. Blocking URLs was not enough, and blocking any search result containing variations of the benchmark name was the most effective step Anthropic reports.

Learn more: [Evaluation integrity: contamination, eval awareness and infrastructure noise](agentic-ai-guide.html#eval:3.1)

### Arize Phoenix

An open-source LLM observability and evaluation tool (Elastic License 2.0) that runs as a single container and ingests OpenTelemetry traces.

Learn more: [Observability platforms](agentic-ai-guide.html#eval:1.1)

### Benchmark

A public, fixed set of tasks with a grading method, used to compare models or agents. Read the task, grading, split, number of attempts, scaffold and contamination risk before trusting a score.

Learn more: [Agent benchmarks](agentic-ai-guide.html#eval:0.4)

### Berkeley Function Calling Leaderboard (BFCL)

A benchmark of tool selection and argument accuracy, including parallel and multi-turn calls and knowing when not to call a tool.

Learn more: [Agent benchmarks](agentic-ai-guide.html#eval:0.4)

### BIRD

A text-to-SQL benchmark over large, dirty databases where questions need outside knowledge, closer to real work than Spider 1.0.

Learn more: [Agent benchmarks](agentic-ai-guide.html#eval:0.4)

### Braintrust

A commercial platform for evaluations, experiments, datasets, tracing and online scoring. In Python an evaluation is an `Eval(...)` call with data, a task and scorers, run with the `bt eval` command.

Learn more: [Platforms: Braintrust and W&B Weave beside Langfuse, Phoenix and LangSmith](agentic-ai-guide.html#eval:2.2)

### BrowseComp

A benchmark of 1,266 hard web-research problems. Anthropic's report on it found answers taken from benchmark material that was public, and two runs where the model suspected a test and worked out the answer key.

Learn more: [Evaluation integrity: contamination, eval awareness and infrastructure noise](agentic-ai-guide.html#eval:3.1)

### Canary string

A unique marker placed in evaluation files so leaked copies can be found in other data. It is one check for keeping a private held-out set private.

Learn more: [Evaluation integrity: contamination, eval awareness and infrastructure noise](agentic-ai-guide.html#eval:3.1)

### Capability eval and regression eval

A capability eval asks what an agent can do and starts with a low pass rate, giving room to improve. A regression eval asks whether it still handles old tasks and should sit near 100 percent. Reliable capability tasks graduate into the regression suite.

Learn more: [Anthropic's agent-eval guidance](agentic-ai-guide.html#eval:2.4)

### Cohen's kappa

A measure of agreement between two raters that corrects for chance. Used to check how well an LLM judge agrees with expert labels.

Learn more: [LLM-as-a-judge](agentic-ai-guide.html#eval:0.2)

### Contamination

Benchmark tasks or answers leaking into a model's training data, which inflates its score. Prefer fresh, private or held-out tests.

Learn more: [Agent benchmarks](agentic-ai-guide.html#eval:0.4)

### Cost per resolved task

Total spend divided by the number of tasks that passed, not by tasks attempted, because failed runs still cost money.

Learn more: [Measuring coding agents](agentic-ai-guide.html#codingagents:0.2)

### DeepEval

An open-source Python evaluation library (Apache-2.0) that works like pytest. You build an `LLMTestCase`, apply metrics such as `GEval` or `ToolCorrectnessMetric`, and run `deepeval test run`.

Learn more: [Eval frameworks: promptfoo, DeepEval, Ragas, Inspect and OpenAI Evals](agentic-ai-guide.html#eval:2.0)

### End-state check

Deciding pass or fail by what the agent changed, such as the rows in a refund table, and not by how the reply was worded. A fluent reply can still refund the wrong order.

Learn more: [Simulation testing: user and environment simulators for multi-turn agents](agentic-ai-guide.html#eval:3.0)

### Environment simulation

Replacing real tools with simulated ones in a test so tool results can be controlled. Google ADK's environment simulation can inject errors per tool.

Learn more: [Simulation testing: user and environment simulators for multi-turn agents](agentic-ai-guide.html#eval:3.0)

### Eval (evaluation)

A repeatable test of an AI system: a set of cases, a way to run the system on them and a grader that scores each result. The agent equivalent of a test suite.

Learn more: [Why agent evaluation is hard](agentic-ai-guide.html#eval:0.0)

### Evaluation dataset

The cases an eval runs on, stored with ids, inputs, expected results, grader and tags, and versioned in git. Built from production samples, expert golden cases and reviewed synthetic variations.

Learn more: [Building evaluation datasets](agentic-ai-guide.html#eval:0.1)

### Execution accuracy

The text-to-SQL metric that runs generated and gold SQL on the same snapshot and compares result sets, so different but equivalent queries both count as correct.

Learn more: [Agent benchmarks](agentic-ai-guide.html#eval:0.4)

### Failure injection

Making a simulated tool fail on purpose, at a chosen probability with a fixed seed, to test that the agent retries, tells the user and does not claim success. A live tool almost never fails on demand.

Learn more: [Simulation testing: user and environment simulators for multi-turn agents](agentic-ai-guide.html#eval:3.0)

### GAIA

A benchmark of general assistant questions that need browsing, files and reasoning, graded by exact match on a short answer.

Learn more: [Agent benchmarks](agentic-ai-guide.html#eval:0.4)

### GenAI semantic conventions

The OpenTelemetry standard names for spans and attributes of AI calls, such as `chat {model}` and `execute_tool {tool}` spans with `gen_ai.*` attributes for model, token usage and tool names.

Learn more: [Tracing agents with OpenTelemetry](agentic-ai-guide.html#eval:1.0)

### Golden set

A curated set of cases with expert-approved answers that the system must get right. Critical golden cases should never regress.

Learn more: [Building evaluation datasets](agentic-ai-guide.html#eval:0.1)

### Infrastructure noise

Score differences caused by the resources a run gets, not by the agent. Anthropic ran Terminal-Bench 2.0 under six resource settings, so pin CPU, memory, disk and time limits and record them with the score.

Learn more: [Evaluation integrity: contamination, eval awareness and infrastructure noise](agentic-ai-guide.html#eval:3.1)

### Inspect (inspect-ai)

An open-source evaluation framework from the UK AI Security Institute (MIT). A `Task` combines a dataset, a solver that drives the model and scorers. It writes a log for each run and has a viewer, `inspect view`.

Learn more: [Eval frameworks: promptfoo, DeepEval, Ragas, Inspect and OpenAI Evals](agentic-ai-guide.html#eval:2.0)

### Internal task suite

A folder of tasks, each with a starting repository, a prompt and tests the agent never sees, run on a fresh copy under a step and cost cap. It avoids public benchmark contamination.

Learn more: [Measuring coding agents](agentic-ai-guide.html#codingagents:0.2)

### Jaeger and Grafana Tempo

Open-source tracing backends that store and display spans from an OpenTelemetry Collector. Tempo can store traces on MinIO or other object storage.

Learn more: [Tracing agents with OpenTelemetry](agentic-ai-guide.html#eval:1.0)

### Langfuse

An open-source LLM observability platform (MIT-licensed core, backed by ClickHouse) for traces, prompt versions, evaluations and annotation, commonly self-hosted.

Learn more: [Observability platforms](agentic-ai-guide.html#eval:1.1)

### LangSmith

LangChain's hosted platform for tracing, evaluation and prompt management, with a self-hosted option on enterprise plans.

Learn more: [Observability platforms](agentic-ai-guide.html#eval:1.1)

### LLM-as-a-judge

Using a model to grade outputs against a rubric. Validate it against 100 to 200 expert labels and control its biases (position, length, self-preference) with one criterion per judge, binary verdicts, critique first and swapped positions.

Learn more: [LLM-as-a-judge](agentic-ai-guide.html#eval:0.2)

### McNemar's test

A statistical test for whether two systems differ on the same set of pass or fail cases. Used to decide whether a change really improved or hurt an agent.

Learn more: [Trajectory and tool-call evaluation](agentic-ai-guide.html#eval:0.3)

### MLflow Tracing

The Databricks tracing feature that records inputs, outputs, latency, token usage and cost for each agent step as a tree of spans. Traces can be stored as Unity Catalog Delta tables and queried with SQL.

Learn more: [Databricks Agent Bricks, Genie and Unity governance](agentic-ai-guide.html#dataplatforms:0.1)

### Observability

Being able to see what a system did and why, from its traces, logs and metrics. For agents that means every model call, tool call, prompt version, token count and cost.

Learn more: [Observability platforms](agentic-ai-guide.html#eval:1.1)

### OpenAI Evals

OpenAI's evaluation product. Its hosted API and dashboard shut down on 30 November 2026, and OpenAI's guide recommends promptfoo as the migration target. The open-source `openai/evals` repository remains online.

Learn more: [Eval frameworks: promptfoo, DeepEval, Ragas, Inspect and OpenAI Evals](agentic-ai-guide.html#eval:2.0)

### OpenTelemetry (OTel)

The open standard and toolkit for traces, metrics and logs. Agents emit spans to an OTel Collector, which can redact data and forward it to Jaeger, Tempo, Langfuse or Phoenix.

Learn more: [Tracing agents with OpenTelemetry](agentic-ai-guide.html#eval:1.0)

### Pairwise comparison

A judging method that shows two answers side by side and asks which is better. Swap their order and run again to cancel position bias.

Learn more: [LLM-as-a-judge](agentic-ai-guide.html#eval:0.2)

### pass@k and pass^k

pass@k is the chance that at least one of k attempts succeeds; pass^k (from tau-bench) is the chance that all k succeed. pass@1 measures typical success, pass^k measures consistency.

Learn more: [Why agent evaluation is hard](agentic-ai-guide.html#eval:0.0)

### promptfoo

An open-source command line tool and library (MIT) that runs evaluations from a YAML config with prompts, providers, tests and assertions. A provider can be a model or your own Python or JavaScript code.

Learn more: [Eval frameworks: promptfoo, DeepEval, Ragas, Inspect and OpenAI Evals](agentic-ai-guide.html#eval:2.0)

### Ragas

An open-source Python library (Apache-2.0) of evaluation metrics, first for retrieval-augmented generation and now also for agents, for example `ToolCallAccuracy`. It has no runner of its own.

Learn more: [Eval frameworks: promptfoo, DeepEval, Ragas, Inspect and OpenAI Evals](agentic-ai-guide.html#eval:2.0)

### Rubric

A written list of what a good answer must contain or avoid, used by human or model graders. Binary items ("cites a source: yes or no") give more stable scores than 1 to 10 scales.

Learn more: [LLM-as-a-judge](agentic-ai-guide.html#eval:0.2)

### Scaffold

The tools, prompt, retry policy and number of attempts around a model. The same model can score very differently under different scaffolds, so a benchmark number hides this.

Learn more: [Measuring coding agents](agentic-ai-guide.html#codingagents:0.2)

### Scenario (persona and goal)

One test conversation for a multi-turn agent, made of a starting message, a hidden goal, a persona, a stop rule and a check. Google ADK stores these in a ConversationScenario with a starting prompt, conversation plan and user persona.

Learn more: [Simulation testing: user and environment simulators for multi-turn agents](agentic-ai-guide.html#eval:3.0)

### Span

One timed operation in a trace, such as a model call or a tool call, with attributes and a parent. A trace is the tree of spans for one agent run.

Learn more: [Tracing agents with OpenTelemetry](agentic-ai-guide.html#eval:1.0)

### Spider and Spider 2.0

Spider 1.0 is the classic cross-database text-to-SQL benchmark. Spider 2.0 uses real enterprise workflows over large warehouses and is much harder for current agents.

Learn more: [Agent benchmarks](agentic-ai-guide.html#eval:0.4)

### SWE-bench

A coding agent benchmark of real GitHub issues in Python repositories, graded by hidden unit tests. SWE-bench Verified is a 500-task subset checked by engineers for fair tests.

Learn more: [Agent benchmarks](agentic-ai-guide.html#eval:0.4)

### SWE-bench Verified

A 500-instance subset of SWE-bench that engineers checked as solvable, made because some original tasks had overly specific tests or underspecified issues.

Learn more: [Measuring coding agents](agentic-ai-guide.html#codingagents:0.2)

### Tau-bench

A benchmark of agents serving simulated users in domains such as retail and airlines, following policies and using tools. It introduced the pass^k consistency metric.

Learn more: [Agent benchmarks](agentic-ai-guide.html#eval:0.4)

### Terminal-Bench

A benchmark of agents completing real tasks in a command-line environment, such as building software or configuring systems.

Learn more: [Agent benchmarks](agentic-ai-guide.html#eval:0.4)

### Trajectory evaluation

Grading the path an agent took, not only its final answer: which tools it chose, with what arguments, in what order, whether it made forbidden calls, and how many steps it used.

Learn more: [Trajectory and tool-call evaluation](agentic-ai-guide.html#eval:0.3)

### Trial

One attempt at a task. Because agent outputs vary, a task is run in several trials, and results are reported as pass@k and pass^k.

Learn more: [Anthropic's agent-eval guidance](agentic-ai-guide.html#eval:2.4)

### User simulator

A model or script that plays the user in a multi-turn test, replying to the agent according to a hidden goal and a persona until a stop word or turn limit. A scripted user is cheap and repeatable; a model-driven one finds new paths but costs tokens and varies between runs.

Learn more: [Simulation testing: user and environment simulators for multi-turn agents](agentic-ai-guide.html#eval:3.0)

### W&B Weave

The tracing and evaluation toolkit of Weights & Biases. A `weave.Evaluation` combines a dataset and scorers and runs a `weave.Model`. Its documentation now lives on the CoreWeave site.

Learn more: [Platforms: Braintrust and W&B Weave beside Langfuse, Phoenix and LangSmith](agentic-ai-guide.html#eval:2.2)

### WebArena and OSWorld

Benchmarks for agents that act in environments: WebArena for realistic self-hosted websites, OSWorld for real desktop applications.

Learn more: [Agent benchmarks](agentic-ai-guide.html#eval:0.4)
