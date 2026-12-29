The building blocks of agent design, from fixed workflows where code decides the path to agents where the model decides the next step, and the loop structures, checks and human approvals that hold them together.

## A to Z

### Agent

A system in which a model runs in a loop, uses tools and decides its own next step toward a goal, until it finishes or hits a limit. The model choosing the path is what separates an agent from a workflow.

Learn more: [What an AI agent is](agentic-ai-guide.html#foundations:0.0)

### Agent loop

The core cycle of every agent: call the model, run any tools it requests, append the results, and call the model again, until it gives a final answer or a stop condition fires. Also described as observe, think, act.

Learn more: [The agent loop: observe, think, act](agentic-ai-guide.html#foundations:1.0)

### Agentic system

Any system that uses LLMs with some autonomy, from fixed workflows to fully model-driven agents. Anthropic's "Building effective agents" uses it as the umbrella term.

Learn more: [What an AI agent is](agentic-ai-guide.html#foundations:0.0)

### Ambient agent

An agent that responds to events in an event stream, is not triggered only by human messages and may run several at once, as LangChain's post defines it. It does not have to be fully autonomous.

Learn more: [Event-driven, scheduled and ambient agents](agentic-ai-guide.html#production:4.1)

### Approval fatigue

What happens when people are asked to approve too many actions: they stop reading and click yes. Gate only irreversible, costly, external or sensitive actions so each approval still means something.

Learn more: [Human-in-the-loop](agentic-ai-guide.html#patterns:1.3)

### Augmented LLM

A model with retrieval, tools and memory attached; the basic unit every pattern is built from.

Learn more: [Prompt chaining](agentic-ai-guide.html#patterns:0.0)

### Autonomy spectrum

The range from code deciding every step (workflows) to the model deciding them (agents). Start at the code end and move along only when evaluation shows you need to.

Learn more: [What an AI agent is](agentic-ai-guide.html#foundations:0.0)

### Best-of-n

Sampling n complete answers and picking one, either the first that passes a verifier such as a test, or the most common final answer, which is self-consistency. It costs n calls and works best with a cheap end check.

Learn more: [Tree search and deliberate reasoning](agentic-ai-guide.html#patterns:2.1)

### Citation agent

A separate agent that reads a draft and its sources after research and places each citation. The course's example does a stricter version by checking claims one by one.

Learn more: [Deep research agent architecture](agentic-ai-guide.html#patterns:2.0)

### Deep research agent

An agent that turns a question into a cited report using the orchestrator-workers pattern with three additions: workers that search in loops, a plan kept outside the context window and a citation step. Anthropic's post reports multi-agent systems using about 15 times the tokens of a chat.

Learn more: [Deep research agent architecture](agentic-ai-guide.html#patterns:2.0)

### Evaluator-optimizer

A pattern in which one model call produces an answer and another judges it against a rubric and sends feedback, repeating for a bounded number of rounds. Escalate to a person if it never passes.

Learn more: [Evaluator-optimizer](agentic-ai-guide.html#patterns:0.4)

### Gate

A check in code between steps that stops bad output from moving on: parse, validate against a contract, dry run, policy check, and only then a model judge. Cheapest checks first.

Learn more: [Prompt chaining](agentic-ai-guide.html#patterns:0.0)

### Human on the loop

An oversight arrangement where a person monitors an agent that runs by itself and steps in when needed, instead of approving each action. It depends on trustworthy visibility into what the agent is doing.

Learn more: [Autonomy levels and human-oversight models](agentic-ai-guide.html#safety:0.1)

### Human-in-the-loop (HITL)

Designing an agent so a person approves, edits or rejects certain actions before they happen. The run is saved, put in a review queue and resumed after the decision; a rejection goes back to the agent as an error with the reason.

Learn more: [Human-in-the-loop](agentic-ai-guide.html#patterns:1.3)

### Initializer session

The first session of a multi-session task, which sets up the environment, such as an init.sh script and a progress file, before later sessions do the work. It is Anthropic's pattern for long-running agents.

Learn more: [Harness engineering for long-running agents](agentic-ai-guide.html#production:4.2)

### Interrupt

Pausing an agent run at a defined point, saving its state, and waiting for outside input such as an approval. In LangGraph it is `interrupt()` together with a checkpointer.

Learn more: [Human-in-the-loop](agentic-ai-guide.html#patterns:1.3)

### Language Agent Tree Search (LATS)

A method that applies Monte Carlo tree search to agents, growing a tree of possible action sequences. The course reads the paper's abstract only.

Learn more: [Tree search and deliberate reasoning](agentic-ai-guide.html#patterns:2.1)

### Loop detection

Spotting an agent that repeats the same call or makes no progress, by comparing recent actions or results, and stopping it. One of the stop conditions every loop needs.

Learn more: [ReAct: reasoning and acting](agentic-ai-guide.html#patterns:1.0)

### Model cascade

Sending a request to a small, cheap model first and escalating to a larger one only when a check fails or confidence is low.

Learn more: [Routing](agentic-ai-guide.html#patterns:0.1)

### Model routing

Sending each request to a model by a rule, a small classifier or a confidence check, with a cheap check of the result deciding whether to escalate. It lets a small model take the easy traffic.

Learn more: [Distillation and small models](agentic-ai-guide.html#tuning:0.2)

### Monte Carlo tree search (MCTS)

A standard search method that grows a tree by repeated trials, and the base of LATS. The course describes it generally, not from the paper's abstract.

Learn more: [Tree search and deliberate reasoning](agentic-ai-guide.html#patterns:2.1)

### Notify, question and review

Three ways an ambient agent involves a person: notify flags an event without acting, question asks for missing information instead of guessing, and review lets a person approve, edit or give feedback on a proposed action.

Learn more: [Event-driven, scheduled and ambient agents](agentic-ai-guide.html#production:4.1)

### Orchestrator-workers

A pattern in which a lead model breaks a task into subtasks at run time and hands each to a worker call, then combines the results. Validate and cap the plan, and give workers narrow inputs.

Learn more: [Orchestrator-workers](agentic-ai-guide.html#patterns:0.3)

### Parallelization

Running several model calls at the same time, either on different parts of a task (sectioning) or on the same task several times (voting), and combining the results in code.

Learn more: [Parallelization: sectioning and voting](agentic-ai-guide.html#patterns:0.2)

### Plan in external memory

Saving the lead agent's plan outside the context window so it survives when the context is truncated. Anthropic's research post gives 200,000 tokens as the point past which context was truncated.

Learn more: [Deep research agent architecture](agentic-ai-guide.html#patterns:2.0)

### Plan-and-execute

A pattern that separates a planner, which writes the full list of steps up front, from an executor that carries them out, with a replanner when something surprising happens. Cheaper and easier to inspect than a free ReAct loop.

Learn more: [Plan-and-execute](agentic-ai-guide.html#patterns:1.1)

### Progress file

A file the agent updates after every step, written atomically, that holds what is done and a summary note. A new session with an empty context can resume from it, so a crash costs at most one step.

Learn more: [Harness engineering for long-running agents](agentic-ai-guide.html#production:4.2)

### Prompt chaining

Splitting a task into fixed steps, each a model call whose output feeds the next, with gates in code between them. The simplest and most predictable pattern.

Example: extract fields from an invoice, validate them, then write the summary.

Learn more: [Prompt chaining](agentic-ai-guide.html#patterns:0.0)

### ReAct

Short for reasoning and acting: the model alternates a thought, an action (a tool call) and an observation (the result) until done. From a 2022 paper; it is essentially today's agent loop.

Learn more: [ReAct: reasoning and acting](agentic-ai-guide.html#patterns:1.0)

### Reflection

Having the model review and correct its own output. It works best when grounded in outside evidence such as running the code, tests or control totals, rather than the model rereading its own answer.

Learn more: [Reflection and self-correction](agentic-ai-guide.html#patterns:1.2)

### Reflection store

A collection of short lessons in words from failed attempts, which the model decides how to use. A skill library holds behaviour in testable code instead.

Learn more: [Self-improving agents and skill libraries](agentic-ai-guide.html#patterns:2.2)

### Reflexion

A technique in which an agent writes a short lesson after a failed attempt and reads it on the next try. It needs a reliable success signal to know when it failed.

Learn more: [Reflection and self-correction](agentic-ai-guide.html#patterns:1.2)

### Replanning

Revising the remaining plan when a step fails or returns something unexpected, instead of blindly continuing. A plan-and-execute agent triggers it on surprises.

Learn more: [Plan-and-execute](agentic-ai-guide.html#patterns:1.1)

### Reset versus compaction

Two ways to handle a full context. A reset clears the window and starts a fresh agent from a structured handoff; compaction summarises the earlier conversation in place so the same agent continues.

Learn more: [Harness engineering for long-running agents](agentic-ai-guide.html#production:4.2)

### Routing

Classifying an input and sending it to a specialised prompt, tool set or model. Use rules first, then a classifier with structured output, a confidence threshold and a default route.

Learn more: [Routing](agentic-ai-guide.html#patterns:0.1)

### Sectioning

Splitting a task into independent parts that run in parallel, such as checking a document for style, facts and legal risk at once. Bound concurrency and combine results in code.

Learn more: [Parallelization: sectioning and voting](agentic-ai-guide.html#patterns:0.2)

### Self-consistency

Sampling several reasoning paths for the same question and taking the most common answer. It works only if the errors are independent, and it multiplies cost.

Learn more: [Parallelization: sectioning and voting](agentic-ai-guide.html#patterns:0.2)

### Skill library

A store of tested, executable skills indexed by description, where new skills can call earlier ones. Nothing enters until it passes its tests in a separate process with a timeout.

Learn more: [Self-improving agents and skill libraries](agentic-ai-guide.html#patterns:2.2)

### Stop condition

A rule that ends an agent run: a final answer, a maximum number of steps, a token or cost budget, a timeout, an unexpected stop reason, or stuck detection. Every loop needs several.

Learn more: [The agent loop: observe, think, act](agentic-ai-guide.html#foundations:1.0)

### Test-time compute

Spending extra computation when answering, such as sampling many candidates or revising them, instead of training a bigger model. The Snell et al. study found the best choice depends on how hard the prompt is.

Learn more: [Tree search and deliberate reasoning](agentic-ai-guide.html#patterns:2.1)

### Voting

Running the same task several times, or with several models, and combining the verdicts by majority, quorum or "any flag wins". Useful for classification and safety checks.

Learn more: [Parallelization: sectioning and voting](agentic-ai-guide.html#patterns:0.2)

### Voyager

A Minecraft agent paper with an automatic curriculum, a skill library of executable code and an iterative prompting loop using environment feedback. The course uses it as the model for skill libraries.

Learn more: [Self-improving agents and skill libraries](agentic-ai-guide.html#patterns:2.2)

### Workflow

A system where LLM calls happen at fixed points and code decides the path. Workflows are cheaper, faster and easier to test than agents, and the right default when the steps are known.

Learn more: [Workflows vs agents: when not to build an agent](agentic-ai-guide.html#foundations:1.3)
