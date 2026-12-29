This section is for the reader who can write the agent loop by hand ([Agentic AI foundations](#foundations)), give it tools ([Tool use and function calling](#tools)) and arrange model calls into reliable designs ([Agent design patterns](#patterns)). It is about the one input every one of those designs depends on: **what the model sees** at each step. You need the same plain Python as before. No vector database, no embedding model and no API key: every retrieval example uses tiny in-memory data, a toy embedding and BM25 written from scratch, so it runs with `python3`.

**What you will be able to do afterwards**

- Explain context engineering: what goes into the context window, in what order, and why more context can make an agent worse (context rot).
- Keep long conversations and long agent runs inside the window with clearing, compaction and summarisation, and cut their cost with prompt caching.
- Store conversation state in threads and checkpoints, and explain how LangGraph checkpointers and ADK sessions do it.
- Design long-term memory: semantic, episodic and procedural memories, how they are written, recalled, updated and forgotten.
- Use real memory systems you can run yourself: the Claude memory tool, LangGraph's PostgreSQL checkpointer and store, ADK sessions and memory services, and Mem0 self-hosted with a local model.
- Build a RAG pipeline with chunking, embeddings, ranking, grounding and citation checks, then turn it into agentic RAG with query rewriting and multi-hop retrieval.
- Combine BM25 and vectors with reciprocal rank fusion, add a reranker, and measure retrieval with recall and MRR.
- Explain GraphRAG, and choose and configure a self-hosted vector database (pgvector, Qdrant, Milvus or OpenSearch) with filters that run inside the search.

**The big picture**

A model has no memory of its own. Every call starts from nothing, and the only thing it knows about your task is the text in the request. So every agent is, underneath, a program that decides what to put in front of the model at each step. Anthropic calls this **context engineering**: finding the smallest set of high-value tokens that makes the right next step likely. The context window is a fixed budget, like the memory of a Spark executor. Everything competes for it: instructions, tool definitions, memories, retrieved documents, the conversation so far and the current task.

[[fig:memory_context]]

Three mechanisms fill that budget, and this section is organised around them. **Context management** decides what stays in the window as a run gets longer: what to clear, what to summarise, what to cache. **Memory** carries information across steps, sessions and users: short-term state in checkpoints, long-term facts, events and rules in a store. **Retrieval** brings in knowledge the model never saw, from your runbooks, tickets and tables, at the moment it is needed. All three answer the same question: of everything the agent could know, what should it see right now?

If you build data platforms, the vocabulary is new but the ideas are not. The context window is a small, expensive cache in front of a large store. Checkpoints are the same idea as Airflow task state or Kafka consumer offsets. A memory store is a table with a key, a value, a timestamp and a retention policy. Retrieval is an index lookup. The data engineering course covers the infrastructure behind retrieval in depth (embedding pipelines, vector databases, ANN indexes and RAG pipelines in [AI and ML for data engineers](index.html#aiml)). This section stays on the agent side: what goes into the context and how the agent decides.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** From-scratch examples run with plain `python3` and a scripted **mock model**, as in earlier sections. Framework examples were run offline against the installed packages: `langgraph` 1.2.24 (with `langgraph-checkpoint-postgres` 3.2.1), `langchain` 1.5.2, `google-adk` 2.15.0, `anthropic` 2.13.0, `qdrant-client` 1.20.0 and `mem0ai` 2.2.1. The default stack is one you can run on your own servers: PostgreSQL with pgvector, Qdrant, Redis, and local embedding and chat models served with Ollama, vLLM or sentence-transformers. Where an example needs a running server (PostgreSQL, Ollama), it was import-checked and its configuration validated, but not run; Qdrant examples run in its embedded local mode. Checked with these versions; newer releases exist, so read the changelog before upgrading.

Video courses for this subject: see [Start here: a learning path and the best video courses](#learnpath).

## Context

The context window is the model's whole world for one call. This group is about filling it well. The first topic is the discipline itself: what belongs in the window, in what order, and why more is not better. The second handles growth: long conversations and long agent runs that would overflow the window or cost too much, and the tools for that (clearing, compaction, summarisation, prompt caching). The third is the simplest form of memory: keeping the state of one conversation or one run across steps and restarts, with threads and checkpoints.

Together they cover everything an agent needs within one task. Memory that outlives a task comes in the next group.

### Context engineering

::: plain
Think of a consultant flown in for a one-hour meeting. They know nothing about your company except the briefing pack you hand them at the door. A pack with the right ten pages makes them brilliant; a pack with three hundred pages, most of them irrelevant, makes them slow and confused, and they may quote the wrong page. Context engineering is preparing that briefing pack, again, before every single step.
:::

**What it is.** Context engineering is the work of deciding, for each model call, which tokens go into the request: the system prompt, tool definitions, examples, memories, retrieved documents, earlier messages and tool results, and the current task. Prompt engineering is about writing one good instruction. Context engineering is about curating the whole request, again and again, as an agent loops and its state changes. Anthropic's guidance frames the goal as finding "the smallest possible set of high-signal tokens" for the next step.

**Why it exists.** Three facts about models make it necessary.

- **The window is finite.** Even a window of hundreds of thousands of tokens fills up in a long agent run, because every tool result is appended and the whole history is resent on every step.
- **Attention is a budget.** A model attends to every token, but not equally well. As the context grows, its ability to find and use one specific fact goes down. Research on "lost in the middle" (Liu et al., 2023) showed that models use information at the start and end of a long context better than information in the middle. Chroma's 2025 "Context Rot" study tested many current models and found that performance drops as input length grows, even on simple tasks, and that distracting but similar text hurts most. This decay is now usually called **context rot**.
- **Tokens cost money and time.** Input tokens are billed on every call and they add latency. A 30-step agent resends its history 30 times.

So the job is not to give the model everything. It is to give it what it needs for the next step and nothing that could mislead it.

**What goes in.** A useful way to think about a request is as slots, each with an owner and a lifetime:

| Slot | Contents | Changes | Source |
|---|---|---|---|
| System prompt | Role, rules, output format | Rarely (per release) | Your code, versioned |
| Tools | Names, descriptions, schemas | Rarely | Tool registry or MCP server |
| Memory | User preferences, facts, lessons | Per session | Memory store |
| Retrieved knowledge | Runbook sections, table docs, past incidents | Per step | Retriever or search tool |
| History | Earlier messages, tool calls and results | Every step | Checkpointer |
| Current task | The question, today's date, the run ID | Every call | Request |

**Ordering matters, for two reasons.** First, caching: providers cache the processed prefix of a request, so stable slots go first and volatile ones last (more in the next topic). Second, attention: put long documents before the question that uses them and repeat the key instruction near the end if the context is long. Anthropic's long-context tips say the same: documents at the top, the query at the bottom.

**A from-scratch context builder.** The code below treats the window as a budget. Each candidate piece has a slot and a priority. The builder keeps the highest-priority pieces that fit, then arranges them by slot so the stable parts come first. This is the core of every context assembler, whatever framework wraps it.

```python
def tokens(text):
    """Rough token count: about 4 characters per token for English text."""
    return max(1, len(text) // 4)

# Candidate pieces of context, each with a slot (where it goes) and a priority (lower = keep first)
pieces = [
    {"slot": "system",  "prio": 0, "text": "You are the on-call assistant for the payments data platform. "
                                            "Answer with the cause, the evidence and the next action."},
    {"slot": "tools",   "prio": 0, "text": "Tools: run_sql(query), get_dag_runs(dag_id), read_runbook(name)"},
    {"slot": "memory",  "prio": 1, "text": "User prefers SQL first. Team: payments. Billing project: eu-billing."},
    {"slot": "docs",    "prio": 2, "text": "Runbook orders_daily: late files from the PSP arrive after 06:00 UTC; " * 3},
    {"slot": "docs",    "prio": 3, "text": "Runbook refunds_daily: refunds are restated on Mondays; " * 3},
    {"slot": "docs",    "prio": 4, "text": "Glossary: GMV means gross merchandise value. " * 6},
    {"slot": "history", "prio": 2, "text": "user: why is orders_daily late? assistant: checking DAG runs..."},
    {"slot": "history", "prio": 5, "text": "user: (yesterday) how do I request Trino access? assistant: ... " * 4},
    {"slot": "task",    "prio": 0, "text": "Current question: orders_daily is 2 hours late today. Why?"},
]
ORDER = ["system", "tools", "memory", "docs", "history", "task"]   # stable first, volatile last

def build_context(pieces, budget):
    kept, used = [], 0
    for p in sorted(pieces, key=lambda p: p["prio"]):               # 1. choose by priority
        cost = tokens(p["text"])
        if used + cost <= budget:
            kept.append(p); used += cost
    dropped = [p for p in pieces if p not in kept]
    kept.sort(key=lambda p: ORDER.index(p["slot"]))                  # 2. arrange by slot
    return kept, dropped, used

kept, dropped, used = build_context(pieces, budget=150)
print([p["slot"] for p in kept], used)
# ['system', 'tools', 'memory', 'docs', 'history', 'task'] 142
print([(p["slot"], p["prio"]) for p in dropped])
# [('docs', 3), ('docs', 4), ('history', 5)]
```

Read what it decided. The system prompt, tools and the current question have priority 0 and always fit. The relevant runbook and the current thread survive. The refunds runbook, the glossary and yesterday's unrelated conversation are dropped: they would cost tokens and offer the model text to be distracted by. In a real agent the priorities come from retrieval scores, recency and the task type, and the budget is a fraction of the window that leaves room for the answer and for the steps still to come.

**The four moves.** LangChain's write-up on context engineering groups the techniques into four moves, a handy checklist in interviews:

| Move | What it means | Examples in this section |
|---|---|---|
| Write | Save information outside the window for later | Scratchpads, memory files, checkpoints |
| Select | Pull the right information in | Retrieval, memory recall, tool selection |
| Compress | Keep the meaning, drop the tokens | Summaries, compaction, trimming tool results |
| Isolate | Split context across separate windows | Sub-agents, sandboxes, state fields hidden from the model |

> **Pitfall:** Treating the context as a log. Appending every tool result in full is the default in a naive loop, and it is why long agent runs get slower, more expensive and less accurate as they go. Decide per tool what the model needs to see: a 5,000-row query result should come back as a count, a schema and ten sample rows.

> **Tip:** Log the exact context of every call (or a hash of each slot plus its size). When an agent makes a strange decision, the first question is "what did it see?", and you cannot answer it from the final transcript alone if your code trimmed or reordered the history.

::: deeper
**Just-in-time context.** There are two ways to give an agent knowledge. Pre-loading retrieves everything that might be relevant before the first step and puts it in the prompt. Just-in-time loading gives the agent light references (file paths, table names, document IDs) and tools to fetch details when it needs them. Anthropic describes coding agents that keep only paths in context and read files with tools; the same works for a data agent that sees table names and descriptions and calls `get_schema` when it picks one. Pre-loading is faster and cheaper per step; just-in-time scales to large corpora and avoids stale or irrelevant text. Most production agents mix them: a small, always-relevant core is pre-loaded, the rest is fetched.

**Why long context does not remove the problem.** Large windows let you skip retrieval for small corpora, and that is often a good choice (a 50-page runbook fits). But context rot means accuracy falls as length grows, cost grows linearly with input tokens on every step, and latency grows too. Long context and retrieval are complements: retrieval narrows, the long window gives room for what retrieval found plus the run's history.

**Isolation through sub-agents.** A sub-agent with its own fresh window can read 50 documents and return a one-paragraph finding. The parent's context grows by one paragraph, not 50 documents. Anthropic reported that its multi-agent research system spent many more tokens in total than a single agent but did better on broad research tasks largely because each sub-agent worked in a clean context. The trade-off is cost and coordination ([Multi-agent systems](#multiagent)).

**Failure modes to name.** Context poisoning: a hallucinated or wrong fact enters the history and is reused as truth in later steps. Context distraction: the history is so long that the model repeats past actions instead of planning new ones. Context confusion: irrelevant tools or documents lead the model to call or cite the wrong thing. Context clash: two pieces of context contradict each other (an old memory and a new instruction). Each has a fix in this section: validation before writing to memory, compaction, tool and document selection, and update rules for memories.

**Tool definitions are context too.** Every tool's name, description and schema is sent on every call. An agent with 80 tools carries thousands of tokens of definitions and has more ways to pick the wrong one. Select tools per task (a router, or a tool-search tool that loads definitions on demand) instead of registering everything ([Tool use and function calling](#tools)).

> **Interview:** "What is context engineering and how is it different from prompt engineering?" Prompt engineering is writing a good instruction. Context engineering is deciding, for every call in an agent's loop, what the whole request contains: system prompt, tools, memories, retrieved documents, history and task, within a token budget. It exists because windows are finite, models get worse as context grows (context rot, lost in the middle), and tokens cost money. The techniques are write (save outside the window), select (retrieve), compress (summarise, trim) and isolate (sub-agents).

> **Interview:** "Our agent gets worse the longer it runs. Why, and what would you do?" The history is growing: large tool outputs, repeated attempts and stale observations crowd out the task and push key facts into the middle. I would trim tool results at the source, clear old tool outputs, compact the history into a summary when it passes a threshold, keep durable facts in a scratchpad or memory file the agent rereads, and move broad exploration into sub-agents. Then I would measure accuracy against run length on an evaluation set.
:::

::: check
?? Why can adding more relevant-looking documents to the prompt make an answer worse?
Models use long contexts unevenly (lost in the middle) and degrade as input grows (context rot); similar but irrelevant text distracts most. More tokens also cost more and add latency.

?? In what order should the slots of a request go, and why?
Stable content first (system prompt, tools, long-lived memory), then retrieved documents and history, then the current task last. Stable prefixes cache well, and the question near the end, after the documents it refers to, is used better.

?? What are the four moves of context engineering?
Write (save information outside the window), select (retrieve the right information in), compress (summarise or trim), and isolate (split work across separate contexts such as sub-agents).
:::

::: resources
- Blog: [Effective context engineering for AI agents](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents) · Anthropic's guide: smallest high-signal context, just-in-time retrieval, compaction
- Blog: [Context engineering for agents](https://blog.langchain.com/context-engineering-for-agents/) · the write, select, compress and isolate framing
- Paper: [Lost in the Middle: How Language Models Use Long Contexts](https://arxiv.org/abs/2307.03172) · position effects in long prompts
- Article: [Context Rot](https://research.trychroma.com/context-rot) · Chroma's study of how performance falls as input length grows
- Blog: [Context engineering](https://simonwillison.net/2025/Jun/27/context-engineering/) · Simon Willison on why the term caught on
- Blog: [How we built our multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system) · context isolation with sub-agents in practice
:::

### Context window management: compaction, summarisation and caching

::: plain
A detective on a long case keeps a notebook. She cannot carry every witness statement in her head, so every few days she rewrites her notes into one page: what is known, what was ruled out, what to check next. The original statements go into a box she can open again if needed. Compaction is that one-page rewrite. Prompt caching is different: it is the office remembering the case file she reads every morning, so she does not pay to read it from scratch each time.
:::

**The problem.** An agent's history grows on every step. Each step adds an assistant turn (the tool call) and a user turn (the tool result), and the whole history is sent again on the next call. Without management, a long run eventually fails with a context-length error, and long before that it gets slower, more expensive and less accurate. A long chat has the same problem more slowly.

**The toolbox,** from cheapest and safest to most lossy:

| Technique | What it does | Loses | Good for |
|---|---|---|---|
| Trim at the source | Tools return compact results (counts, samples, IDs) | Nothing the model needed | Every agent, always |
| Clear old tool results | Replace old results with a placeholder; keep the call | Raw detail the agent can re-fetch | Tool-heavy runs |
| Sliding window | Keep the last N messages | Everything older | Simple chats |
| Summarise (compaction) | Replace older turns with a model-written summary | Detail not in the summary | Long runs and chats |
| Offload to memory | Agent writes notes to a file or store and rereads them | Nothing, if notes are good | Multi-session work |

The first two are nearly free and deterministic, so apply them first. Summarisation costs a model call and may lose details, so it runs only when the cheaper steps are not enough.

**A from-scratch manager.** The example below builds a realistic history (six rounds of SQL calls with large results), then applies the two steps in order: clear all but the last two tool results, then, if still over budget, summarise the middle of the conversation while keeping the goal and the most recent turns verbatim.

The summary call is the only model call in the manager, so it is shown in every framework. The clearing, the budget check and the printed numbers are the same plain code in all eight tabs; only `summarize` changes.

::: tabs
@@ Claude SDK
The original code: `client.messages.create` writes the summary.

```python
import json
import anthropic

def tokens(msg):
    return max(1, len(json.dumps(msg)) // 4)

def total(messages):
    return sum(tokens(m) for m in messages)

# An agent history: 6 rounds of tool use, each tool result a large JSON blob
history = [{"role": "user", "content": "Find why orders_daily row counts dropped this week."}]
for day in range(6):
    history.append({"role": "assistant", "content": [
        {"type": "tool_use", "id": f"tu_{day}", "name": "run_sql",
         "input": {"query": f"SELECT ... WHERE load_date = '2026-11-{17 + day}'"}}]})
    history.append({"role": "user", "content": [
        {"type": "tool_result", "tool_use_id": f"tu_{day}",
         "content": json.dumps({"rows": [[f"psp_{i}", 1000 - day * 90] for i in range(25)]})}]})

def clear_old_tool_results(messages, keep=2, placeholder="[result cleared; re-run the tool if needed]"):
    """Step 1: replace all but the last `keep` tool results with a short placeholder."""
    result_idx = [i for i, m in enumerate(messages) if isinstance(m["content"], list)
                  and m["content"][0]["type"] == "tool_result"]
    out = [dict(m) for m in messages]
    for i in result_idx[:-keep]:
        block = dict(out[i]["content"][0], content=placeholder)
        out[i] = {"role": "user", "content": [block]}
    return out

client = anthropic.Anthropic()

def summarize(messages):
    """One Haiku 5.5 call that writes the summary of the older turns."""
    resp = client.messages.create(
        model="claude-haiku-5-5", max_tokens=400,
        system="Summarise this agent transcript for the agent's own later use. Keep facts, "
               "numbers and what was ruled out. Under 80 words.",
        messages=[{"role": "user", "content": json.dumps(messages)}])
    return resp.content[0].text

def compact(messages, budget, keep_last=4):
    """Step 2: if still over budget, summarise everything except the goal and the last turns."""
    if total(messages) <= budget:
        return messages
    goal, middle, recent = messages[0], messages[1:-keep_last], messages[-keep_last:]
    first = {"role": "user", "content": goal["content"] + "\n\n" + summarize(middle)}
    return [first] + recent          # recent starts with an assistant turn, so roles still alternate

print("raw:", total(history))
# raw: 1106
step1 = clear_old_tool_results(history)
print("after clearing:", total(step1))
# after clearing: 664
step2 = compact(step1, budget=500)
print("after compaction:", total(step2), "messages:", len(step2))
# after compaction: 413 messages: 5
```
@@ Claude Agent SDK
`query()` with `tools=[]` and `max_turns=1` is one plain model call. The SDK takes no `max_tokens`, so the 80-word limit comes from the prompt alone.

```python
import json
import asyncio
from claude_agent_sdk import ClaudeAgentOptions, AssistantMessage, TextBlock, query

def tokens(msg):
    return max(1, len(json.dumps(msg)) // 4)

def total(messages):
    return sum(tokens(m) for m in messages)

# An agent history: 6 rounds of tool use, each tool result a large JSON blob
history = [{"role": "user", "content": "Find why orders_daily row counts dropped this week."}]
for day in range(6):
    history.append({"role": "assistant", "content": [
        {"type": "tool_use", "id": f"tu_{day}", "name": "run_sql",
         "input": {"query": f"SELECT ... WHERE load_date = '2026-11-{17 + day}'"}}]})
    history.append({"role": "user", "content": [
        {"type": "tool_result", "tool_use_id": f"tu_{day}",
         "content": json.dumps({"rows": [[f"psp_{i}", 1000 - day * 90] for i in range(25)]})}]})

def clear_old_tool_results(messages, keep=2, placeholder="[result cleared; re-run the tool if needed]"):
    """Step 1: replace all but the last `keep` tool results with a short placeholder."""
    result_idx = [i for i, m in enumerate(messages) if isinstance(m["content"], list)
                  and m["content"][0]["type"] == "tool_result"]
    out = [dict(m) for m in messages]
    for i in result_idx[:-keep]:
        block = dict(out[i]["content"][0], content=placeholder)
        out[i] = {"role": "user", "content": [block]}
    return out

def summarize(messages):
    """One Haiku 5.5 call that writes the summary of the older turns: query() with no tools and one turn."""
    options = ClaudeAgentOptions(
        model="claude-haiku-5-5", tools=[], max_turns=1,
        system_prompt="Summarise this agent transcript for the agent's own later use. Keep facts, "
                      "numbers and what was ruled out. Under 80 words.")
    async def ask():
        parts = []
        async for message in query(prompt=json.dumps(messages), options=options):
            if isinstance(message, AssistantMessage):
                parts += [b.text for b in message.content if isinstance(b, TextBlock)]
        return "".join(parts)
    return asyncio.run(ask())

def compact(messages, budget, keep_last=4):
    """Step 2: if still over budget, summarise everything except the goal and the last turns."""
    if total(messages) <= budget:
        return messages
    goal, middle, recent = messages[0], messages[1:-keep_last], messages[-keep_last:]
    first = {"role": "user", "content": goal["content"] + "\n\n" + summarize(middle)}
    return [first] + recent          # recent starts with an assistant turn, so roles still alternate

print("raw:", total(history))
# raw: 1106
step1 = clear_old_tool_results(history)
print("after clearing:", total(step1))
# after clearing: 664
step2 = compact(step1, budget=500)
print("after compaction:", total(step2), "messages:", len(step2))
# after compaction: 413 messages: 5
```
@@ LangGraph
`ChatAnthropic.invoke` takes the system and user messages as tuples, and `.text` is the reply.

```python
import json
from langchain_anthropic import ChatAnthropic

def tokens(msg):
    return max(1, len(json.dumps(msg)) // 4)

def total(messages):
    return sum(tokens(m) for m in messages)

# An agent history: 6 rounds of tool use, each tool result a large JSON blob
history = [{"role": "user", "content": "Find why orders_daily row counts dropped this week."}]
for day in range(6):
    history.append({"role": "assistant", "content": [
        {"type": "tool_use", "id": f"tu_{day}", "name": "run_sql",
         "input": {"query": f"SELECT ... WHERE load_date = '2026-11-{17 + day}'"}}]})
    history.append({"role": "user", "content": [
        {"type": "tool_result", "tool_use_id": f"tu_{day}",
         "content": json.dumps({"rows": [[f"psp_{i}", 1000 - day * 90] for i in range(25)]})}]})

def clear_old_tool_results(messages, keep=2, placeholder="[result cleared; re-run the tool if needed]"):
    """Step 1: replace all but the last `keep` tool results with a short placeholder."""
    result_idx = [i for i, m in enumerate(messages) if isinstance(m["content"], list)
                  and m["content"][0]["type"] == "tool_result"]
    out = [dict(m) for m in messages]
    for i in result_idx[:-keep]:
        block = dict(out[i]["content"][0], content=placeholder)
        out[i] = {"role": "user", "content": [block]}
    return out

summarizer = ChatAnthropic(model="claude-haiku-5-5", max_tokens=400)

def summarize(messages):
    """One Haiku 5.5 call that writes the summary of the older turns."""
    reply = summarizer.invoke([
        ("system", "Summarise this agent transcript for the agent's own later use. Keep facts, "
                   "numbers and what was ruled out. Under 80 words."),
        ("user", json.dumps(messages))])
    return reply.text

def compact(messages, budget, keep_last=4):
    """Step 2: if still over budget, summarise everything except the goal and the last turns."""
    if total(messages) <= budget:
        return messages
    goal, middle, recent = messages[0], messages[1:-keep_last], messages[-keep_last:]
    first = {"role": "user", "content": goal["content"] + "\n\n" + summarize(middle)}
    return [first] + recent          # recent starts with an assistant turn, so roles still alternate

print("raw:", total(history))
# raw: 1106
step1 = clear_old_tool_results(history)
print("after clearing:", total(step1))
# after clearing: 664
step2 = compact(step1, budget=500)
print("after compaction:", total(step2), "messages:", len(step2))
# after compaction: 413 messages: 5
```
@@ Google ADK
An ADK agent runs through a `Runner` and a session, so each summary opens a new session and keeps the final response text. `LiteLlm` carries Claude and accepts `max_tokens`.

```python
import json
import asyncio
from google.adk.agents import Agent
from google.adk.models.lite_llm import LiteLlm
from google.adk.runners import InMemoryRunner
from google.genai import types

def tokens(msg):
    return max(1, len(json.dumps(msg)) // 4)

def total(messages):
    return sum(tokens(m) for m in messages)

# An agent history: 6 rounds of tool use, each tool result a large JSON blob
history = [{"role": "user", "content": "Find why orders_daily row counts dropped this week."}]
for day in range(6):
    history.append({"role": "assistant", "content": [
        {"type": "tool_use", "id": f"tu_{day}", "name": "run_sql",
         "input": {"query": f"SELECT ... WHERE load_date = '2026-11-{17 + day}'"}}]})
    history.append({"role": "user", "content": [
        {"type": "tool_result", "tool_use_id": f"tu_{day}",
         "content": json.dumps({"rows": [[f"psp_{i}", 1000 - day * 90] for i in range(25)]})}]})

def clear_old_tool_results(messages, keep=2, placeholder="[result cleared; re-run the tool if needed]"):
    """Step 1: replace all but the last `keep` tool results with a short placeholder."""
    result_idx = [i for i, m in enumerate(messages) if isinstance(m["content"], list)
                  and m["content"][0]["type"] == "tool_result"]
    out = [dict(m) for m in messages]
    for i in result_idx[:-keep]:
        block = dict(out[i]["content"][0], content=placeholder)
        out[i] = {"role": "user", "content": [block]}
    return out

summarizer = Agent(name="summarizer", model=LiteLlm(model="anthropic/claude-haiku-5-5", max_tokens=400),
                   instruction="Summarise this agent transcript for the agent's own later use. Keep facts, "
                               "numbers and what was ruled out. Under 80 words.")
runner = InMemoryRunner(agent=summarizer, app_name="compaction")

def summarize(messages):
    """One Haiku 5.5 call that writes the summary of the older turns (a fresh session per call)."""
    async def ask():
        session = await runner.session_service.create_session(app_name="compaction", user_id="de")
        message = types.Content(role="user", parts=[types.Part(text=json.dumps(messages))])
        answer = ""
        async for event in runner.run_async(user_id="de", session_id=session.id, new_message=message):
            if event.is_final_response() and event.content:
                answer = event.content.parts[0].text
        return answer
    return asyncio.run(ask())

def compact(messages, budget, keep_last=4):
    """Step 2: if still over budget, summarise everything except the goal and the last turns."""
    if total(messages) <= budget:
        return messages
    goal, middle, recent = messages[0], messages[1:-keep_last], messages[-keep_last:]
    first = {"role": "user", "content": goal["content"] + "\n\n" + summarize(middle)}
    return [first] + recent          # recent starts with an assistant turn, so roles still alternate

print("raw:", total(history))
# raw: 1106
step1 = clear_old_tool_results(history)
print("after clearing:", total(step1))
# after clearing: 664
step2 = compact(step1, budget=500)
print("after compaction:", total(step2), "messages:", len(step2))
# after compaction: 413 messages: 5
```
@@ OpenAI Agents SDK
`LitellmModel` carries Claude, `ModelSettings(max_tokens=400)` sets the limit and `Runner.run_sync` returns `final_output`.

```python
import json
from agents import Agent, ModelSettings, Runner, set_tracing_disabled
from agents.extensions.models.litellm_model import LitellmModel

def tokens(msg):
    return max(1, len(json.dumps(msg)) // 4)

def total(messages):
    return sum(tokens(m) for m in messages)

# An agent history: 6 rounds of tool use, each tool result a large JSON blob
history = [{"role": "user", "content": "Find why orders_daily row counts dropped this week."}]
for day in range(6):
    history.append({"role": "assistant", "content": [
        {"type": "tool_use", "id": f"tu_{day}", "name": "run_sql",
         "input": {"query": f"SELECT ... WHERE load_date = '2026-11-{17 + day}'"}}]})
    history.append({"role": "user", "content": [
        {"type": "tool_result", "tool_use_id": f"tu_{day}",
         "content": json.dumps({"rows": [[f"psp_{i}", 1000 - day * 90] for i in range(25)]})}]})

def clear_old_tool_results(messages, keep=2, placeholder="[result cleared; re-run the tool if needed]"):
    """Step 1: replace all but the last `keep` tool results with a short placeholder."""
    result_idx = [i for i, m in enumerate(messages) if isinstance(m["content"], list)
                  and m["content"][0]["type"] == "tool_result"]
    out = [dict(m) for m in messages]
    for i in result_idx[:-keep]:
        block = dict(out[i]["content"][0], content=placeholder)
        out[i] = {"role": "user", "content": [block]}
    return out

set_tracing_disabled(True)
summarizer = Agent(name="Summarizer", model=LitellmModel(model="anthropic/claude-haiku-5-5"),
                   model_settings=ModelSettings(max_tokens=400),
                   instructions="Summarise this agent transcript for the agent's own later use. Keep facts, "
                                "numbers and what was ruled out. Under 80 words.")

def summarize(messages):
    """One Haiku 5.5 call that writes the summary of the older turns."""
    return Runner.run_sync(summarizer, json.dumps(messages)).final_output

def compact(messages, budget, keep_last=4):
    """Step 2: if still over budget, summarise everything except the goal and the last turns."""
    if total(messages) <= budget:
        return messages
    goal, middle, recent = messages[0], messages[1:-keep_last], messages[-keep_last:]
    first = {"role": "user", "content": goal["content"] + "\n\n" + summarize(middle)}
    return [first] + recent          # recent starts with an assistant turn, so roles still alternate

print("raw:", total(history))
# raw: 1106
step1 = clear_old_tool_results(history)
print("after clearing:", total(step1))
# after clearing: 664
step2 = compact(step1, budget=500)
print("after compaction:", total(step2), "messages:", len(step2))
# after compaction: 413 messages: 5
```
@@ CrewAI
CrewAI has no single-call API, so the summary is a one-task crew and the instructions go into the task description.

```python
import json
from crewai import Agent, Crew, LLM, Task

def tokens(msg):
    return max(1, len(json.dumps(msg)) // 4)

def total(messages):
    return sum(tokens(m) for m in messages)

# An agent history: 6 rounds of tool use, each tool result a large JSON blob
history = [{"role": "user", "content": "Find why orders_daily row counts dropped this week."}]
for day in range(6):
    history.append({"role": "assistant", "content": [
        {"type": "tool_use", "id": f"tu_{day}", "name": "run_sql",
         "input": {"query": f"SELECT ... WHERE load_date = '2026-11-{17 + day}'"}}]})
    history.append({"role": "user", "content": [
        {"type": "tool_result", "tool_use_id": f"tu_{day}",
         "content": json.dumps({"rows": [[f"psp_{i}", 1000 - day * 90] for i in range(25)]})}]})

def clear_old_tool_results(messages, keep=2, placeholder="[result cleared; re-run the tool if needed]"):
    """Step 1: replace all but the last `keep` tool results with a short placeholder."""
    result_idx = [i for i, m in enumerate(messages) if isinstance(m["content"], list)
                  and m["content"][0]["type"] == "tool_result"]
    out = [dict(m) for m in messages]
    for i in result_idx[:-keep]:
        block = dict(out[i]["content"][0], content=placeholder)
        out[i] = {"role": "user", "content": [block]}
    return out

summarizer = Agent(role="Transcript summariser", goal="Summarise an agent transcript for the agent's own later use.",
                   backstory="You keep facts, numbers and what was ruled out.",
                   llm=LLM(model="anthropic/claude-haiku-5-5", max_tokens=400))

def summarize(messages):
    """One Haiku 5.5 call that writes the summary of the older turns: a one-task crew."""
    task = Task(description="Summarise this agent transcript for the agent's own later use. Keep facts, "
                            "numbers and what was ruled out. Under 80 words.\n\n" + json.dumps(messages),
                expected_output="A summary of under 80 words.", agent=summarizer)
    return Crew(agents=[summarizer], tasks=[task]).kickoff().raw

def compact(messages, budget, keep_last=4):
    """Step 2: if still over budget, summarise everything except the goal and the last turns."""
    if total(messages) <= budget:
        return messages
    goal, middle, recent = messages[0], messages[1:-keep_last], messages[-keep_last:]
    first = {"role": "user", "content": goal["content"] + "\n\n" + summarize(middle)}
    return [first] + recent          # recent starts with an assistant turn, so roles still alternate

print("raw:", total(history))
# raw: 1106
step1 = clear_old_tool_results(history)
print("after clearing:", total(step1))
# after clearing: 664
step2 = compact(step1, budget=500)
print("after compaction:", total(step2), "messages:", len(step2))
# after compaction: 413 messages: 5
```
@@ PydanticAI
`run_sync` returns `.output`, and `model_settings` sets `max_tokens`.

```python
import json
from pydantic_ai import Agent

def tokens(msg):
    return max(1, len(json.dumps(msg)) // 4)

def total(messages):
    return sum(tokens(m) for m in messages)

# An agent history: 6 rounds of tool use, each tool result a large JSON blob
history = [{"role": "user", "content": "Find why orders_daily row counts dropped this week."}]
for day in range(6):
    history.append({"role": "assistant", "content": [
        {"type": "tool_use", "id": f"tu_{day}", "name": "run_sql",
         "input": {"query": f"SELECT ... WHERE load_date = '2026-11-{17 + day}'"}}]})
    history.append({"role": "user", "content": [
        {"type": "tool_result", "tool_use_id": f"tu_{day}",
         "content": json.dumps({"rows": [[f"psp_{i}", 1000 - day * 90] for i in range(25)]})}]})

def clear_old_tool_results(messages, keep=2, placeholder="[result cleared; re-run the tool if needed]"):
    """Step 1: replace all but the last `keep` tool results with a short placeholder."""
    result_idx = [i for i, m in enumerate(messages) if isinstance(m["content"], list)
                  and m["content"][0]["type"] == "tool_result"]
    out = [dict(m) for m in messages]
    for i in result_idx[:-keep]:
        block = dict(out[i]["content"][0], content=placeholder)
        out[i] = {"role": "user", "content": [block]}
    return out

summarizer = Agent("anthropic:claude-haiku-5-5", model_settings={"max_tokens": 400},
                   instructions="Summarise this agent transcript for the agent's own later use. Keep facts, "
                                "numbers and what was ruled out. Under 80 words.")

def summarize(messages):
    """One Haiku 5.5 call that writes the summary of the older turns."""
    return summarizer.run_sync(json.dumps(messages)).output

def compact(messages, budget, keep_last=4):
    """Step 2: if still over budget, summarise everything except the goal and the last turns."""
    if total(messages) <= budget:
        return messages
    goal, middle, recent = messages[0], messages[1:-keep_last], messages[-keep_last:]
    first = {"role": "user", "content": goal["content"] + "\n\n" + summarize(middle)}
    return [first] + recent          # recent starts with an assistant turn, so roles still alternate

print("raw:", total(history))
# raw: 1106
step1 = clear_old_tool_results(history)
print("after clearing:", total(step1))
# after clearing: 664
step2 = compact(step1, budget=500)
print("after compaction:", total(step2), "messages:", len(step2))
# after compaction: 413 messages: 5
```
@@ Microsoft Agent Framework
`default_options={"max_tokens": 400}` sets the limit. `agent.run` is async, so the call is wrapped in `asyncio.run`.

```python
import json
import asyncio
from agent_framework import Agent
from agent_framework.anthropic import AnthropicClient

def tokens(msg):
    return max(1, len(json.dumps(msg)) // 4)

def total(messages):
    return sum(tokens(m) for m in messages)

# An agent history: 6 rounds of tool use, each tool result a large JSON blob
history = [{"role": "user", "content": "Find why orders_daily row counts dropped this week."}]
for day in range(6):
    history.append({"role": "assistant", "content": [
        {"type": "tool_use", "id": f"tu_{day}", "name": "run_sql",
         "input": {"query": f"SELECT ... WHERE load_date = '2026-11-{17 + day}'"}}]})
    history.append({"role": "user", "content": [
        {"type": "tool_result", "tool_use_id": f"tu_{day}",
         "content": json.dumps({"rows": [[f"psp_{i}", 1000 - day * 90] for i in range(25)]})}]})

def clear_old_tool_results(messages, keep=2, placeholder="[result cleared; re-run the tool if needed]"):
    """Step 1: replace all but the last `keep` tool results with a short placeholder."""
    result_idx = [i for i, m in enumerate(messages) if isinstance(m["content"], list)
                  and m["content"][0]["type"] == "tool_result"]
    out = [dict(m) for m in messages]
    for i in result_idx[:-keep]:
        block = dict(out[i]["content"][0], content=placeholder)
        out[i] = {"role": "user", "content": [block]}
    return out

summarizer = Agent(client=AnthropicClient(model="claude-haiku-5-5"), name="summarizer", default_options={"max_tokens": 400},
                   instructions="Summarise this agent transcript for the agent's own later use. Keep facts, "
                                "numbers and what was ruled out. Under 80 words.")

def summarize(messages):
    """One Haiku 5.5 call that writes the summary of the older turns."""
    return asyncio.run(summarizer.run(json.dumps(messages))).text

def compact(messages, budget, keep_last=4):
    """Step 2: if still over budget, summarise everything except the goal and the last turns."""
    if total(messages) <= budget:
        return messages
    goal, middle, recent = messages[0], messages[1:-keep_last], messages[-keep_last:]
    first = {"role": "user", "content": goal["content"] + "\n\n" + summarize(middle)}
    return [first] + recent          # recent starts with an assistant turn, so roles still alternate

print("raw:", total(history))
# raw: 1106
step1 = clear_old_tool_results(history)
print("after clearing:", total(step1))
# after clearing: 664
step2 = compact(step1, budget=500)
print("after compaction:", total(step2), "messages:", len(step2))
# after compaction: 413 messages: 5
```
:::

> **Tip:** How the framework tabs were checked. All eight tabs printed the same three lines (1106, 664 and 413 estimated tokens); the clearing numbers come from plain code and the last one depends on the scripted summary, which a live model words differently. Every tab was run against the scripted local Messages API server from [Same task, every framework](#rosetta) (no key, no paid call), so request building and response parsing are real while the replies are scripted. Checked against the official documentation on 2026-12-29 (the calls reuse the pages already checked for [Same task, every framework](#rosetta)). Python 3.12.13 with `anthropic` 2.25.0, `claude-agent-sdk` 0.2.205, `langchain` 1.7.1, `langchain-anthropic` 1.9.3, `langgraph` 1.3.6, `google-adk` 2.17.1, `litellm` 1.115.1, `openai-agents` 0.30.0, `pydantic-ai` 2.85.0 and `agent-framework-core` 1.29.0 (with `agent-framework-anthropic` 1.0.0b261215 and `agent-framework-orchestrations` 1.4.2); CrewAI 1.15.56 ran in its own environment. Tabs run with the real API need `ANTHROPIC_API_KEY`.

This example needs `ANTHROPIC_API_KEY` for the summary call; the tests inject a scripted client that returns a fixed summary ("Summary of earlier work: ran run_sql for 2026-11-17..20; PSP rows fell from 1000 to 730 per PSP; no failed DAG runs found so far."), so the clearing and size numbers above are real output of this code and the compaction number depends on the length of the summary. A live Haiku writes its own summary, so expect a slightly different size. The free path is the same function pointed at a Gemini or Ollama model through the router in [Building agents with real models](#realmodels).

Three details carry over to real systems:

- **Tool calls and results stay paired.** The clearing step keeps each `tool_use` and replaces only the content of its `tool_result`, so the transcript stays valid. The compaction step cuts at an even boundary so the kept turns start with an assistant `tool_use` whose result follows. Breaking a pair is a common cause of API errors after compaction.
- **The goal is never summarised away.** The user's original request survives verbatim at the top. Summaries drift; the goal must not.
- **The placeholder tells the model what to do.** "Re-run the tool if needed" turns lost detail into a recoverable situation rather than a hallucination risk.

**The same thing, managed for you.** Providers and frameworks now ship these steps:

- **Claude context editing** (beta header `context-management-2025-06-27`) clears old tool results on the server when input passes a trigger. The edit `clear_tool_uses_20250919` takes `trigger`, `keep`, `clear_at_least`, `exclude_tools` and `clear_tool_inputs`; a second edit, `clear_thinking_20251015`, clears old thinking blocks (list it first in `edits` when you combine both). By default the tool-result edit triggers at 100,000 input tokens and keeps the last 3 tool uses, and `clear_tool_inputs` (default `false`) also clears the tool call parameters. The older SDK-side `compaction_control` option is deprecated (removed in the Python SDK v1.0); use the server-side `compact_20260112` edit instead.
- **Claude compaction** (beta) summarises older turns on the server and returns a compaction block you send back in place of the turns it covers. It comes in two forms: on demand (you request it) and at a token threshold (the `compact_20260112` edit inside `context_management`). Check the compaction docs for the current beta header, which differs between the two.
- **LangChain middleware** for `create_agent`: `SummarizationMiddleware` (trigger by tokens, messages or a fraction of the window, keep the last N) and `ContextEditingMiddleware` with `ClearToolUsesEdit`.
- **ADK** compacts session events with `EventsCompactionConfig` on the `App`, by a sliding window of invocations or a token threshold.

```python
# Claude context editing: clear old tool results on the server (anthropic 2.14.0, beta)
CONTEXT = {"edits": [{
    "type": "clear_tool_uses_20250919",
    "trigger": {"type": "input_tokens", "value": 30_000},   # start clearing past 30k input tokens
    "keep": {"type": "tool_uses", "value": 3},                # keep the 3 most recent results
    "clear_at_least": {"type": "input_tokens", "value": 5_000},
    "exclude_tools": ["memory"],                               # never clear memory reads
}]}

def managed_step(client, messages, tools=None):
    r = client.beta.messages.create(
        model="claude-sonnet-5-6", max_tokens=4096, messages=messages, tools=tools or [],
        betas=["context-management-2025-06-27"], context_management=CONTEXT)
    cm = r.context_management                                 # what the API cleared on this request
    return r, [e.type for e in (cm.applied_edits if cm else [])]

# Claude compaction, on demand: the API writes the summary, you put the block first
def compact_on_demand(client, messages):
    r = client.beta.messages.create(
        model="claude-sonnet-5-6", max_tokens=16000, betas=["compact-2026-09-04"],
        messages=messages, compaction={"type": "summarize"})
    assert r.stop_reason == "compaction"                      # the whole reply is one compaction block
    return [{"role": "assistant", "content": r.content}]

# Claude compaction at a token threshold: the API decides when
def threshold_request(client, messages):
    return client.beta.messages.create(
        model="claude-sonnet-5-6", max_tokens=4096, messages=messages,
        betas=["compact-2026-01-12"],
        context_management={"edits": [{"type": "compact_20260112",
                                       "trigger": {"type": "input_tokens", "value": 150_000}}]})

# LangChain 1.5: the same ideas as agent middleware
from langchain.agents.middleware import (SummarizationMiddleware, ContextEditingMiddleware,
                                         ClearToolUsesEdit)
from langchain_anthropic import ChatAnthropic

summarizer = ChatAnthropic(model="claude-haiku-5-5", max_tokens=400)   # a small, cheap model writes the summaries
middleware = [
    ContextEditingMiddleware(edits=[ClearToolUsesEdit(trigger=30_000, keep=3)]),
    SummarizationMiddleware(model=summarizer, trigger=("tokens", 60_000), keep=("messages", 20)),
]
# agent = create_agent(model, tools, middleware=middleware, checkpointer=...)

# ADK 2.15: compact session events every 5 invocations, overlapping by 1
from google.adk.apps import App
from google.adk.apps.app import EventsCompactionConfig
compaction = EventsCompactionConfig(compaction_interval=5, overlap_size=1)
# app = App(name="oncall", root_agent=root_agent, events_compaction_config=compaction)
```

Other frameworks: see [Same task, every framework](#rosetta).

The three Claude functions were run against a scripted transport that answered the first call with an `applied_edits` entry, the second with a `compaction` block and `stop_reason: "compaction"`, and the third with a normal reply. `managed_step` returned `['clear_tool_uses_20250919']`, `compact_on_demand` returned a one-message history holding a `BetaCompactionBlock`, and the request bodies carried exactly the `context_management` and `compaction` fields shown. Whether the live API clears or compacts at your sizes needs a real key and a long enough history. The details of both beta features are in [The Claude platform for agent builders](#claudeplatform). The LangChain block was run as far as building the `ChatAnthropic` summarizer and both middleware objects (`langchain-anthropic` 1.9.1); the summary call itself needs a key and a history past 60,000 tokens.

**Prompt caching.** Clearing and compaction reduce the tokens you send. Prompt caching reduces what you pay for the tokens you keep sending. The provider stores the processed state of a request's prefix; a later request with a byte-identical prefix reuses it at a fraction of the price and with lower latency. On Claude you mark cache breakpoints with `cache_control` on a block (or set a top-level `cache_control` that marks the last cacheable block automatically); cache writes cost more than normal input (1.25 times base for the default five-minute lifetime, more for one hour) and cache reads much less (about a tenth). The response's `usage` reports `cache_creation_input_tokens` and `cache_read_input_tokens`, which you should log. Self-hosted models get the same benefit from the inference server: vLLM's automatic prefix caching keeps the KV cache (the model's processed state for each token) of recent prefixes in GPU memory and reuses it for any request that starts the same way, which cuts latency and raises throughput rather than a bill. Hosted Gemini models offer implicit caching and explicit context caches with a TTL.

Why it matters so much for agents: the history is resent on every step, so most input tokens are a prefix the provider has already seen. A quick model of one run makes the point:

```python
def run_cost(steps=20, prefix=8_000, per_step=1_500, cached=False,
             write_mult=1.25, read_mult=0.10):
    """Input-token cost of one agent run, in units of 'one uncached input token'."""
    cost, prev = 0.0, 0
    for step in range(steps):
        prompt = prefix + per_step * step          # whole history is resent every step
        if not cached:
            cost += prompt
        else:                                     # cache read up to last step's prompt, write the rest
            cost += prev * read_mult + (prompt - prev) * write_mult
        prev = prompt
    return cost

plain, cached = run_cost(), run_cost(cached=True)
print(f"uncached: {plain:,.0f}  cached: {cached:,.0f}  saving: {1 - cached / plain:.0%}")
# uncached: 445,000  cached: 86,475  saving: 81%
```

> **Pitfall:** Compaction and caching pull in opposite directions. Rewriting the start of the history invalidates the cached prefix, so the next call pays full price for everything. Compact rarely and in large steps (at a threshold, not every turn), and keep the system prompt and tools, which never change, before the part you rewrite.

> **Tip:** Put a token budget in your loop alongside the step limit, and log tokens per step. A sudden jump is almost always one oversized tool result, and the fix belongs in the tool.

::: deeper
**What a good summary keeps.** A compaction prompt should ask for the goal, decisions made and why, facts established (with their source), what was tried and failed, open questions and the next steps, plus identifiers verbatim (table names, run IDs, file paths). LangChain's default `SummarizationMiddleware` prompt asks for session intent, summary, artifacts and next steps for exactly this reason. Test the summary: run the agent from the compacted state on an evaluation set and compare with the uncompacted run.

**Recursive summaries drift.** Compacting a history that already starts with a summary summarises a summary. Details fade and early mistakes harden. Mitigations: keep durable facts in a separate notes file or memory the agent maintains (it is never summarised, only edited), keep the original turns in storage so a human or a tool can recover them, and overlap compaction windows (ADK's `overlap_size`).

**Caching rules worth knowing.** Caches match on exact prefixes, so anything that changes early (a timestamp in the system prompt, tools in a different order, a changed tool description) invalidates everything after it. There is a minimum cacheable length (about a thousand tokens or more, depending on the model). Claude allows a small number of explicit breakpoints per request, and caches expire after their TTL unless reused. Caching changes cost and latency, not the output.

**Context editing versus compaction.** Clearing tool results is deterministic and keeps the conversation structure: the model sees that it called a tool and that the result was cleared. Compaction rewrites history into prose, which is more compressive but lossy and harder to audit. Anthropic's guidance suggests clearing for tool-heavy agents and compaction for long conversations, and pairing either with a memory file for facts that must survive.

**Token counting.** Character heuristics (four characters per token) are fine for budgets with headroom. For decisions near the limit, use the provider's token-counting endpoint, since tokenizers differ by model and count tool definitions and images too.

> **Interview:** "How would you keep a 200-step agent inside the context window?" Layered: trim tool outputs at the source; clear old tool results beyond the last few (keeping the call so the model knows it can re-run it); compact the older history into a structured summary at a high threshold, keeping the goal and the last turns verbatim; keep durable facts in a notes file or memory the agent maintains; push broad exploration into sub-agents. Then prompt caching to cut the cost of what remains, and a token budget in the loop as a guard.

> **Interview:** "How does prompt caching work and how do you get the most from it?" The provider stores the processed prefix of a request; requests with an identical prefix reuse it at a fraction of the input price and with less latency. To benefit: stable content first (system prompt, tool definitions, long documents), volatile content last, no timestamps or request IDs in the prefix, deterministic tool ordering, and enough reuse within the TTL. Monitor cache-read tokens per call; a drop means something in the prefix started changing.
:::

::: check
?? Why clear old tool results before summarising?
Clearing is deterministic, free and keeps the transcript structure; the agent can re-run a tool to get the detail back. Summarising costs a model call and can lose or distort facts, so it should run only when cheaper steps are not enough.

?? What must a compaction step never break?
The pairing of each `tool_use` with its `tool_result`, the alternation of roles, and the original goal of the run.

?? An agent's cache hit rate dropped to zero after a release. What is the likely cause?
Something early in the request started changing between calls: a timestamp or ID in the system prompt, tool definitions in a different order, or a tool description that is generated per request.
:::

::: resources
- Docs: [Prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) · breakpoints, TTLs, pricing and usage fields
- Docs: [Context editing](https://platform.claude.com/docs/en/build-with-claude/context-editing) · clearing tool results and thinking blocks on the server
- Docs: [Compaction](https://platform.claude.com/docs/en/build-with-claude/compaction) · server-side summarisation on demand or at a threshold
- Docs: [Prebuilt middleware](https://docs.langchain.com/oss/python/langchain/middleware/built-in) · `SummarizationMiddleware` and `ContextEditingMiddleware`
- Docs: [Context compression in ADK](https://adk.dev/context/compaction/) · `EventsCompactionConfig` for sessions
- Docs: [Automatic prefix caching in vLLM](https://docs.vllm.ai/en/latest/design/prefix_caching.html) · how a self-hosted inference server reuses the KV cache of shared prefixes
:::

### Short-term memory and conversation state

::: plain
A bank teller handling your request across three visits does not ask for your story each time: there is a ticket with everything so far. If the teller goes home, a colleague picks up the same ticket and carries on. Short-term memory is that ticket. A thread is one ticket, and a checkpoint is the ticket's state after each step, saved so anyone can continue from it.
:::

**What it is.** Short-term memory is the state of one conversation or one agent run: the messages so far, plus any structured fields the agent tracks (the table it is investigating, the plan, the approval status). It lives for the length of a **thread** (one conversation or one task) and is saved after every step as a **checkpoint**, so the run can continue after a restart, in another process, or days later.

**Why it exists.** The model is stateless; your application holds the state. In a notebook, a Python list is enough. In production, requests land on different servers, processes restart, users come back tomorrow, and human approvals take hours. The state must be persisted, keyed by thread, and loadable by any worker. It is the same problem as checkpointing a streaming job: you save offsets and state so a restart resumes where it stopped instead of starting over.

**Three ideas to keep apart:**

| Idea | What it is | Data engineering analogue |
|---|---|---|
| Thread | The identity of one conversation or run (`thread_id`) | A job run ID |
| State schema | The typed fields the agent keeps, and how updates merge | A table schema with merge rules |
| Checkpoint | A saved snapshot of the state after a step | Task state in the Airflow metadata DB, Kafka offsets |

**State is more than messages.** A good state schema has typed fields for what the agent must not forget: `focus_table`, `plan`, `approved`, `budget_used`. Fields are cheaper and more reliable than hoping the model rereads a fact from message 14. They can be shown to the model selectively, used by code for routing, and kept out of the prompt entirely when the model does not need them.

**A from-scratch checkpointer.** Here the state of each thread is saved to SQLite after every turn, keyed by `(thread_id, step)`. A new turn loads the latest checkpoint for its thread. Two threads never see each other's state.

The checkpointer and the saved state are plain Python in all eight tabs. Only `model_reply`, which sends the saved messages to the model, changes.

::: tabs
@@ Claude SDK
The original code: the saved messages go straight into `messages`.

```python
import json, sqlite3
import anthropic

class Checkpointer:
    """Saves the full state of a thread after every step, keyed by (thread_id, step)."""
    def __init__(self, path=":memory:"):
        self.db = sqlite3.connect(path)
        self.db.execute("CREATE TABLE IF NOT EXISTS checkpoints ("
                        "thread_id TEXT, step INTEGER, state TEXT, PRIMARY KEY (thread_id, step))")
    def put(self, thread_id, step, state):
        self.db.execute("INSERT INTO checkpoints VALUES (?, ?, ?)", (thread_id, step, json.dumps(state)))
        self.db.commit()
    def latest(self, thread_id):
        row = self.db.execute("SELECT step, state FROM checkpoints WHERE thread_id = ? "
                              "ORDER BY step DESC LIMIT 1", (thread_id,)).fetchone()
        return (row[0], json.loads(row[1])) if row else (0, None)
    def history(self, thread_id):
        return [s for (s,) in self.db.execute(
            "SELECT step FROM checkpoints WHERE thread_id = ? ORDER BY step", (thread_id,))]

client = anthropic.Anthropic()
FACTS = {"orders_daily": "last loaded 2026-11-24 05:10 UTC; 3 upstream tasks"}

def model_reply(state):
    """One Haiku 5.5 call. The typed `focus` field goes into the system prompt, so the thread's state decides what 'it' means."""
    system = ("You are a data platform assistant. Answer in one sentence, only from these facts: "
              f"{json.dumps(FACTS)}. Table in focus for this chat: {state['focus'] or 'none'}. "
              "If no table is in focus and the user did not name one, ask which table they mean.")
    resp = client.messages.create(model="claude-haiku-5-5", max_tokens=200,
                                  system=system, messages=state["messages"])
    return resp.content[0].text.strip()

def chat_turn(cp, thread_id, user_text):
    step, state = cp.latest(thread_id)
    state = state or {"messages": [], "focus": None}           # new thread: empty state
    state["messages"].append({"role": "user", "content": user_text})
    if "orders_daily" in user_text:
        state["focus"] = "orders_daily"                         # a typed field, not just chat text
    state["messages"].append({"role": "assistant", "content": model_reply(state)})
    cp.put(thread_id, step + 1, state)
    return state["messages"][-1]["content"]

cp = Checkpointer()
print(chat_turn(cp, "t-1", "When did orders_daily last load?"))
# orders_daily last loaded 2026-11-24 05:10 UTC.
print(chat_turn(cp, "t-1", "How many upstream tasks does it have?"))
# orders_daily has 3 upstream tasks.
print(chat_turn(cp, "t-2", "How many upstream tasks does it have?"))
# Which table do you mean?
print(cp.history("t-1"), cp.latest("t-1")[1]["focus"])
# [1, 2] orders_daily
```
@@ Claude Agent SDK
`query()` takes one prompt, so the saved turns are written into it as a transcript, and the system prompt carries the focus field.

```python
import json, sqlite3
import asyncio
from claude_agent_sdk import ClaudeAgentOptions, AssistantMessage, TextBlock, query

class Checkpointer:
    """Saves the full state of a thread after every step, keyed by (thread_id, step)."""
    def __init__(self, path=":memory:"):
        self.db = sqlite3.connect(path)
        self.db.execute("CREATE TABLE IF NOT EXISTS checkpoints ("
                        "thread_id TEXT, step INTEGER, state TEXT, PRIMARY KEY (thread_id, step))")
    def put(self, thread_id, step, state):
        self.db.execute("INSERT INTO checkpoints VALUES (?, ?, ?)", (thread_id, step, json.dumps(state)))
        self.db.commit()
    def latest(self, thread_id):
        row = self.db.execute("SELECT step, state FROM checkpoints WHERE thread_id = ? "
                              "ORDER BY step DESC LIMIT 1", (thread_id,)).fetchone()
        return (row[0], json.loads(row[1])) if row else (0, None)
    def history(self, thread_id):
        return [s for (s,) in self.db.execute(
            "SELECT step FROM checkpoints WHERE thread_id = ? ORDER BY step", (thread_id,))]

FACTS = {"orders_daily": "last loaded 2026-11-24 05:10 UTC; 3 upstream tasks"}

def model_reply(state):
    """One Haiku 5.5 call. The typed `focus` field goes into the system prompt, so the thread's state decides what 'it' means."""
    system = ("You are a data platform assistant. Answer in one sentence, only from these facts: "
              f"{json.dumps(FACTS)}. Table in focus for this chat: {state['focus'] or 'none'}. "
              "If no table is in focus and the user did not name one, ask which table they mean.")
    # query() takes one prompt, so the saved turns are written into it, and the last turn is the question
    transcript = "\n".join(f"{m['role']}: {m['content']}" for m in state["messages"])
    options = ClaudeAgentOptions(model="claude-haiku-5-5", system_prompt=system, tools=[], max_turns=1)
    async def ask():
        parts = []
        async for message in query(prompt=transcript, options=options):
            if isinstance(message, AssistantMessage):
                parts += [b.text for b in message.content if isinstance(b, TextBlock)]
        return "".join(parts)
    return asyncio.run(ask()).strip()

def chat_turn(cp, thread_id, user_text):
    step, state = cp.latest(thread_id)
    state = state or {"messages": [], "focus": None}           # new thread: empty state
    state["messages"].append({"role": "user", "content": user_text})
    if "orders_daily" in user_text:
        state["focus"] = "orders_daily"                         # a typed field, not just chat text
    state["messages"].append({"role": "assistant", "content": model_reply(state)})
    cp.put(thread_id, step + 1, state)
    return state["messages"][-1]["content"]

cp = Checkpointer()
print(chat_turn(cp, "t-1", "When did orders_daily last load?"))
# orders_daily last loaded 2026-11-24 05:10 UTC.
print(chat_turn(cp, "t-1", "How many upstream tasks does it have?"))
# orders_daily has 3 upstream tasks.
print(chat_turn(cp, "t-2", "How many upstream tasks does it have?"))
# Which table do you mean?
print(cp.history("t-1"), cp.latest("t-1")[1]["focus"])
# [1, 2] orders_daily
```
@@ LangGraph
The saved turns go to `ChatAnthropic.invoke` as (role, text) tuples. The checkpointer is still the SQLite one defined above, not a LangGraph checkpointer.

```python
import json, sqlite3
from langchain_anthropic import ChatAnthropic

class Checkpointer:
    """Saves the full state of a thread after every step, keyed by (thread_id, step)."""
    def __init__(self, path=":memory:"):
        self.db = sqlite3.connect(path)
        self.db.execute("CREATE TABLE IF NOT EXISTS checkpoints ("
                        "thread_id TEXT, step INTEGER, state TEXT, PRIMARY KEY (thread_id, step))")
    def put(self, thread_id, step, state):
        self.db.execute("INSERT INTO checkpoints VALUES (?, ?, ?)", (thread_id, step, json.dumps(state)))
        self.db.commit()
    def latest(self, thread_id):
        row = self.db.execute("SELECT step, state FROM checkpoints WHERE thread_id = ? "
                              "ORDER BY step DESC LIMIT 1", (thread_id,)).fetchone()
        return (row[0], json.loads(row[1])) if row else (0, None)
    def history(self, thread_id):
        return [s for (s,) in self.db.execute(
            "SELECT step FROM checkpoints WHERE thread_id = ? ORDER BY step", (thread_id,))]

FACTS = {"orders_daily": "last loaded 2026-11-24 05:10 UTC; 3 upstream tasks"}

def model_reply(state):
    """One Haiku 5.5 call. The typed `focus` field goes into the system prompt, so the thread's state decides what 'it' means."""
    system = ("You are a data platform assistant. Answer in one sentence, only from these facts: "
              f"{json.dumps(FACTS)}. Table in focus for this chat: {state['focus'] or 'none'}. "
              "If no table is in focus and the user did not name one, ask which table they mean.")
    model = ChatAnthropic(model="claude-haiku-5-5", max_tokens=200)
    reply = model.invoke([("system", system)] + [(m["role"], m["content"]) for m in state["messages"]])
    return reply.text.strip()

def chat_turn(cp, thread_id, user_text):
    step, state = cp.latest(thread_id)
    state = state or {"messages": [], "focus": None}           # new thread: empty state
    state["messages"].append({"role": "user", "content": user_text})
    if "orders_daily" in user_text:
        state["focus"] = "orders_daily"                         # a typed field, not just chat text
    state["messages"].append({"role": "assistant", "content": model_reply(state)})
    cp.put(thread_id, step + 1, state)
    return state["messages"][-1]["content"]

cp = Checkpointer()
print(chat_turn(cp, "t-1", "When did orders_daily last load?"))
# orders_daily last loaded 2026-11-24 05:10 UTC.
print(chat_turn(cp, "t-1", "How many upstream tasks does it have?"))
# orders_daily has 3 upstream tasks.
print(chat_turn(cp, "t-2", "How many upstream tasks does it have?"))
# Which table do you mean?
print(cp.history("t-1"), cp.latest("t-1")[1]["focus"])
# [1, 2] orders_daily
```
@@ Google ADK
The saved turns are appended to a fresh session as events before the new message runs. The instruction is a function, so ADK does not read the braces in the facts as state placeholders.

```python
import json, sqlite3
import asyncio
from google.adk.agents import Agent
from google.adk.events import Event
from google.adk.models.lite_llm import LiteLlm
from google.adk.runners import InMemoryRunner
from google.genai import types

class Checkpointer:
    """Saves the full state of a thread after every step, keyed by (thread_id, step)."""
    def __init__(self, path=":memory:"):
        self.db = sqlite3.connect(path)
        self.db.execute("CREATE TABLE IF NOT EXISTS checkpoints ("
                        "thread_id TEXT, step INTEGER, state TEXT, PRIMARY KEY (thread_id, step))")
    def put(self, thread_id, step, state):
        self.db.execute("INSERT INTO checkpoints VALUES (?, ?, ?)", (thread_id, step, json.dumps(state)))
        self.db.commit()
    def latest(self, thread_id):
        row = self.db.execute("SELECT step, state FROM checkpoints WHERE thread_id = ? "
                              "ORDER BY step DESC LIMIT 1", (thread_id,)).fetchone()
        return (row[0], json.loads(row[1])) if row else (0, None)
    def history(self, thread_id):
        return [s for (s,) in self.db.execute(
            "SELECT step FROM checkpoints WHERE thread_id = ? ORDER BY step", (thread_id,))]

FACTS = {"orders_daily": "last loaded 2026-11-24 05:10 UTC; 3 upstream tasks"}

def model_reply(state):
    """One Haiku 5.5 call. The typed `focus` field goes into the system prompt, so the thread's state decides what 'it' means."""
    system = ("You are a data platform assistant. Answer in one sentence, only from these facts: "
              f"{json.dumps(FACTS)}. Table in focus for this chat: {state['focus'] or 'none'}. "
              "If no table is in focus and the user did not name one, ask which table they mean.")
    # The instruction is a function, so ADK does not treat the braces in the facts as state placeholders.
    agent = Agent(name="assistant", model=LiteLlm(model="anthropic/claude-haiku-5-5", max_tokens=200),
                  instruction=lambda ctx: system)
    runner = InMemoryRunner(agent=agent, app_name="chat")
    async def ask():
        session = await runner.session_service.create_session(app_name="chat", user_id="de")
        for m in state["messages"][:-1]:                       # load the saved turns into a fresh session
            role = "user" if m["role"] == "user" else "model"
            await runner.session_service.append_event(session, Event(
                author="user" if role == "user" else agent.name, invocation_id="saved",
                content=types.Content(role=role, parts=[types.Part(text=m["content"])])))
        message = types.Content(role="user", parts=[types.Part(text=state["messages"][-1]["content"])])
        answer = ""
        async for event in runner.run_async(user_id="de", session_id=session.id, new_message=message):
            if event.is_final_response() and event.content:
                answer = event.content.parts[0].text
        return answer
    return asyncio.run(ask()).strip()

def chat_turn(cp, thread_id, user_text):
    step, state = cp.latest(thread_id)
    state = state or {"messages": [], "focus": None}           # new thread: empty state
    state["messages"].append({"role": "user", "content": user_text})
    if "orders_daily" in user_text:
        state["focus"] = "orders_daily"                         # a typed field, not just chat text
    state["messages"].append({"role": "assistant", "content": model_reply(state)})
    cp.put(thread_id, step + 1, state)
    return state["messages"][-1]["content"]

cp = Checkpointer()
print(chat_turn(cp, "t-1", "When did orders_daily last load?"))
# orders_daily last loaded 2026-11-24 05:10 UTC.
print(chat_turn(cp, "t-1", "How many upstream tasks does it have?"))
# orders_daily has 3 upstream tasks.
print(chat_turn(cp, "t-2", "How many upstream tasks does it have?"))
# Which table do you mean?
print(cp.history("t-1"), cp.latest("t-1")[1]["focus"])
# [1, 2] orders_daily
```
@@ OpenAI Agents SDK
`Runner.run_sync` accepts the list of saved messages as its input.

```python
import json, sqlite3
from agents import Agent, ModelSettings, Runner, set_tracing_disabled
from agents.extensions.models.litellm_model import LitellmModel

set_tracing_disabled(True)

class Checkpointer:
    """Saves the full state of a thread after every step, keyed by (thread_id, step)."""
    def __init__(self, path=":memory:"):
        self.db = sqlite3.connect(path)
        self.db.execute("CREATE TABLE IF NOT EXISTS checkpoints ("
                        "thread_id TEXT, step INTEGER, state TEXT, PRIMARY KEY (thread_id, step))")
    def put(self, thread_id, step, state):
        self.db.execute("INSERT INTO checkpoints VALUES (?, ?, ?)", (thread_id, step, json.dumps(state)))
        self.db.commit()
    def latest(self, thread_id):
        row = self.db.execute("SELECT step, state FROM checkpoints WHERE thread_id = ? "
                              "ORDER BY step DESC LIMIT 1", (thread_id,)).fetchone()
        return (row[0], json.loads(row[1])) if row else (0, None)
    def history(self, thread_id):
        return [s for (s,) in self.db.execute(
            "SELECT step FROM checkpoints WHERE thread_id = ? ORDER BY step", (thread_id,))]

FACTS = {"orders_daily": "last loaded 2026-11-24 05:10 UTC; 3 upstream tasks"}

def model_reply(state):
    """One Haiku 5.5 call. The typed `focus` field goes into the system prompt, so the thread's state decides what 'it' means."""
    system = ("You are a data platform assistant. Answer in one sentence, only from these facts: "
              f"{json.dumps(FACTS)}. Table in focus for this chat: {state['focus'] or 'none'}. "
              "If no table is in focus and the user did not name one, ask which table they mean.")
    agent = Agent(name="Assistant", instructions=system, model=LitellmModel(model="anthropic/claude-haiku-5-5"),
                  model_settings=ModelSettings(max_tokens=200))
    result = Runner.run_sync(agent, state["messages"])          # the input can be a list of messages
    return result.final_output.strip()

def chat_turn(cp, thread_id, user_text):
    step, state = cp.latest(thread_id)
    state = state or {"messages": [], "focus": None}           # new thread: empty state
    state["messages"].append({"role": "user", "content": user_text})
    if "orders_daily" in user_text:
        state["focus"] = "orders_daily"                         # a typed field, not just chat text
    state["messages"].append({"role": "assistant", "content": model_reply(state)})
    cp.put(thread_id, step + 1, state)
    return state["messages"][-1]["content"]

cp = Checkpointer()
print(chat_turn(cp, "t-1", "When did orders_daily last load?"))
# orders_daily last loaded 2026-11-24 05:10 UTC.
print(chat_turn(cp, "t-1", "How many upstream tasks does it have?"))
# orders_daily has 3 upstream tasks.
print(chat_turn(cp, "t-2", "How many upstream tasks does it have?"))
# Which table do you mean?
print(cp.history("t-1"), cp.latest("t-1")[1]["focus"])
# [1, 2] orders_daily
```
@@ CrewAI
A crew run has no chat thread, so the saved turns go into the task description. CrewAI's own memory stores facts, not chat turns.

```python
import json, sqlite3
from crewai import Agent, Crew, LLM, Task

class Checkpointer:
    """Saves the full state of a thread after every step, keyed by (thread_id, step)."""
    def __init__(self, path=":memory:"):
        self.db = sqlite3.connect(path)
        self.db.execute("CREATE TABLE IF NOT EXISTS checkpoints ("
                        "thread_id TEXT, step INTEGER, state TEXT, PRIMARY KEY (thread_id, step))")
    def put(self, thread_id, step, state):
        self.db.execute("INSERT INTO checkpoints VALUES (?, ?, ?)", (thread_id, step, json.dumps(state)))
        self.db.commit()
    def latest(self, thread_id):
        row = self.db.execute("SELECT step, state FROM checkpoints WHERE thread_id = ? "
                              "ORDER BY step DESC LIMIT 1", (thread_id,)).fetchone()
        return (row[0], json.loads(row[1])) if row else (0, None)
    def history(self, thread_id):
        return [s for (s,) in self.db.execute(
            "SELECT step FROM checkpoints WHERE thread_id = ? ORDER BY step", (thread_id,))]

FACTS = {"orders_daily": "last loaded 2026-11-24 05:10 UTC; 3 upstream tasks"}

def model_reply(state):
    """One Haiku 5.5 call. The typed `focus` field goes into the system prompt, so the thread's state decides what 'it' means."""
    system = ("You are a data platform assistant. Answer in one sentence, only from these facts: "
              f"{json.dumps(FACTS)}. Table in focus for this chat: {state['focus'] or 'none'}. "
              "If no table is in focus and the user did not name one, ask which table they mean.")
    # A crew run has no chat thread, so the saved turns go into the task description.
    assistant = Agent(role="Data platform assistant", goal="Answer questions about the data platform.",
                      backstory="You answer in one sentence.", llm=LLM(model="anthropic/claude-haiku-5-5", max_tokens=200))
    transcript = "\n".join(f"{m['role']}: {m['content']}" for m in state["messages"])
    task = Task(description=f"{system}\n\nConversation so far:\n{transcript}\n\nWrite the next assistant reply.",
                expected_output="One sentence.", agent=assistant)
    return Crew(agents=[assistant], tasks=[task]).kickoff().raw.strip()

def chat_turn(cp, thread_id, user_text):
    step, state = cp.latest(thread_id)
    state = state or {"messages": [], "focus": None}           # new thread: empty state
    state["messages"].append({"role": "user", "content": user_text})
    if "orders_daily" in user_text:
        state["focus"] = "orders_daily"                         # a typed field, not just chat text
    state["messages"].append({"role": "assistant", "content": model_reply(state)})
    cp.put(thread_id, step + 1, state)
    return state["messages"][-1]["content"]

cp = Checkpointer()
print(chat_turn(cp, "t-1", "When did orders_daily last load?"))
# orders_daily last loaded 2026-11-24 05:10 UTC.
print(chat_turn(cp, "t-1", "How many upstream tasks does it have?"))
# orders_daily has 3 upstream tasks.
print(chat_turn(cp, "t-2", "How many upstream tasks does it have?"))
# Which table do you mean?
print(cp.history("t-1"), cp.latest("t-1")[1]["focus"])
# [1, 2] orders_daily
```
@@ PydanticAI
The saved turns become `message_history` built from `ModelRequest` and `ModelResponse` objects, and the system text is passed as `instructions`.

```python
import json, sqlite3
from pydantic_ai import Agent
from pydantic_ai.messages import ModelRequest, ModelResponse, TextPart, UserPromptPart

class Checkpointer:
    """Saves the full state of a thread after every step, keyed by (thread_id, step)."""
    def __init__(self, path=":memory:"):
        self.db = sqlite3.connect(path)
        self.db.execute("CREATE TABLE IF NOT EXISTS checkpoints ("
                        "thread_id TEXT, step INTEGER, state TEXT, PRIMARY KEY (thread_id, step))")
    def put(self, thread_id, step, state):
        self.db.execute("INSERT INTO checkpoints VALUES (?, ?, ?)", (thread_id, step, json.dumps(state)))
        self.db.commit()
    def latest(self, thread_id):
        row = self.db.execute("SELECT step, state FROM checkpoints WHERE thread_id = ? "
                              "ORDER BY step DESC LIMIT 1", (thread_id,)).fetchone()
        return (row[0], json.loads(row[1])) if row else (0, None)
    def history(self, thread_id):
        return [s for (s,) in self.db.execute(
            "SELECT step FROM checkpoints WHERE thread_id = ? ORDER BY step", (thread_id,))]

FACTS = {"orders_daily": "last loaded 2026-11-24 05:10 UTC; 3 upstream tasks"}

def model_reply(state):
    """One Haiku 5.5 call. The typed `focus` field goes into the system prompt, so the thread's state decides what 'it' means."""
    system = ("You are a data platform assistant. Answer in one sentence, only from these facts: "
              f"{json.dumps(FACTS)}. Table in focus for this chat: {state['focus'] or 'none'}. "
              "If no table is in focus and the user did not name one, ask which table they mean.")
    history = [ModelRequest(parts=[UserPromptPart(content=m["content"])]) if m["role"] == "user"
               else ModelResponse(parts=[TextPart(content=m["content"])]) for m in state["messages"][:-1]]
    agent = Agent("anthropic:claude-haiku-5-5", instructions=system, model_settings={"max_tokens": 200})
    result = agent.run_sync(state["messages"][-1]["content"], message_history=history)   # saved turns go in as history
    return result.output.strip()

def chat_turn(cp, thread_id, user_text):
    step, state = cp.latest(thread_id)
    state = state or {"messages": [], "focus": None}           # new thread: empty state
    state["messages"].append({"role": "user", "content": user_text})
    if "orders_daily" in user_text:
        state["focus"] = "orders_daily"                         # a typed field, not just chat text
    state["messages"].append({"role": "assistant", "content": model_reply(state)})
    cp.put(thread_id, step + 1, state)
    return state["messages"][-1]["content"]

cp = Checkpointer()
print(chat_turn(cp, "t-1", "When did orders_daily last load?"))
# orders_daily last loaded 2026-11-24 05:10 UTC.
print(chat_turn(cp, "t-1", "How many upstream tasks does it have?"))
# orders_daily has 3 upstream tasks.
print(chat_turn(cp, "t-2", "How many upstream tasks does it have?"))
# Which table do you mean?
print(cp.history("t-1"), cp.latest("t-1")[1]["focus"])
# [1, 2] orders_daily
```
@@ Microsoft Agent Framework
`agent.run` takes a list of `Message` objects, one per saved turn.

```python
import json, sqlite3
import asyncio
from agent_framework import Agent, Message
from agent_framework.anthropic import AnthropicClient

class Checkpointer:
    """Saves the full state of a thread after every step, keyed by (thread_id, step)."""
    def __init__(self, path=":memory:"):
        self.db = sqlite3.connect(path)
        self.db.execute("CREATE TABLE IF NOT EXISTS checkpoints ("
                        "thread_id TEXT, step INTEGER, state TEXT, PRIMARY KEY (thread_id, step))")
    def put(self, thread_id, step, state):
        self.db.execute("INSERT INTO checkpoints VALUES (?, ?, ?)", (thread_id, step, json.dumps(state)))
        self.db.commit()
    def latest(self, thread_id):
        row = self.db.execute("SELECT step, state FROM checkpoints WHERE thread_id = ? "
                              "ORDER BY step DESC LIMIT 1", (thread_id,)).fetchone()
        return (row[0], json.loads(row[1])) if row else (0, None)
    def history(self, thread_id):
        return [s for (s,) in self.db.execute(
            "SELECT step FROM checkpoints WHERE thread_id = ? ORDER BY step", (thread_id,))]

FACTS = {"orders_daily": "last loaded 2026-11-24 05:10 UTC; 3 upstream tasks"}

def model_reply(state):
    """One Haiku 5.5 call. The typed `focus` field goes into the system prompt, so the thread's state decides what 'it' means."""
    system = ("You are a data platform assistant. Answer in one sentence, only from these facts: "
              f"{json.dumps(FACTS)}. Table in focus for this chat: {state['focus'] or 'none'}. "
              "If no table is in focus and the user did not name one, ask which table they mean.")
    agent = Agent(client=AnthropicClient(model="claude-haiku-5-5"), name="assistant", instructions=system,
                  default_options={"max_tokens": 200})
    turns = [Message(m["role"], [m["content"]]) for m in state["messages"]]
    return asyncio.run(agent.run(turns)).text.strip()

def chat_turn(cp, thread_id, user_text):
    step, state = cp.latest(thread_id)
    state = state or {"messages": [], "focus": None}           # new thread: empty state
    state["messages"].append({"role": "user", "content": user_text})
    if "orders_daily" in user_text:
        state["focus"] = "orders_daily"                         # a typed field, not just chat text
    state["messages"].append({"role": "assistant", "content": model_reply(state)})
    cp.put(thread_id, step + 1, state)
    return state["messages"][-1]["content"]

cp = Checkpointer()
print(chat_turn(cp, "t-1", "When did orders_daily last load?"))
# orders_daily last loaded 2026-11-24 05:10 UTC.
print(chat_turn(cp, "t-1", "How many upstream tasks does it have?"))
# orders_daily has 3 upstream tasks.
print(chat_turn(cp, "t-2", "How many upstream tasks does it have?"))
# Which table do you mean?
print(cp.history("t-1"), cp.latest("t-1")[1]["focus"])
# [1, 2] orders_daily
```
:::

> **Tip:** How the framework tabs were checked. All eight tabs printed the same four lines, and the second thread asked which table was meant in every one. Every tab was run against the scripted local Messages API server from [Same task, every framework](#rosetta) (no key, no paid call), so request building and response parsing are real while the replies are scripted. Checked against the official documentation on 2026-12-29 (the calls reuse the pages already checked for [Same task, every framework](#rosetta)). Python 3.12.13 with `anthropic` 2.25.0, `claude-agent-sdk` 0.2.205, `langchain` 1.7.1, `langchain-anthropic` 1.9.3, `langgraph` 1.3.6, `google-adk` 2.17.1, `litellm` 1.115.1, `openai-agents` 0.30.0, `pydantic-ai` 2.85.0 and `agent-framework-core` 1.29.0 (with `agent-framework-anthropic` 1.0.0b261215 and `agent-framework-orchestrations` 1.4.2); CrewAI 1.15.56 ran in its own environment. Tabs run with the real API need `ANTHROPIC_API_KEY`.

Needs `ANTHROPIC_API_KEY`. The four printed lines are real output of this code on `anthropic` 2.14.0 against a scripted local HTTP transport that answered with the three replies shown (three `claude-haiku-5-5` requests, so no key or network was used); a live Haiku words its answers differently. What the example teaches does not depend on the wording: the saved `focus` field reaches the model through the system prompt, so thread `t-1` resolves "it" and the fresh thread `t-2` has to ask. For a free run, put a Gemini or Ollama model from `make_model` in [Building agents with real models](#realmodels) behind `model_reply`.

Every checkpoint is kept, not overwritten. That gives you replay (load step 1 and re-run step 2 with a new prompt), audit (what did the agent know when it acted?) and recovery after a crash mid-step.

**In LangGraph.** The graph's state is a `TypedDict`; each field can have a **reducer** that says how updates merge (`add_messages` appends messages and updates them by ID; `operator.add` concatenates lists; no reducer means last write wins). Compile with a **checkpointer** and pass a `thread_id` in the config; the graph saves a checkpoint at every step (checked with `langgraph` 1.2.24):

```python
import operator
from typing import Annotated, TypedDict
from langchain_core.messages import AIMessage, AnyMessage, HumanMessage
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import StateGraph, START, END
from langgraph.graph.message import add_messages

class ChatState(TypedDict):
    messages: Annotated[list[AnyMessage], add_messages]   # reducer: append, update by id
    focus: str | None                                     # no reducer: last write wins
    tables_seen: Annotated[list[str], operator.add]        # reducer: concatenate

def respond(state: ChatState) -> dict:
    text = state["messages"][-1].content
    focus = "orders_daily" if "orders_daily" in text else state.get("focus")
    reply = f"Looking at {focus}." if focus else "Which table do you mean?"
    return {"messages": [AIMessage(reply)], "focus": focus,
            "tables_seen": [focus] if focus and focus != state.get("focus") else []}

builder = StateGraph(ChatState)
builder.add_node("respond", respond)
builder.add_edge(START, "respond")
builder.add_edge("respond", END)
app = builder.compile(checkpointer=InMemorySaver())

t1 = {"configurable": {"thread_id": "t-1"}}
app.invoke({"messages": [HumanMessage("Check orders_daily")]}, t1)
out = app.invoke({"messages": [HumanMessage("Is it late?")]}, t1)
print(out["messages"][-1].content, len(out["messages"]), out["tables_seen"])
# Looking at orders_daily. 4 ['orders_daily']
other = app.invoke({"messages": [HumanMessage("Is it late?")]}, {"configurable": {"thread_id": "t-2"}})
print(other["messages"][-1].content)
# Which table do you mean?
snapshot = app.get_state(t1)
print(snapshot.values["focus"], snapshot.next, len(list(app.get_state_history(t1))))
# orders_daily () 6
```

The second call on thread `t-1` sends only the new message; the checkpointer supplies the rest, so the reply knows the focus table. Thread `t-2` starts empty. `get_state` returns the latest snapshot (`next` is empty because the graph finished), and `get_state_history` lists every checkpoint: three per invocation here (the input, the start, and after `respond`). `InMemorySaver` is for tests; production uses a durable checkpointer from a separate package with the same interface. The usual self-hosted choice is `PostgresSaver` from `langgraph-checkpoint-postgres`, backed by the PostgreSQL you already run: `with PostgresSaver.from_conn_string(DB_URI) as checkpointer:`, call `checkpointer.setup()` once to create its tables, then `builder.compile(checkpointer=checkpointer)`. Nothing else in the graph changes. `SqliteSaver` (`langgraph-checkpoint-sqlite`) suits a single process, and a Redis checkpointer (`langgraph-checkpoint-redis`) suits short-lived threads that need very fast reads. The next topic shows the PostgreSQL checkpointer and store wired together.

**In ADK.** A **session** is the thread: it holds the list of **events** (every message, tool call and result) and a **state** dictionary. State keys carry scope by prefix: no prefix is this session only, `user:` is shared by all sessions of the same user, `app:` by all users of the app, and `temp:` lasts only for the current invocation and is never saved. State changes are written as `state_delta` on events, which is how the runner persists them. Session services: `InMemorySessionService` for tests and `DatabaseSessionService` for production, which stores sessions, events and state in any SQLAlchemy database, for example your own PostgreSQL with `DatabaseSessionService(db_url="postgresql+asyncpg://...")`. On Google Cloud, `VertexAiSessionService` stores them in Agent Platform Sessions on Gemini Enterprise Agent Platform (formerly Vertex AI) instead. Checked with `google-adk` 2.15.0:

```python
import asyncio
from google.adk.events import Event, EventActions
from google.adk.sessions import InMemorySessionService
from google.genai import types

async def main():
    sessions = InMemorySessionService()
    s1 = await sessions.create_session(app_name="dq_agent", user_id="priya",
                                       state={"user:team": "payments", "draft_sql": ""})
    # what the runner does after each turn: append an event carrying a state delta
    await sessions.append_event(s1, Event(
        author="dq_agent", invocation_id="inv-1",
        content=types.Content(role="model", parts=[types.Part(text="Noted.")]),
        actions=EventActions(state_delta={"user:billing_project": "eu-billing",
                                          "temp:scratch": "x", "draft_sql": "SELECT 1"})))
    s1 = await sessions.get_session(app_name="dq_agent", user_id="priya", session_id=s1.id)
    print(s1.state)
    s2 = await sessions.create_session(app_name="dq_agent", user_id="priya")
    print(s2.state)

asyncio.run(main())
# {'draft_sql': 'SELECT 1', 'user:team': 'payments', 'user:billing_project': 'eu-billing'}
# {'user:team': 'payments', 'user:billing_project': 'eu-billing'}
```

The `temp:` key was dropped, the session key `draft_sql` stayed in session 1, and the `user:` keys appear in a brand new session for the same user. In an agent, tools change state through `tool_context.state["user:billing_project"] = ...` and instructions can read it with `{user:billing_project}` templating; the runner turns both into event deltas.

> **Pitfall:** Mutating `session.state` directly on a session object you fetched outside a tool or callback. The change is not recorded as an event, so it is not persisted and other workers never see it. Change state through the context objects or an appended event.

::: deeper
**Short-term versus long-term.** The boundary is the thread. Short-term memory is scoped to one thread and usually deleted or archived when it ends. Long-term memory is scoped to a user, team or app and outlives threads (next group). ADK's `user:` and `app:` state prefixes and LangGraph's store blur the line slightly: they are cross-thread key-value state, a simple form of long-term memory.

**Checkpoint storage.** Each checkpoint stores the full state, so long threads with large messages create a lot of data. Durable checkpointers store channel values once and reference them, and you should set retention (delete threads older than N days, keep only the last K checkpoints of finished threads). Treat checkpoint tables like any other operational table: indexes on thread ID, partitioning or TTL, and backups.

**Time travel and forking.** Because every checkpoint is kept, you can resume from an earlier one (LangGraph: pass a `checkpoint_id` in the config, or `update_state` to edit state and continue). This is how you debug ("what if the agent had chosen the other table?") and how human-in-the-loop edits work ([Agent design patterns](#patterns)).

**Concurrency.** Two requests on the same thread at once can both load step 5 and both write step 6. Serialise work per thread (a queue keyed by thread, or a lock), or use the checkpointer's own versioning to detect the conflict. The same issue appears with Kafka consumers sharing a partition.

**Durable execution.** Checkpointing after each step is what makes long agent runs restartable. Some teams go further and run the agent loop on a durable execution engine (Temporal, for example), which records every activity result and replays the loop deterministically after a crash. Either way, make tool calls idempotent: after a restart, the step that crashed may run again.

> **Interview:** "How do you persist conversation state for an agent that runs on many servers?" Each conversation is a thread with an ID. After every step the full state (messages plus typed fields) is written as a checkpoint to a durable store keyed by thread ID; any worker loads the latest checkpoint to continue. In LangGraph that is a checkpointer such as the Postgres one with `thread_id` in the config; in ADK it is `DatabaseSessionService` on the same PostgreSQL. I would add retention on old threads, serialise concurrent requests per thread, and make tools idempotent so a replayed step is safe.

> **Interview:** "What is a reducer in LangGraph state?" A function that says how a node's update to a field merges with the current value. `add_messages` appends new messages and replaces ones with the same ID; `operator.add` concatenates lists; without a reducer the update overwrites. Reducers matter when parallel nodes write the same field.
:::

::: check
?? What is the difference between a thread and a checkpoint?
A thread is the identity of one conversation or run; a checkpoint is a saved snapshot of that thread's state after one step. A thread has many checkpoints.

?? In ADK, what happens to a state key named `temp:rows` at the end of the invocation, and to `user:team`?
`temp:rows` is discarded and never persisted; `user:team` is saved and visible in every session of the same user in that app.

?? Why keep typed fields in the state instead of relying on the message history?
Code can read them for routing and checks, they cannot be lost when history is trimmed or summarised, and you choose whether the model sees them.
:::

::: resources
- Docs: [LangGraph persistence](https://docs.langchain.com/oss/python/langgraph/persistence) · threads, checkpoints, state history and time travel
- Docs: [Short-term memory in LangChain](https://docs.langchain.com/oss/python/langchain/short-term-memory) · checkpointers with `create_agent`, trimming and summarising
- Docs: [ADK sessions](https://adk.dev/sessions/) · sessions, events and session services
- Docs: [ADK state](https://adk.dev/sessions/state/) · `user:`, `app:` and `temp:` prefixes and how state is saved
- Repo: [langgraph-checkpoint-postgres](https://github.com/langchain-ai/langgraph/tree/main/libs/checkpoint-postgres) · the PostgreSQL checkpointer and store, setup and connection options
:::

## Memory

Short-term memory ends with the thread. Long-term memory is what lets an agent know, in a new conversation next month, that this user always queries the EU billing project, that `orders_daily` was late three times this quarter for the same reason, and that answers to this team should show the SQL first. It is a store outside the model, written during or after conversations and read back when relevant.

The first topic is the design: the three kinds of long-term memory, how memories are written, recalled, updated and forgotten, built from scratch. The second is the products and frameworks you will actually use: the Claude memory tool, LangGraph's store on PostgreSQL with pgvector, ADK memory services, and Mem0 self-hosted with a local model.

### Long-term memory: semantic, episodic and procedural

::: plain
A good colleague remembers three kinds of things about working with you. Facts: you are on the payments team and prefer SQL to charts. Events: last month's incident, when the provider's file arrived late. Habits: how you like a handover note written. Agents need the same three, written down somewhere they can look them up, kept up to date when facts change, and cleared out when they no longer matter.
:::

**What it is.** Long-term memory is information an agent keeps across threads, scoped to a user, a team or the whole application, and brought back into the context when it is relevant. It is not in the model's weights; it is data in a store your application owns, which means you can inspect it, correct it, secure it and delete it.

**The three kinds.** The labels come from cognitive science and were adopted for agents by the CoALA paper (Cognitive Architectures for Language Agents, Sumers et al., 2023):

| Kind | Holds | Example | Typical storage | How it is used |
|---|---|---|---|---|
| Semantic | Facts about the user, the domain, the world | "Priya's billing project is eu-billing" | Key-value profile, or documents with embeddings | Recalled by key or similarity, added to context |
| Episodic | Past events and experiences | "orders_daily was late on 3 Nov because the PSP file came after 06:00" | Timestamped records with embeddings | Recalled by similarity to the current situation, as examples |
| Procedural | How to do things: rules, preferences about behaviour, learned instructions | "Show the SQL first, then two lines of explanation" | Text in the system prompt, or a rules file | Always loaded, or loaded per task type |

Semantic memory answers "what is true?", episodic memory "what happened last time?", and procedural memory "how should I act?". Procedural memory is often just the prompt: an agent that rewrites its own instructions from feedback (as in the Reflexion work in [Agent design patterns](#patterns)) is updating procedural memory.

[[fig:memory_types]]

**The lifecycle.** Every memory system, from a JSON file to a managed service, does the same four things:

1. **Write.** Decide what is worth remembering. Either the agent calls a memory tool during the conversation ("hot path"), or a background job extracts memories from finished conversations ("background"). Extraction is a model call that turns a transcript into a few short, self-contained statements.
2. **Consolidate.** Compare each candidate with existing memories: add it if new, update the old memory if it changed, ignore it if it duplicates, delete the old one if it is now wrong. Without this, the store fills with contradictions.
3. **Recall.** Before (or during) a step, retrieve the few memories relevant to the current situation and add them to the context. Scoring usually combines relevance, recency and importance.
4. **Forget.** Expire memories that are stale or unused, honour deletion requests, and cap the store's size.

**From scratch.** The store below keeps memories per user, keyed by kind and key. A semantic fact with an existing key is updated (the old value is kept for audit). Recall scores each memory by relevance (word overlap), recency (exponential decay since last use) and importance, the three signals used in the Generative Agents paper (Park et al., 2023). Forgetting drops episodic memories that have not been used for 180 days.

The memory store, the scoring and the forgetting are plain Python in all eight tabs. Only `extract`, the structured-output model call, changes, and the other seven tabs describe the shape with a `Memories` Pydantic class where the original used a JSON schema.

::: tabs
@@ Claude SDK
The original code: `output_config` with a JSON schema, and `json.loads` on the reply.

```python
import json, math, re
import anthropic

def words(text):
    return set(re.findall(r"[a-z0-9_]+", text.lower())) - {"the", "a", "for", "of", "to", "is", "on", "in"}

class MemoryStore:
    def __init__(self):
        self.items = {}                      # (user, kind, key) -> memory
    def write(self, user, mem, now):
        k = (user, mem["kind"], mem["key"])
        old = self.items.get(k)
        if old and mem["kind"] == "semantic" and old["text"] != mem["text"]:
            mem["replaces"] = old["text"]    # a fact changed: keep the newest, record the old one
        self.items[k] = {**mem, "created": now, "last_used": now}
    def recall(self, user, query, now, k=3, half_life_days=30):
        q = words(query)
        scored = []
        for (u, kind, key), m in self.items.items():
            if u != user:
                continue                     # memories are scoped per user
            relevance = len(q & words(m["text"])) / (len(q | words(m["text"])) or 1)
            age = now - m["last_used"]
            recency = 0.5 ** (age / half_life_days)            # exponential decay
            score = 3.0 * relevance + 0.3 * recency + 0.2 * m["importance"]
            scored.append((round(score, 2), kind, m["text"]))
        top = sorted(scored, reverse=True)[:k]
        for _, kind, text in top:                               # recalling refreshes a memory
            for m in self.items.values():
                if m["text"] == text:
                    m["last_used"] = now
        return top
    def forget(self, now, max_idle_days=180):
        stale = [k for k, m in self.items.items()
                 if k[1] == "episodic" and now - m["last_used"] > max_idle_days]
        for k in stale:
            del self.items[k]
        return len(stale)

MEMORIES = {"format": {"type": "json_schema", "schema": {
    "type": "object", "additionalProperties": False,
    "properties": {"memories": {"type": "array", "items": {
        "type": "object", "additionalProperties": False,
        "properties": {"kind": {"type": "string", "enum": ["semantic", "episodic", "procedural"]},
                       "key": {"type": "string"}, "importance": {"type": "number"}, "text": {"type": "string"}},
        "required": ["kind", "key", "importance", "text"]}}},
    "required": ["memories"]}}}

def extract(client, conversation):
    """One Haiku 5.5 call that turns a finished conversation into candidate memories (structured output)."""
    resp = client.messages.create(
        model="claude-haiku-5-5", max_tokens=1000, output_config=MEMORIES,
        system="Extract at most three durable memories from this conversation. Each text is one complete "
               "sentence that makes sense alone. kind is semantic (a fact), episodic (an event with a date) or "
               "procedural (a rule for how to answer). key is a short stable snake_case name for the fact. "
               "importance is 0 to 1.",
        messages=[{"role": "user", "content": conversation}])
    return json.loads(resp.content[0].text)["memories"]

CONVERSATION = """Priya: why was orders_daily late on 2026-11-03?
Agent: the PSP file arrived after 06:00. I ran the check in the eu-billing project.
Priya: right, that is where I run all my orders queries. And please show the SQL first, then a two-line explanation."""

store = MemoryStore()
for mem in extract(anthropic.Anthropic(), CONVERSATION):
    store.write("priya", mem, now=0)                            # day 0
store.write("priya", {"kind": "semantic", "key": "billing_project", "importance": 0.8,
                      "text": "Priya runs orders queries in the us-billing project"}, now=40)

for score, kind, text in store.recall("priya", "why is orders_daily late again", now=41):
    print(score, kind, text)
# 0.64 episodic orders_daily was late on 2026-11-03 because the PSP file arrived after 06:00
# 0.45 semantic Priya runs orders queries in the us-billing project
# 0.3 procedural Show the SQL first, then a two-line explanation
print(store.items[("priya", "semantic", "billing_project")]["replaces"])
# Priya runs orders queries in the eu-billing project
print("forgotten:", store.forget(now=400))
# forgotten: 1
```
@@ Claude Agent SDK
`output_format` takes the JSON schema of the class, and the data comes back as `structured_output` on the result message.

```python
import asyncio, json, math, re
from typing import Literal
from claude_agent_sdk import ClaudeAgentOptions, ResultMessage, query
from pydantic import BaseModel

def words(text):
    return set(re.findall(r"[a-z0-9_]+", text.lower())) - {"the", "a", "for", "of", "to", "is", "on", "in"}

class MemoryStore:
    def __init__(self):
        self.items = {}                      # (user, kind, key) -> memory
    def write(self, user, mem, now):
        k = (user, mem["kind"], mem["key"])
        old = self.items.get(k)
        if old and mem["kind"] == "semantic" and old["text"] != mem["text"]:
            mem["replaces"] = old["text"]    # a fact changed: keep the newest, record the old one
        self.items[k] = {**mem, "created": now, "last_used": now}
    def recall(self, user, query, now, k=3, half_life_days=30):
        q = words(query)
        scored = []
        for (u, kind, key), m in self.items.items():
            if u != user:
                continue                     # memories are scoped per user
            relevance = len(q & words(m["text"])) / (len(q | words(m["text"])) or 1)
            age = now - m["last_used"]
            recency = 0.5 ** (age / half_life_days)            # exponential decay
            score = 3.0 * relevance + 0.3 * recency + 0.2 * m["importance"]
            scored.append((round(score, 2), kind, m["text"]))
        top = sorted(scored, reverse=True)[:k]
        for _, kind, text in top:                               # recalling refreshes a memory
            for m in self.items.values():
                if m["text"] == text:
                    m["last_used"] = now
        return top
    def forget(self, now, max_idle_days=180):
        stale = [k for k, m in self.items.items()
                 if k[1] == "episodic" and now - m["last_used"] > max_idle_days]
        for k in stale:
            del self.items[k]
        return len(stale)

class Memory(BaseModel):
    kind: Literal["semantic", "episodic", "procedural"]
    key: str
    importance: float
    text: str

class Memories(BaseModel):
    memories: list[Memory]

INSTRUCTIONS = ("Extract at most three durable memories from this conversation. Each text is one complete "
                "sentence that makes sense alone. kind is semantic (a fact), episodic (an event with a date) or "
                "procedural (a rule for how to answer). key is a short stable snake_case name for the fact. "
                "importance is 0 to 1.")

def extract(conversation):
    """One Haiku 5.5 call that turns a finished conversation into candidate memories (structured output)."""
    options = ClaudeAgentOptions(model="claude-haiku-5-5", tools=[], max_turns=5, system_prompt=INSTRUCTIONS,
                                 output_format={"type": "json_schema", "schema": Memories.model_json_schema()})
    async def ask():
        data = None
        async for message in query(prompt=conversation, options=options):
            if isinstance(message, ResultMessage):
                data = message.structured_output
        return Memories.model_validate(data)
    return [m.model_dump() for m in asyncio.run(ask()).memories]

CONVERSATION = """Priya: why was orders_daily late on 2026-11-03?
Agent: the PSP file arrived after 06:00. I ran the check in the eu-billing project.
Priya: right, that is where I run all my orders queries. And please show the SQL first, then a two-line explanation."""

store = MemoryStore()
for mem in extract(CONVERSATION):
    store.write("priya", mem, now=0)                            # day 0
store.write("priya", {"kind": "semantic", "key": "billing_project", "importance": 0.8,
                      "text": "Priya runs orders queries in the us-billing project"}, now=40)

for score, kind, text in store.recall("priya", "why is orders_daily late again", now=41):
    print(score, kind, text)
# 0.64 episodic orders_daily was late on 2026-11-03 because the PSP file arrived after 06:00
# 0.45 semantic Priya runs orders queries in the us-billing project
# 0.3 procedural Show the SQL first, then a two-line explanation
print(store.items[("priya", "semantic", "billing_project")]["replaces"])
# Priya runs orders queries in the eu-billing project
print("forgotten:", store.forget(now=400))
# forgotten: 1
```
@@ LangGraph
`response_format=Memories` on `create_agent`. For this Haiku 5.5 request LangChain sent a forced tool call (`tool_choice` `any`), which Haiku accepts and Sonnet and Opus models reject.

```python
import json, math, re
from typing import Literal
from langchain.agents import create_agent
from langchain_anthropic import ChatAnthropic
from pydantic import BaseModel

def words(text):
    return set(re.findall(r"[a-z0-9_]+", text.lower())) - {"the", "a", "for", "of", "to", "is", "on", "in"}

class MemoryStore:
    def __init__(self):
        self.items = {}                      # (user, kind, key) -> memory
    def write(self, user, mem, now):
        k = (user, mem["kind"], mem["key"])
        old = self.items.get(k)
        if old and mem["kind"] == "semantic" and old["text"] != mem["text"]:
            mem["replaces"] = old["text"]    # a fact changed: keep the newest, record the old one
        self.items[k] = {**mem, "created": now, "last_used": now}
    def recall(self, user, query, now, k=3, half_life_days=30):
        q = words(query)
        scored = []
        for (u, kind, key), m in self.items.items():
            if u != user:
                continue                     # memories are scoped per user
            relevance = len(q & words(m["text"])) / (len(q | words(m["text"])) or 1)
            age = now - m["last_used"]
            recency = 0.5 ** (age / half_life_days)            # exponential decay
            score = 3.0 * relevance + 0.3 * recency + 0.2 * m["importance"]
            scored.append((round(score, 2), kind, m["text"]))
        top = sorted(scored, reverse=True)[:k]
        for _, kind, text in top:                               # recalling refreshes a memory
            for m in self.items.values():
                if m["text"] == text:
                    m["last_used"] = now
        return top
    def forget(self, now, max_idle_days=180):
        stale = [k for k, m in self.items.items()
                 if k[1] == "episodic" and now - m["last_used"] > max_idle_days]
        for k in stale:
            del self.items[k]
        return len(stale)

class Memory(BaseModel):
    kind: Literal["semantic", "episodic", "procedural"]
    key: str
    importance: float
    text: str

class Memories(BaseModel):
    memories: list[Memory]

INSTRUCTIONS = ("Extract at most three durable memories from this conversation. Each text is one complete "
                "sentence that makes sense alone. kind is semantic (a fact), episodic (an event with a date) or "
                "procedural (a rule for how to answer). key is a short stable snake_case name for the fact. "
                "importance is 0 to 1.")

extractor = create_agent(model=ChatAnthropic(model="claude-haiku-5-5", max_tokens=1000), tools=[],
                         system_prompt=INSTRUCTIONS, response_format=Memories)

def extract(conversation):
    """One Haiku 5.5 call that turns a finished conversation into candidate memories (structured output)."""
    result = extractor.invoke({"messages": [{"role": "user", "content": conversation}]})
    return [m.model_dump() for m in result["structured_response"].memories]

CONVERSATION = """Priya: why was orders_daily late on 2026-11-03?
Agent: the PSP file arrived after 06:00. I ran the check in the eu-billing project.
Priya: right, that is where I run all my orders queries. And please show the SQL first, then a two-line explanation."""

store = MemoryStore()
for mem in extract(CONVERSATION):
    store.write("priya", mem, now=0)                            # day 0
store.write("priya", {"kind": "semantic", "key": "billing_project", "importance": 0.8,
                      "text": "Priya runs orders queries in the us-billing project"}, now=40)

for score, kind, text in store.recall("priya", "why is orders_daily late again", now=41):
    print(score, kind, text)
# 0.64 episodic orders_daily was late on 2026-11-03 because the PSP file arrived after 06:00
# 0.45 semantic Priya runs orders queries in the us-billing project
# 0.3 procedural Show the SQL first, then a two-line explanation
print(store.items[("priya", "semantic", "billing_project")]["replaces"])
# Priya runs orders queries in the eu-billing project
print("forgotten:", store.forget(now=400))
# forgotten: 1
```
@@ Google ADK
`output_schema=Memories` makes the final reply a JSON string, which `model_validate_json` reads.

```python
import asyncio, json, math, re
from typing import Literal
from google.adk.agents import Agent
from google.adk.models.lite_llm import LiteLlm
from google.adk.runners import InMemoryRunner
from google.genai import types
from pydantic import BaseModel

def words(text):
    return set(re.findall(r"[a-z0-9_]+", text.lower())) - {"the", "a", "for", "of", "to", "is", "on", "in"}

class MemoryStore:
    def __init__(self):
        self.items = {}                      # (user, kind, key) -> memory
    def write(self, user, mem, now):
        k = (user, mem["kind"], mem["key"])
        old = self.items.get(k)
        if old and mem["kind"] == "semantic" and old["text"] != mem["text"]:
            mem["replaces"] = old["text"]    # a fact changed: keep the newest, record the old one
        self.items[k] = {**mem, "created": now, "last_used": now}
    def recall(self, user, query, now, k=3, half_life_days=30):
        q = words(query)
        scored = []
        for (u, kind, key), m in self.items.items():
            if u != user:
                continue                     # memories are scoped per user
            relevance = len(q & words(m["text"])) / (len(q | words(m["text"])) or 1)
            age = now - m["last_used"]
            recency = 0.5 ** (age / half_life_days)            # exponential decay
            score = 3.0 * relevance + 0.3 * recency + 0.2 * m["importance"]
            scored.append((round(score, 2), kind, m["text"]))
        top = sorted(scored, reverse=True)[:k]
        for _, kind, text in top:                               # recalling refreshes a memory
            for m in self.items.values():
                if m["text"] == text:
                    m["last_used"] = now
        return top
    def forget(self, now, max_idle_days=180):
        stale = [k for k, m in self.items.items()
                 if k[1] == "episodic" and now - m["last_used"] > max_idle_days]
        for k in stale:
            del self.items[k]
        return len(stale)

class Memory(BaseModel):
    kind: Literal["semantic", "episodic", "procedural"]
    key: str
    importance: float
    text: str

class Memories(BaseModel):
    memories: list[Memory]

INSTRUCTIONS = ("Extract at most three durable memories from this conversation. Each text is one complete "
                "sentence that makes sense alone. kind is semantic (a fact), episodic (an event with a date) or "
                "procedural (a rule for how to answer). key is a short stable snake_case name for the fact. "
                "importance is 0 to 1.")

extractor = Agent(name="extractor", model=LiteLlm(model="anthropic/claude-haiku-5-5", max_tokens=1000),
                  instruction=INSTRUCTIONS, output_schema=Memories)     # the final reply is JSON for this schema
runner = InMemoryRunner(agent=extractor, app_name="memory")

def extract(conversation):
    """One Haiku 5.5 call that turns a finished conversation into candidate memories (structured output)."""
    async def ask():
        session = await runner.session_service.create_session(app_name="memory", user_id="de")
        message = types.Content(role="user", parts=[types.Part(text=conversation)])
        answer = ""
        async for event in runner.run_async(user_id="de", session_id=session.id, new_message=message):
            if event.is_final_response():
                answer = event.content.parts[0].text
        return Memories.model_validate_json(answer)
    return [m.model_dump() for m in asyncio.run(ask()).memories]

CONVERSATION = """Priya: why was orders_daily late on 2026-11-03?
Agent: the PSP file arrived after 06:00. I ran the check in the eu-billing project.
Priya: right, that is where I run all my orders queries. And please show the SQL first, then a two-line explanation."""

store = MemoryStore()
for mem in extract(CONVERSATION):
    store.write("priya", mem, now=0)                            # day 0
store.write("priya", {"kind": "semantic", "key": "billing_project", "importance": 0.8,
                      "text": "Priya runs orders queries in the us-billing project"}, now=40)

for score, kind, text in store.recall("priya", "why is orders_daily late again", now=41):
    print(score, kind, text)
# 0.64 episodic orders_daily was late on 2026-11-03 because the PSP file arrived after 06:00
# 0.45 semantic Priya runs orders queries in the us-billing project
# 0.3 procedural Show the SQL first, then a two-line explanation
print(store.items[("priya", "semantic", "billing_project")]["replaces"])
# Priya runs orders queries in the eu-billing project
print("forgotten:", store.forget(now=400))
# forgotten: 1
```
@@ OpenAI Agents SDK
`output_type=Memories` makes the final output a `Memories` object.

```python
import json, math, re
from typing import Literal
from agents import Agent, ModelSettings, Runner, set_tracing_disabled
from agents.extensions.models.litellm_model import LitellmModel
from pydantic import BaseModel

def words(text):
    return set(re.findall(r"[a-z0-9_]+", text.lower())) - {"the", "a", "for", "of", "to", "is", "on", "in"}

class MemoryStore:
    def __init__(self):
        self.items = {}                      # (user, kind, key) -> memory
    def write(self, user, mem, now):
        k = (user, mem["kind"], mem["key"])
        old = self.items.get(k)
        if old and mem["kind"] == "semantic" and old["text"] != mem["text"]:
            mem["replaces"] = old["text"]    # a fact changed: keep the newest, record the old one
        self.items[k] = {**mem, "created": now, "last_used": now}
    def recall(self, user, query, now, k=3, half_life_days=30):
        q = words(query)
        scored = []
        for (u, kind, key), m in self.items.items():
            if u != user:
                continue                     # memories are scoped per user
            relevance = len(q & words(m["text"])) / (len(q | words(m["text"])) or 1)
            age = now - m["last_used"]
            recency = 0.5 ** (age / half_life_days)            # exponential decay
            score = 3.0 * relevance + 0.3 * recency + 0.2 * m["importance"]
            scored.append((round(score, 2), kind, m["text"]))
        top = sorted(scored, reverse=True)[:k]
        for _, kind, text in top:                               # recalling refreshes a memory
            for m in self.items.values():
                if m["text"] == text:
                    m["last_used"] = now
        return top
    def forget(self, now, max_idle_days=180):
        stale = [k for k, m in self.items.items()
                 if k[1] == "episodic" and now - m["last_used"] > max_idle_days]
        for k in stale:
            del self.items[k]
        return len(stale)

class Memory(BaseModel):
    kind: Literal["semantic", "episodic", "procedural"]
    key: str
    importance: float
    text: str

class Memories(BaseModel):
    memories: list[Memory]

INSTRUCTIONS = ("Extract at most three durable memories from this conversation. Each text is one complete "
                "sentence that makes sense alone. kind is semantic (a fact), episodic (an event with a date) or "
                "procedural (a rule for how to answer). key is a short stable snake_case name for the fact. "
                "importance is 0 to 1.")

set_tracing_disabled(True)
extractor = Agent(name="Extractor", instructions=INSTRUCTIONS, output_type=Memories,
                  model=LitellmModel(model="anthropic/claude-haiku-5-5"), model_settings=ModelSettings(max_tokens=1000))

def extract(conversation):
    """One Haiku 5.5 call that turns a finished conversation into candidate memories (structured output)."""
    result = Runner.run_sync(extractor, conversation)
    return [m.model_dump() for m in result.final_output.memories]

CONVERSATION = """Priya: why was orders_daily late on 2026-11-03?
Agent: the PSP file arrived after 06:00. I ran the check in the eu-billing project.
Priya: right, that is where I run all my orders queries. And please show the SQL first, then a two-line explanation."""

store = MemoryStore()
for mem in extract(CONVERSATION):
    store.write("priya", mem, now=0)                            # day 0
store.write("priya", {"kind": "semantic", "key": "billing_project", "importance": 0.8,
                      "text": "Priya runs orders queries in the us-billing project"}, now=40)

for score, kind, text in store.recall("priya", "why is orders_daily late again", now=41):
    print(score, kind, text)
# 0.64 episodic orders_daily was late on 2026-11-03 because the PSP file arrived after 06:00
# 0.45 semantic Priya runs orders queries in the us-billing project
# 0.3 procedural Show the SQL first, then a two-line explanation
print(store.items[("priya", "semantic", "billing_project")]["replaces"])
# Priya runs orders queries in the eu-billing project
print("forgotten:", store.forget(now=400))
# forgotten: 1
```
@@ CrewAI
`output_pydantic=Memories` on the task, with the object on `result.pydantic`, which is `None` when conversion fails. This request also sent a forced tool call, which Haiku 5.5 accepts and Sonnet and Opus reject.

```python
import json, math, re
from typing import Literal
from crewai import Agent, Crew, LLM, Task
from pydantic import BaseModel

def words(text):
    return set(re.findall(r"[a-z0-9_]+", text.lower())) - {"the", "a", "for", "of", "to", "is", "on", "in"}

class MemoryStore:
    def __init__(self):
        self.items = {}                      # (user, kind, key) -> memory
    def write(self, user, mem, now):
        k = (user, mem["kind"], mem["key"])
        old = self.items.get(k)
        if old and mem["kind"] == "semantic" and old["text"] != mem["text"]:
            mem["replaces"] = old["text"]    # a fact changed: keep the newest, record the old one
        self.items[k] = {**mem, "created": now, "last_used": now}
    def recall(self, user, query, now, k=3, half_life_days=30):
        q = words(query)
        scored = []
        for (u, kind, key), m in self.items.items():
            if u != user:
                continue                     # memories are scoped per user
            relevance = len(q & words(m["text"])) / (len(q | words(m["text"])) or 1)
            age = now - m["last_used"]
            recency = 0.5 ** (age / half_life_days)            # exponential decay
            score = 3.0 * relevance + 0.3 * recency + 0.2 * m["importance"]
            scored.append((round(score, 2), kind, m["text"]))
        top = sorted(scored, reverse=True)[:k]
        for _, kind, text in top:                               # recalling refreshes a memory
            for m in self.items.values():
                if m["text"] == text:
                    m["last_used"] = now
        return top
    def forget(self, now, max_idle_days=180):
        stale = [k for k, m in self.items.items()
                 if k[1] == "episodic" and now - m["last_used"] > max_idle_days]
        for k in stale:
            del self.items[k]
        return len(stale)

class Memory(BaseModel):
    kind: Literal["semantic", "episodic", "procedural"]
    key: str
    importance: float
    text: str

class Memories(BaseModel):
    memories: list[Memory]

INSTRUCTIONS = ("Extract at most three durable memories from this conversation. Each text is one complete "
                "sentence that makes sense alone. kind is semantic (a fact), episodic (an event with a date) or "
                "procedural (a rule for how to answer). key is a short stable snake_case name for the fact. "
                "importance is 0 to 1.")

extractor = Agent(role="Memory extractor", goal="Turn a finished conversation into durable memories.",
                  backstory="You write short, self-contained memories.",
                  llm=LLM(model="anthropic/claude-haiku-5-5", max_tokens=1000))

def extract(conversation):
    """One Haiku 5.5 call that turns a finished conversation into candidate memories (structured output)."""
    task = Task(description=INSTRUCTIONS + "\n\nConversation:\n" + conversation, expected_output="The memories.",
                agent=extractor, output_pydantic=Memories)
    result = Crew(agents=[extractor], tasks=[task]).kickoff()
    return [m.model_dump() for m in result.pydantic.memories]     # result.pydantic is None if conversion failed

CONVERSATION = """Priya: why was orders_daily late on 2026-11-03?
Agent: the PSP file arrived after 06:00. I ran the check in the eu-billing project.
Priya: right, that is where I run all my orders queries. And please show the SQL first, then a two-line explanation."""

store = MemoryStore()
for mem in extract(CONVERSATION):
    store.write("priya", mem, now=0)                            # day 0
store.write("priya", {"kind": "semantic", "key": "billing_project", "importance": 0.8,
                      "text": "Priya runs orders queries in the us-billing project"}, now=40)

for score, kind, text in store.recall("priya", "why is orders_daily late again", now=41):
    print(score, kind, text)
# 0.64 episodic orders_daily was late on 2026-11-03 because the PSP file arrived after 06:00
# 0.45 semantic Priya runs orders queries in the us-billing project
# 0.3 procedural Show the SQL first, then a two-line explanation
print(store.items[("priya", "semantic", "billing_project")]["replaces"])
# Priya runs orders queries in the eu-billing project
print("forgotten:", store.forget(now=400))
# forgotten: 1
```
@@ PydanticAI
`output_type=Memories` validates the reply and returns the object.

```python
import json, math, re
from typing import Literal
from pydantic import BaseModel
from pydantic_ai import Agent

def words(text):
    return set(re.findall(r"[a-z0-9_]+", text.lower())) - {"the", "a", "for", "of", "to", "is", "on", "in"}

class MemoryStore:
    def __init__(self):
        self.items = {}                      # (user, kind, key) -> memory
    def write(self, user, mem, now):
        k = (user, mem["kind"], mem["key"])
        old = self.items.get(k)
        if old and mem["kind"] == "semantic" and old["text"] != mem["text"]:
            mem["replaces"] = old["text"]    # a fact changed: keep the newest, record the old one
        self.items[k] = {**mem, "created": now, "last_used": now}
    def recall(self, user, query, now, k=3, half_life_days=30):
        q = words(query)
        scored = []
        for (u, kind, key), m in self.items.items():
            if u != user:
                continue                     # memories are scoped per user
            relevance = len(q & words(m["text"])) / (len(q | words(m["text"])) or 1)
            age = now - m["last_used"]
            recency = 0.5 ** (age / half_life_days)            # exponential decay
            score = 3.0 * relevance + 0.3 * recency + 0.2 * m["importance"]
            scored.append((round(score, 2), kind, m["text"]))
        top = sorted(scored, reverse=True)[:k]
        for _, kind, text in top:                               # recalling refreshes a memory
            for m in self.items.values():
                if m["text"] == text:
                    m["last_used"] = now
        return top
    def forget(self, now, max_idle_days=180):
        stale = [k for k, m in self.items.items()
                 if k[1] == "episodic" and now - m["last_used"] > max_idle_days]
        for k in stale:
            del self.items[k]
        return len(stale)

class Memory(BaseModel):
    kind: Literal["semantic", "episodic", "procedural"]
    key: str
    importance: float
    text: str

class Memories(BaseModel):
    memories: list[Memory]

INSTRUCTIONS = ("Extract at most three durable memories from this conversation. Each text is one complete "
                "sentence that makes sense alone. kind is semantic (a fact), episodic (an event with a date) or "
                "procedural (a rule for how to answer). key is a short stable snake_case name for the fact. "
                "importance is 0 to 1.")

extractor = Agent("anthropic:claude-haiku-5-5", output_type=Memories, instructions=INSTRUCTIONS,
                  model_settings={"max_tokens": 1000})

def extract(conversation):
    """One Haiku 5.5 call that turns a finished conversation into candidate memories (structured output)."""
    return [m.model_dump() for m in extractor.run_sync(conversation).output.memories]

CONVERSATION = """Priya: why was orders_daily late on 2026-11-03?
Agent: the PSP file arrived after 06:00. I ran the check in the eu-billing project.
Priya: right, that is where I run all my orders queries. And please show the SQL first, then a two-line explanation."""

store = MemoryStore()
for mem in extract(CONVERSATION):
    store.write("priya", mem, now=0)                            # day 0
store.write("priya", {"kind": "semantic", "key": "billing_project", "importance": 0.8,
                      "text": "Priya runs orders queries in the us-billing project"}, now=40)

for score, kind, text in store.recall("priya", "why is orders_daily late again", now=41):
    print(score, kind, text)
# 0.64 episodic orders_daily was late on 2026-11-03 because the PSP file arrived after 06:00
# 0.45 semantic Priya runs orders queries in the us-billing project
# 0.3 procedural Show the SQL first, then a two-line explanation
print(store.items[("priya", "semantic", "billing_project")]["replaces"])
# Priya runs orders queries in the eu-billing project
print("forgotten:", store.forget(now=400))
# forgotten: 1
```
@@ Microsoft Agent Framework
`options={"response_format": Memories}` on `run`, with the parsed object on `result.value`.

```python
import asyncio, json, math, re
from typing import Literal
from agent_framework import Agent
from agent_framework.anthropic import AnthropicClient
from pydantic import BaseModel

def words(text):
    return set(re.findall(r"[a-z0-9_]+", text.lower())) - {"the", "a", "for", "of", "to", "is", "on", "in"}

class MemoryStore:
    def __init__(self):
        self.items = {}                      # (user, kind, key) -> memory
    def write(self, user, mem, now):
        k = (user, mem["kind"], mem["key"])
        old = self.items.get(k)
        if old and mem["kind"] == "semantic" and old["text"] != mem["text"]:
            mem["replaces"] = old["text"]    # a fact changed: keep the newest, record the old one
        self.items[k] = {**mem, "created": now, "last_used": now}
    def recall(self, user, query, now, k=3, half_life_days=30):
        q = words(query)
        scored = []
        for (u, kind, key), m in self.items.items():
            if u != user:
                continue                     # memories are scoped per user
            relevance = len(q & words(m["text"])) / (len(q | words(m["text"])) or 1)
            age = now - m["last_used"]
            recency = 0.5 ** (age / half_life_days)            # exponential decay
            score = 3.0 * relevance + 0.3 * recency + 0.2 * m["importance"]
            scored.append((round(score, 2), kind, m["text"]))
        top = sorted(scored, reverse=True)[:k]
        for _, kind, text in top:                               # recalling refreshes a memory
            for m in self.items.values():
                if m["text"] == text:
                    m["last_used"] = now
        return top
    def forget(self, now, max_idle_days=180):
        stale = [k for k, m in self.items.items()
                 if k[1] == "episodic" and now - m["last_used"] > max_idle_days]
        for k in stale:
            del self.items[k]
        return len(stale)

class Memory(BaseModel):
    kind: Literal["semantic", "episodic", "procedural"]
    key: str
    importance: float
    text: str

class Memories(BaseModel):
    memories: list[Memory]

INSTRUCTIONS = ("Extract at most three durable memories from this conversation. Each text is one complete "
                "sentence that makes sense alone. kind is semantic (a fact), episodic (an event with a date) or "
                "procedural (a rule for how to answer). key is a short stable snake_case name for the fact. "
                "importance is 0 to 1.")

extractor = Agent(client=AnthropicClient(model="claude-haiku-5-5"), name="extractor", instructions=INSTRUCTIONS,
                  default_options={"max_tokens": 1000})

def extract(conversation):
    """One Haiku 5.5 call that turns a finished conversation into candidate memories (structured output)."""
    result = asyncio.run(extractor.run(conversation, options={"response_format": Memories}))
    return [m.model_dump() for m in result.value.memories]

CONVERSATION = """Priya: why was orders_daily late on 2026-11-03?
Agent: the PSP file arrived after 06:00. I ran the check in the eu-billing project.
Priya: right, that is where I run all my orders queries. And please show the SQL first, then a two-line explanation."""

store = MemoryStore()
for mem in extract(CONVERSATION):
    store.write("priya", mem, now=0)                            # day 0
store.write("priya", {"kind": "semantic", "key": "billing_project", "importance": 0.8,
                      "text": "Priya runs orders queries in the us-billing project"}, now=40)

for score, kind, text in store.recall("priya", "why is orders_daily late again", now=41):
    print(score, kind, text)
# 0.64 episodic orders_daily was late on 2026-11-03 because the PSP file arrived after 06:00
# 0.45 semantic Priya runs orders queries in the us-billing project
# 0.3 procedural Show the SQL first, then a two-line explanation
print(store.items[("priya", "semantic", "billing_project")]["replaces"])
# Priya runs orders queries in the eu-billing project
print("forgotten:", store.forget(now=400))
# forgotten: 1
```
:::

> **Tip:** How the framework tabs were checked. All eight tabs printed the same five lines, including the replaced fact and the one forgotten memory. LangGraph and CrewAI sent a forced tool call to Haiku 5.5; the other tabs sent a JSON schema or a different tool. Every tab was run against the scripted local Messages API server from [Same task, every framework](#rosetta) (no key, no paid call), so request building and response parsing are real while the replies are scripted. Checked against the official documentation on 2026-12-29 (the calls reuse the pages already checked for [Same task, every framework](#rosetta)). Python 3.12.13 with `anthropic` 2.25.0, `claude-agent-sdk` 0.2.205, `langchain` 1.7.1, `langchain-anthropic` 1.9.3, `langgraph` 1.3.6, `google-adk` 2.17.1, `litellm` 1.115.1, `openai-agents` 0.30.0, `pydantic-ai` 2.85.0 and `agent-framework-core` 1.29.0 (with `agent-framework-anthropic` 1.0.0b261215 and `agent-framework-orchestrations` 1.4.2); CrewAI 1.15.56 ran in its own environment. Tabs run with the real API need `ANTHROPIC_API_KEY`.

Needs `ANTHROPIC_API_KEY`. The printed lines are real output of this code on `anthropic` 2.14.0 against a scripted local HTTP transport that answered the one `claude-haiku-5-5` extraction request with the three memories the output shows (no key or network was used). A live Haiku writes its own wording and keys, so the scores will differ a little; the structured output (`output_config` with a JSON schema) guarantees the shape, and stable keys are what make the day-40 update work, so keep the key instruction in the prompt. For a free run, ask a Gemini or Ollama model from `make_model` in [Building agents with real models](#realmodels) for the same JSON.

What to notice:

- **Keys make updates possible.** Because the billing fact has a stable key, the day-40 correction replaces the day-0 value instead of adding a second, contradictory memory. Free-text memories without keys need a model call to decide whether a new statement updates an old one; that is what consolidation in Mem0 and similar services does.
- **The question about lateness pulls the episode first.** Relevance dominates; recency and importance break ties. Tune the weights on real queries, not by intuition.
- **Scope is enforced in code.** The `if u != user` line is the most important line in the class. Memory leaking between users is a privacy incident, not a quality bug.
- **Forgetting is a policy.** Here only episodes expire. Semantic facts are replaced rather than aged out; procedural rules are reviewed by people.

> **Pitfall:** Remembering everything. If every message becomes a memory, recall returns noise, the store grows without limit, and the agent starts quoting stale trivia. Extract a few durable, self-contained statements per conversation, and prefer updating over adding.

> **Tip:** Write memories as complete sentences that make sense alone ("Priya runs orders queries in the eu-billing project"), not fragments ("eu-billing"). They will be read months later, out of context, by a model that has never seen the original conversation.

::: deeper
**Hot path versus background writing.** Writing in the hot path (the agent calls `save_memory` mid-conversation) makes memories available immediately and lets the agent decide what matters, but it adds latency and tool-call clutter, and the agent may save too much or too little. Background extraction (after the session ends, or after N turns) keeps the conversation fast and can use a careful prompt and a cheaper model, but memories arrive late. Mem0 and managed services such as Agent Platform Memory Bank on Google Cloud run extraction asynchronously for this reason. Many systems do both: explicit "remember this" requests in the hot path, everything else in the background.

**Consolidation is the hard part.** Given an existing set and a new candidate, the system must choose add, update, delete or no-op. The Mem0 paper (Chhikara et al., 2025) describes exactly this: retrieve similar existing memories, then ask a model to choose one of those operations. Consolidation also resolves time: "Priya moved to the platform team" should end the old team fact, not sit beside it. Some systems keep validity intervals (valid from, valid to) so the agent can answer "what was true in March?".

**MemGPT and the operating-system analogy.** MemGPT (Packer et al., 2023) treats the context window as RAM and external stores as disk, and gives the model tools to page information in and out (core memory it edits in place, recall memory of past messages, archival memory searched by similarity). The idea survives in Letta (the project's successor) and in file-based memory tools: the model manages its own memory with explicit operations.

**Memory is an attack surface.** Anything written to memory is replayed into future prompts, so a prompt injection that gets saved (from a web page or a malicious ticket) persists across sessions. This is called memory poisoning. Validate and filter before writing, record the source of each memory, let users view and delete theirs, and never let content from untrusted tools write procedural memory without review.

**Privacy and deletion.** Memories about people are personal data. You need per-user scoping, encryption, retention limits, an export and a deletion path that also covers embeddings and backups. Design the store like any other table holding personal data, with lineage back to the conversation that produced each memory.

**Evaluating memory.** Benchmarks such as LoCoMo and LongMemEval test recall of facts across long, multi-session conversations, including updates and temporal questions. For your own system, build test cases: a fact stated in session 1, changed in session 3, asked in session 5. Check that the agent answers with the latest value and does not leak another user's memories.

> **Interview:** "Explain semantic, episodic and procedural memory for agents." Semantic memory is facts (user profile, domain knowledge), usually key-value or embedded documents recalled by key or similarity. Episodic memory is past events and experiences, timestamped and recalled by similarity to the current situation, often as few-shot examples. Procedural memory is how to act: rules and instructions, usually in the system prompt, updated from feedback. All three are stored outside the model and must be written, consolidated, recalled and forgotten.

> **Interview:** "How do you stop long-term memory from filling with contradictions?" Consolidate on write: retrieve similar existing memories and decide add, update, delete or no-op (with a model call when keys are not available); use stable keys for profile facts; keep validity timestamps; and run periodic cleanup that merges duplicates and expires unused episodes. Recall should prefer the newest value when two memories conflict.
:::

::: check
?? A user says "from now on, put the SQL first". Which kind of memory is that, and where would you store it?
Procedural memory (how to behave). Store it as a rule scoped to that user and load it into the system prompt or instructions of their future sessions.

?? Name three signals commonly combined to rank memories at recall time.
Relevance to the current query (similarity), recency (time since created or last used, with decay) and importance (a score assigned when the memory was written).

?? Why is writing a web page's content straight into memory risky?
A prompt injection in the page would be replayed into every future session that recalls it (memory poisoning). Filter and validate before writing and track each memory's source.
:::

::: resources
- Paper: [Cognitive Architectures for Language Agents (CoALA)](https://arxiv.org/abs/2309.02427) · the semantic, episodic and procedural framing for agents
- Paper: [Generative Agents](https://arxiv.org/abs/2304.03442) · memory streams with relevance, recency and importance, plus reflection
- Paper: [MemGPT: Towards LLMs as Operating Systems](https://arxiv.org/abs/2310.08560) · the context window as RAM, external memory as disk
- Paper: [Mem0: Building Production-Ready AI Agents with Scalable Long-Term Memory](https://arxiv.org/abs/2504.19413) · extraction and add, update, delete consolidation
- Docs: [Memory overview](https://docs.langchain.com/oss/python/concepts/memory) · LangChain's guide to short-term and long-term memory types
- Blog: [LLM Powered Autonomous Agents](https://lilianweng.github.io/posts/2023-06-23-agent/) · Lilian Weng's survey, including the memory component
:::

### Memory systems in practice

::: plain
Once you know what to remember, you still need a filing cabinet. Some cabinets are folders of notes the agent edits itself, some are databases you query by key or by meaning, and some are services that read your conversations and file the important bits for you. They differ in who decides what to keep: the agent, your code, or the service.
:::

**Four designs you will meet.** Real memory systems fall into a few shapes, distinguished by who writes and how memories are found:

| Design | Who writes | How recalled | Examples |
|---|---|---|---|
| File memory the agent edits | The agent, through a tool | The agent reads files it chooses | Claude memory tool, `CLAUDE.md`-style notes files |
| Key-value and document store | Your code or the agent's tools | By key, filter or vector similarity | LangGraph store on PostgreSQL with pgvector, Redis, a plain Postgres table |
| Library or server with extraction | A model call made by the library, from conversation messages | Similarity search scoped to a user | Mem0 open source (self-hosted), LangMem, Letta |
| Managed extraction service | The provider, from conversation events | Similarity search scoped to a user | Mem0 platform; on Google Cloud, Agent Platform Memory Bank |

The rest of this topic shows the first three, all of which you can run on your own servers.

**The Claude memory tool.** Anthropic provides a client-side tool, type `memory_20250818` with name `memory`. When it is in the request, Claude checks a `/memories` directory before starting and records progress and learnings as it works, using commands `view`, `create`, `str_replace`, `insert`, `delete` and `rename`. Your application runs those commands against storage you control and returns the results as `tool_result` blocks; the tool is generally available and needs no beta header. Because it is your code that touches storage, your code must make sure no path escapes the memory root. The handler below implements four commands with a path check, and Claude drives it across two separate conversations:

```python
import json, tempfile
from pathlib import Path
import anthropic

ROOT = Path(tempfile.mkdtemp()) / "priya"       # one directory per user in a real system
ROOT.mkdir(parents=True)

def safe_path(virtual):
    """Map /memories/... onto ROOT and refuse anything that escapes it."""
    if not virtual.startswith("/memories"):
        raise ValueError(f"path must start with /memories: {virtual}")
    real = (ROOT / virtual.removeprefix("/memories").lstrip("/")).resolve()
    if not real.is_relative_to(ROOT.resolve()):
        raise ValueError(f"path escapes the memory directory: {virtual}")
    return real

def memory_tool(command, path=None, file_text=None, old_str=None, new_str="", **_):
    """Client-side handler for the memory tool's file commands (view, create, str_replace, delete)."""
    p = safe_path(path)
    if command == "view":
        if p.is_dir():
            files = sorted(f.name for f in p.iterdir())
            return f"Directory {path}: " + (", ".join(files) or "(empty)")
        lines = p.read_text().splitlines()
        return "\n".join(f"{i:6d}\t{line}" for i, line in enumerate(lines, 1))
    if command == "create":
        p.write_text(file_text)
        return f"File created successfully at: {path}"
    if command == "str_replace":
        text = p.read_text()
        if text.count(old_str) != 1:
            raise ValueError(f"old_str must appear exactly once in {path}")
        p.write_text(text.replace(old_str, new_str))
        return "The memory file has been edited."
    if command == "delete":
        p.unlink()
        return f"Successfully deleted {path}"
    raise ValueError(f"unsupported command {command}")

def handle(inp):
    """Run one memory command; failures go back to the model as an error result."""
    try:
        return memory_tool(**inp), False
    except (ValueError, OSError) as exc:
        return str(exc), True

client = anthropic.Anthropic()
MEMORY = [{"type": "memory_20250818", "name": "memory"}]      # the whole tool definition

def session(user_text, max_steps=8):
    """One conversation. The notes in ROOT survive between sessions; the messages list does not."""
    messages = [{"role": "user", "content": user_text}]
    for _ in range(max_steps):
        resp = client.messages.create(model="claude-sonnet-5-6", max_tokens=1000,
                                      tools=MEMORY, messages=messages)
        messages.append({"role": "assistant", "content": resp.content})
        if resp.stop_reason != "tool_use":
            return
        results = []
        for b in resp.content:
            if b.type == "tool_use":
                content, is_error = handle(b.input)
                print("  ", b.input["command"], b.input.get("path"), "(error)" if is_error else "")
                results.append({"type": "tool_result", "tool_use_id": b.id,
                                "content": content, "is_error": is_error})
        messages.append({"role": "user", "content": results})

print("session 1")
session("I run orders queries in the eu-billing project and like the SQL first. Remember that.")
print("session 2 (fresh conversation, same notes)")
session("Correction: I moved to the us-billing project. Please update your notes.")
print(handle({"command": "view", "path": "/memories/preferences.md"})[0])
print(handle({"command": "view", "path": "/memories/../../etc/passwd"}))     # what a bad path gets back
# session 1
#    view /memories
#    create /memories/preferences.md
# session 2 (fresh conversation, same notes)
#    view /memories
#    view /memories/preferences.md
#    str_replace /memories/preferences.md
#      1	- billing project: us-billing
#      2	- answer style: SQL first
# ('path escapes the memory directory: /memories/../../etc/passwd', True)
```

Needs `ANTHROPIC_API_KEY`. The printed lines are real output of this code on `anthropic` 2.14.0 against a scripted local HTTP transport that played the commands shown, then a closing sentence in each session (seven `claude-sonnet-5-6` requests, and no key or network was used); the file handler and the path check ran for real. A live Sonnet chooses its own file names and wording, so expect a different file; the API also adds its memory instruction to the system prompt for you. The last line cannot come from the model in practice, so the example calls the handler directly with a traversal path: it is the one check your code must enforce whatever the model sends. For a free run, the memory tool is a Claude feature; with another model, expose the same handler as an ordinary function tool through `make_model` in [Building agents with real models](#realmodels).

Other frameworks: see [Same task, every framework](#rosetta).

With a real client, the tool definition is the whole configuration: `tools=[{"type": "memory_20250818", "name": "memory"}]`. The Python SDK (2.13.0) also ships `BetaAbstractMemoryTool` to subclass with your own storage and a ready-made `BetaLocalFilesystemMemoryTool(base_path=...)` that works with `client.beta.messages.tool_runner`. The memory tool pairs naturally with context editing: clear old tool results, but exclude `memory`, so the agent's notes survive while bulky results go.

**LangGraph stores.** A **store** is LangGraph's long-term memory: JSON documents organised by a **namespace** tuple (such as `("users", user_id, "memories")`) and a key, with optional semantic search when you configure an index with an embedding function. Nodes get it through the `Runtime`. The example below uses a toy hashing embedding so it runs offline (checked with `langgraph` 1.2.24):

```python
import hashlib, math, re
from dataclasses import dataclass
from typing import TypedDict
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import StateGraph, START, END
from langgraph.runtime import Runtime
from langgraph.store.memory import InMemoryStore

STOP = {"the", "a", "for", "on", "then", "which", "of", "to", "is", "in"}
def toy_embed(texts):
    """Hashing-trick embedding (64 buckets, unit length). Stands in for a real embedding model."""
    out = []
    for text in texts:
        v = [0.0] * 64
        for w in re.findall(r"[a-z0-9_-]+", text.lower()):
            if w not in STOP:
                v[int(hashlib.md5(w.encode()).hexdigest(), 16) % 64] += 1.0
        n = math.sqrt(sum(x * x for x in v)) or 1.0
        out.append([x / n for x in v])
    return out

store = InMemoryStore(index={"dims": 64, "embed": toy_embed, "fields": ["text"]})
ns = ("users", "priya", "memories")                    # namespace: who the memories belong to
store.put(ns, "billing", {"text": "uses the eu-billing project for orders queries", "kind": "semantic"})
store.put(ns, "oncall", {"text": "on call for the payments pipeline on fridays", "kind": "semantic"})
store.put(ns, "style", {"text": "wants SQL first then a short explanation", "kind": "procedural"})
store.put(("users", "tom", "memories"), "billing", {"text": "uses the us-billing project", "kind": "semantic"})

for item in store.search(ns, query="which billing project for orders", limit=2):
    print(item.key, round(item.score, 2), item.value["text"])
# billing 0.65 uses the eu-billing project for orders queries
# oncall 0.0 on call for the payments pipeline on fridays
print(store.search(ns, filter={"kind": "procedural"})[0].value["text"])
# wants SQL first then a short explanation
print(len(store.search(("users",), query="billing project")))   # a prefix search spans users
# 4

# ---- inside a graph: recall before answering, remember explicit rules ----
@dataclass
class Ctx:
    user_id: str

class S(TypedDict):
    question: str
    memories: list[str]

def recall(state: S, runtime: Runtime[Ctx]) -> dict:
    hits = runtime.store.search(("users", runtime.context.user_id, "memories"),
                                query=state["question"], limit=2)
    return {"memories": [h.value["text"] for h in hits if h.score > 0.3]}

def remember(state: S, runtime: Runtime[Ctx]) -> dict:
    if "from now on" in state["question"]:
        runtime.store.put(("users", runtime.context.user_id, "memories"), "rule",
                          {"text": state["question"], "kind": "procedural"})
    return {}

g = StateGraph(S, context_schema=Ctx)
g.add_node("recall", recall); g.add_node("remember", remember)
g.add_edge(START, "recall"); g.add_edge("recall", "remember"); g.add_edge("remember", END)
app = g.compile(checkpointer=InMemorySaver(), store=store)    # short-term and long-term memory

out = app.invoke({"question": "which billing project do I use for orders?"},
                 {"configurable": {"thread_id": "a"}}, context=Ctx(user_id="priya"))
print(out["memories"])
# ['uses the eu-billing project for orders queries']
app.invoke({"question": "from now on, always add LIMIT 100", "memories": []},
           {"configurable": {"thread_id": "b"}}, context=Ctx(user_id="priya"))
print(store.get(("users", "priya", "memories"), "rule").value["text"])
# from now on, always add LIMIT 100
```

The checkpointer holds each thread; the store holds what crosses threads. The user ID comes from the runtime context set by your application, never from the model, so one user cannot ask for another's namespace. Notice the prefix search: searching `("users",)` returned all four memories, including Tom's. Always search the full user namespace. LangMem is a LangChain library that adds memory extraction and consolidation tools on top of any store.

**The same graph on your own servers.** In production both kinds of memory usually live in one PostgreSQL database. `PostgresSaver` holds the threads; `PostgresStore` holds the long-term memories as JSON rows and, when you give it an `index`, keeps their embeddings in a pgvector column with an HNSW index. The embedding function is the only piece that changes: instead of the toy hashing function, call a local embedding model. The one below calls Ollama's `/api/embed` endpoint with `nomic-embed-text` (768 dimensions), so no text leaves your network; a `sentence-transformers` model loaded in the same process works too. Import-checked with `langgraph-checkpoint-postgres` 3.2.1; running it needs PostgreSQL with the `vector` extension available and an Ollama server:

```python
import json, os, urllib.request
from langgraph.checkpoint.postgres import PostgresSaver
from langgraph.store.postgres import PostgresStore
from langgraph.store.postgres.base import PostgresIndexConfig

DB_URI = os.environ["AGENT_DB_URI"]          # postgresql://agent:...@pg:5432/agent, from your secret store

def local_embed(texts):
    """Embed with a local model served by Ollama (after: ollama pull nomic-embed-text)."""
    body = json.dumps({"model": "nomic-embed-text", "input": list(texts)}).encode()
    req = urllib.request.Request("http://ollama:11434/api/embed", data=body,
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=10) as resp:
        return json.load(resp)["embeddings"]

index: PostgresIndexConfig = {"dims": 768, "embed": local_embed, "fields": ["text"],
                              "ann_index_config": {"kind": "hnsw"}, "distance_type": "cosine"}

with PostgresSaver.from_conn_string(DB_URI) as checkpointer, \
     PostgresStore.from_conn_string(DB_URI, index=index) as store:
    checkpointer.setup()                     # run once (for example in a migration job): creates tables
    store.setup()                            # creates the store tables, the vector column and the HNSW index
    app = g.compile(checkpointer=checkpointer, store=store)    # g: the graph built above, unchanged
    app.invoke({"question": "which billing project do I use for orders?"},
               {"configurable": {"thread_id": "a"}}, context=Ctx(user_id="priya"))
```

Three practical notes. `store.setup()` runs `CREATE EXTENSION vector`, so either let the migration role create it or have a DBA install pgvector first. The `dims` value must match the model; changing the embedding model means a new index and a re-embed of every memory, like any backfill. And because memories are ordinary rows, your usual PostgreSQL tooling applies: backups, row counts per namespace, a `DELETE` for a user's right to erasure, and replication to a standby.

**ADK memory services.** ADK separates the session (short-term) from a **memory service** (long-term). You call `add_session_to_memory(session)` when a session is worth keeping, and the agent reads memory through the built-in `load_memory` tool (the model decides when to search) or `preload_memory` (searched automatically before each turn). `InMemoryMemoryService` does keyword matching for tests; `SqliteMemoryService` keeps the same raw events in a local SQLite file with full-text search, which is enough for one server. For a shared, self-hosted memory you implement `BaseMemoryService` yourself (two methods, `add_session_to_memory` and `search_memory`) over Mem0 or a pgvector table. Checked offline with `google-adk` 2.15.0:

```python
import asyncio
from google.adk.agents import Agent
from google.adk.events import Event
from google.adk.memory import InMemoryMemoryService
from google.adk.sessions import InMemorySessionService
from google.adk.tools import load_memory
from google.genai import types

async def main():
    sessions, memory = InMemorySessionService(), InMemoryMemoryService()
    s = await sessions.create_session(app_name="dq_agent", user_id="priya")
    for author, role, text in [("user", "user", "Always use the EU billing project for orders queries"),
                               ("dq_agent", "model", "Noted: EU billing project for orders.")]:
        await sessions.append_event(s, Event(author=author, invocation_id="inv-1",
            content=types.Content(role=role, parts=[types.Part(text=text)])))
    s = await sessions.get_session(app_name="dq_agent", user_id="priya", session_id=s.id)
    await memory.add_session_to_memory(s)               # after the session: keep it
    hits = await memory.search_memory(app_name="dq_agent", user_id="priya", query="billing project")
    for m in hits.memories:
        print(m.author, "|", m.content.parts[0].text)

asyncio.run(main())
# user | Always use the EU billing project for orders queries
# dq_agent | Noted: EU billing project for orders.

agent = Agent(name="dq_agent", model="a-current-gemini-model-id",  # on-prem: LiteLlm(model="ollama_chat/<model>")
              instruction="Use load_memory to check the user's preferences before writing SQL.",
              tools=[load_memory])
# Runner(app_name="dq_agent", agent=agent, session_service=sessions, memory_service=memory)
# One server: memory = SqliteMemoryService(db_path="/var/lib/agent/memory.db")
```

The in-memory service stores raw events, which is why both turns come back. An extraction-based memory (Mem0, below, behind a custom `BaseMemoryService`) would instead store a statement such as "The user prefers the EU billing project for orders queries", and update it if the user later changes their mind. On Google Cloud, `VertexAiMemoryBankService` does the same with Agent Platform Memory Bank, a managed extraction and consolidation service.

**Mem0 self-hosted.** Mem0 is an open-source memory layer (Apache 2.0, with an optional hosted platform) that does extraction and consolidation for you: `add` sends conversation messages, a model extracts short facts and decides add, update or delete against the user's existing memories, and `search` returns the relevant ones. Every part is pluggable, so the whole thing can run inside your network: the extraction model on Ollama or vLLM, the embedder on Ollama or a Hugging Face model, and the vectors in pgvector, Qdrant, Milvus, OpenSearch or Redis. The configuration below was validated with `mem0ai` 2.2.1; the commented calls need Ollama and PostgreSQL running:

```python
import os
os.environ["MEM0_TELEMETRY"] = "False"             # on-prem: no anonymous usage events sent out
from mem0 import Memory
from mem0.configs.base import MemoryConfig

OLLAMA = "http://ollama:11434"
config = {
    "llm": {"provider": "ollama",                  # extraction and consolidation, on a local model
            "config": {"model": "qwen3:8b", "temperature": 0, "ollama_base_url": OLLAMA}},
    "embedder": {"provider": "ollama",
                 "config": {"model": "nomic-embed-text", "ollama_base_url": OLLAMA}},
    "vector_store": {"provider": "pgvector",       # or "qdrant" with host and port
                     "config": {"connection_string": os.environ.get("MEM0_DB_URI", "postgresql://..."),
                                "collection_name": "agent_memories", "embedding_model_dims": 768}},
    "history_db_path": "/var/lib/agent/mem0_history.db",   # audit trail of every add, update, delete
}
print(type(MemoryConfig(**config).vector_store.config).__name__)
# PGVectorConfig

# memory = Memory.from_config(config)
# memory.add([{"role": "user", "content": "I run orders queries in the eu-billing project."},
#             {"role": "assistant", "content": "Got it, eu-billing for orders."}],
#            user_id="priya", metadata={"source": "oncall-chat"})
# hits = memory.search("which billing project for orders?", filters={"user_id": "priya"}, top_k=3)
# for item in hits["results"]:
#     print(item["memory"], item["score"])
```

Two API details in recent versions: `search` takes the scope in `filters` (at least one of `user_id`, `agent_id` or `run_id`) and the count as `top_k`, and `add(..., infer=False)` stores messages as they are, without the extraction call. A small local model is usually enough for extraction, but test it on your own conversations: extraction quality decides what the agent will remember.

**Choosing.** Start with what you already run. For a LangGraph app, `PostgresStore` with pgvector next to the checkpointer. For an ADK app, `DatabaseSessionService` on PostgreSQL plus a memory service over Mem0 or pgvector. For a Claude agent working on long tasks, the memory tool with your own storage. Reach for Mem0 when you need extraction and consolidation across many users and do not want to build them. Redis fits hot, short-lived state (session caches, rate counters) better than long-term memory you must audit. Whatever you choose, keep a per-user scope enforced in code, a way to list and delete a user's memories, and an evaluation set of multi-session conversations.

> **Pitfall:** Trusting the model to choose the namespace. If a tool takes `user_id` as an argument, a prompt injection can read or write another user's memories. Bind the scope from the authenticated session in your code and expose only "my memories" to the model.

> **Tip:** Give each memory a source (thread ID, message ID, extraction run) and a timestamp. When a user asks "why do you think I use the US project?", you can show where it came from, and you can delete everything derived from a bad conversation.

::: deeper
**File memory versus vector memory.** File memory (the agent reads and edits notes) is transparent, easy for people to review and correct, and works well for project state and procedures, but it relies on the agent to organise it and it does not scale to thousands of facts per user. Vector memory scales and finds memories by meaning, but it is opaque, needs extraction and consolidation, and can return similar but wrong memories. Many systems use both: a small, curated notes file always loaded, and a searchable store for the long tail.

**Memory and retrieval are the same machinery.** Recalling memories by similarity is RAG over a corpus of memories. Everything in the next group (chunking, hybrid search, reranking, evaluation) applies. The differences are that memories are written by the system, change often, are scoped per user, and must be updated and deleted, which makes consolidation and governance the hard parts.

**Latency and cost.** Recall before every turn adds a search (tens of milliseconds) and tokens; extraction adds a model call per session. Run extraction in the background, cache the user's profile per session, and cap recalled memories to a handful.

**Version notes.** ADK 2.15 tool contexts expose `search_memory` and `add_memory`, so custom tools can read and write memory directly through whichever memory service the runner has. The Claude memory tool helpers live in the SDK's beta namespace even though the tool itself is generally available. LangGraph stores support TTLs on items (`ttl` on `put`) for automatic forgetting.

> **Interview:** "Design long-term memory for an internal data assistant used by 2,000 engineers." Short-term: threads in a durable checkpointer. Long-term: per-user namespace in a store (PostgreSQL with pgvector, embeddings from a local model), holding profile facts (team, projects, preferences) with stable keys and episodic notes from past incidents. Background extraction after each session with consolidation (add, update, delete), a handful of memories recalled per turn by relevance and recency, team-level procedural rules reviewed by people. Scope bound from authentication, sources and timestamps on every memory, user-visible list and delete, TTLs, and an evaluation set of multi-session scenarios including updates and cross-user leakage tests.

> **Interview:** "How does the Claude memory tool work?" It is a client-side tool (`memory_20250818`). Claude issues file commands (view, create, str_replace, insert, delete, rename) under `/memories`; your application executes them against your own storage and returns results. Claude checks memory at the start of a task and records progress as it goes, which lets long tasks survive context resets. You must validate every path to keep operations inside the memory directory, and you choose where the files live, how big they can get and when they expire.
:::

::: check
?? In LangGraph, what is the difference between a checkpointer and a store?
The checkpointer saves the state of one thread step by step (short-term memory); the store holds JSON documents by namespace and key across threads (long-term memory), optionally with semantic search.

?? In ADK, what is the difference between `load_memory` and `preload_memory`?
`load_memory` is a tool the model calls when it decides to search memory; `preload_memory` searches memory automatically before each turn and adds the results to the request.

?? Why should a memory tool never accept the user ID from the model?
A prompt injection or a confused model could read or write another user's memories. The scope must come from the authenticated session in your code.
:::

::: resources
- Docs: [Memory tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/memory-tool) · commands, handler helpers and path traversal protection
- Docs: [Long-term memory in LangChain](https://docs.langchain.com/oss/python/langchain/long-term-memory) · stores, namespaces and reading and writing in tools
- Docs: [ADK memory](https://adk.dev/sessions/memory/) · memory services, `load_memory` and `preload_memory`
- Docs: [Mem0 open source](https://docs.mem0.ai/open-source/overview) · the self-hosted library, its configuration and supported model and vector store providers
- Repo: [mem0ai/mem0](https://github.com/mem0ai/mem0) · source code, self-hosted server and examples
- Docs: [LangMem](https://langchain-ai.github.io/langmem/) · memory extraction and management tools for LangGraph
- Repo: [Memory cookbook](https://github.com/anthropics/claude-cookbooks/tree/main/tool_use/memory_cookbook.ipynb) · Anthropic's worked example of the memory tool with context editing
:::

## Retrieval

Memory is what the agent learned from its own conversations. Retrieval brings in knowledge it never saw: your runbooks, table documentation, incident reviews, policies and tickets. **Retrieval-augmented generation (RAG)** retrieves the passages relevant to a question and puts them in the context, so the model answers from your documents instead of from its training data, and can cite them.

The data engineering course covers the infrastructure in depth: embedding pipelines, vector databases and ANN index internals, and production RAG pipelines ([AI and ML for data engineers](index.html#aiml)). This group is about the agent side. It starts with the fundamentals from an agent builder's view, then moves control to the agent (agentic RAG), shows how to get and prove good retrieval quality (hybrid search, reranking, metrics), adds graphs for questions that vectors handle badly (GraphRAG), and ends with the self-hosted vector databases an agent's retrieval tools run on.

### RAG fundamentals for agents

::: plain
An open-book exam. The student does not need to have memorised the textbook; they need to find the right page quickly, read it, and write an answer that points to the page. RAG gives a model the same deal: a librarian (the retriever) fetches the few pages that matter, the model writes the answer from them, and every claim carries a page number you can check.
:::

**What it is.** A RAG system has an offline part and an online part. Offline, documents are split into **chunks**, each chunk is turned into an **embedding** (a vector that represents its meaning) and stored in an index with its text and metadata. Online, the question is embedded, the index returns the nearest chunks, the best are assembled into a prompt with instructions to answer only from them and to cite them, and the model's answer is checked.

[[fig:memory_rag]]

**Why agents need it.** Models do not know your private data, their knowledge has a cut-off date, and they fill gaps with plausible inventions. Retrieval fixes the first two and reduces the third, because an answer grounded in retrieved text can be checked against it. It is also cheaper than fine-tuning for knowledge, and updating knowledge means re-indexing a document, not retraining a model. Fine-tuning is for behaviour and format; retrieval is for facts.

**The steps and the choices that matter:**

| Step | Choice | Rule of thumb |
|---|---|---|
| Parse | PDF, HTML, Markdown, tables to clean text | Keep structure: headings, lists, table rows |
| Chunk | Fixed size, by structure, semantic | Split on structure (sections), a few hundred tokens, small overlap |
| Enrich | Add title, path, owner, date to each chunk | A chunk must make sense alone |
| Embed | Embedding model and dimensions | Same model for documents and queries; re-embed on change |
| Index | Exact or approximate (ANN), filters | Exact below about 100k chunks; ANN above ([AI and ML](index.html#aiml)) |
| Retrieve | Top-k, filters, hybrid | Retrieve 20 to 50 candidates, keep 3 to 8 after reranking |
| Assemble | Order, source ids, budget | Sources with stable IDs (Claude: `search_result` blocks), best first, question last |
| Generate | Instructions | Answer only from sources, cite each claim, say when unknown |
| Check | Citation validation, groundedness | Every citation exists; claims supported |

**From scratch.** The pipeline below indexes three small documents. Chunking splits on Markdown headings and prefixes each chunk with its document title, so a section called "Owner" still says whose owner it is. The embedding is a toy: a hashing trick over words and word pairs, normalised to unit length. It captures word overlap, not meaning, but the code around it is exactly what you would write with a real embedding model.

```python
import hashlib, math, re
import anthropic

DOCS = {   # small Markdown documents; "\n## " starts a section
    "runbook/orders_daily.md": "# orders_daily\n"
        "Loads PSP settlement files into raw.orders every day at 06:30 UTC.\n"
        "## Late files\nIf the PSP file arrives after 06:00 UTC the load waits up to two hours. "
        "After that the sensor fails.\n"
        "## Owner\nPayments data team, channel #payments-data.",
    "runbook/refunds_daily.md": "# refunds_daily\n"
        "Loads refunds into raw.refunds every day at 07:00 UTC.\n"
        "## Restatements\nRefunds are restated every Monday; expect row counts for the last 7 days to change.",
    "policy/retention.md": "# Retention\n"
        "Raw tables keep 400 days of partitions. Personal data columns are masked after 30 days.",
}

def chunk(doc_id, text):
    """Split on headings, so each chunk is one section, and keep the title for context."""
    title = text.splitlines()[0].lstrip("# ")
    sections = re.split(r"\n(?=## )", text)
    return [{"id": f"{doc_id}#{i}", "doc": doc_id, "text": f"{title}: {s.strip()}"}
            for i, s in enumerate(sections)]

STOP = {"the", "a", "an", "of", "to", "is", "in", "for", "and", "after", "every", "day", "at", "it", "if", "what", "when", "does", "why"}
def tokenize(text):
    return [w for w in re.findall(r"[a-z0-9_]+", text.lower()) if w not in STOP]

def embed(text, dims=256):
    """Toy embedding: hash each word (and word pair) into a bucket, then L2-normalise."""
    v = [0.0] * dims
    toks = tokenize(text)
    for t in toks + [a + " " + b for a, b in zip(toks, toks[1:])]:
        v[int(hashlib.md5(t.encode()).hexdigest(), 16) % dims] += 1.0
    n = math.sqrt(sum(x * x for x in v)) or 1.0
    return [x / n for x in v]

def cosine(a, b):
    return sum(x * y for x, y in zip(a, b))            # both are unit vectors

# ---- offline: chunk and index ----
INDEX = [dict(c, vec=embed(c["text"])) for d, t in DOCS.items() for c in chunk(d, t)]

# ---- online: retrieve, build a grounded prompt, answer, check citations ----
def retrieve(query, k=2):
    q = embed(query)
    return sorted(INDEX, key=lambda c: cosine(q, c["vec"]), reverse=True)[:k]

SYSTEM = ("Answer only from the search results. If they do not contain the answer, say "
          "'The sources do not say.'")

def build_message(question, hits):
    """Each retrieved chunk becomes a search_result block, so citations come back structured."""
    results = [{"type": "search_result", "source": h["id"], "title": h["doc"],
                "content": [{"type": "text", "text": h["text"]}],
                "citations": {"enabled": True}} for h in hits]
    return {"role": "user", "content": results + [{"type": "text", "text": question}]}

def answer_question(client, question, hits):
    resp = client.messages.create(model="claude-sonnet-5-6", max_tokens=1024, system=SYSTEM,
                                  messages=[build_message(question, hits)])
    text, cites = "", []
    for block in resp.content:
        if block.type == "text":
            text += block.text
            cites += [c for c in (block.citations or []) if c.type == "search_result_location"]
    return text, cites

def check_citations(text, cites, hits):
    pairs = {(c.search_result_index, c.source) for c in cites}     # which result, which source id
    return {"cited": sorted(src for _, src in pairs),
            "valid": all(i < len(hits) and src == hits[i]["id"] for i, src in pairs),
            "grounded": bool(cites) or "do not say" in text}

question = "What happens when the PSP file for orders_daily is late?"
hits = retrieve(question)
print([h["id"] for h in hits])
# ['runbook/orders_daily.md#1', 'runbook/orders_daily.md#0']
text, cites = answer_question(anthropic.Anthropic(), question, hits)
print(text)
# The load waits up to two hours for a late PSP file, then the sensor fails.
print(check_citations(text, cites, hits))
# {'cited': ['runbook/orders_daily.md#1'], 'valid': True, 'grounded': True}
```

The retrieval half runs offline with no key. The generation half needs `ANTHROPIC_API_KEY`; the tests inject a scripted client whose reply is the sentence above with one `search_result_location` citation (fields `source`, `title`, `cited_text`, `search_result_index`, `start_block_index`, `end_block_index`) pointing at the first result, so the three printed lines are real output of this code. A live model words the answer itself and may cite more than one result. Citations are on for every result in the request or for none, and they cannot be combined with `output_config.format` (the API returns a 400); the details are in [The Claude platform for agent builders](#claudeplatform). Without Claude, use the numbered-sources prompt with `[n]` markers on a free Gemini or Ollama model (see the deeper notes below) and check the numbers in code.

Three habits to copy:

- **Chunks carry their context.** "Owner: Payments data team" is useless without "orders_daily". Prefixing the title (or a model-written one-line context, as Anthropic's contextual retrieval does) fixes the most common RAG failure: the right fact in a chunk that does not look relevant.
- **Sources have ids and the model must cite them.** With Claude, each chunk is a `search_result` block with a `source` and `title`, and the API returns citations pointing at the exact result and span. That turns "is this answer right?" into a checkable question: does the cited text say this?
- **Citations are checked in code.** A citation to a source that was not retrieved is a hallucination by definition (the API's own citations are tied to the results you sent, but the check also catches code bugs such as a wrong index). The groundedness check here is minimal; production systems add a model-based check that each sentence is supported by its cited passage.

**RAG as a tool.** In an agent, retrieval is usually not a fixed step before the model call but a tool the model calls: `search_docs(query)` ([Tool use and function calling](#tools) covers the tool interface and citations in provider APIs). The next topic is about that shift. The fundamentals above do not change: the tool runs the same pipeline and returns numbered, attributed passages.

> **Pitfall:** Chunks that are too small or too large. Tiny chunks lose context ("it waits two hours" for what?); huge chunks dilute the embedding and waste the context budget. Split by document structure first, then by size, and test chunk sizes on your evaluation set rather than copying a default.

> **Tip:** Store chunk text and metadata in a governed table (a PostgreSQL table, or an Iceberg table queried with Trino or Spark) as the source of truth, and treat the vector index as a rebuildable copy. Permissions, lineage and deletes then work the way your platform already handles them.

::: deeper
**Grounding and citations in provider APIs.** Claude can return citations natively when you pass documents as `document` content blocks with citations enabled; the response then contains text blocks with `citations` pointing to exact passages. Native citations are more reliable than parsing `[n]` from text, because the provider ties each citation to the source span. With an open-weight model served by vLLM or Ollama there is no such feature, so the numbered-sources prompt and the citation check above are what you use; check them in code every time.

**Real embeddings, locally.** Replace the toy `embed` with an embedding model you host. Two common routes: `sentence-transformers` loads a model such as `BAAI/bge-small-en-v1.5` (384 dimensions) inside your Python process, and Ollama serves models such as `nomic-embed-text` (768 dimensions) over HTTP at `/api/embed`, so several services share one model. Pick the model on your own evaluation set (the MTEB leaderboard is a starting list, not a verdict), record its name and version next to every vector, and use the same model for documents and queries.

**On Google Cloud.** RAG Engine and Agent Search (formerly Vertex AI Search) on Gemini Enterprise Agent Platform run this whole pipeline as a managed service, with grounding metadata for Gemini answers.

**Access control is a retrieval problem.** If the index contains documents a user may not read, the model will happily quote them. Filter at retrieval time by the user's permissions (metadata filters or per-tenant indexes), not after generation. This is the RAG version of row-level security.

**Freshness.** An index is a materialised view of your documents. It needs incremental updates (re-embed changed chunks, delete removed ones), a freshness SLO and monitoring, exactly like any derived table. Stale chunks produce confident, outdated answers.

**When not to use RAG.** If the whole corpus fits comfortably in the context window and changes rarely (one runbook of 30 pages), put it in the prompt and cache it. If the question is about numbers in a table, generate SQL and run it; retrieving text about numbers is the wrong tool. RAG fits large, changing, unstructured corpora.

**Research.** The term comes from Lewis et al. (2020), who combined a retriever with a sequence-to-sequence generator and trained them together. Today's RAG is usually simpler (a frozen retriever and a general model) but the idea is the same: non-parametric memory (the index) plus parametric memory (the model).

> **Interview:** "Walk me through a RAG pipeline and where it fails." Offline: parse, chunk by structure with context added, embed, index with metadata. Online: embed the query, retrieve candidates with filters (including permissions), rerank, assemble numbered sources within a budget, generate with instructions to answer only from sources and cite, then check citations. It fails at retrieval most often (the right chunk is not in the top k because of chunking, vocabulary mismatch or missing context), then at generation (the model ignores or misreads sources). So I evaluate retrieval separately (recall@k) from generation (faithfulness), and fix retrieval first.

> **Interview:** "RAG or fine-tuning for teaching a model our internal data?" RAG for knowledge: facts change, need citations and access control, and updating means re-indexing. Fine-tuning for behaviour: a format, a style, a narrow task done more cheaply by a smaller model. They combine: a fine-tuned model can still use retrieval.
:::

::: check
?? Why prefix each chunk with its document title or a short context?
So a chunk makes sense on its own. A section such as "Owner: payments team" carries no reference to the pipeline it describes; without the context its embedding does not match questions about that pipeline.

?? What is a cheap, deterministic check you can run on every RAG answer?
That every citation refers to a source that was actually retrieved (and, if you require citations, that there is at least one). A citation to a missing source is a hallucination.

?? Where should document permissions be enforced in RAG?
At retrieval time, with filters or separate indexes per tenant, so that unauthorised text never reaches the prompt.
:::

::: resources
- Paper: [Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks](https://arxiv.org/abs/2005.11401) · Lewis et al., the original RAG paper
- Blog: [Introducing Contextual Retrieval](https://www.anthropic.com/news/contextual-retrieval) · adding context to chunks before embedding, with BM25 and reranking
- Docs: [Sentence Transformers](https://sbert.net/) · loading and running open embedding and reranking models locally
- Docs: [Embeddings in Ollama](https://docs.ollama.com/capabilities/embeddings) · serving embedding models over a local HTTP API
- Tool: [MTEB](https://huggingface.co/spaces/mteb/leaderboard) · a starting list of open embedding models by task and language
- Course: [AI and ML for data engineers](index.html#aiml) · embedding pipelines, vector databases and RAG infrastructure in the data engineering course
- Video: [RAG Explained: From BM25 to Agentic RAG | Stanford CS329Z Lecture 3 with Diyi Yang (Stanford Online)](https://www.youtube.com/watch?v=psLc-46GqY0) · CS329Z lecture 3 on RAG
:::

### Agentic RAG

::: plain
Classic RAG is a vending machine: one button press, one search, whatever comes out is your answer. Agentic RAG is a research assistant. It reads your question, searches, looks at what it found, notices it is not quite right, searches again with better words, follows a reference to a second document, and only then writes the answer, checking it against its sources before handing it over.
:::

**What it is.** In agentic RAG, the model controls retrieval. Retrieval becomes one or more tools, and the agent decides **whether** to retrieve (some questions need no documents), **what** to search for (rewriting the user's words into good queries), **where** (which index or tool: runbooks, tickets, the catalog, SQL), **how many times** (following a chain of facts across documents), and **when to stop** (it has enough, or it should say it does not know).

**Why it exists.** One-shot RAG fails in predictable ways:

| Failure | Example | Agentic fix |
|---|---|---|
| Vocabulary mismatch | User says "revenue table", docs say `finance.revenue_daily` | Query rewriting, retry with exact names |
| Multi-hop | "Who owns the job that feeds the revenue table?" needs two lookups | Iterative retrieval: search, read, search again |
| Wrong source | The answer is in the catalog, not the runbooks | Routing between retrieval tools |
| Irrelevant hits | Top results look similar but do not answer | Grade results, discard, retry or say unknown |
| Unsupported answer | Model adds facts not in the sources | Self-check before answering |

The cost is more model calls and more latency. Use it when questions are open, multi-step or messy; keep one-shot RAG for simple lookups ([Agent design patterns](#patterns) on workflows versus agents applies directly).

**From scratch.** The agent below has one tool, `search_docs`, that grades its own hits and returns `no_relevant_results` with a hint when nothing passes the threshold. Claude calls it through `tools=[...]` in a plain loop. Told to use exact names, it starts with a vague query, rewrites it after an empty result, then makes a second hop from the lineage document to the owners of the source tables. A final check in code confirms that every citation in the answer was actually retrieved.

The search function, its grading and the citation check are plain Python in all eight tabs. Only the tool registration and the loop that calls it change; in the other seven tabs the search function is `find_chunks` and the model-facing tool `search_docs` wraps it, so every tab can record what was retrieved.

::: tabs
@@ Claude SDK
The original code: a hand-written loop over `stop_reason`.

```python
import json, re
import anthropic

CHUNKS = {
    "lineage/revenue_daily": "finance.revenue_daily is built by the revenue_daily DAG from raw.orders and raw.refunds.",
    "runbook/orders_daily": "orders_daily loads raw.orders. Owner: payments data team, channel #payments-data.",
    "runbook/refunds_daily": "refunds_daily loads raw.refunds. Owner: finance engineering, channel #fin-eng.",
    "policy/retention": "Raw tables keep 400 days of partitions.",
}

def terms(text):
    return {w.strip(".") for w in re.findall(r"[a-z0-9_.]+", text.lower())}

def score(query, text):
    q, t = terms(query), terms(text)
    return len(q & t) / len(q) if q else 0.0

def search_docs(query, k=2, min_score=0.5):
    """The retrieval tool. It grades its own hits and says so when nothing is relevant."""
    hits = sorted(((score(query, t), cid, t) for cid, t in CHUNKS.items()), reverse=True)[:k]
    good = [{"id": cid, "text": t} for s, cid, t in hits if s >= min_score]
    return good or {"no_relevant_results": True, "hint": "use exact table or DAG names"}

TOOLS = [{"name": "search_docs", "description": "Search the data platform docs. Returns the best matching "
          "chunks with their ids, or no_relevant_results with a hint. Use exact table and DAG names.",
          "input_schema": {"type": "object", "properties": {"query": {"type": "string"}}, "required": ["query"]}}]
SYSTEM = ("Answer data platform questions from search_docs only. If a search finds nothing, rewrite the query with "
          "exact names. Follow references to other documents. Cite every claim as [chunk_id]. Never cite a chunk "
          "you did not retrieve.")
client = anthropic.Anthropic()

def run(question, max_steps=6):
    messages = [{"role": "user", "content": question}]
    for _ in range(max_steps):
        reply = client.messages.create(model="claude-sonnet-5-6", max_tokens=1000, system=SYSTEM,
                                       tools=TOOLS, messages=messages)
        messages.append({"role": "assistant", "content": reply.content})
        if reply.stop_reason != "tool_use":
            return next(b.text for b in reply.content if b.type == "text"), messages
        results = []
        for b in reply.content:
            if b.type != "tool_use":
                continue
            out = search_docs(**b.input)
            print("search:", b.input["query"], "->",
                  "none" if isinstance(out, dict) else [h["id"] for h in out])
            results.append({"type": "tool_result", "tool_use_id": b.id, "content": json.dumps(out)})
        messages.append({"role": "user", "content": results})
    return "stopped: step limit", messages

answer, messages = run("Who should I contact about finance.revenue_daily being wrong?")
# search: who owns revenue -> none
# search: finance.revenue_daily built from -> ['lineage/revenue_daily']
# search: raw.orders raw.refunds owner -> ['runbook/refunds_daily', 'runbook/orders_daily']
print(answer)
# finance.revenue_daily is built from raw.orders and raw.refunds [lineage/revenue_daily]. Contact #payments-data for orders [runbook/orders_daily] and #fin-eng for refunds [runbook/refunds_daily].
cited = set(re.findall(r"\[([\w/]+)\]", answer))
retrieved = {h["id"] for m in messages if m["role"] == "user" and isinstance(m["content"], list)
             for b in m["content"] for h in json.loads(b["content"]) if isinstance(h, dict)}
print("all citations retrieved:", cited <= retrieved)
# all citations retrieved: True
```
@@ Claude Agent SDK
The tool lives in an in-process MCP server and reaches the model as `mcp__docs__search_docs`. `max_turns=6` is the cap.

```python
import asyncio, json, re
from claude_agent_sdk import ClaudeAgentOptions, ResultMessage, create_sdk_mcp_server, query, tool

CHUNKS = {
    "lineage/revenue_daily": "finance.revenue_daily is built by the revenue_daily DAG from raw.orders and raw.refunds.",
    "runbook/orders_daily": "orders_daily loads raw.orders. Owner: payments data team, channel #payments-data.",
    "runbook/refunds_daily": "refunds_daily loads raw.refunds. Owner: finance engineering, channel #fin-eng.",
    "policy/retention": "Raw tables keep 400 days of partitions.",
}

def terms(text):
    return {w.strip(".") for w in re.findall(r"[a-z0-9_.]+", text.lower())}

def score(query, text):
    q, t = terms(query), terms(text)
    return len(q & t) / len(q) if q else 0.0

def find_chunks(query, k=2, min_score=0.5):
    """The retrieval function. It grades its own hits and says so when nothing is relevant."""
    hits = sorted(((score(query, t), cid, t) for cid, t in CHUNKS.items()), reverse=True)[:k]
    good = [{"id": cid, "text": t} for s, cid, t in hits if s >= min_score]
    return good or {"no_relevant_results": True, "hint": "use exact table or DAG names"}

SYSTEM = ("Answer data platform questions from search_docs only. If a search finds nothing, rewrite the query with "
          "exact names. Follow references to other documents. Cite every claim as [chunk_id]. Never cite a chunk "
          "you did not retrieve.")
retrieved = set()      # every chunk id the agent has actually seen

def log_search(query):
    out = find_chunks(query)
    print("search:", query, "->", "none" if isinstance(out, dict) else [h["id"] for h in out])
    if isinstance(out, list):
        retrieved.update(h["id"] for h in out)
    return json.dumps(out)

@tool("search_docs", "Search the data platform docs. Returns the best matching chunks with their ids, or no_relevant_results with a hint. Use exact table and DAG names.", {"query": str})
async def search_docs(args):
    return {"content": [{"type": "text", "text": log_search(args["query"])}]}

docs = create_sdk_mcp_server("docs", tools=[search_docs])      # the model sees it as mcp__docs__search_docs
options = ClaudeAgentOptions(model="claude-sonnet-5-6", system_prompt=SYSTEM, mcp_servers={"docs": docs},
                             allowed_tools=["mcp__docs__search_docs"], tools=[], max_turns=6)

async def run(question):
    answer = ""
    async for message in query(prompt=question, options=options):
        if isinstance(message, ResultMessage):
            answer = message.result
    return answer

answer = asyncio.run(run("Who should I contact about finance.revenue_daily being wrong?"))
# search: who owns revenue -> none
# search: finance.revenue_daily built from -> ['lineage/revenue_daily']
# search: raw.orders raw.refunds owner -> ['runbook/refunds_daily', 'runbook/orders_daily']

print(answer)
# finance.revenue_daily is built from raw.orders and raw.refunds [lineage/revenue_daily]. Contact #payments-data for orders [runbook/orders_daily] and #fin-eng for refunds [runbook/refunds_daily].
cited = set(re.findall(r"\[([\w/]+)\]", answer))
print("all citations retrieved:", cited <= retrieved)
# all citations retrieved: True
```
@@ LangGraph
`create_agent` runs the loop, and `recursion_limit` 13 allows six model calls.

```python
import json, re
from langchain.agents import create_agent
from langchain.tools import tool
from langchain_anthropic import ChatAnthropic

CHUNKS = {
    "lineage/revenue_daily": "finance.revenue_daily is built by the revenue_daily DAG from raw.orders and raw.refunds.",
    "runbook/orders_daily": "orders_daily loads raw.orders. Owner: payments data team, channel #payments-data.",
    "runbook/refunds_daily": "refunds_daily loads raw.refunds. Owner: finance engineering, channel #fin-eng.",
    "policy/retention": "Raw tables keep 400 days of partitions.",
}

def terms(text):
    return {w.strip(".") for w in re.findall(r"[a-z0-9_.]+", text.lower())}

def score(query, text):
    q, t = terms(query), terms(text)
    return len(q & t) / len(q) if q else 0.0

def find_chunks(query, k=2, min_score=0.5):
    """The retrieval function. It grades its own hits and says so when nothing is relevant."""
    hits = sorted(((score(query, t), cid, t) for cid, t in CHUNKS.items()), reverse=True)[:k]
    good = [{"id": cid, "text": t} for s, cid, t in hits if s >= min_score]
    return good or {"no_relevant_results": True, "hint": "use exact table or DAG names"}

SYSTEM = ("Answer data platform questions from search_docs only. If a search finds nothing, rewrite the query with "
          "exact names. Follow references to other documents. Cite every claim as [chunk_id]. Never cite a chunk "
          "you did not retrieve.")
retrieved = set()      # every chunk id the agent has actually seen

def log_search(query):
    out = find_chunks(query)
    print("search:", query, "->", "none" if isinstance(out, dict) else [h["id"] for h in out])
    if isinstance(out, list):
        retrieved.update(h["id"] for h in out)
    return json.dumps(out)

@tool
def search_docs(query: str) -> str:
    """Search the data platform docs. Returns the best matching chunks with their ids, or no_relevant_results with a hint. Use exact table and DAG names."""
    return log_search(query)

agent = create_agent(model=ChatAnthropic(model="claude-sonnet-5-6", max_tokens=1000), tools=[search_docs], system_prompt=SYSTEM)
result = agent.invoke({"messages": [{"role": "user", "content": "Who should I contact about finance.revenue_daily being wrong?"}]},
                      config={"recursion_limit": 13})        # at most six model calls
answer = result["messages"][-1].content
# search: who owns revenue -> none
# search: finance.revenue_daily built from -> ['lineage/revenue_daily']
# search: raw.orders raw.refunds owner -> ['runbook/refunds_daily', 'runbook/orders_daily']

print(answer)
# finance.revenue_daily is built from raw.orders and raw.refunds [lineage/revenue_daily]. Contact #payments-data for orders [runbook/orders_daily] and #fin-eng for refunds [runbook/refunds_daily].
cited = set(re.findall(r"\[([\w/]+)\]", answer))
print("all citations retrieved:", cited <= retrieved)
# all citations retrieved: True
```
@@ Google ADK
The docstring is the tool description, and `RunConfig(max_llm_calls=6)` is the cap.

```python
import asyncio, json, re
from google.adk.agents import Agent
from google.adk.agents.run_config import RunConfig
from google.adk.models.lite_llm import LiteLlm
from google.adk.runners import InMemoryRunner
from google.genai import types

CHUNKS = {
    "lineage/revenue_daily": "finance.revenue_daily is built by the revenue_daily DAG from raw.orders and raw.refunds.",
    "runbook/orders_daily": "orders_daily loads raw.orders. Owner: payments data team, channel #payments-data.",
    "runbook/refunds_daily": "refunds_daily loads raw.refunds. Owner: finance engineering, channel #fin-eng.",
    "policy/retention": "Raw tables keep 400 days of partitions.",
}

def terms(text):
    return {w.strip(".") for w in re.findall(r"[a-z0-9_.]+", text.lower())}

def score(query, text):
    q, t = terms(query), terms(text)
    return len(q & t) / len(q) if q else 0.0

def find_chunks(query, k=2, min_score=0.5):
    """The retrieval function. It grades its own hits and says so when nothing is relevant."""
    hits = sorted(((score(query, t), cid, t) for cid, t in CHUNKS.items()), reverse=True)[:k]
    good = [{"id": cid, "text": t} for s, cid, t in hits if s >= min_score]
    return good or {"no_relevant_results": True, "hint": "use exact table or DAG names"}

SYSTEM = ("Answer data platform questions from search_docs only. If a search finds nothing, rewrite the query with "
          "exact names. Follow references to other documents. Cite every claim as [chunk_id]. Never cite a chunk "
          "you did not retrieve.")
retrieved = set()      # every chunk id the agent has actually seen

def log_search(query):
    out = find_chunks(query)
    print("search:", query, "->", "none" if isinstance(out, dict) else [h["id"] for h in out])
    if isinstance(out, list):
        retrieved.update(h["id"] for h in out)
    return json.dumps(out)

def search_docs(query: str) -> str:
    """Search the data platform docs. Returns the best matching chunks with their ids, or no_relevant_results with a hint. Use exact table and DAG names.

    Args:
        query: What to look for.
    """
    return log_search(query)

agent = Agent(name="docs_agent", model=LiteLlm(model="anthropic/claude-sonnet-5-6", max_tokens=1000),
              instruction=SYSTEM, tools=[search_docs])

async def run(question):
    runner = InMemoryRunner(agent=agent, app_name="docs")
    session = await runner.session_service.create_session(app_name="docs", user_id="de")
    message = types.Content(role="user", parts=[types.Part(text=question)])
    answer = ""
    async for event in runner.run_async(user_id="de", session_id=session.id, new_message=message,
                                        run_config=RunConfig(max_llm_calls=6)):
        if event.is_final_response():
            answer = event.content.parts[0].text
    return answer

answer = asyncio.run(run("Who should I contact about finance.revenue_daily being wrong?"))
# search: who owns revenue -> none
# search: finance.revenue_daily built from -> ['lineage/revenue_daily']
# search: raw.orders raw.refunds owner -> ['runbook/refunds_daily', 'runbook/orders_daily']

print(answer)
# finance.revenue_daily is built from raw.orders and raw.refunds [lineage/revenue_daily]. Contact #payments-data for orders [runbook/orders_daily] and #fin-eng for refunds [runbook/refunds_daily].
cited = set(re.findall(r"\[([\w/]+)\]", answer))
print("all citations retrieved:", cited <= retrieved)
# all citations retrieved: True
```
@@ OpenAI Agents SDK
`@function_tool` reads the docstring, and `max_turns=6` is the cap.

```python
import asyncio, json, re
from agents import Agent, ModelSettings, Runner, function_tool, set_tracing_disabled
from agents.extensions.models.litellm_model import LitellmModel

CHUNKS = {
    "lineage/revenue_daily": "finance.revenue_daily is built by the revenue_daily DAG from raw.orders and raw.refunds.",
    "runbook/orders_daily": "orders_daily loads raw.orders. Owner: payments data team, channel #payments-data.",
    "runbook/refunds_daily": "refunds_daily loads raw.refunds. Owner: finance engineering, channel #fin-eng.",
    "policy/retention": "Raw tables keep 400 days of partitions.",
}

def terms(text):
    return {w.strip(".") for w in re.findall(r"[a-z0-9_.]+", text.lower())}

def score(query, text):
    q, t = terms(query), terms(text)
    return len(q & t) / len(q) if q else 0.0

def find_chunks(query, k=2, min_score=0.5):
    """The retrieval function. It grades its own hits and says so when nothing is relevant."""
    hits = sorted(((score(query, t), cid, t) for cid, t in CHUNKS.items()), reverse=True)[:k]
    good = [{"id": cid, "text": t} for s, cid, t in hits if s >= min_score]
    return good or {"no_relevant_results": True, "hint": "use exact table or DAG names"}

SYSTEM = ("Answer data platform questions from search_docs only. If a search finds nothing, rewrite the query with "
          "exact names. Follow references to other documents. Cite every claim as [chunk_id]. Never cite a chunk "
          "you did not retrieve.")
set_tracing_disabled(True)
retrieved = set()      # every chunk id the agent has actually seen

def log_search(query):
    out = find_chunks(query)
    print("search:", query, "->", "none" if isinstance(out, dict) else [h["id"] for h in out])
    if isinstance(out, list):
        retrieved.update(h["id"] for h in out)
    return json.dumps(out)

@function_tool
def search_docs(query: str) -> str:
    """Search the data platform docs. Returns the best matching chunks with their ids, or no_relevant_results with a hint. Use exact table and DAG names.

    Args:
        query: What to look for.
    """
    return log_search(query)

agent = Agent(name="Docs agent", instructions=SYSTEM, tools=[search_docs],
              model=LitellmModel(model="anthropic/claude-sonnet-5-6"), model_settings=ModelSettings(max_tokens=1000))
result = asyncio.run(Runner.run(agent, "Who should I contact about finance.revenue_daily being wrong?", max_turns=6))
answer = result.final_output
# search: who owns revenue -> none
# search: finance.revenue_daily built from -> ['lineage/revenue_daily']
# search: raw.orders raw.refunds owner -> ['runbook/refunds_daily', 'runbook/orders_daily']

print(answer)
# finance.revenue_daily is built from raw.orders and raw.refunds [lineage/revenue_daily]. Contact #payments-data for orders [runbook/orders_daily] and #fin-eng for refunds [runbook/refunds_daily].
cited = set(re.findall(r"\[([\w/]+)\]", answer))
print("all citations retrieved:", cited <= retrieved)
# all citations retrieved: True
```
@@ CrewAI
The question is the task description, the answer is `.raw`, and `max_iter=6` is the cap.

```python
import json, re
from crewai import Agent, Crew, LLM, Task
from crewai.tools import tool

CHUNKS = {
    "lineage/revenue_daily": "finance.revenue_daily is built by the revenue_daily DAG from raw.orders and raw.refunds.",
    "runbook/orders_daily": "orders_daily loads raw.orders. Owner: payments data team, channel #payments-data.",
    "runbook/refunds_daily": "refunds_daily loads raw.refunds. Owner: finance engineering, channel #fin-eng.",
    "policy/retention": "Raw tables keep 400 days of partitions.",
}

def terms(text):
    return {w.strip(".") for w in re.findall(r"[a-z0-9_.]+", text.lower())}

def score(query, text):
    q, t = terms(query), terms(text)
    return len(q & t) / len(q) if q else 0.0

def find_chunks(query, k=2, min_score=0.5):
    """The retrieval function. It grades its own hits and says so when nothing is relevant."""
    hits = sorted(((score(query, t), cid, t) for cid, t in CHUNKS.items()), reverse=True)[:k]
    good = [{"id": cid, "text": t} for s, cid, t in hits if s >= min_score]
    return good or {"no_relevant_results": True, "hint": "use exact table or DAG names"}

SYSTEM = ("Answer data platform questions from search_docs only. If a search finds nothing, rewrite the query with "
          "exact names. Follow references to other documents. Cite every claim as [chunk_id]. Never cite a chunk "
          "you did not retrieve.")
retrieved = set()      # every chunk id the agent has actually seen

def log_search(query):
    out = find_chunks(query)
    print("search:", query, "->", "none" if isinstance(out, dict) else [h["id"] for h in out])
    if isinstance(out, list):
        retrieved.update(h["id"] for h in out)
    return json.dumps(out)

@tool("search_docs")
def search_docs(query: str) -> str:
    """Search the data platform docs. Returns the best matching chunks with their ids, or no_relevant_results with a hint. Use exact table and DAG names."""
    return log_search(query)

docs_agent = Agent(role="Data platform docs agent", goal=SYSTEM, backstory="You answer only from what search_docs returns.",
                   llm=LLM(model="anthropic/claude-sonnet-5-6", max_tokens=1000), tools=[search_docs], max_iter=6)
task = Task(description="Who should I contact about finance.revenue_daily being wrong?", expected_output="A short answer with [chunk_id] citations.", agent=docs_agent)
answer = Crew(agents=[docs_agent], tasks=[task]).kickoff().raw
# search: who owns revenue -> none
# search: finance.revenue_daily built from -> ['lineage/revenue_daily']
# search: raw.orders raw.refunds owner -> ['runbook/refunds_daily', 'runbook/orders_daily']

print(answer)
# finance.revenue_daily is built from raw.orders and raw.refunds [lineage/revenue_daily]. Contact #payments-data for orders [runbook/orders_daily] and #fin-eng for refunds [runbook/refunds_daily].
cited = set(re.findall(r"\[([\w/]+)\]", answer))
print("all citations retrieved:", cited <= retrieved)
# all citations retrieved: True
```
@@ PydanticAI
`@agent.tool_plain` registers the tool, and `UsageLimits(request_limit=6)` is the cap.

```python
import json, re
from pydantic_ai import Agent
from pydantic_ai.usage import UsageLimits

CHUNKS = {
    "lineage/revenue_daily": "finance.revenue_daily is built by the revenue_daily DAG from raw.orders and raw.refunds.",
    "runbook/orders_daily": "orders_daily loads raw.orders. Owner: payments data team, channel #payments-data.",
    "runbook/refunds_daily": "refunds_daily loads raw.refunds. Owner: finance engineering, channel #fin-eng.",
    "policy/retention": "Raw tables keep 400 days of partitions.",
}

def terms(text):
    return {w.strip(".") for w in re.findall(r"[a-z0-9_.]+", text.lower())}

def score(query, text):
    q, t = terms(query), terms(text)
    return len(q & t) / len(q) if q else 0.0

def find_chunks(query, k=2, min_score=0.5):
    """The retrieval function. It grades its own hits and says so when nothing is relevant."""
    hits = sorted(((score(query, t), cid, t) for cid, t in CHUNKS.items()), reverse=True)[:k]
    good = [{"id": cid, "text": t} for s, cid, t in hits if s >= min_score]
    return good or {"no_relevant_results": True, "hint": "use exact table or DAG names"}

SYSTEM = ("Answer data platform questions from search_docs only. If a search finds nothing, rewrite the query with "
          "exact names. Follow references to other documents. Cite every claim as [chunk_id]. Never cite a chunk "
          "you did not retrieve.")
retrieved = set()      # every chunk id the agent has actually seen

def log_search(query):
    out = find_chunks(query)
    print("search:", query, "->", "none" if isinstance(out, dict) else [h["id"] for h in out])
    if isinstance(out, list):
        retrieved.update(h["id"] for h in out)
    return json.dumps(out)

agent = Agent("anthropic:claude-sonnet-5-6", instructions=SYSTEM, model_settings={"max_tokens": 1000})

@agent.tool_plain
def search_docs(query: str) -> str:
    """Search the data platform docs. Returns the best matching chunks with their ids, or no_relevant_results with a hint. Use exact table and DAG names."""
    return log_search(query)

result = agent.run_sync("Who should I contact about finance.revenue_daily being wrong?", usage_limits=UsageLimits(request_limit=6))
answer = result.output
# search: who owns revenue -> none
# search: finance.revenue_daily built from -> ['lineage/revenue_daily']
# search: raw.orders raw.refunds owner -> ['runbook/refunds_daily', 'runbook/orders_daily']

print(answer)
# finance.revenue_daily is built from raw.orders and raw.refunds [lineage/revenue_daily]. Contact #payments-data for orders [runbook/orders_daily] and #fin-eng for refunds [runbook/refunds_daily].
cited = set(re.findall(r"\[([\w/]+)\]", answer))
print("all citations retrieved:", cited <= retrieved)
# all citations retrieved: True
```
@@ Microsoft Agent Framework
The cap is `function_invocation_configuration["max_iterations"]` on the client.

```python
import asyncio, json, re
from agent_framework import Agent, tool
from agent_framework.anthropic import AnthropicClient

CHUNKS = {
    "lineage/revenue_daily": "finance.revenue_daily is built by the revenue_daily DAG from raw.orders and raw.refunds.",
    "runbook/orders_daily": "orders_daily loads raw.orders. Owner: payments data team, channel #payments-data.",
    "runbook/refunds_daily": "refunds_daily loads raw.refunds. Owner: finance engineering, channel #fin-eng.",
    "policy/retention": "Raw tables keep 400 days of partitions.",
}

def terms(text):
    return {w.strip(".") for w in re.findall(r"[a-z0-9_.]+", text.lower())}

def score(query, text):
    q, t = terms(query), terms(text)
    return len(q & t) / len(q) if q else 0.0

def find_chunks(query, k=2, min_score=0.5):
    """The retrieval function. It grades its own hits and says so when nothing is relevant."""
    hits = sorted(((score(query, t), cid, t) for cid, t in CHUNKS.items()), reverse=True)[:k]
    good = [{"id": cid, "text": t} for s, cid, t in hits if s >= min_score]
    return good or {"no_relevant_results": True, "hint": "use exact table or DAG names"}

SYSTEM = ("Answer data platform questions from search_docs only. If a search finds nothing, rewrite the query with "
          "exact names. Follow references to other documents. Cite every claim as [chunk_id]. Never cite a chunk "
          "you did not retrieve.")
retrieved = set()      # every chunk id the agent has actually seen

def log_search(query):
    out = find_chunks(query)
    print("search:", query, "->", "none" if isinstance(out, dict) else [h["id"] for h in out])
    if isinstance(out, list):
        retrieved.update(h["id"] for h in out)
    return json.dumps(out)

@tool(approval_mode="never_require")
def search_docs(query: str) -> str:
    """Search the data platform docs. Returns the best matching chunks with their ids, or no_relevant_results with a hint. Use exact table and DAG names."""
    return log_search(query)

client = AnthropicClient(model="claude-sonnet-5-6")
client.function_invocation_configuration["max_iterations"] = 6        # tool-loop rounds per run
agent = Agent(client=client, name="docs_agent", instructions=SYSTEM, tools=[search_docs],
              default_options={"max_tokens": 1000})
answer = asyncio.run(agent.run("Who should I contact about finance.revenue_daily being wrong?")).text
# search: who owns revenue -> none
# search: finance.revenue_daily built from -> ['lineage/revenue_daily']
# search: raw.orders raw.refunds owner -> ['runbook/refunds_daily', 'runbook/orders_daily']

print(answer)
# finance.revenue_daily is built from raw.orders and raw.refunds [lineage/revenue_daily]. Contact #payments-data for orders [runbook/orders_daily] and #fin-eng for refunds [runbook/refunds_daily].
cited = set(re.findall(r"\[([\w/]+)\]", answer))
print("all citations retrieved:", cited <= retrieved)
# all citations retrieved: True
```
:::

> **Tip:** How the framework tabs were checked. All eight tabs made the same three searches (one empty, two hits) and printed the same answer and the same citation check. Every tab was run against the scripted local Messages API server from [Same task, every framework](#rosetta) (no key, no paid call), so request building and response parsing are real while the replies are scripted. Checked against the official documentation on 2026-12-29 (the calls reuse the pages already checked for [Same task, every framework](#rosetta)). Python 3.12.13 with `anthropic` 2.25.0, `claude-agent-sdk` 0.2.205, `langchain` 1.7.1, `langchain-anthropic` 1.9.3, `langgraph` 1.3.6, `google-adk` 2.17.1, `litellm` 1.115.1, `openai-agents` 0.30.0, `pydantic-ai` 2.85.0 and `agent-framework-core` 1.29.0 (with `agent-framework-anthropic` 1.0.0b261215 and `agent-framework-orchestrations` 1.4.2); CrewAI 1.15.56 ran in its own environment. Tabs run with the real API need `ANTHROPIC_API_KEY`.

Needs `ANTHROPIC_API_KEY`. The printed lines are real output of this code on `anthropic` 2.14.0 against a scripted local HTTP transport that played the three searches and the final answer (four `claude-sonnet-5-6` requests; the retrieval tool and the citation check ran for real). A live Sonnet picks its own queries, so the first search may already use exact names and skip the empty result; the grading in the tool and the citation check do the same work either way. For a free run, use a Gemini or Ollama model through `make_model` in [Building agents with real models](#realmodels).

Four mechanisms are at work, and each maps to a research method:

- **Grading in the tool.** Low-scoring hits are not returned. An empty result with a hint is better than five irrelevant passages, because the model treats retrieved text as evidence. Corrective RAG (CRAG, Yan et al., 2024) formalises this: a retrieval evaluator labels results correct, ambiguous or incorrect, and incorrect results trigger a different search.
- **Query rewriting.** The second query uses exact names. Models write better search queries than users do, especially when told to use identifiers. HyDE (Gao et al., 2022) is a related trick: write a hypothetical answer and search with its embedding.
- **Multi-hop retrieval.** The third query exists only because of what the second returned. IRCoT (Trivedi et al., 2022) interleaves reasoning steps with retrieval this way, and it is what a ReAct agent does naturally.
- **Self-check.** The citation check runs in code. Self-RAG (Asai et al., 2023) trains a model to emit reflection tokens deciding when to retrieve and whether its output is supported; in practice most teams use a separate check step or a judge model.

**The same loop as a graph.** When you want the control flow fixed (retrieve, grade, rewrite at most twice, then answer or give up), write it as a LangGraph graph with a conditional edge rather than leaving it all to the model. The grading and rewriting functions would be model calls; here they are plain functions (checked with `langgraph` 1.2.24):

```python
from typing import TypedDict
from langgraph.graph import StateGraph, START, END

DOCS = {"lineage/revenue_daily": "finance.revenue_daily is built from raw.orders and raw.refunds",
        "policy/retention": "raw tables keep 400 days of partitions"}

class RAG(TypedDict, total=False):
    question: str
    query: str
    hits: list[str]
    rewrites: int
    answer: str

def retrieve(s: RAG) -> dict:
    q = set(s.get("query", s["question"]).lower().split())
    return {"hits": [k for k, t in DOCS.items() if len(q & set(t.split())) >= 2]}

def grade(s: RAG) -> str:                       # conditional edge: relevant, rewrite or give up
    if s["hits"]:
        return "generate"
    return "rewrite" if s.get("rewrites", 0) < 2 else "give_up"

def rewrite(s: RAG) -> dict:                    # in a real app: a model call that rewrites the query
    return {"query": "finance.revenue_daily built from", "rewrites": s.get("rewrites", 0) + 1}

def generate(s: RAG) -> dict:
    return {"answer": f"Answer grounded in {s['hits']}"}

def give_up(s: RAG) -> dict:
    return {"answer": "I could not find this in the documentation."}

g = StateGraph(RAG)
for name, fn in [("retrieve", retrieve), ("rewrite", rewrite), ("generate", generate), ("give_up", give_up)]:
    g.add_node(name, fn)
g.add_edge(START, "retrieve")
g.add_conditional_edges("retrieve", grade, ["generate", "rewrite", "give_up"])
g.add_edge("rewrite", "retrieve")
g.add_edge("generate", END)
g.add_edge("give_up", END)
app = g.compile()

out = app.invoke({"question": "where does revenue come from?"})
print(out["rewrites"], out["answer"])
# 1 Answer grounded in ['lineage/revenue_daily']
print(app.invoke({"question": "who approves budget?", "rewrites": 2})["answer"])
# I could not find this in the documentation.
```

This is a workflow with a bounded loop; the ReAct version above is an agent. Both are agentic RAG. The graph is easier to test and cost; the agent handles questions you did not anticipate.

> **Pitfall:** Unbounded search loops. An agent that never finds what it wants will search forever, rewording the same query. Cap retrieval calls per question, detect repeated queries, and make "I could not find this" an acceptable, well-formatted answer.

> **Tip:** Write the search tool's description for the model: what the corpus contains, what it does not, and how to query it ("use exact table or DAG names; one topic per query"). That description is the cheapest query-rewriting improvement you will make.

::: deeper
**Routing between sources.** Real agents have several retrieval tools: documentation search, a catalog lookup by table name, a ticket search, a SQL tool for numbers, web search. Routing can be the model's choice (tool descriptions do the work), a classifier in front, or both. Keep tools distinct: two overlapping search tools confuse the model.

**Decomposition.** For comparative or compound questions ("How do the retention rules for raw and curated tables differ?"), the agent splits the question into sub-queries, retrieves for each, and combines. This is the orchestrator-workers pattern applied to retrieval, and it parallelises well.

**Agentic search versus vector RAG.** Coding agents have shown that a capable model with plain tools (`grep`, `glob`, file reads) can outperform embedding retrieval on code, because exact matching and navigation suit structured text and there is no index to go stale. For large prose corpora, embeddings still win. Many agents combine them: vector search to find candidates, exact tools to read and verify.

**Cost and latency.** Each hop is a model call plus a retrieval call. Mitigations: parallel searches when sub-queries are independent, a cheaper model for query rewriting and grading, caching of retrieval results per query, and an early exit when the first retrieval is clearly sufficient (high scores, simple question).

**Evaluating agentic RAG.** Evaluate the trajectory, not just the answer: did it retrieve the right documents, how many calls did it make, did it stop when it should, did it say "not found" when the answer was absent? Include unanswerable questions in your test set; an agent that always finds something is a hallucination risk ([Evaluation and observability](#eval)).

> **Interview:** "What is agentic RAG and when would you use it over standard RAG?" In agentic RAG the model controls retrieval through tools: it decides whether to search, rewrites queries, chooses sources, retrieves iteratively for multi-hop questions, grades results and checks its answer before replying. I would use it for open, multi-step questions over several sources, such as incident investigation; for simple lookups I would keep one-shot RAG because it is cheaper, faster and easier to evaluate. Either way I would cap retrieval calls and make "not found" a valid answer.

> **Interview:** "How do you stop a RAG agent from answering from irrelevant documents?" Grade retrieval: a score threshold or a grader model in the tool, so irrelevant hits are dropped and the tool says nothing relevant was found; instructions to answer only from sources and say when the answer is missing; a citation check in code; unanswerable questions in the evaluation set to measure how often it invents answers.
:::

::: check
?? Name three things the agent decides in agentic RAG that a fixed pipeline decides for it.
Whether to retrieve at all, what query to send (rewriting), which source or tool to use, how many retrieval rounds to do (multi-hop), and when to stop or say it does not know.

?? Why should a search tool return "no relevant results" rather than its best five hits when scores are low?
The model treats retrieved text as evidence and will use whatever it gets. An explicit empty result prompts a rewrite or an honest "not found" instead of an answer built on irrelevant passages.

?? What is multi-hop retrieval? Give a data platform example.
Retrieval where the second query depends on what the first returned. Example: find which tables feed `finance.revenue_daily` (lineage doc), then find who owns the jobs that load those tables (runbooks).
:::

::: resources
- Paper: [Self-RAG: Learning to Retrieve, Generate, and Critique through Self-Reflection](https://arxiv.org/abs/2310.11511) · deciding when to retrieve and checking support
- Paper: [Corrective Retrieval Augmented Generation](https://arxiv.org/abs/2401.15884) · grading retrieval and correcting bad results
- Paper: [Interleaving Retrieval with Chain-of-Thought Reasoning (IRCoT)](https://arxiv.org/abs/2212.10509) · multi-hop retrieval guided by reasoning steps
- Paper: [Precise Zero-Shot Dense Retrieval without Relevance Labels (HyDE)](https://arxiv.org/abs/2212.10496) · searching with a hypothetical answer
- Paper: [Agentic Retrieval-Augmented Generation: A Survey](https://arxiv.org/abs/2501.09136) · patterns and architectures of agentic RAG
- Docs: [Workflows and agents in LangGraph](https://docs.langchain.com/oss/python/langgraph/workflows-agents) · building retrieval loops as graphs or agents
- Video: [RAG Explained: From BM25 to Agentic RAG | Stanford CS329Z Lecture 3 with Diyi Yang (Stanford Online)](https://www.youtube.com/watch?v=psLc-46GqY0) · CS329Z lecture 3 on RAG
:::

### Hybrid search, reranking and evaluation of retrieval

::: plain
Two librarians search the same shelves. One matches exact words: ask for error ERR-1102 and she finds the page that says ERR-1102, but ask about "slow deliveries" and she misses the page that says "delayed files". The other understands meaning: she finds the delayed-files page but has no idea what ERR-1102 is. Hybrid search asks both and merges their lists. A reranker is a senior librarian who reads the top twenty carefully and puts them in the right order. Evaluation is checking, on questions with known answers, how often the right page made the list.
:::

**Two kinds of retrieval.** **Lexical** search (BM25, the classic search-engine ranking) scores documents by the query words they contain, weighted by how rare each word is across the corpus and normalised by document length. It is exact, fast, needs no model and is excellent for identifiers: error codes, table names, ticket numbers, product SKUs. **Dense** search (embeddings) scores by vector similarity, so it matches meaning across different wording ("slow" and "delayed") but blurs exact tokens it has never learned. Each fails where the other succeeds, which is why most production systems run both.

**Hybrid search and fusion.** Run both retrievers and combine the ranked lists. Scores from the two are on different scales (BM25 is unbounded, cosine is between minus one and one), so the common way to combine them is **reciprocal rank fusion (RRF)**: each document gets the sum of `1 / (k + rank)` over the lists it appears in, with `k` usually 60. It uses only ranks, needs no tuning and is hard to beat (Cormack et al., 2009). The alternative, a weighted sum of normalised scores, can do better when tuned on labelled data.

**Reranking.** First-stage retrievers embed the query and each document separately (bi-encoders), which is fast but coarse. A **reranker** (cross-encoder) reads the query and one candidate together and outputs a relevance score. It is much more accurate and much slower, so it runs only on the top 20 to 100 candidates. Options you can self-host include open cross-encoder models such as `BAAI/bge-reranker-v2-m3` (run with `sentence-transformers`' `CrossEncoder` class or served next to the embedding model) and a general open-weight LLM as a judge for small candidate sets; hosted rerank APIs (Cohere, Voyage, and Google's ranking API) exist too. Late-interaction models such as ColBERT sit in between.

**Measuring it.** You cannot improve retrieval you do not measure. Build a labelled set: real questions, each with the chunks that answer it. Then compute:

| Metric | Question it answers | Formula, informally |
|---|---|---|
| Recall@k | Did the right chunks make the top k? | Relevant found in top k / all relevant |
| Precision@k | How much of the top k is useful? | Relevant in top k / k |
| MRR | How high is the first relevant result? | Mean of 1 / rank of first relevant |
| nDCG@k | Is the ranking good, with graded relevance? | Discounted gain normalised by the ideal ranking |
| Hit rate@k | Did at least one relevant chunk appear? | Fraction of queries with any hit |

For RAG, **recall@k at the k you feed the model** matters most: a chunk that is not retrieved cannot be used. Precision matters for cost and distraction.

**From scratch.** The code implements BM25, a toy dense retriever, RRF and a stand-in reranker, then evaluates all four on a labelled set of four questions. The toy dense retriever maps words to shared concepts ("late", "delayed" and "slow" all map to `delay`), which mimics how real embeddings place synonyms close together; it knows nothing about error codes, which mimics their weakness on identifiers.

```python
import math, re
from collections import Counter

DOCS = {
    "d1": "orders_daily sensor times out when the PSP settlement file is delayed",
    "d2": "error ERR-1102 quota exceeded on the eu-billing resource group",
    "d3": "refunds are restated every Monday so weekly counts change",
    "d4": "how to request access to a Trino catalog",
    "d5": "query quota and resource group sizing for the payments catalog",
    "d6": "late arriving data handling with watermarks in streaming jobs",
    "d7": "error ERR-1103 permission denied on catalog finance",
    "d8": "the settlement file from the payment provider lands in MinIO at 05:50",
}
STOP = {"the", "is", "a", "on", "to", "of", "in", "when", "so", "how", "with", "and", "at", "from"}
def tok(text):
    return [w for w in re.findall(r"[a-z0-9_-]+", text.lower()) if w not in STOP]

# ---- BM25 (Okapi), from scratch ----
class BM25:
    def __init__(self, docs, k1=1.5, b=0.75):
        self.ids = list(docs); self.toks = {i: tok(t) for i, t in docs.items()}
        self.avgdl = sum(map(len, self.toks.values())) / len(docs)
        df = Counter(w for t in self.toks.values() for w in set(t))
        n = len(docs)
        self.idf = {w: math.log(1 + (n - f + 0.5) / (f + 0.5)) for w, f in df.items()}
        self.k1, self.b = k1, b
    def score(self, query, i):
        tf, dl = Counter(self.toks[i]), len(self.toks[i])
        return sum(self.idf.get(w, 0) * tf[w] * (self.k1 + 1) /
                   (tf[w] + self.k1 * (1 - self.b + self.b * dl / self.avgdl)) for w in tok(query))
    def search(self, query, k=3):
        scored = [(self.score(query, i), i) for i in self.ids]
        return [i for s, i in sorted(scored, reverse=True) if s > 0][:k]

# ---- toy dense retriever: words map to shared concepts, so synonyms land close ----
CONCEPTS = {"late": "delay", "delayed": "delay", "slow": "delay", "times": "delay",
            "psp": "provider", "provider": "provider", "payment": "provider",
            "file": "file", "settlement": "file", "quota": "limit", "limit": "limit",
            "access": "permission", "permission": "permission", "denied": "permission"}
def embed(text):
    return Counter(CONCEPTS[w] for w in tok(text) if w in CONCEPTS)
def cos(a, b):
    dot = sum(a[k] * b[k] for k in a)
    return dot / (math.sqrt(sum(v * v for v in a.values())) * math.sqrt(sum(v * v for v in b.values())) or 1)
def dense_search(query, k=3):
    q = embed(query)
    scored = [(cos(q, embed(t)), i) for i, t in DOCS.items()]
    return [i for s, i in sorted(scored, reverse=True) if s > 0][:k]

# ---- hybrid: reciprocal rank fusion ----
def rrf(*rankings, k=60):
    scores = Counter()
    for ranking in rankings:
        for rank, doc in enumerate(ranking, 1):
            scores[doc] += 1 / (k + rank)
    return [d for d, _ in scores.most_common()]

# ---- evaluation on a small labelled set ----
QRELS = {   # query -> relevant documents (labelled by hand)
    "is the settlement data late today": {"d1", "d8"},
    "ERR-1102": {"d2"},
    "permission denied on catalog": {"d7", "d4"},
    "payment provider delivery is slow": {"d1", "d8"},
}
def recall_at(ranked, rel, k): return len(set(ranked[:k]) & rel) / len(rel)
def mrr(ranked, rel): return next((1 / r for r, d in enumerate(ranked, 1) if d in rel), 0.0)

bm25 = BM25(DOCS)
def rerank(query, candidates):
    """Stand-in for a cross-encoder: scores each (query, document) pair together."""
    qc, qt = set(embed(query)), set(tok(query))
    def pair_score(i):
        coverage = len(qc & set(embed(DOCS[i]))) / (len(qc) or 1)     # meaning: concepts covered
        exact = len(qt & set(tok(DOCS[i]))) / len(qt)                 # wording: exact terms
        return coverage + exact
    return sorted(candidates, key=pair_score, reverse=True)

systems = {
    "bm25":   lambda q: bm25.search(q, k=5),
    "dense":  lambda q: dense_search(q, k=5),
    "hybrid": lambda q: rrf(bm25.search(q, k=5), dense_search(q, k=5)),
    "hybrid+rerank": lambda q: rerank(q, rrf(bm25.search(q, k=5), dense_search(q, k=5))),
}
for name, search in systems.items():
    r = [recall_at(search(q), rel, 2) for q, rel in QRELS.items()]
    m = [mrr(search(q), rel) for q, rel in QRELS.items()]
    print(f"{name:13s} recall@2={sum(r)/len(r):.2f} MRR={sum(m)/len(m):.2f}")
# bm25          recall@2=0.75 MRR=0.88
# dense         recall@2=0.62 MRR=0.75
# hybrid        recall@2=0.88 MRR=0.88
# hybrid+rerank recall@2=0.88 MRR=1.00
for q in ["is the settlement data late today", "ERR-1102", "payment provider delivery is slow"]:
    print(q[:12], {n: s(q)[:2] for n, s in systems.items()})
# is the settl {'bm25': ['d6', 'd8'], 'dense': ['d1', 'd6'], 'hybrid': ['d6', 'd1'], 'hybrid+rerank': ['d1', 'd6']}
# ERR-1102 {'bm25': ['d2'], 'dense': [], 'hybrid': ['d2'], 'hybrid+rerank': ['d2']}
# payment prov {'bm25': ['d8'], 'dense': ['d8', 'd1'], 'hybrid': ['d8', 'd1'], 'hybrid+rerank': ['d8', 'd1']}
```

Read the per-query rows. BM25 finds the error code that the dense retriever cannot see at all, and on "payment provider delivery is slow" it finds only one of the two relevant documents, because the other says "PSP" and "delayed". The dense retriever finds both by meaning. Hybrid takes the best of each, lifting recall@2 above either alone. On "is the settlement data late today" both retrievers like the streaming watermarks document (it literally says "late"), and fusion leaves it first; the reranker, which looks at the query and each candidate together, moves the relevant document to the top, which is what lifts MRR to 1.0. Four questions are not an evaluation, but the shape of these results is typical.

> **Pitfall:** Evaluating only the final answer. When a RAG answer is wrong you need to know whether retrieval missed the chunk or the model misused it. Measure retrieval (recall@k) and generation (faithfulness, answer correctness) separately, on the same labelled set.

> **Tip:** Start the labelled set from production logs: questions people actually asked, with the chunks a human marked as answering them. Fifty to a hundred questions, including some with no answer in the corpus, are enough to compare chunking, hybrid weights and rerankers.

::: deeper
**BM25 in one paragraph.** For each query term, BM25 multiplies an inverse document frequency (rare terms count more) by a saturating term-frequency factor (the tenth occurrence adds little) normalised by document length relative to the average (parameter `b`, about 0.75). `k1` (about 1.2 to 2) controls saturation. It has been the strong baseline of information retrieval for decades, and BEIR (Thakur et al., 2021) showed it still beats many dense models out of domain. Tokenisation decisions (lowercasing, keeping `ERR-1102` as one token, stemming) matter as much as the formula.

**Where hybrid lives.** PostgreSQL combines full-text search (`tsvector`, `ts_rank`) with pgvector in one SQL query, fusing the two ranked lists with RRF in a CTE; Qdrant stores dense and sparse vectors on the same point and fuses them with RRF in one query; Milvus has BM25 full-text search and sparse vectors next to dense ones, combined by `hybrid_search` with an RRF ranker; OpenSearch runs a `hybrid` query that normalises or rank-fuses BM25 and k-NN scores in a search pipeline. The last topic of this group shows Qdrant's version. You can also fuse in application code, as above.

**Contextual retrieval.** Anthropic's contextual retrieval adds a model-written sentence of context to each chunk before both embedding and BM25 indexing, then fuses and reranks. In their tests, each step reduced retrieval failures further, and the combination roughly two-thirds of them. The lesson generalises: fix chunk context first, then add hybrid, then rerank.

**LLM judges for retrieval and RAG.** Labelling relevance by hand does not scale. An LLM judge can grade (query, chunk) relevance and (answer, sources) faithfulness; frameworks such as Ragas package metrics like context precision, context recall and faithfulness. Calibrate any judge against human labels on a sample before trusting it ([Evaluation and observability](#eval)).

**Latency budget.** Typical numbers: BM25 and ANN search in milliseconds, a cross-encoder rerank of 50 candidates in tens to hundreds of milliseconds, an LLM rerank in seconds. For an interactive agent, rerank fewer candidates or serve the reranker on a GPU; for batch, rerank generously.

> **Interview:** "Why use hybrid search instead of only embeddings?" Dense retrieval handles paraphrase but misses exact tokens such as error codes, table names and IDs, which matter a lot in technical corpora; BM25 is the opposite. Running both and fusing with reciprocal rank fusion gets the strengths of each without score calibration, and a cross-encoder reranker on the top candidates fixes the ordering. I would prove it on a labelled set with recall@k and MRR.

> **Interview:** "How do you evaluate a retrieval system for RAG?" A labelled set of real questions with relevant chunks (including unanswerable questions); recall@k at the k given to the model as the main metric, plus MRR or nDCG for ranking quality and precision for cost; generation measured separately for faithfulness and correctness; every change (chunking, embeddings, hybrid, reranker) compared on the same set, and production monitored with sampled judge scores and user feedback.
:::

::: check
?? Why does reciprocal rank fusion use ranks instead of scores?
BM25 scores and cosine similarities are on different, uncalibrated scales; ranks are comparable across retrievers, so RRF needs no normalisation or tuning.

?? Why does a reranker run only on the top candidates?
A cross-encoder reads the query and each document together, which is accurate but too slow to run over the whole corpus. The first stage narrows to a few dozen candidates cheaply; the reranker orders them well.

?? Your RAG recall@5 is 0.6 and answers are often wrong. Where do you look first?
Retrieval: 40% of the time the needed chunk never reaches the model. Check chunking and chunk context, add hybrid search for identifiers, raise k with a reranker, then re-measure before touching the prompt.
:::

::: resources
- Paper: [Reciprocal Rank Fusion outperforms Condorcet and individual rank learning methods](https://plg.uwaterloo.ca/~gvcormac/cormacksigir09-rrf.pdf) · the original RRF paper
- Paper: [BEIR: A Heterogeneous Benchmark for Zero-shot Evaluation of Information Retrieval Models](https://arxiv.org/abs/2104.08663) · BM25 versus dense models across domains
- Paper: [ColBERT: Efficient and Effective Passage Search via Contextualized Late Interaction](https://arxiv.org/abs/2004.12832) · late interaction between bi-encoders and cross-encoders
- Blog: [Introducing Contextual Retrieval](https://www.anthropic.com/news/contextual-retrieval) · contextual chunks, hybrid BM25 and reranking measured together
- Repo: [bge-reranker-v2-m3](https://huggingface.co/BAAI/bge-reranker-v2-m3) · an open multilingual cross-encoder reranker you can host
- Docs: [Cross-encoder usage](https://sbert.net/docs/cross_encoder/usage/usage.html) · reranking candidates with `CrossEncoder` in sentence-transformers
- Paper: [Ragas: Automated Evaluation of Retrieval Augmented Generation](https://arxiv.org/abs/2309.15217) · context precision, recall and faithfulness metrics
:::

### GraphRAG and knowledge graphs for agents

::: plain
Vector search finds paragraphs that sound like your question. But some questions are about connections: "who owns the job that feeds the table our CFO's dashboard reads?" The answer is not in any one paragraph; it is a path through four facts written in four places. A knowledge graph stores those facts as dots and lines, so the agent can walk the path. And for big-picture questions ("what are the main risks across our pipelines?") it can read summaries of whole neighbourhoods instead of a handful of paragraphs.
:::

**What it is.** A **knowledge graph** stores entities (tables, DAGs, teams, services) as nodes and relationships (built from, loaded by, owned by) as edges, usually as subject, relation, object **triples**. **GraphRAG** uses a graph in retrieval: entities are extracted from documents (often by a model) into a graph, and questions are answered by traversing it, alone or together with vector search. Microsoft's GraphRAG (Edge et al., 2024) added a second idea: detect **communities** (densely connected groups of entities) and write a summary of each at indexing time, so global questions can be answered from summaries.

**Why it exists.** Vector RAG retrieves chunks that are individually similar to the question. It struggles with two kinds of question:

- **Multi-hop, relational questions.** "Who to call if `finance.revenue_daily` is wrong?" needs lineage (revenue from orders and refunds), then job ownership. No single chunk says it. Agentic RAG can do it in several searches; a graph does it in one traversal, reliably.
- **Global, sensemaking questions.** "What are the main themes across 300 incident reviews?" The answer is spread over the whole corpus; top-k chunks give a biased sample. Community summaries, combined map-reduce style, cover everything.

**Data engineers already own graphs.** Lineage from OpenLineage or Knowledge Catalog (formerly Dataplex Universal Catalog), dbt's DAG, Airflow's task graph, ownership from the catalog and the on-call system: these are knowledge graphs with exact, trustworthy edges. For a data platform agent, building the graph from metadata beats extracting it from prose with a model. The data engineering course covers knowledge graphs as data infrastructure in [AI and ML for data engineers](index.html#aiml).

[[fig:memory_graphrag]]

**From scratch.** The triples below stand in for what extraction (or lineage metadata) produced. **Local search** starts at an entity and follows chosen relations outward until it reaches owners, returning each path, which becomes the evidence in the prompt. **Global search** groups entities into communities (connected components here; Leiden clustering in Microsoft's GraphRAG) and summarises each one; a global question is then answered from the summaries.

```python
from collections import defaultdict, deque

# Triples a model extracted from runbooks, DAG code and the catalog (subject, relation, object)
TRIPLES = [
    ("finance.revenue_daily", "built_from", "raw.orders"),
    ("finance.revenue_daily", "built_from", "raw.refunds"),
    ("raw.orders", "loaded_by", "orders_daily"),
    ("raw.refunds", "loaded_by", "refunds_daily"),
    ("orders_daily", "owned_by", "payments-data"),
    ("refunds_daily", "owned_by", "fin-eng"),
    ("orders_daily", "reads", "psp_settlement_files"),
    ("marketing.campaigns", "built_from", "raw.ad_spend"),
    ("raw.ad_spend", "loaded_by", "ads_daily"),
    ("ads_daily", "owned_by", "growth-data"),
]
out_edges = defaultdict(list)
for s, r, o in TRIPLES:
    out_edges[s].append((r, o))

def local_search(entity, follow=("built_from", "loaded_by", "owned_by"), max_hops=4):
    """Walk outward from one entity and return every path that ends at an owner."""
    paths, queue = [], deque([(entity, [entity])])
    while queue:
        node, path = queue.popleft()
        if len(path) > 2 * max_hops:
            continue
        for rel, nxt in out_edges[node]:
            if rel not in follow:
                continue
            new = path + [rel, nxt]
            (paths.append(new) if rel == "owned_by" else queue.append((nxt, new)))
    return paths

for p in local_search("finance.revenue_daily"):
    print(" -> ".join(p))
# finance.revenue_daily -> built_from -> raw.orders -> loaded_by -> orders_daily -> owned_by -> payments-data
# finance.revenue_daily -> built_from -> raw.refunds -> loaded_by -> refunds_daily -> owned_by -> fin-eng

# Global questions need the whole graph: group entities into communities, summarise each one
def communities(triples):
    nbrs = defaultdict(set)
    for s, _, o in triples:
        nbrs[s].add(o); nbrs[o].add(s)
    seen, groups = set(), []
    for start in sorted(nbrs):
        if start in seen:
            continue
        group, stack = set(), [start]
        while stack:
            n = stack.pop()
            if n not in group:
                group.add(n); stack.extend(nbrs[n] - group)
        seen |= group
        groups.append(sorted(group))
    return groups

import anthropic
client = anthropic.Anthropic()

def summarize(group):
    """One Haiku 5.5 call that writes a community report at indexing time, from the triples inside the group."""
    facts = [t for t in TRIPLES if t[0] in group]
    resp = client.messages.create(
        model="claude-haiku-5-5", max_tokens=200,
        system="Write a one-line report for a group of data platform entities. Use exactly this form: "
               "'<n> tables; owners: <comma-separated owners>'. Count only names that contain a dot. "
               "Use only the triples given.",
        messages=[{"role": "user", "content": f"Entities: {group}\nTriples: {facts}"}])
    return resp.content[0].text.strip()

for g in communities(TRIPLES):
    print(summarize(g))
# 2 tables; owners: growth-data
# 3 tables; owners: fin-eng, payments-data
```

Needs `ANTHROPIC_API_KEY`. The two report lines are real output of this code on `anthropic` 2.14.0 against a scripted local HTTP transport (two `claude-haiku-5-5` requests, one per community), and the groups and the triples sent in each request are the real ones. A live Haiku can count tables or order owners differently, which is the reason real GraphRAG reports are free text that people spot-check, not a format code relies on.

The local search returns two complete paths, which is exactly the evidence an answer needs, with every hop citable. The global step turned ten triples into two community reports; in a real system, reports are written by a model at indexing time, and a global question is answered by asking each report for relevant points (map) and combining them (reduce).

**When graphs beat vectors, and when they do not:**

| Question type | Better choice |
|---|---|
| "What does the runbook say about late files?" | Vector or hybrid RAG |
| "Which jobs are upstream of this table, and who owns them?" | Graph traversal |
| "What changed in lineage since last week?" | Graph with time on edges |
| "Main themes across all incident reviews?" | Community summaries (global GraphRAG) |
| "Explain this error code" | Hybrid search (exact token) |

Most real systems combine them: vector search finds the entry entities ("revenue table" resolves to `finance.revenue_daily`), the graph expands to related entities, and the chunks attached to those entities are retrieved as text.

> **Pitfall:** Extracting a graph from prose with a model and trusting it. Extraction misses edges, invents edges and creates duplicate entities ("orders_daily", "orders daily job", "the orders DAG"). Use authoritative metadata where it exists, resolve entities to canonical IDs, and keep the source chunk on every extracted edge so answers can cite it.

> **Tip:** Expose the graph to the agent as tools, not as a dump: `upstream(table, depth)`, `owner(entity)`, `path(a, b)`. Small, typed tools over a graph give the model exact answers and keep the context small.

::: deeper
**Microsoft GraphRAG's pipeline.** Indexing: chunk documents, extract entities, relationships and claims with a model, build the graph, cluster it hierarchically with Leiden, and write community reports at each level. Querying: **local search** combines entities near the question with their relationships, reports and source chunks; **global search** maps the question over community reports and reduces the partial answers; **DRIFT search** mixes the two. Indexing is expensive (many model calls per chunk), so it suits corpora that change slowly and questions that need the global view. LazyGraphRAG and LightRAG (Guo et al., 2024) reduce indexing cost; HippoRAG (Gutiérrez et al., 2024) uses personalized PageRank over an extracted graph for multi-hop retrieval.

**Storage options.** Property graph databases you can self-host (Neo4j Community Edition, Memgraph) with Cypher or GQL; Apache AGE, a PostgreSQL extension that adds Cypher queries over graphs stored in PostgreSQL; or plain relational tables (an edges table plus recursive CTEs) for modest graphs, which is often enough for lineage. On Google Cloud, Spanner Graph and BigQuery Graph offer GQL over data already in those systems. Many graph stores also hold vectors, so one query can combine similarity and traversal.

**Temporal graphs.** Facts change: ownership moves, lineage is rewired. Store validity intervals on edges so the agent can answer "who owned it when the incident happened?". Temporal knowledge graphs are also used as agent memory (Zep's Graphiti is one example), combining the memory topics above with graph retrieval.

**Text-to-query.** An agent can also write Cypher, GQL or SQL against the graph. This is flexible but brings the risks of any generated query: validate it, run it read-only, and limit its cost, as with text-to-SQL ([Agents for data engineering](#dataagents)).

> **Interview:** "What is GraphRAG and when would you use it?" Retrieval over a knowledge graph of entities and relationships, often extracted from documents by a model, sometimes with community summaries written at indexing time. Local search traverses from the entities in the question, which suits multi-hop relational questions such as lineage and ownership; global search answers corpus-wide questions from community summaries with map-reduce. I would use it when relationships matter or questions are global; for most single-fact lookups hybrid RAG is cheaper. For a data platform, I would build the graph from lineage and catalog metadata rather than extracting it from prose.

> **Interview:** "How would an agent answer 'what breaks if we drop raw.refunds?'" Graph traversal downstream from `raw.refunds` over lineage edges (from OpenLineage or the catalog), returning affected tables, dashboards and owners as paths, then a summary that cites each path. Vector search over docs would miss most of the dependencies.
:::

::: check
?? Name the two kinds of question where GraphRAG beats plain vector RAG.
Multi-hop relational questions (follow relationships across several facts, such as lineage then ownership) and global questions about a whole corpus (answered from community summaries).

?? What are community summaries and when are they written?
Model-written reports of densely connected groups of entities in the graph, created at indexing time, so global questions can be answered by combining summaries instead of retrieving a few chunks.

?? Why prefer lineage metadata over model extraction for a data platform graph?
Metadata edges are exact and complete; model extraction misses and invents edges and creates duplicate entities.
:::

::: resources
- Paper: [From Local to Global: A Graph RAG Approach to Query-Focused Summarization](https://arxiv.org/abs/2404.16130) · Microsoft's GraphRAG with community summaries
- Docs: [GraphRAG](https://microsoft.github.io/graphrag/) · the open-source implementation, indexing and local, global and DRIFT search
- Paper: [LightRAG: Simple and Fast Retrieval-Augmented Generation](https://arxiv.org/abs/2410.05779) · cheaper graph-based retrieval
- Paper: [HippoRAG: Neurobiologically Inspired Long-Term Memory for Large Language Models](https://arxiv.org/abs/2405.14831) · graph retrieval with personalized PageRank
- Docs: [Neo4j documentation](https://neo4j.com/docs/) · the property graph database, Cypher and its vector index
- Docs: [Apache AGE](https://age.apache.org/) · Cypher graph queries inside PostgreSQL
:::

### Vector databases for agents: pgvector, Qdrant, Milvus and OpenSearch

::: plain
A library can keep its card catalogue in the same room as the books, in a dedicated catalogue office, in a network of warehouses, or at the search desk that already answers every other question. Vector databases offer the same choice for embeddings: inside the PostgreSQL you already run (pgvector), a dedicated vector engine (Qdrant), a distributed system built for billions of vectors (Milvus), or the search engine you already use for documents and logs (OpenSearch). All of them find "the nearest few". They differ in where the data lives, how they apply filters, and how much work they are to run.
:::

**What an agent needs from a vector store.** Four things, in this order. Filters that run inside the search (permissions, tenant, team, date), because a retrieval tool is a data access path. Predictable latency at the agent's query rate. Cheap updates and deletes, because memories and documents change. And hybrid search, because agents ask about identifiers. Raw nearest-neighbour speed is rarely the bottleneck: one model call takes longer than hundreds of searches. The data engineering course explains the index internals (HNSW, IVF, quantization) in depth ([AI and ML for data engineers](index.html#aiml)); here is the agent builder's comparison. All four are open source and run on your own servers or on Kubernetes.

| Option | What it is | Indexes | How it filters | Best when |
|---|---|---|---|---|
| pgvector | PostgreSQL extension: `vector`, `halfvec` and `sparsevec` column types | HNSW, IVFFlat, or an exact scan | SQL `WHERE` in the same query; iterative index scans (0.8 and later) keep searching until enough rows pass | Vectors next to relational data, up to tens of millions of vectors, you already run PostgreSQL |
| Qdrant | Dedicated vector engine written in Rust; points carry JSON payloads | HNSW per segment, with scalar, product or binary quantization | Payload indexes; filters are checked during the graph search, with a switch to an exact scan of matching points when the filter is very selective | Filter-heavy search, dense plus sparse hybrid, a vector service that scales on its own |
| Milvus | Distributed vector database: stateless query and data nodes, etcd for metadata, MinIO or S3 for segments, a write-ahead log for inserts | HNSW, IVF variants, DiskANN, GPU indexes | Boolean filter expressions on scalar fields, scalar indexes, a partition key per tenant | Hundreds of millions to billions of vectors, GPU search, a platform team to run it |
| OpenSearch | Search engine (Apache 2.0 fork of Elasticsearch) with the k-NN plugin and `knn_vector` fields | HNSW and IVF through the Faiss or Lucene engines | A `filter` inside the k-NN query; the engine chooses exact or approximate search by how many documents match | BM25, vectors and aggregations in one cluster you already run |

Redis (with its query engine) and Valkey can also store and search vectors. They suit small, hot sets such as a semantic cache or per-session memory better than a large document corpus.

**pgvector: vectors in the database you already run.** For most agent teams this is the first choice: no new system, transactions that write a row and its embedding together, joins to the tables the agent reasons about, and the backups, replication, roles and row-level security you already have. A runbook corpus and the agent's search query:

```sql
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE runbook_chunks (
  chunk_id    bigserial PRIMARY KEY,
  team        text NOT NULL,
  doc_uri     text NOT NULL,
  body        text NOT NULL,
  embed_model text NOT NULL,                 -- which model produced the vector
  embedding   vector(768) NOT NULL           -- nomic-embed-text, served by Ollama
);
CREATE INDEX ON runbook_chunks USING hnsw (embedding vector_cosine_ops);
CREATE INDEX ON runbook_chunks (team);

-- the agent's search tool: $1 is the question's embedding, $2 the user's team (both bound parameters)
SET hnsw.iterative_scan = strict_order;      -- keep walking the index until enough rows pass the filter
SELECT chunk_id, doc_uri, body, embedding <=> $1 AS distance
FROM runbook_chunks
WHERE team = $2
ORDER BY embedding <=> $1
LIMIT 5;
```

The operator `<=>` is cosine distance (`<->` is Euclidean, `<#>` negative inner product), and the index must be built with the matching operator class. The `SET` line matters. An HNSW index scan collects the nearest `hnsw.ef_search` candidates (40 by default) and only then applies `WHERE team = $2`. If the payments team owns 10 percent of the rows, about 4 of the 40 survive, and the tool returns fewer than 5 rows without any error. Iterative scans, added in pgvector 0.8, continue the walk until the `LIMIT` is met. For a very selective filter (one small tenant among thousands), the planner may instead use the B-tree index on `team` and compute exact distances for that tenant's rows, which is exact and fast. For large tenants, a partial index per tenant or a table partitioned by tenant keeps each search inside one tenant's data.

**Qdrant: a dedicated engine with filtering built in.** Qdrant stores **points** (an ID, one or more vectors and a JSON **payload**) in **collections**. You create a payload index on each field you filter by, and the filter is evaluated during the HNSW search instead of after it. The Python client has an embedded local mode, so the example below runs without a server (with `qdrant-client` 1.20.0). It builds a small runbook collection in which the marketing runbooks mention "late" far more than the payments ones, then compares filtering inside the search with filtering afterwards:

```python
import hashlib, math, re, warnings
from qdrant_client import QdrantClient, models

warnings.filterwarnings("ignore", "Payload indexes")    # local mode ignores payload indexes and says so

def toy_embed(text, dims=64):
    """Hashing-trick embedding. In production: a local model served by Ollama or sentence-transformers."""
    v = [0.0] * dims
    for w in re.findall(r"[a-z0-9_]+", text.lower()):
        v[int(hashlib.md5(w.encode()).hexdigest(), 16) % dims] += 1.0
    n = math.sqrt(sum(x * x for x in v)) or 1.0
    return [x / n for x in v]

CHUNKS = [   # (team, doc, text): two payments runbooks, three marketing ones that say "late" a lot
    ("payments", "runbook/orders_daily.md", "orders_daily waits two hours for a late PSP file then the sensor fails"),
    ("payments", "runbook/refunds_daily.md", "refunds_daily is restated every Monday so weekly counts change"),
    ("marketing", "runbook/ad_spend.md", "ad_spend load is late when the ads API file arrives late"),
    ("marketing", "runbook/campaigns.md", "campaigns table is late if the ad_spend file is late"),
    ("marketing", "runbook/clicks.md", "clicks stream lag grows when the late file backlog grows"),
]

client = QdrantClient(":memory:")          # embedded local mode; QdrantClient(url="http://qdrant:6333") for a server
client.create_collection("runbooks",
    vectors_config=models.VectorParams(size=64, distance=models.Distance.COSINE))
client.create_payload_index("runbooks", field_name="team",            # index every field you filter on
                            field_schema=models.PayloadSchemaType.KEYWORD)
client.upsert("runbooks", points=[
    models.PointStruct(id=i, vector=toy_embed(text), payload={"team": team, "doc": doc, "text": text})
    for i, (team, doc, text) in enumerate(CHUNKS)])

def search_runbooks(question, team, k=2):
    """The agent's tool: `team` comes from the authenticated user, never from the model."""
    only_team = models.Filter(must=[models.FieldCondition(key="team", match=models.MatchValue(value=team))])
    hits = client.query_points("runbooks", query=toy_embed(question), query_filter=only_team, limit=k).points
    return [(h.payload["doc"], round(h.score, 2)) for h in hits]

question = "what happens when the file is late"
print("pre-filter: ", search_runbooks(question, team="payments"))
top = client.query_points("runbooks", query=toy_embed(question), limit=2).points    # search everything...
print("post-filter:", [h.payload["doc"] for h in top if h.payload["team"] == "payments"])  # ...then filter
# pre-filter:  [('runbook/orders_daily.md', 0.49), ('runbook/refunds_daily.md', 0.25)]
# post-filter: []
```

[[fig:memory_vecfilter]]

The filtered search returns a full top 2 from the payments runbooks. The unfiltered search returns the two marketing runbooks closest to "late", and filtering them afterwards leaves nothing: the agent would tell a payments engineer that there is no runbook, and the search has ranked another team's documents along the way. The local mode keeps everything in Python and ignores payload indexes; against a server (`docker run -p 6333:6333 qdrant/qdrant`, or the Helm chart on Kubernetes) the same code uses the index, and the `team` index is what keeps filtered searches fast.

**Milvus: when the corpus outgrows one machine.** Milvus separates compute from storage: query nodes serve searches from segments kept in object storage (MinIO on premises), data nodes write new segments, etcd holds metadata and a write-ahead log orders inserts. Each part scales on its own, which is what makes billions of vectors and GPU indexes practical, and also why it needs a team that runs distributed systems. Searches take a boolean `filter` expression such as `team == "payments" and updated_at > 1730000000`; a field marked as the **partition key** (`is_partition_key=True`) groups each tenant's vectors so a tenant filter searches only its partitions. Milvus Lite (an embedded library) and a single-node Docker deployment cover development.

**OpenSearch: when search is already there.** If your platform already runs OpenSearch for documents or logs, a `knn_vector` field adds vectors to the same index as the text. A `knn` query with a `filter` clause applies the filter during the search (the engine picks exact search when few documents match and approximate search otherwise), and a `hybrid` query combines BM25 and k-NN results through a search pipeline that normalises or rank-fuses the scores. You also get aggregations, highlighting and document-level security that a pure vector engine lacks. The cost is the heavier JVM cluster and more tuning.

**Choosing.** Ask four questions, in order. Where does the data already live (do not copy it without a reason)? What latency and query rate does the agent need (an interactive assistant at 50 queries a second is not a nightly batch)? How large is the corpus and how fast does it change? Who will run the system at 3 a.m.? A typical on-premises answer: pgvector in the existing PostgreSQL for most agents and for long-term memory; Qdrant when filter-heavy search at high query rates should scale separately from the transactional database; Milvus when the corpus reaches hundreds of millions of vectors or needs GPUs; OpenSearch when the platform already runs it and hybrid lexical search matters most. Decide on a labelled evaluation set and a latency target, not on benchmark charts.

> **Pitfall:** Post-filtering. Searching for the top 5 across all tenants and then filtering by tenant returns too few results, and the search has touched data the user may not see. Filter inside the search (`WHERE` with iterative scans in pgvector, `query_filter` in Qdrant, `filter` in Milvus and OpenSearch), or keep separate indexes or partitions per tenant, and bind the tenant from the authenticated session.

> **Tip:** Keep the chunk table as the source of truth and the vector index as a derived, rebuildable object, whatever the store. Track the embedding model and its version on every row; when you change models, re-embed into a new column or collection and switch over after evaluating, like any backfill.

**On Google Cloud.** AlloyDB and Cloud SQL for PostgreSQL run pgvector as a managed service (AlloyDB adds a ScaNN index), Vector Search on Gemini Enterprise Agent Platform is the managed ANN service, and BigQuery's `VECTOR_SEARCH` suits corpora that already live in the warehouse.

::: deeper
**Memory sizing.** HNSW is fastest when the index fits in RAM. Ten million 768-dimension `float32` vectors are about 30 GB before the graph links. `halfvec` in pgvector halves that (HNSW indexes `vector` up to 2,000 dimensions and `halfvec` up to 4,000); Qdrant's scalar quantization stores 8-bit vectors (4 times smaller) and its binary quantization 1-bit vectors (32 times smaller), rescoring the best candidates with the original vectors kept on disk. Disk-based indexes (DiskANN in Milvus, StreamingDiskANN in the pgvectorscale extension) trade some latency for much less memory.

**Updates and deletes.** Agent memory and live documents change constantly. In HNSW a delete marks a node; space and graph quality come back only through maintenance: `VACUUM` and occasional `REINDEX` in PostgreSQL, the segment optimiser in Qdrant, compaction in Milvus, segment merges in OpenSearch. Watch recall on your evaluation set after heavy churn, not only latency.

**Multi-tenancy patterns.** pgvector: a tenant column with iterative scans for many small tenants, partial indexes or partitions for large ones, and row-level security as a backstop. Qdrant: one collection with a keyword payload index marked `is_tenant` (it stores each tenant's points together on disk), or a collection per very large tenant. Milvus: a partition key. OpenSearch: an index per tenant, or a filter plus document-level security. Avoid a collection per user when you have thousands of users; the per-collection overhead adds up.

**Hybrid search in Qdrant.** A point can hold a dense vector and a sparse one (term weights), and one query fuses the two candidate lists with reciprocal rank fusion. Continuing the example above:

```python
from collections import Counter

def sparse(text):
    """Term counts as a sparse vector (hashed term id -> count); Qdrant applies IDF at query time."""
    c = Counter(int(hashlib.md5(w.encode()).hexdigest(), 16) % 100_000
                for w in re.findall(r"[a-z0-9_-]+", text.lower()))
    return models.SparseVector(indices=list(c), values=[float(n) for n in c.values()])

DOCS = ["error ERR-1102 quota exceeded on the payments resource group",
        "orders_daily sensor times out when the PSP settlement file is delayed",
        "query quota and resource group sizing for the payments catalog"]
client.create_collection("docs",
    vectors_config={"dense": models.VectorParams(size=64, distance=models.Distance.COSINE)},
    sparse_vectors_config={"lexical": models.SparseVectorParams(modifier=models.Modifier.IDF)})
client.upsert("docs", points=[
    models.PointStruct(id=i, vector={"dense": toy_embed(t), "lexical": sparse(t)}, payload={"text": t})
    for i, t in enumerate(DOCS)])

q = "ERR-1102"
hits = client.query_points("docs",
    prefetch=[models.Prefetch(query=toy_embed(q), using="dense", limit=20),     # two candidate lists...
              models.Prefetch(query=sparse(q), using="lexical", limit=20)],
    query=models.FusionQuery(fusion=models.Fusion.RRF), limit=2).points          # ...fused with RRF
print([h.payload["text"][:24] for h in hits])
# ['error ERR-1102 quota exc', 'query quota and resource']
```

The sparse list ranks the document containing the exact code first, and `Modifier.IDF` makes rare terms count more, as in BM25. In production the sparse vectors come from a real tokenizer (Qdrant's BM25 model in FastEmbed, or a learned sparse model such as SPLADE) rather than this hashing toy.

**Running it.** Treat the vector store like any stateful service: backups (PostgreSQL base backups and WAL archiving, Qdrant snapshots, Milvus Backup), replication, TLS and authentication (Qdrant API keys or JWT roles, Milvus users and roles, OpenSearch security plugin), Prometheus metrics (Qdrant and Milvus expose them, PostgreSQL through an exporter) and Grafana alerts on latency and memory. The agent's service account should be able to read only the collections its tools search ([Production engineering, security and cost](#production)).

**Benchmarks.** ANN-Benchmarks compares index algorithms on recall against queries per second, without filters. Agent workloads are filtered, small-k, updated often and dominated by model latency, so run your own test: your vectors, your filters, your target query rate.

> **Interview:** "Which vector store would you use for an on-premises agent over our runbooks and incident reviews?" pgvector in the PostgreSQL we already run, unless something rules it out: no new system, the chunk table and its embeddings in one transaction, filters and joins in SQL, our existing backups and roles. HNSW with cosine distance, iterative scans for the team filter, embeddings from a local model served by Ollama with the model version on each row. I would move to Qdrant if filtered search at high query rates started to load the transactional database, and to Milvus only at hundreds of millions of vectors. I would decide on a labelled evaluation set and a latency target.

> **Interview:** "What is the difference between pre-filtering and post-filtering in vector search?" Pre-filtering restricts the candidates before or during the nearest-neighbour search, so you get the top k among allowed rows; post-filtering searches everything and then drops rows, which can return fewer than k results and touches data the user may not see. Use filtering inside the search for permissions and tenancy, and check how your store does it: pgvector before 0.8 post-filtered the index results, which is why iterative scans exist.
:::

::: check
?? A pgvector query with `WHERE team = $2 ORDER BY embedding <=> $1 LIMIT 5` sometimes returns only 2 rows, although the team has hundreds of chunks. Why, and what are the fixes?
The HNSW scan collects only `hnsw.ef_search` candidates (40 by default) and the `WHERE` is applied afterwards, so few of them belong to the team. Enable iterative index scans (`SET hnsw.iterative_scan = strict_order`, pgvector 0.8 and later), raise `ef_search`, or use a partial index or partition per large team.

?? Why create a payload index on `team` in Qdrant if the filter works without one?
On a server, the payload index lets Qdrant evaluate the filter during the HNSW search and estimate how selective it is, switching to an exact scan over the matching points when few match. Without it, filtered searches are slower and less predictable as the collection grows.

?? Your platform already runs PostgreSQL and OpenSearch. An agent needs vector search over 2 million runbook chunks, plus exact matches on error codes. What are your two sensible options?
pgvector with PostgreSQL full-text search fused by RRF in SQL, or OpenSearch with a `knn_vector` field and a `hybrid` query. Pick by where the chunks already live and by a test on a labelled set; a new dedicated vector database is not needed at this size.
:::

::: resources
- Repo: [pgvector](https://github.com/pgvector/pgvector) · vector types, HNSW and IVFFlat indexes, filtering and iterative index scans
- Docs: [Qdrant filtering](https://qdrant.tech/documentation/concepts/filtering/) · payload conditions and how filters combine with search
- Docs: [Qdrant indexing](https://qdrant.tech/documentation/concepts/indexing/) · payload indexes, filterable HNSW and the query planner
- Docs: [Qdrant hybrid queries](https://qdrant.tech/documentation/concepts/hybrid-queries/) · prefetch, sparse vectors and RRF fusion
- Docs: [Milvus architecture](https://milvus.io/docs/architecture_overview.md) · query and data nodes, object storage and the write-ahead log
- Docs: [Milvus multi-tenancy](https://milvus.io/docs/multi_tenancy.md) · database, collection, partition and partition-key strategies
- Docs: [OpenSearch vector search](https://docs.opensearch.org/latest/vector-search/) · `knn_vector` fields, engines, filtering and hybrid search
- Tool: [ANN-Benchmarks](https://ann-benchmarks.com/) · recall against throughput for nearest-neighbour algorithms
:::

## Vector stores, embeddings and rerankers beyond the big four

The previous group chose between pgvector, Qdrant, Milvus and OpenSearch. This group widens the view in two steps. First, the five other stores that agent projects meet most often: the ones you embed in a process (Chroma, LanceDB, FAISS) and the ones you run as a service or rent (Weaviate, Pinecone). Second, the models that feed any store: the embedding model and the reranker. Everything reuses the runbook corpus, the labelled questions and the scoring helpers from [Vector databases for agents](#memory) and [Hybrid search, reranking and evaluation](#memory), so the numbers are comparable.

### Weaviate, Pinecone, Chroma, LanceDB and FAISS

::: plain
Think of three ways to keep a card catalogue. A box of cards on your own desk (FAISS, Chroma, LanceDB) costs nothing and goes where you go. A catalogue office down the hall (Weaviate on your own servers) serves many people and enforces rules. A subscription catalogue run by someone else (Pinecone, Weaviate Cloud) needs no upkeep but lives on their premises. The questions to ask are the same for all three: can it filter inside the search, does it mix keyword and meaning, and can many tenants share it safely?
:::

**What each one is.** **FAISS** is a library of index algorithms, not a database: it stores vectors and integer ids and nothing else, so metadata and text live in a table you keep. **Chroma** and **LanceDB** are embedded databases that keep documents, metadata and vectors together and run with a `pip install`. **Weaviate** is a database server (Go) with a collection and schema model, hybrid search and multi-tenancy; its Python client can also start an embedded instance. **Pinecone** is a managed service: no server to run, data organised in indexes and namespaces. The table compares them. Cells marked "not checked" were not confirmed on the official pages in this check, and are left open rather than guessed.

| Store | Hosting | Index types | Filter and hybrid | Multi-tenancy | Licence | Free local run |
|---|---|---|---|---|---|---|
| Weaviate | Server, embedded (`connect_to_embedded`), Weaviate Cloud | `Configure.VectorIndex`: `hnsw`, `flat`, `dynamic` | `Filter.by_property(...)`; `query.hybrid(alpha=...)` | `Configure.multi_tenancy(enabled=True)` | Client BSD 3-clause; server not checked | Container or embedded |
| Pinecone | Managed only | Not chosen by you (not checked) | `filter` argument on `query`; docs describe dense, sparse and full-text search in one index | Namespaces (`namespace=`) | SDK Apache-2.0; service is managed | No local emulator found; free account exists |
| Chroma | Library, server, Chroma Cloud | Not checked | `where` on metadata, `where_document` on text; hybrid documented for Cloud | Tenant and database on `CloudClient`; local not checked | Apache 2.0 | `pip install chromadb` |
| LanceDB | Library over Lance files; LanceDB Enterprise | `create_index`; types not checked | `.where()`, `create_fts_index`, hybrid query builder | Not checked | Apache (PyPI classifier) | `pip install lancedb` |
| FAISS | Library | Flat, HNSW, IVF, IVFPQ | Id selectors only; no metadata, no text | None: keep an id to tenant map | MIT | `pip install faiss-cpu` |

**The same test on three stores that ran.** The code was run offline in a throwaway virtual environment with chromadb 1.5.9, lancedb 0.42.1 and faiss-cpu 1.16.1. It uses `CHUNKS` and `toy_embed` from the Qdrant example, and `DOCS`, `QRELS`, `recall_at` and `mrr` from the hybrid example (saved together as `common.py`; `score(search, k)` averages them over the four questions). Test one is the filter test: the payments team asks about a late file. Test two is recall@2 and MRR over the eight labelled documents.

```python
import tempfile, numpy as np
from common import *                      # CHUNKS, DOCS, QRELS, toy_embed, score(...)
question, DIDS = "what happens when the file is late", list(DOCS)

# Chroma: documents, metadata and vectors together; `where` filters inside the search
import chromadb
chroma = chromadb.Client()                # in memory; chromadb.PersistentClient(path=...) keeps files
col = chroma.create_collection("runbooks")
col.add(ids=[str(i) for i in range(len(CHUNKS))], embeddings=[toy_embed(t) for _, _, t in CHUNKS],
        documents=[t for _, _, t in CHUNKS], metadatas=[{"team": tm, "doc": d} for tm, d, _ in CHUNKS])
r = col.query(query_embeddings=[toy_embed(question)], n_results=2, where={"team": "payments"})
print("chroma filter:", [m["doc"] for m in r["metadatas"][0]])

# LanceDB: a table with a vector column; `where` with prefilter=True filters inside the search
import lancedb
tbl = lancedb.connect(tempfile.mkdtemp()).create_table(
    "runbooks", data=[{"vector": toy_embed(t), "team": tm, "doc": d} for tm, d, t in CHUNKS])
q = tbl.search(toy_embed(question)).metric("cosine")
print("lancedb pre :", [x["doc"] for x in q.where("team = 'payments'", prefilter=True).limit(2).to_list()])
q = tbl.search(toy_embed(question)).metric("cosine")
print("lancedb post:", [x["doc"] for x in q.where("team = 'payments'", prefilter=False).limit(2).to_list()])

# FAISS: vectors and integer ids only; an IDSelector restricts the search to allowed ids
import faiss
X = np.array([toy_embed(t) for _, _, t in CHUNKS], dtype="float32")
index = faiss.IndexIDMap(faiss.IndexFlatIP(64)); index.add_with_ids(X, np.arange(len(CHUNKS)).astype("int64"))
qv = np.array([toy_embed(question)], dtype="float32")
allowed = np.array([i for i, c in enumerate(CHUNKS) if c[0] == "payments"], dtype="int64")
_, ids = index.search(qv, 2, params=faiss.SearchParameters(sel=faiss.IDSelectorBatch(allowed)))
print("faiss filter:", [CHUNKS[i][1] for i in ids[0]])

# Test two: recall on the labelled questions, exact (Flat) versus graph (HNSW) in FAISS
Y = np.array([toy_embed(DOCS[i]) for i in DIDS], dtype="float32")
for name, ix in [("flat", faiss.IndexFlatIP(64)), ("hnsw", faiss.IndexHNSWFlat(64, 8, faiss.METRIC_INNER_PRODUCT))]:
    ix.add(Y)
    print("faiss", name, score(lambda s: [DIDS[i] for i in ix.search(np.array([toy_embed(s)], dtype="float32"), 5)[1][0] if i >= 0]))
dc = chroma.create_collection("docs"); dc.add(ids=DIDS, embeddings=[toy_embed(DOCS[i]) for i in DIDS])
print("chroma", score(lambda s: dc.query(query_embeddings=[toy_embed(s)], n_results=5)["ids"][0]))
# chroma filter: ['runbook/orders_daily.md', 'runbook/refunds_daily.md']
# lancedb pre : ['runbook/orders_daily.md', 'runbook/refunds_daily.md']
# lancedb post: []
# faiss filter: ['runbook/orders_daily.md', 'runbook/refunds_daily.md']
# faiss flat recall@2=0.62 MRR=0.88
# faiss hnsw recall@2=0.62 MRR=0.88
# chroma recall@2=0.62 MRR=0.88
```

[[fig:memory_storechoice]]

All three return the same full top 2 from the payments runbooks, and the LanceDB post-filter variant returns nothing for the reason shown with Qdrant. Without the id selector, FAISS returns the two marketing runbooks. Recall@2 is 0.62 and MRR 0.88 on every store, equal to the exact Flat index: on eight documents the approximate HNSW graph finds every true neighbour, and the stores differ in features, not in this arithmetic. The embedding sets the ceiling, which the next topic measures.

**Weaviate, local.** Docs-checked only: the Weaviate documentation site did not load in this check, so the names below were checked against the installed `weaviate-client` 4.25.1 (objects constructed, signatures read), and no Weaviate server was started.

```python
import weaviate
from weaviate.classes.config import Configure, Property, DataType
from weaviate.classes.data import DataObject
from weaviate.classes.query import Filter

client = weaviate.connect_to_embedded()      # starts a local instance; connect_to_local() reaches a container
try:
    runbooks = client.collections.create(
        "Runbook",
        vector_config=Configure.Vectors.self_provided(),                 # you supply the vectors
        properties=[Property(name="team", data_type=DataType.TEXT), Property(name="doc", data_type=DataType.TEXT)],
        # multi_tenancy_config=Configure.multi_tenancy(enabled=True),    # one tenant per customer
    )
    runbooks.data.insert_many([DataObject(properties={"team": tm, "doc": d}, vector=toy_embed(t)) for tm, d, t in CHUNKS])
    hits = runbooks.query.near_vector(near_vector=toy_embed(question), limit=2,
                                      filters=Filter.by_property("team").equal("payments"))
    # hybrid: runbooks.query.hybrid(query="ERR-1102", vector=toy_embed("ERR-1102"), alpha=0.5, limit=2)
    print([o.properties["doc"] for o in hits.objects])
finally:
    client.close()
```

**Pinecone, managed.** No call was made. The Pinecone Python SDK is `pinecone` 11.1.0; its README now documents a document-oriented form (`pc.indexes.create(name=..., schema=..., deployment=...)`, `index.documents.upsert`, `index.documents.search`), and the earlier vector form still exists in the installed package (its signatures were read, `ServerlessSpec` was constructed):

```python
from pinecone import Pinecone, ServerlessSpec
pc = Pinecone(api_key=...)                                    # read the key from the environment, never from code
pc.create_index(name="runbooks", dimension=64, metric="cosine",
                spec=ServerlessSpec(cloud="aws", region="us-east-1"))
index = pc.Index("runbooks")
index.upsert(vectors=[("0", toy_embed(CHUNKS[0][2]), {"team": "payments"})], namespace="payments")
index.query(vector=toy_embed(question), top_k=2, namespace="payments", include_metadata=True)
```

A namespace per tenant keeps each team's vectors in separate partitions, which is the tenancy mechanism Pinecone documents.

> **Pitfall:** Choosing a store before measuring. All five stores agreed on both tests above. Pick by the operational questions (who runs it, which filters, how many tenants, which licence), then confirm recall on your own questions.

> **Tip:** Checked against the official documentation on 2026-12-23: Chroma, Pinecone (README and hybrid guide), FAISS wiki and package pages. Weaviate documentation could not be read, so Weaviate names come from the installed client only. Server licences, index types for Chroma and LanceDB, and Pinecone's local options were not confirmed and are left out.

::: deeper
**Migration between stores.** Keep the chunk table (text, metadata, embedding model name) in PostgreSQL or Parquet. A vector index is derived data: moving stores means reading the table, upserting in batches into the new store, running the labelled set against both, then switching traffic. Vectors exported from a store are fine to copy only if the embedding model is unchanged.

**FAISS in production.** `faiss.write_index` and `faiss.read_index` save and load an index; the wiki warns that `read_index` does no integrity check, so load only files you wrote. IVF and PQ indexes trade recall for memory and need training on a sample. Because FAISS stores no metadata, tenants need either one index per tenant or an id-to-tenant map with a selector, as above.

**Hybrid search.** Weaviate fuses BM25 and vector scores in one `hybrid` call (`HybridFusion.RANKED` and `RELATIVE_SCORE` exist in the client). Pinecone documents dense, sparse and full-text search with server-side or client-side RRF. In Chroma's local library and in FAISS, run BM25 yourself and fuse with the `rrf` function from the hybrid topic.

> **Interview:** "When would you use FAISS, Chroma or LanceDB instead of a database server?" When the data is small or read-mostly and the agent runs in one process: a prototype, a desktop or CLI tool, a notebook, an evaluation harness. They need no operations and ship as files. I would switch to a server when many processes write, when tenants and permissions matter, or when recall must be monitored centrally.
:::

::: check
?? Why does FAISS need an id-to-tenant map for permissions?
It stores only vectors and integer ids. The map says which ids a tenant may see, and an `IDSelector` restricts the search to them.

?? Chroma, LanceDB and FAISS all returned the same recall here. Does that make them equal?
No. Eight documents cannot separate them. They differ in filters, persistence, concurrency, hybrid search and operations, and recall must be re-measured at real scale.

?? Why keep a chunk table outside the vector store?
Stores differ and change; the table lets you rebuild an index, switch stores or re-embed after a model change.
:::

::: resources
- Docs: [Weaviate documentation](https://docs.weaviate.io/) · collections, hybrid search, multi-tenancy, embedded and cloud
- Docs: [Pinecone documentation](https://docs.pinecone.io/) · indexes, namespaces, hybrid search, Python SDK
- Docs: [Chroma documentation](https://docs.trychroma.com/) · clients, collections, metadata and full-text filters
- Docs: [LanceDB documentation](https://lancedb.github.io/lancedb/) · tables, search, full-text and hybrid queries
- Docs: [FAISS](https://faiss.ai/) · index types and installation
- Article: [FAISS indexes](https://github.com/facebookresearch/faiss/wiki/Faiss-indexes) · Flat, HNSW, IVF and PQ index classes
- Article: [Searching with a subset of ids](https://github.com/facebookresearch/faiss/wiki/Setting-search-parameters-for-one-query) · id selectors and search parameters
:::

### Embedding and reranker models: Voyage, Cohere and BGE

::: plain
A vector store is only a filing cabinet; the embedding model decides which folder each page goes in, and the reranker is the clerk who re-reads the top pile. A better cabinet cannot rescue pages filed under the wrong label. Choosing models is therefore a measurement job: try two or three, on your own questions, with the same cabinet, and keep the one that finds the right pages at a cost and speed you can accept.
:::

**The candidates.** **Voyage AI** offers hosted embeddings (`voyage-4-large`, `voyage-4`, `voyage-4-lite`, `voyage-code-4`, with domain models such as `voyage-finance-2` and `voyage-law-2`) and rerankers (`rerank-3`, `rerank-3-lite`). **Cohere** offers `embed-v5.0-pro` and `embed-v5.0-fast`, the older `embed-v4.0` and multilingual v3 models, and rerankers from `rerank-v3.5` up to `rerank-v5.0-pro` and `rerank-v5.0-fast`. **BGE** (BAAI) are open-weight models you host yourself: `BAAI/bge-m3` (multilingual, 1024 dimensions, 8192-token inputs, MIT licence), `BAAI/bge-small-en-v1.5` (English, 384 dimensions, MIT) and the cross-encoder `BAAI/bge-reranker-v2-m3` (multilingual, Apache-2.0). Hosted models bill per token and send your text to a vendor; open weights cost compute and operations and keep data inside your network.

**Where Claude fits.** Claude is a generation model, not an embedding model. Anthropic's embeddings guide says it plainly: "Anthropic does not offer its own embedding model." It names Voyage AI as one provider (the page now routes access through MongoDB's AI Model APIs) and advises assessing several vendors. A Claude agent therefore pairs with any embedding model of your choice, and the vector store only sees numbers.

| | Voyage | Cohere | BGE (open weights) |
|---|---|---|---|
| Embedding dimensions | 1024 by default; 256, 512, 2048 via `output_dimension` for the `voyage-4` family | `embed-v5.0-*`: 2048 default, 256 to 1536 selectable; `embed-v4.0`: 1536 default | `bge-m3` 1024, `bge-small-en-v1.5` 384 |
| Query versus document | `input_type="query"` or `"document"` | `input_type="search_query"` or `"search_document"` | `bge-small-en-v1.5`: instruction text on queries; `bge-m3`: none needed |
| Multilingual | Multilingual models listed; `voyage-4` family not checked | More than 100 languages for the multilingual v3 models | `bge-m3`: more than 100 languages |
| Reranker | `rerank-3`, `rerank-3-lite` (32,000-token context) | `rerank-v5.0-pro`, `-fast` (32k), `rerank-v3.5` (4k) | `bge-reranker-v2-m3` |
| Price per 1M tokens | See below | Not found on the pricing page read | Your compute |

**Cost, as read on 2026-12-23.** Voyage's pricing page (last updated 2026-11-25) lists, per million tokens: `voyage-4-large` $0.12, `voyage-4` $0.06, `voyage-4-lite` $0.02, `rerank-3` $0.05 and `rerank-3-lite` $0.02, with 200 million free tokens per account for these models. Cohere's pricing page showed no per-token embedding or rerank price when read, so none is quoted. Prices change; check the page before budgeting.

**Dimensions and Matryoshka truncation.** Storage and search cost scale with dimension: a million 1024-dimension `float32` vectors take about 4 GB, a 256-dimension truncation about 1 GB. Models trained with Matryoshka representation learning put the most information in the first dimensions, so you can keep a prefix and renormalise. Voyage (`output_dimension`) and Cohere's newer models expose this as a parameter; with sentence-transformers, the `truncate_dim` argument of `SentenceTransformer` does it for models trained for it. The check below is a harness, not a Matryoshka model: truncating a hashed bag-of-words vector shows how the numbers move and why every truncation needs a measurement.

**Evaluate on your own data.** The code was run offline (numpy 2.5.5, throwaway virtual environment) and reuses `DOCS`, `QRELS`, `recall_at`, `mrr`, `score`, `toy_embed`, `CONCEPTS` and the stand-in `rerank` from the previous topics. Any real model plugs in as an `embed(text)` function.

```python
import numpy as np
from common import *                      # DOCS, QRELS, toy_embed, score(search, k)
from emb import concept_embed, rerank     # the concept embedding and stand-in reranker of the hybrid topic

def truncate(vec, dims):                  # Matryoshka style: keep a prefix, renormalise
    v = np.array(vec[:dims]); return (v / (np.linalg.norm(v) or 1)).tolist()

def make_search(embed_query, embed_doc, k=5):
    index = {i: np.array(embed_doc(t)) for i, t in DOCS.items()}
    def search(q):
        qv = np.array(embed_query(q))
        s = {i: float(qv @ v) for i, v in index.items()}
        return [i for i, x in sorted(s.items(), key=lambda p: -p[1]) if x > 0][:k]
    return search

for d in (64, 32, 16, 8):
    e = lambda t, d=d: truncate(toy_embed(t), d)
    print(f"hash {d:2d} dims", score(make_search(e, e)))
base = make_search(toy_embed, toy_embed)
print("hash 64 + rerank", score(lambda q: rerank(q, base(q))))
for k in (1, 2, 3, 5): print("k =", k, score(base, k))
# hash 64 dims recall@2=0.62 MRR=0.88
# hash 32 dims recall@2=0.38 MRR=0.52
# hash 16 dims recall@2=0.38 MRR=0.56
# hash  8 dims recall@2=0.12 MRR=0.31
# hash 64 + rerank recall@2=0.75 MRR=1.00
# k = 1 recall@1=0.38 MRR=0.88
# k = 2 recall@2=0.62 MRR=0.88
# k = 3 recall@3=0.75 MRR=0.88
# k = 5 recall@5=0.88 MRR=0.88
```

[[fig:memory_embedflow]]

Three readings. Cutting dimensions costs recall, and this toy loses more than a trained Matryoshka model would, which is why the cut has to be measured on your data. A reranker on the same candidates lifts recall@2 from 0.62 to 0.75 and MRR from 0.88 to 1.00, the pattern of the hybrid topic. And the recall@k sweep shows how many candidates must reach the reranker or the model: at k = 5 the harness finds 0.88 of the relevant documents.

**Calling the three families.** Voyage and Cohere calls were not made (no paid calls); the clients were constructed with a dummy key and their method signatures read from the installed packages (`voyageai` 0.6.1, `cohere` 7.4.0). BGE code is copied from the model cards and was not run: `sentence-transformers` did not import in the existing environment and no weights were downloaded.

```python
import voyageai, cohere
vo = voyageai.Client()                    # reads VOYAGE_API_KEY from the environment
docs = vo.embed(texts, model="voyage-4", input_type="document", output_dimension=512).embeddings
qry  = vo.embed([question], model="voyage-4", input_type="query", output_dimension=512).embeddings
top  = vo.rerank(question, candidates, model="rerank-3", top_k=5)          # results carry index and relevance_score

co = cohere.ClientV2()                    # reads CO_API_KEY from the environment
docs = co.embed(texts=texts, model="embed-v5.0-fast", input_type="search_document", embedding_types=["float"])
top  = co.rerank(model="rerank-v5.0-pro", query=question, documents=candidates, top_n=5)

# BGE, from the model cards (docs only, not run)
from sentence_transformers import SentenceTransformer, CrossEncoder
enc = SentenceTransformer("BAAI/bge-m3")                      # 1024 dimensions, no query instruction
vecs = enc.encode(texts)
rr = CrossEncoder("BAAI/bge-reranker-v2-m3")
scores = rr.predict([(question, c) for c in candidates])
```

> **Pitfall:** Mixing models or dimensions. Queries and documents must come from the same model, the same dimension and the same truncation, with the correct input types. A changed model means re-embedding the whole corpus into a new index and switching after the labelled set agrees.

> **Tip:** Checked against the official documentation on 2026-12-23: the Anthropic embeddings guide, Voyage embedding, reranker and pricing pages, Cohere embed and rerank pages, and the Hugging Face cards for the BGE models. Cohere prices, Voyage multilingual details for the `voyage-4` family and any benchmark scores were not confirmed, so none are stated.

::: deeper
**Query versus document types.** Many retrieval models are trained with different prefixes for the two sides. Voyage's `input_type` prepends a prompt for you; Cohere's `input_type` selects it; `bge-small-en-v1.5` expects the sentence "Represent this sentence for searching relevant passages:" on queries (documents get none). Leaving it out is a quiet quality loss, not an error.

**Other knobs.** Voyage offers `output_dtype` (`float`, `int8`, `uint8`, `binary`, `ubinary`) and Cohere `embedding_types`, which shrink storage further. Voyage's embedding context is 32,000 tokens and Cohere's newer models 128k, `bge-m3` 8192: longer inputs allow bigger chunks but do not make large chunks a good idea ([RAG fundamentals](#memory)).

**Choosing.** Shortlist by constraints first: data may not leave the network (BGE), languages (`bge-m3` or a multilingual hosted model), latency and volume, and cost. Then measure recall@k and MRR with your labelled questions, and repeat with the reranker on and off. A reranker usually adds more than a larger embedding model, at the price of tens to hundreds of milliseconds.

> **Interview:** "How would you choose an embedding model for a RAG agent?" Shortlist two or three models that meet the privacy, language and cost constraints, embed the same corpus with each, and run a labelled question set to compare recall@k and MRR, then add a reranker and re-measure. I would keep the model name and dimension on every row so the index can be rebuilt, and I would not trust public leaderboard scores over my own data.

> **Interview:** "Does Claude have embeddings?" No. Anthropic's documentation states it does not offer its own embedding model and points to providers such as Voyage AI. The agent can use any embedding model for retrieval and Claude for generation.
:::

::: check
?? Why must a query and its documents use the same model and dimension?
Similarity is only meaningful inside one embedding space; vectors from different models or truncations are not comparable.

?? What does `input_type` change, and what goes wrong without it?
It tells the model whether text is a query or a document so it applies the matching prompt. Skipping it lowers retrieval quality without any error.

?? Truncating to 256 dimensions saves memory. How do you know it is safe?
Re-run the labelled set at the shorter dimension and compare recall@k and MRR with the full size; accept the cut only if the loss is small.
:::

::: resources
- Docs: [Anthropic embeddings guide](https://platform.claude.com/docs/en/build-with-claude/embeddings) · states that Anthropic offers no embedding model and points to Voyage AI
- Docs: [Voyage AI embeddings](https://docs.voyageai.com/docs/embeddings) · models, dimensions, input types
- Docs: [Voyage AI reranker](https://docs.voyageai.com/docs/reranker) · rerank models and the `rerank` call
- Docs: [Voyage AI pricing](https://docs.voyageai.com/docs/pricing) · price per million tokens
- Docs: [Cohere Embed](https://docs.cohere.com/docs/cohere-embed) · models, dimensions, input types
- Docs: [Cohere Rerank](https://docs.cohere.com/docs/rerank) · rerank models and parameters
- Repo: [bge-m3](https://huggingface.co/BAAI/bge-m3) · multilingual open embedding model
- Repo: [bge-small-en-v1.5](https://huggingface.co/BAAI/bge-small-en-v1.5) · small English model and its query instruction
- Docs: [Matryoshka embeddings in sentence-transformers](https://sbert.net/examples/sentence_transformer/training/matryoshka/README.html) · training and truncating with `truncate_dim`
:::

## Advanced and multimodal retrieval

[RAG fundamentals](#memory), [Agentic RAG](#memory) and [Hybrid search and reranking](#memory) mentioned several techniques in a sentence each: rewriting, HyDE, ColBERT, Self-RAG, contextual retrieval. This group gives them worked detail, with numbers from the sources and from a small experiment that runs here. The second topic leaves text behind: scanned PDFs, slides and charts, where parsing to text loses what the page shows.

The examples call the real `anthropic` SDK against the scripted local server from [Same task, every framework](#rosetta), so no key is needed. The scripted replies stand in for model output and are not shown. With a real key, remove the base-URL variable and the same code calls the real model.

### Advanced RAG techniques in practice

::: plain
A librarian is asked, "What did the company say about revenue last quarter?" The shelves hold hundreds of reports, and the page that holds the answer says only "revenue grew 3%". Three fixes help. Stamp every page with its report's name so a page is never anonymous (contextual retrieval). Turn the vague question into a search a catalogue understands (query rewriting). Check whether the books that came back are any good before answering from them, and look again if not (corrective RAG).
:::

Each technique below fixes one specific failure of plain retrieval, so every item states the failure first.

[[fig:memory_advrag]]

**Query rewriting.** *Failure:* the user's words do not match the words in the index ("When did Acme start moving its data platform?" against a chunk that says "started the data platform migration"). A model rewrites the question into a search query: expand abbreviations, add entity names, split a compound question into parts. Rewriting adds a call per search and can drift from the user's intent, so log both queries.

**HyDE (hypothetical document embeddings).** *Failure:* a short question and a long answer passage embed far apart. The HyDE paper (arXiv 2212.10496, abstract read 2026-12-29) has an instruction-following model write a hypothetical document that answers the query, embeds that document with an unsupervised contrastive encoder, and searches with the vector. The document may contain false details, but the paper says the encoder's "dense bottleneck" filters them out, because only what resembles real corpus text matches. It reports that HyDE significantly outperforms the unsupervised retriever Contriever, performs comparably to fine-tuned retrievers, and works across web search, question answering and fact verification in several languages. It costs one generation per query, helps when you have no labelled queries to fine-tune on, and fails when the model knows nothing about the domain, because its invented answer then points the wrong way.

**Contextual retrieval.** *Failure:* the right chunk does not say what it is about. Anthropic's post on contextual retrieval (read 2026-12-29) prepends a short, chunk-specific context, usually 50 to 100 tokens, written by a model that sees the whole document and the chunk. The prefixed text is then both embedded and indexed with BM25. The post reports, as a drop in the share of top-20 results that miss the right chunk (baseline 5.7%): 3.7% with contextual embeddings (a 35% reduction), 2.9% with contextual embeddings plus contextual BM25 (49%), and 1.9% when a reranker also narrows the top 150 to the top 20 (67%). Because every chunk of a document uses the same document as input, prompt caching loads the document once. The post estimates a one-time cost of $1.02 per million document tokens under its own assumptions; recompute for your models. It also says that if the knowledge base is under 200,000 tokens (about 500 pages), you may skip retrieval and put everything in the prompt.

**Late interaction.** *Failure:* one vector per chunk squeezes a passage into a single point and loses detail. ColBERT (arXiv 2004.12832, abstract read) encodes query and document separately, keeps a vector per token and scores them in a light interaction step after encoding. Its authors report roughly two orders of magnitude faster execution and four orders fewer floating-point operations per query than comparable BERT rankers, with competitive accuracy. The scoring rule, called MaxSim, is shown in code in [Multimodal and visual-document RAG](#memory), where the same idea is applied to page images.

**Self-RAG and corrective RAG.** *Failure:* the system retrieves when it should not, or trusts passages that are off topic. Self-RAG (arXiv 2310.11511, abstract read) trains one model to retrieve on demand and to judge both the passages and its own output using special "reflection tokens"; its 7B and 13B models are reported to beat ChatGPT and retrieval-augmented Llama 2 chat on several tasks. It needs a trained model. Corrective RAG (arXiv 2401.15884, abstract read) works with any generator: a lightweight evaluator scores the retrieved documents and returns a confidence that selects the next action, a web search is added when the static corpus is weak, and retrieved documents are broken down and recomposed so the model sees key information only. A version you can build without training is a gate: if the best retrieval score is below a threshold, rewrite and search again, or widen the search, and if it is still low, say so.

**Cache-augmented generation (CAG).** *Failure:* retrieval adds latency and errors for a small, stable corpus. The CAG paper (arXiv 2412.15605, abstract read) preloads the documents into a long-context model and caches its runtime state, so queries need no retrieval step. The abstract reports comparable or better results than RAG with less complexity, for knowledge bases of "limited and manageable size", as an option for certain applications, not a replacement. It matches Anthropic's 200,000-token suggestion above; see [Context window management](#memory).

**A small experiment.** The corpus is invented: three quarterly reports (two for Acme, one for Borealis) of four chunks each, in which the same sentences repeat with different numbers ("Revenue grew by 3% over the previous quarter..."). Eight queries each have one right chunk. The index is a BM25 implementation with a crude stemmer, no embeddings. The contextual step is a real call per chunk, with the document in a cached system block. The scripted server writes the context sentence from the document title, weaker than a real model's. The rewrites and hypothetical answers were written by hand and are best-case.

```python
import math, re, json
import anthropic
from ragdata import DOCS, QUERIES
client = anthropic.Anthropic(); MODEL = "claude-sonnet-5-6"

# ---- a small BM25 index (k1=1.5, b=0.75) with lower-casing, stop words and a crude stemmer
STOP = set("the a an of in to and by for did how what when will its over from was were is are at".split())
def toks(t): return [re.sub(r"(ing|ed|es|s)$", "", w) for w in re.findall(r"[a-z0-9]+", t.lower()) if w not in STOP]
class BM25:
    def __init__(self, texts, k1=1.5, b=0.75):
        self.docs = [toks(t) for t in texts]; self.k1, self.b = k1, b
        self.avg = sum(map(len, self.docs)) / len(self.docs); n = len(self.docs)
        df = {}
        for d in self.docs:
            for w in set(d): df[w] = df.get(w, 0) + 1
        self.idf = {w: math.log(1 + (n - c + .5) / (c + .5)) for w, c in df.items()}
    def scores(self, query):
        out = []
        for d in self.docs:
            s = 0
            for w in set(toks(query)):
                f = d.count(w)
                if f: s += self.idf.get(w, 0) * f * (self.k1 + 1) / (f + self.k1 * (1 - self.b + self.b * len(d) / self.avg))
            out.append(s)
        return out
    def top(self, query, k=3):
        sc = self.scores(query); return sorted(range(len(sc)), key=lambda i: -sc[i])[:k]

chunks = [(title, c) for title, cs in DOCS.items() for c in cs]

# ---- contextual retrieval: one model call per chunk. The whole document goes in a cached system block,
#      so after the first call of each document the document tokens are read from the cache.
def contextualise(title, chunk):
    doc = "\n".join(DOCS[title])
    r = client.messages.create(model=MODEL, max_tokens=100,
        system=[{"type": "text", "text": "TASK=CONTEXT. Give one short sentence that situates the chunk within the document, for search."},
                {"type": "text", "text": f'<document title="{title}">\n{doc}\n</document>', "cache_control": {"type": "ephemeral"}}],
        messages=[{"role": "user", "content": f"<chunk>{chunk}</chunk>"}])
    return r.content[0].text

def ask(prefix, q): return client.messages.create(model=MODEL, max_tokens=150, messages=[{"role": "user", "content": f"{prefix}: {q}"}]).content[0].text

plain = BM25([c for _, c in chunks])
ctx = [contextualise(t, c) for t, c in chunks]
contextual = BM25([f"{x} {c}" for x, (_, c) in zip(ctx, chunks)])
print("example context:", ctx[0], "|", chunks[0][1], "\n")

rewrites = [ask("REWRITE", q) for q, _ in QUERIES]
hyde = [ask("HYDE", q) for q, _ in QUERIES]

def evaluate(index, mode):
    hit1 = hit3 = 0
    for (q, gold), rw, hy in zip(QUERIES, rewrites, hyde):
        text = {"raw": q, "rewrite": rw, "hyde": f"{q} {hy}", "rewrite+hyde": f"{rw} {hy}"}[mode]
        top = index.top(text, 3); hit1 += top[0] == gold; hit3 += gold in top
    return hit1 / len(QUERIES), hit3 / len(QUERIES)

print(f"{'chunks indexed as':22} {'query':14} recall@1  recall@3")
for name, index in [("raw text", plain), ("context + text", contextual)]:
    for mode in ["raw", "rewrite", "hyde", "rewrite+hyde"]:
        r1, r3 = evaluate(index, mode); print(f"{name:22} {mode:14} {r1:7.2f}  {r3:8.2f}")

import os, urllib.request
log = json.load(urllib.request.urlopen(os.environ["ANTHROPIC_BASE_URL"].rsplit("/s/", 1)[0] + "/_log"))
ctx_calls = [r for r in log if r["body"].get("system") and "TASK=CONTEXT" in json.dumps(r["body"]["system"])]
print("\ncontext calls:", len(ctx_calls), "| with a cache_control block:", sum("cache_control" in json.dumps(r["body"]["system"]) for r in ctx_calls))
```

```text
example context: This chunk is from the Acme Corp Q2 2025 report. | Revenue grew by 3% over the previous quarter to 314 million euros. 

chunks indexed as      query          recall@1  recall@3
raw text               raw               0.62      0.88
raw text               rewrite           0.62      1.00
raw text               hyde              0.62      1.00
raw text               rewrite+hyde      0.62      1.00
context + text         raw               0.88      1.00
context + text         rewrite           1.00      1.00
context + text         hyde              0.88      1.00
context + text         rewrite+hyde      1.00      1.00

context calls: 12 | with a cache_control block: 12
```

Reading it: on plain chunks, recall@1 is 0.62 whatever the query looks like. Rewriting and HyDE lift recall@3 from 0.88 to 1.00 but cannot lift recall@1, because the chunks themselves do not contain the company name; the query can name Borealis and still not find it. Adding the context sentence lifts recall@1 to 0.88, and context plus rewriting reaches 1.00. The context prefix repairs the **index**; rewriting and HyDE repair the **query**, and no query fix can supply words the index lacks. The last line shows all 12 context requests carried a `cache_control` block; the scripted server cannot show cache hits, so measure those on the real API ([Context window management](#memory)).

> **Pitfall:** Treating recall on a tiny corpus as a benchmark. Twelve chunks and eight queries show mechanism only; compare techniques on a labelled set of your own queries ([Hybrid search, reranking and evaluation of retrieval](#memory)).

> **Tip:** Checked against the official documentation on 2026-12-29: Anthropic's contextual retrieval post, and the arXiv abstracts for HyDE, ColBERT, Self-RAG, corrective RAG and cache-augmented generation. All numbers attributed to them are the authors' own claims, not re-run here. The experiment ran with Python 3.12 and `anthropic` 2.25.0 against the scripted server.

::: deeper
**Order of adoption.** Hybrid search and a reranker, then a labelled recall test, then contextual prefixes if chunks look anonymous, rewriting if queries are conversational, HyDE only if recall@k improves, and trained approaches such as Self-RAG only with a team that can train and serve a model.

**Costs.** Contextual retrieval is paid at index time, once per chunk and again when documents change; rewriting, HyDE and a reranker are paid on every query and add latency.

> **Interview:** "Retrieval misses obvious answers. What do you try?" First I measure recall@k on labelled queries to see whether the miss is in retrieval or generation. If the right chunk is in the corpus but anonymous, I add a model-written context sentence to each chunk before indexing, with the document cached, and use it for both embeddings and BM25. If the queries are conversational, I rewrite them. I add a reranker, and a gate that retries when scores are low. I would avoid HyDE and trained methods until the cheaper steps show their limits, and I compare each step on the same labelled set.
:::

::: check
?? In the experiment, why did rewriting not improve recall@1 on the plain chunks?
The chunks did not contain the company names or quarters, so a query naming them had nothing to match. Rewriting changes the query; the missing words were an index problem, which the context prefix fixes.

?? What does HyDE search with, and why can a wrong hypothetical answer still work?
It searches with the embedding of a model-written hypothetical answer. The encoder maps it near real passages on the same topic, so false details mostly drop out. It fails when the model knows nothing about the domain.

?? When might cache-augmented generation be better than RAG?
For a small, stable knowledge base that fits in the context window: no retrieval step, no retrieval errors, and prompt caching keeps repeated cost and latency low.
:::

::: resources
- Blog: [Anthropic: contextual retrieval](https://www.anthropic.com/news/contextual-retrieval) · the method, prompt caching cost and failure-rate numbers
- Paper: [HyDE: precise zero-shot dense retrieval without relevance labels](https://arxiv.org/abs/2212.10496) · hypothetical documents for retrieval
- Paper: [ColBERT](https://arxiv.org/abs/2004.12832) · late interaction over token vectors
- Paper: [Self-RAG](https://arxiv.org/abs/2310.11511) · reflection tokens for retrieval and critique
- Paper: [Corrective retrieval augmented generation](https://arxiv.org/abs/2401.15884) · retrieval evaluator, web search fallback, decompose-then-recompose
- Paper: [Cache-augmented generation](https://arxiv.org/abs/2412.15605) · preloading a small knowledge base instead of retrieving
:::

### Multimodal and visual-document RAG

::: plain
Scan a restaurant bill with a phone and the text app may read the total wrongly, miss the stamp and ignore the pie chart on the back. A person glances at the page and sees all of it at once. Visual-document retrieval lets the search system do the glance: it indexes the picture of each page, not only the words that a parser managed to pull out.
:::

Plain RAG starts with text. For PDFs that are scans, slides, forms, charts or tables, getting the text right is the hard part: layout detection, OCR (optical character recognition), chunking and, for figures, captioning. Anything the pipeline misses never reaches the index. The only source read for this topic on the retrieval side is the ColPali paper, so claims about other visual retrievers are left out.

[[fig:memory_visualrag]]

**ColPali.** The paper (arXiv 2407.01449, full text read 2026-12-29) makes two contributions. **ViDoRe** is a benchmark of page-level retrieval tasks: queries matched to page images across text, figures, infographics and tables, in English and French, in areas such as financial reports, scanned documents and government and healthcare material. **ColPali** is a retriever that takes the page image itself. It extends the PaliGemma-3B vision-language model so that each image patch, and each query token, becomes a 128-dimension vector, and scores a query against a page by late interaction: for every query vector take its maximum dot product with the page's vectors, then sum. The training set had 118,695 query-page pairs (63% from academic datasets, 37% synthetic pages with questions written by Claude 3 Sonnet) and was English only by design.

**What the paper reports.** On ViDoRe, average nDCG@5 (a ranking score from 0 to 100) was 81.3 for ColPali against 65.1 to 67.0 for the text pipelines it tested (an off-the-shelf parser with OCR or captioning, using BM25 or the BGE-M3 embedding model). A ColPali-style model that kept a single vector per page (BiPali) scored 58.8, so late interaction contributes much of the gain. On the TabFQuAD table task a BGE-M3 text pipeline with OCR reached 70.8 against 83.9 for ColPali. Indexing was simpler: 0.39 seconds per page for ColPali against 7.22 seconds for the parsing pipeline (the paper's per-page averages), and query encoding took about 30 ms against 22 ms for BGE. The price is storage: one vector per patch, 257.5 KB per page in the paper's setup, which the authors say compression and pooling can reduce. These are one group's results on their benchmark with small candidate pools (100 to 1,600 documents per task), so test on your own pages.

**Generating from the page.** Finding the page is half the job. Claude's own handling of PDFs works the same way in spirit: the PDF support docs (read 2026-12-29) say each page is converted to an image and its extracted text is given alongside, so Claude can answer about charts and diagrams. Pages cost roughly 1,500 to 3,000 text tokens each plus up to 1,568 image tokens, and a request may include up to 600 pages (100 when the context window is under 1M tokens). A visual retriever therefore pairs with a generator that reads the retrieved page as an image, which is the last step of the sketch below. For the input side of vision see [Voice and multimodal agents](#multimodal).

**A sketch with a stand-in.** The code below does not run a vision model and shows no ColPali result. Each page is described by a list of "patches", short concept words that stand in for what a vision encoder would see (a bar chart, a stamp, a table), plus the words an OCR engine would read. Word vectors are random hashes with a shared component for related words, so related words score close. The code scores six queries three ways: OCR word overlap, a single pooled vector per page and MaxSim over the patches. It then sends a small PNG to Claude as an `image` block, the shape the vision docs show, with `media_type` `image/png`.

```python
import base64, hashlib, math, re, struct, zlib
import anthropic
client = anthropic.Anthropic(); MODEL = "claude-sonnet-5-6"

# ---------- STAND-IN: no vision model runs here. Each page is a list of "patches"; a patch is a few concept words
# that a vision-language encoder would turn into one vector. OCR sees only the words printed on the page.
PAGES = {
 "p1 contents":      {"ocr": "Quarterly report 2025 contents",              "patches": ["title", "contents", "list", "page numbers"]},
 "p2 revenue table": {"ocr": "Region revenue EMEA APAC AMER 314 120 90",    "patches": ["table", "revenue", "emea", "apac", "amer", "numbers"]},
 "p3 growth slide":  {"ocr": "Growth by region",                            "patches": ["bar chart", "bars rising", "growth", "emea", "apac", "legend"]},
 "p4 scanned invoice": {"ocr": "",                                          "patches": ["invoice", "stamp", "handwriting", "total", "signature"]},
 "p5 architecture":  {"ocr": "Platform",                                    "patches": ["diagram", "boxes", "arrows", "kafka", "spark", "warehouse"]},
 "p6 risks text":    {"ocr": "Risks late files migration delay",            "patches": ["paragraph", "risks", "late", "files", "migration"]},
}
QUERIES = [("which region grew fastest in the bar chart", "p3 growth slide"), ("what is the total on the signed invoice", "p4 scanned invoice"),
           ("how does data flow from kafka to the warehouse", "p5 architecture"), ("revenue numbers per region", "p2 revenue table"),
           ("what are the risks of late files", "p6 risks text"), ("table of contents", "p1 contents")]
CONCEPT = {"grew": "growth", "fastest": "growth", "rising": "growth", "flow": "arrows", "data flow": "arrows", "chart": "bar chart", "bars": "bar chart",
           "signed": "signature", "contents": "contents", "revenue": "revenue"}

DIM = 64
def h(word):                                  # a fixed pseudo-random vector per word
    d = hashlib.sha512(word.encode()).digest()
    return [(d[i] - 127.5) / 127.5 for i in range(DIM)]
def unit(v): n = math.sqrt(sum(x * x for x in v)) or 1; return [x / n for x in v]
def vec(word):                                # word vector plus a shared component for its concept, so related words are close
    base = h(word); c = CONCEPT.get(word)
    return unit([a + b for a, b in zip(base, h(c))] if c else base)
def cos(a, b): return sum(x * y for x, y in zip(a, b))
STOP = {"the", "is", "on", "of", "in", "what", "which", "how", "does", "to", "from", "are", "per"}
def qwords(q): return [w for w in re.findall(r"[a-z]+", q.lower()) if w not in STOP]

pages = {k: [vec(p) for p in v["patches"]] for k, v in PAGES.items()}

def maxsim(q, patches):                       # late interaction: every query word picks its best patch, scores add up
    return sum(max(cos(vec(w), p) for p in patches) for w in qwords(q))
def pooled(q, patches):                       # one vector per page: mean of patches, mean of query words
    mean = lambda vs: unit([sum(x) / len(vs) for x in zip(*vs)])
    return cos(mean([vec(w) for w in qwords(q)]), mean(patches))
def ocr_overlap(q, page):                     # text route: word overlap with whatever OCR found (BM25 would behave the same here)
    return len(set(qwords(q)) & set(re.findall(r"[a-z]+", PAGES[page]["ocr"].lower())))

def evaluate(name, score):
    hits = 0; rows = []
    for q, gold in QUERIES:
        ranked = sorted(PAGES, key=lambda p: -score(q, p)); hits += ranked[0] == gold; rows.append(ranked[0] == gold)
    print(f"{name:28} top-1 correct {hits}/{len(QUERIES)}   {''.join('Y' if r else '.' for r in rows)}")
evaluate("OCR text, word overlap", lambda q, p: ocr_overlap(q, p))
evaluate("one vector per page", lambda q, p: pooled(q, pages[p]))
evaluate("late interaction (MaxSim)", lambda q, p: maxsim(q, pages[p]))

# ---------- the real API shape for the last step: send the retrieved page image to Claude
def tiny_png(w=32, h_=32):                    # a valid grey PNG built with the standard library, standing in for a rendered page
    raw = b"".join(b"\x00" + b"\xcc" * w for _ in range(h_))
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h_, 8, 0, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")
page_png = base64.standard_b64encode(tiny_png()).decode()
r = client.messages.create(model=MODEL, max_tokens=300, messages=[{"role": "user", "content": [
    {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": page_png}},
    {"type": "text", "text": "Which region grew fastest? Answer from this page only and name the page."}]}])
print(r.content[0].text)
```

```text
OCR text, word overlap       top-1 correct 3/6   ...YYY
one vector per page          top-1 correct 6/6   YYYYYY
late interaction (MaxSim)    top-1 correct 6/6   YYYYYY
(scripted reply) I received content blocks ['image', 'text']. A real model would read the chart on the page and answer.
```

The OCR route found 3 of 6: the chart page says only "Growth by region", the scanned invoice yields no text, and the architecture diagram yields one word. Both vector routes found all 6, so on six hand-made pages the stand-in cannot show an advantage of many vectors over one; the paper's 81.3 against 58.8 is the evidence for that, and it was not reproduced here. The reply line is scripted and only proves the request carried an `image` block and a `text` block.

**When OCR is enough.** Born-digital PDFs with clean text and simple layout, where a good parser keeps tables as text, do not need a visual retriever. Consider one when your pages are scans, slides or infographics, when tables and charts carry the answers, or when parsing has become the slowest and most fragile step. A hybrid is common: a text index for clean pages and a visual index for the rest.

> **Pitfall:** Forgetting storage and serving. A vector per patch means hundreds of vectors per page and an index that supports multi-vector scoring. Check that your vector database does, and estimate bytes per page before indexing a million pages; see [Vector databases for agents](#memory).

> **Tip:** Checked against the official documentation on 2026-12-29: the ColPali paper (arXiv 2407.01449, full text, the only source for visual retrieval read), and the Claude vision and PDF support pages. The sketch ran with Python 3.12 and `anthropic` 2.25.0 against the scripted server. ColPali itself was not run and no result in this topic comes from running it.

::: deeper
**Why late interaction fits pages.** A page holds many separate things (a title, a table, a footnote). A query word can match the patch that contains the thing, while a single page vector averages them all. This is also why the multi-vector index is large.

**Evaluation.** Build page-level labels from your own queries: for each query, the page that answers it. Measure recall@k for the text route, the visual route and both together, as in [Hybrid search, reranking and evaluation of retrieval](#memory). Compare answer quality too, since a found page can still be misread.

**Limits stated by the paper.** The training data was English only by design, while the benchmark includes French tasks; check any model's language coverage before relying on it.

> **Interview:** "Our PDFs are scans and slides, and the RAG answers are poor. What would you do?" I would check whether the parser is the problem: look at the extracted text for pages with failed answers. If charts, tables or scans are lost, I would try a visual retriever of the ColPali kind, which embeds page images as many vectors and scores a query by late interaction, and send the retrieved page image to a vision model to answer. I would keep a text index for clean pages, build a labelled page-level test from our own queries, and weigh the extra storage per page.
:::

::: check
?? Why can a visual retriever find a page that OCR-based search misses?
It embeds what the page looks like, including charts, stamps and layout, so a page with little or no readable text can still match. Text search only sees what the parser extracted.

?? In the stand-in run, why is it wrong to conclude that late interaction beats single vectors?
Six hand-made pages are too few, and both vector routes scored 6 of 6. The paper's comparison (81.3 against 58.8 average nDCG@5 for a single-vector variant) is the evidence, and it was not reproduced here.

?? What is the main operational cost of ColPali-style retrieval?
Storage and search over many vectors per page: 257.5 KB per page in the paper's setup, and an index that supports multi-vector scoring.
:::

::: resources
- Paper: [ColPali: efficient document retrieval with vision language models](https://arxiv.org/abs/2407.01449) · ViDoRe benchmark, late interaction over page patches, latency and storage
- Docs: [Claude vision](https://platform.claude.com/docs/en/build-with-claude/vision) · sending images to Claude, limits and token cost
- Docs: [Claude PDF support](https://platform.claude.com/docs/en/build-with-claude/pdf-support) · pages processed as text plus image, page and size limits
- Paper: [ColBERT](https://arxiv.org/abs/2004.12832) · the late interaction method ColPali builds on
- Docs: [ViDoRe leaderboard and resources](https://huggingface.co/vidore) · the benchmark, data and models released by the authors
:::

## Wrap-up

### Cheat sheet

| Idea | Remember |
|---|---|
| Context engineering | Smallest high-signal context per step; write, select, compress, isolate |
| Context rot | Accuracy falls as context grows; middle of long prompts is used least |
| Slot order | Stable first (system, tools, memory), volatile last (history, task); question after documents |
| Managing growth | Trim at the source, clear old tool results, then compact; keep goal and recent turns verbatim |
| Prompt caching | Identical prefix reused at a fraction of the price; no timestamps or reordering in the prefix |
| Threads and checkpoints | State saved after every step per thread; any worker resumes; tools idempotent |
| LangGraph state | `TypedDict` with reducers; checkpointer plus `thread_id`; store for cross-thread memory |
| ADK state | Session events and state; `user:`, `app:`, `temp:` prefixes; memory service separate |
| Memory kinds | Semantic (facts), episodic (events), procedural (rules and behaviour) |
| Memory lifecycle | Write, consolidate (add, update, delete, no-op), recall (relevance, recency, importance), forget |
| Memory safety | Scope bound in code, sources on every memory, poisoning checks, user delete |
| Claude memory tool | `memory_20250818`, client-side file commands under `/memories`, validate every path |
| RAG pipeline | Parse, chunk with context, embed, index, retrieve, rerank, assemble, generate, check citations |
| Agentic RAG | Model decides when, what and where to search; rewrite, multi-hop, grade, cap the loop |
| Hybrid search | BM25 for identifiers, vectors for meaning, fuse with RRF, rerank the top candidates |
| Retrieval metrics | Recall@k first, then MRR or nDCG, precision; evaluate retrieval and generation separately |
| GraphRAG | Traverse entities for multi-hop questions; community summaries for global ones |
| Vector databases | pgvector first (vectors next to rows), Qdrant for filter-heavy search at scale, Milvus for billions, OpenSearch when search already runs there |
| Filtering | Filter inside the search for permissions; post-filtering returns too few and leaks; pgvector needs iterative scans |
| Other vector stores | FAISS is a library of indexes (ids only); Chroma and LanceDB embed with metadata filters; Weaviate for hybrid and tenants on a server; Pinecone is managed |
| Embedding models | Same model, dimension and input type for queries and documents; Claude has no embedding model; Voyage, Cohere or open BGE |
| Choosing models | Measure recall@k and MRR on your own questions; truncate dimensions and add a reranker only after re-measuring |
| Query rewriting | A model turns the question into a search query; fixes vocabulary gaps, cannot add words the index lacks |
| HyDE | Search with the embedding of a model-written fake answer; no labels needed; one generation per query |
| Contextual retrieval | A model-written sentence per chunk, with the document cached; embed and BM25-index the prefixed text; Anthropic reports 5.7% to 2.9% misses with BM25 added |
| Late interaction | A vector per token (ColBERT) or per image patch (ColPali); score by MaxSim; more storage |
| Self-RAG and corrective RAG | Self-RAG trains reflection tokens; corrective RAG scores retrieved documents and falls back to search; a score gate is the cheap version |
| Cache-augmented generation | Preload a small, stable corpus and cache it instead of retrieving |
| Visual-document RAG | Embed page images (ColPali) for scans, slides and charts; keep text search for clean pages |

### Practice

::: try
**1. Keep the newest history.** The context builder in "Context engineering" drops whole pieces by priority. Write a version that always keeps the system prompt and the task, reserves a number of tokens for the model's answer, and then keeps as many of the **most recent** history turns as fit, without skipping a turn in the middle.
:::

?? A solution to 1

```python
def tokens(text):
    return max(1, len(text) // 4)

def build_context(pieces, window, reserve_output=60):
    """Keep fixed slots, then the newest history turns that still fit; reserve room for the answer."""
    budget = window - reserve_output
    fixed = [p for p in pieces if p["slot"] != "history"]
    history = [p for p in pieces if p["slot"] == "history"]       # oldest first
    used = sum(tokens(p["text"]) for p in fixed)
    kept = []
    for p in reversed(history):                                     # newest first
        if used + tokens(p["text"]) > budget:
            break                                                   # stop: keep turns contiguous
        kept.insert(0, p); used += tokens(p["text"])
    return fixed[:-1] + kept + fixed[-1:], used                     # task stays last

pieces = [{"slot": "system", "text": "x" * 200}] + \
         [{"slot": "history", "text": f"turn {i} " + "y" * 120} for i in range(6)] + \
         [{"slot": "task", "text": "z" * 80}]
ctx, used = build_context(pieces, window=250)
print([p["text"][:6] if p["slot"] == "history" else p["slot"] for p in ctx], used)
# ['system', 'turn 3', 'turn 4', 'turn 5', 'task'] 163
```

Walking the history newest first and stopping at the first turn that does not fit keeps the kept turns contiguous; skipping an older turn while keeping one older still would make the conversation incoherent. The reserved output tokens matter: a context that fills the whole window leaves the model no room to answer.

::: try
**2. More metrics.** Add precision@k and nDCG@k (with graded relevance: 2 for a chunk that answers the question, 1 for a partly useful one) to the evaluation in "Hybrid search, reranking and evaluation of retrieval".
:::

?? A solution to 2

```python
import math

def precision_at(ranked, rel, k):
    return len(set(ranked[:k]) & rel) / k

def ndcg_at(ranked, grades, k):
    """grades: doc -> graded relevance (2 = answers it, 1 = partly, missing = 0)."""
    dcg = sum(grades.get(d, 0) / math.log2(i + 2) for i, d in enumerate(ranked[:k]))
    ideal = sorted(grades.values(), reverse=True)[:k]
    idcg = sum(g / math.log2(i + 2) for i, g in enumerate(ideal))
    return dcg / idcg if idcg else 0.0

print(round(precision_at(["d6", "d1", "d8"], {"d1", "d8"}, 3), 2))
# 0.67
print(round(ndcg_at(["d6", "d1", "d8"], {"d1": 2, "d8": 1}, 3), 2))
# 0.67    (the best document is second)
print(round(ndcg_at(["d1", "d8", "d6"], {"d1": 2, "d8": 1}, 3), 2))
# 1.0     (ideal order)
```

nDCG rewards putting the most relevant document first, which recall@k cannot see. Use it when you have graded labels and ordering matters, for example when only the first two passages fit the budget.

::: try
**3. What breaks downstream?** Using triples like those in "GraphRAG and knowledge graphs for agents", write `downstream(entity)` that returns every table or dashboard that depends, directly or indirectly, on a given table. Test it on `raw.refunds`.
:::

?? A solution to 3

```python
from collections import defaultdict

TRIPLES = [
    ("finance.revenue_daily", "built_from", "raw.orders"),
    ("finance.revenue_daily", "built_from", "raw.refunds"),
    ("dash.cfo_weekly", "reads", "finance.revenue_daily"),
    ("finance.margin_daily", "built_from", "finance.revenue_daily"),
    ("marketing.campaigns", "built_from", "raw.ad_spend"),
]
consumers = defaultdict(list)                  # reverse the edges: object -> subjects that use it
for s, r, o in TRIPLES:
    if r in ("built_from", "reads"):
        consumers[o].append(s)

def downstream(entity):
    seen, stack = [], [entity]
    while stack:
        for nxt in consumers[stack.pop()]:
            if nxt not in seen:
                seen.append(nxt); stack.append(nxt)
    return sorted(seen)

print(downstream("raw.refunds"))
# ['dash.cfo_weekly', 'finance.margin_daily', 'finance.revenue_daily']
```

Reverse the dependency edges and walk them. In production the edges come from lineage (OpenLineage events or the catalog), and the agent exposes `downstream` as a tool that returns paths, so its impact summary can cite each one.

::: try
**4. Design the memory.** An on-call assistant for a data platform team should remember (a) each engineer's preferred billing project and answer style, (b) past incidents and how they were fixed, (c) team rules such as "never backfill more than 7 days without approval", and (d) the state of an investigation that spans a whole night with handovers. For each, say which kind of memory it is, where you would store it on your own servers with LangGraph and PostgreSQL, and how it gets written.
:::

?? Answer to 4
(a) Semantic and procedural memory per user: a few stable keys (billing project, answer style) in the user's namespace of `PostgresStore`, plus extracted preferences from Mem0 self-hosted (a local model on Ollama, vectors in pgvector) scoped by `user_id`; written by explicit "remember" requests and background extraction after sessions. (b) Episodic memory: incident write-ups as a searchable corpus in a pgvector table (or Qdrant if it grows large), embedded with a local model, written by a post-incident job from the review document, recalled by similarity to the current alert. (c) Procedural memory at team scope: in the agent's instructions or a team namespace in the store, changed only through review, never by extraction from chat. (d) Short-term memory: one thread in `PostgresSaver`, with typed state fields (current hypothesis, checked tables, next steps) and compaction for the long night; handover means another engineer resumes the same `thread_id`.

::: try
**5. Fix the leak.** A teammate's retrieval tool runs `SELECT * FROM (SELECT chunk_id, tenant, body FROM chunks ORDER BY embedding <=> $1 LIMIT 5) AS top5 WHERE tenant = $2` against a pgvector table. Users of small tenants often get no results, and a reviewer flagged a security concern. Explain both problems and fix the query.
:::

?? Answer to 5
The tenant filter runs after the search (post-filtering): the inner query picks the top 5 across all tenants and the outer `WHERE` drops the rest, so small tenants often get nothing, and the search ranks other tenants' rows as part of a user's request. Put the filter in the same query as the ordering, `SELECT chunk_id, body FROM chunks WHERE tenant = $2 ORDER BY embedding <=> $1 LIMIT 5`, with an index on `tenant` and `SET hnsw.iterative_scan = strict_order` so the HNSW scan keeps going until five rows of that tenant are found (pgvector 0.8 and later). For strict isolation, add row-level security on `tenant` or partition the table per large tenant, and bind `$2` from the authenticated session, not from the model.

::: try
**6. Try a score gate.** In the advanced RAG experiment, retry with the rewritten query when the best BM25 score on the plain index is below a threshold. Print the top score of each query next to whether the top result was right, and say whether a threshold can separate hits from misses.
:::

?? Answer to 6
In the run the top scores were: hits 1.21, 4.46, 3.76, 4.71 and 4.50, and misses 3.37, 3.76 and 2.48. A miss scored 3.76, the same as a hit, so no threshold separates them. The wrong chunks (the same sentence from another company or quarter) match the query words just as strongly as the right one. A score gate cannot see that, and the fix is in the index: the context prefix. Corrective RAG's evaluator is a trained or model-based judge for this reason, not a threshold on a keyword score.

### What comes next

You can now decide what an agent sees at every step: build and order its context, keep it within budget with clearing, compaction and caching, carry state across steps with checkpoints, remember across sessions with semantic, episodic and procedural memory, and bring in knowledge with RAG, agentic retrieval, hybrid search, rerankers and graphs, on a self-hosted vector database or one of the alternatives, with embedding and reranker models chosen by measurement. One technique kept appearing: giving a piece of work its own clean context, as a sub-agent. The next section, **Multi-agent systems**, takes that idea further: when several agents beat one, how they divide work and share context, how they communicate, and how to keep them from multiplying cost and errors.
