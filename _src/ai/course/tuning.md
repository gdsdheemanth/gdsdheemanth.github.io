This section is for the reader who has an agent that works most of the time and has been asked, in a design review or an interview, "should we fine-tune it?". A data engineer meets the question in three places: a bill that grows with every tool call, a small model that is fast enough but gets arguments wrong, and a team that wants to "train on our data". The section assumes the agent loop from [Tool use and function calling](#tools), the eval sets and graders from [Evaluation and observability](#eval) and the traces and cost controls from [Production engineering, security and cost](#production).

The method is the same in every topic. Everything is measured on your own traces first, the cheaper fix is tried before the dearer one, and every claim about a product comes from that product's own documentation, with the date it was read. One result matters for the whole section: the Claude API does not offer fine-tuning (the exact wording and the one Amazon Bedrock exception are in the first topic). Tuning is therefore a topic about open-weight models that you run yourself, and about what to do with Claude instead. You need Python 3.12 or newer. The data scripts in group 1 are plain Python and run offline. The LoRA run needs a throwaway environment with `torch`, `peft` and `trl`, and no paid call and no key was used anywhere.

**What you will be able to do afterwards**

- Decide between prompt changes, retrieval and tuning from an error analysis of real traces, and explain the decision to a manager.
- Classify tool-call failures (wrong tool, bad arguments, missing call, extra call) and read the table.
- Turn traces into a supervised tool-use dataset, split it by request without leaks, and score a model on a held-out set.
- Fine-tune a small open-weight model with LoRA using `peft` and `trl`, serve the adapter on vLLM and judge the result before and after.
- Filter teacher traces by outcome for distillation, and put a small model behind a router with a fallback.
- Tune prompts and programs automatically, and say what reinforcement learning from outcomes needs (group 2).

**The big picture**

Improving an agent is a ladder with three rungs. The prompt and the tool descriptions come first because a change takes minutes and costs nothing to undo. Retrieval and memory come second because they fix missing knowledge without touching the model. Tuning comes last: it changes habits (the format of arguments, the choice among many tools, the cost of a long prompt) and it creates something you must own, a dataset, a trained adapter and a serving stack. A data engineer will recognise the pattern: tuning is a materialised view. It is fast to read and expensive to build and refresh, so you build it only when the query is hot and the source is stable.

> **Tip:** How the examples were checked. The documentation of Anthropic, Amazon Bedrock, OpenAI, PEFT, TRL and vLLM was read on 2026-12-23, and class names, argument names, flags and data formats were copied from it. The data scripts ran with Python 3.14.7 on synthetic traces made by a script (they show the method, not the behaviour of any real model). The LoRA run used `torch` 2.16.0, `transformers` 5.27.1, `peft` 0.22.0, `trl` 1.20.0 and `datasets` 5.2.0 in a throwaway environment on an Apple M2 with 16 GB, on the CPU. Each topic says what ran and what was only read. Prices and availability change fast, so treat every dated statement as dated.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

Video courses for this subject: see [Start here: a learning path and the best video courses](#learnpath).

## Improving the model

Changing the model is the most powerful lever on an agent and the one most often pulled too early. The three topics in this group follow one decision from the start to the end. The first asks whether to tune at all, using an error analysis of tool calls, and states what the model providers allow today. The second shows how it is done for an open-weight model: build training data from traces, train a LoRA adapter, evaluate before and after, and serve it. The third covers distillation, where a large model teaches a small one, and the routers that decide which model handles a request.

Group 2 covers automatic prompt optimisation, which leaves the weights alone, and reinforcement learning from outcomes, which changes them.

### When to fine-tune an agent model

::: plain
Think of a new colleague who keeps filing the wrong form. You can rewrite the instructions, put the right documents on their desk, or send them on a training course. The course works, but it costs the most, takes the longest to arrange and has to be repeated when the forms change. Fine-tuning a model is the training course. It is the right answer to a few problems and an expensive distraction for most of them.
:::

**The order of fixes.** Start with the prompt and the tool descriptions: clear names, one job per tool, examples of good calls, a strict schema. Add retrieval or memory when the problem is missing knowledge ([Context engineering, memory and RAG](#memory) covers the options). Tune only when the failures left over are about behaviour that a prompt cannot hold or pay for. Each step costs more to build and to change than the one before.

[[fig:tuning_ladder]]

| Symptom | Usual cause | First fix | Is tuning the answer? |
| --- | --- | --- | --- |
| The agent does not know a table, a policy or today's runbook | Missing knowledge | Retrieval or a lookup tool | No. Tuned weights go stale the day after training |
| It picks the wrong tool among many | Overlapping descriptions, too many tools | Sharper descriptions, fewer tools, tool search | Sometimes, after the descriptions are fixed |
| A small model writes arguments in the wrong shape | A format habit | Strict schema, examples, validate and retry | Often yes |
| Output must follow a house format at high volume | Habit | Few-shot examples, structured outputs | Yes, when the examples make every prompt long |
| The bill is dominated by a long prompt | Prompt size | Prompt caching (see [Cost and latency optimisation](#production)) | Yes, if a shorter prompt can replace the examples |
| It must run on-prem on one small GPU | Model size | Pick a smaller model | Yes: tune the small model for the one task |

**Look at the failures first.** The decision should come from a table, not a feeling. The code below has three parts. `opstools.py` defines a small ops assistant with four tools (`get_row_count`, `run_sql`, `lookup_runbook`, `list_tables`), a grader and a failure classifier, and a generator that writes 600 synthetic traces with a fixed error rate. `error_analysis.py` reads the traces and prints the table. The traces are made up by a script, so the numbers show the method and say nothing about any real model. With real traces the reference calls come from the eval set (see [Building evaluation datasets](#eval)) or from reviewed outcomes.

```python
# opstools.py: tools of the ops assistant, a synthetic trace generator, a grader, error classes and example builders
import hashlib, json, random, re

TOOLS = [
    {"type": "function", "function": {"name": "get_row_count", "description": "Row count of one table.",
      "parameters": {"type": "object", "properties": {"table": {"type": "string"}}, "required": ["table"]}}},
    {"type": "function", "function": {"name": "run_sql", "description": "Run one read-only SQL query.",
      "parameters": {"type": "object", "properties": {"query": {"type": "string"}}, "required": ["query"]}}},
    {"type": "function", "function": {"name": "lookup_runbook", "description": "Find a runbook page by topic.",
      "parameters": {"type": "object", "properties": {"topic": {"type": "string"}}, "required": ["topic"]}}},
    {"type": "function", "function": {"name": "list_tables", "description": "List the warehouse tables.",
      "parameters": {"type": "object", "properties": {}, "required": []}}},
]
TABLES = ["orders", "customers", "events", "payments", "shipments"]
TOPICS = ["late data", "schema change", "backfill", "dead letter queue"]
DATES = ["2026-01-01", "2026-06-30", "2026-11-15"]

def call(name, **arguments):
    return {"name": name, "arguments": arguments}

def tasks():
    """Every (user text, reference calls) pair the generator can make."""
    out = []
    for t in TABLES:
        for q in (f"How many rows are in {t}?", f"Row count for {t}, please.", f"Count the rows of the {t} table."):
            out.append((q, [call("get_row_count", table=t)]))
    for q in ("What tables do we have?", "List the warehouse tables.", "Which tables can I query?"):
        out.append((q, [call("list_tables")]))
    for p in TOPICS:
        for q in (f"Show the runbook for {p}.", f"What should I do about {p}?"):
            out.append((q, [call("lookup_runbook", topic=p)]))
    for d in DATES:
        for q in (f"Count orders placed after {d}.", f"How many orders since {d}?"):
            out.append((q, [call("run_sql", query=f"SELECT count(*) FROM orders WHERE order_date > '{d}'")]))
    out.append(("Total payment amount per status.", [call("run_sql", query="SELECT status, sum(amount) FROM payments GROUP BY status")]))
    for t in TABLES:
        for p in TOPICS[:2]:
            out.append((f"Is {t} empty? If rows are missing, what does the runbook say about {p}?",
                        [call("get_row_count", table=t), call("lookup_runbook", topic=p)]))
    return out

def noisy_policy(ref, rng, rates):
    """A stand-in for a prompt-only model: copies the reference, then makes mistakes."""
    calls = [json.loads(json.dumps(c)) for c in ref]
    multi = len(calls) > 1
    scale = 2.0 if multi else 1.0
    if rng.random() < rates["wrong_tool"] * scale:
        i = rng.randrange(len(calls)); names = [t["function"]["name"] for t in TOOLS]
        calls[i] = call(rng.choice([n for n in names if n != calls[i]["name"]]), **calls[i]["arguments"])
    elif rng.random() < rates["bad_args"] * scale:
        i = rng.randrange(len(calls)); a = calls[i]["arguments"]
        if a:
            k = next(iter(a)); v = a[k]
            if rng.random() < 0.5: a[k] = v[:-1] if k != "query" else v.replace("count(*)", "count(id)")  # typo or wrong column
            else: calls[i]["arguments"] = {"tbl" if k == "table" else k + "_name": v}                # wrong key
    elif rng.random() < rates["missing"] * scale:
        calls.pop(rng.randrange(len(calls)))
    elif rng.random() < rates["extra"]:
        calls.insert(0, call("list_tables"))
    return calls

def norm(args):
    return {k: re.sub(r"\s+", " ", v.strip().lower()) if isinstance(v, str) else v for k, v in args.items()}

def same_call(a, b):
    return a["name"] == b["name"] and norm(a["arguments"]) == norm(b["arguments"])

def grade(reference, called):
    """Outcome grader: pass only when the calls match the reference in order."""
    return len(reference) == len(called) and all(same_call(r, c) for r, c in zip(reference, called))

RATES = {"wrong_tool": 0.07, "bad_args": 0.10, "missing": 0.05, "extra": 0.05}

def make_traces(n=600, seed=7, rates=RATES):
    rng = random.Random(seed); pool = tasks(); rows = []
    for i in range(n):
        user, ref = rng.choice(pool)
        called = noisy_policy(ref, rng, rates)
        rows.append({"id": f"c{i:04d}", "user": user, "called": called, "reference": ref,
                     "outcome": "pass" if grade(ref, called) else "fail"})
    return rows

def classify(reference, called):
    if len(reference) == len(called) and all(same_call(r, c) for r, c in zip(reference, called)):
        return "ok"
    if len(called) < len(reference): return "missing_call"
    if len(called) > len(reference): return "extra_call"
    for r, c in zip(reference, called):
        if r["name"] != c["name"]: return "wrong_tool"
        if not same_call(r, c): return "bad_arguments"
    return "ok"

SYSTEM = "You are an ops assistant. Call the right tool with exact arguments."

def to_example(trace):
    calls = [{"type": "function", "function": {"name": c["name"], "arguments": c["arguments"]}} for c in trace["called"]]
    return {"id": trace["id"],
            "messages": [{"role": "system", "content": SYSTEM},
                         {"role": "user", "content": trace["user"]},
                         {"role": "assistant", "tool_calls": calls}],
            "tools": TOOLS}

def group_key(trace):          # paraphrases and repeats of one request must land in one split
    return re.sub(r"\W+", " ", trace["user"].lower()).strip()

def split_of(key, val=0.10, test=0.20):
    h = int(hashlib.sha256(key.encode()).hexdigest(), 16) % 1000 / 1000
    return "test" if h < test else "val" if h < test + val else "train"


if __name__ == "__main__":
    rows = make_traces()
    with open("traces.jsonl", "w") as f:
        for r in rows: f.write(json.dumps(r) + "\n")
    print(len(rows), "traces,", sum(r["outcome"] == "pass" for r in rows), "pass")
```

```python
# error_analysis.py: classify tool-call failures in a set of traces and print a table
import json, collections
from opstools import classify

rows = [json.loads(l) for l in open("traces.jsonl")]
labels = [classify(r["reference"], r["called"]) for r in rows]
count = collections.Counter(labels)
example = {}
for r, lab in zip(rows, labels):
    example.setdefault(lab, r)
bad = len(rows) - count["ok"]
print(f"{'class':14} {'n':>4} {'% of all':>9} {'% of fails':>11}  example (user text -> called)")
for lab in ["wrong_tool", "bad_arguments", "missing_call", "extra_call", "ok"]:
    n = count[lab]; ex = example.get(lab)
    sample = f"{ex['user'][:34]!r} -> {[c['name'] for c in ex['called']]}" if ex and lab != "ok" else ""
    share = f"{100*n/bad:10.1f}%" if lab != "ok" else f"{'':>11}"
    print(f"{lab:14} {n:4d} {100*n/len(rows):8.1f}% {share}  {sample}")
print("total", len(rows), "| agree with grader:", all((l == "ok") == (r["outcome"] == "pass") for l, r in zip(labels, rows)))
# by task shape: single call or two calls
by = collections.defaultdict(lambda: [0, 0])
for r, lab in zip(rows, labels):
    k = len(r["reference"]); by[k][0] += 1; by[k][1] += lab != "ok"
for k, (n, f) in sorted(by.items()):
    print(f"{k} reference call(s): {n} traces, {f} failures ({100*f/n:.1f}%)")
```

```text
$ python3 opstools.py
600 traces, 433 pass
$ python3 error_analysis.py
class             n  % of all  % of fails  example (user text -> called)
wrong_tool       53      8.8%       31.7%  'Count orders placed after 2026-01-' -> ['list_tables']
bad_arguments    61     10.2%       36.5%  'Count orders placed after 2026-11-' -> ['run_sql']
missing_call     37      6.2%       22.2%  'Show the runbook for schema change' -> []
extra_call       16      2.7%        9.6%  'Is shipments empty? If rows are mi' -> ['list_tables', 'get_row_count', 'lookup_runbook']
ok              433     72.2%              
total 600 | agree with grader: True
1 reference call(s): 481 traces, 112 failures (23.3%)
2 reference call(s): 119 traces, 55 failures (46.2%)
```

Read the table in three steps. First, which class dominates? Here bad arguments and wrong tool make up two thirds of the failures. Second, is the failure concentrated? Requests with two reference calls fail twice as often as single calls, which points at planning and not at argument format. Third, what is the cheapest fix for each class? The figure maps the four classes to a first fix and to a verdict on tuning. Missing and extra calls are mostly prompt, router or loop problems and rarely need new weights.

[[fig:tuning_errors]]

**What data it takes.** No official page read for this section gives a number of examples for a good LoRA tool-use adapter, so none is claimed here. OpenAI's archived supervised fine-tuning guide (read 2026-12-23) gives a floor and a habit worth copying: at least 10 examples are required, 50 well-crafted demonstrations are the suggested starting point, and if 50 have no effect, rethink the task or the prompt before adding more data. The toy run in the next topic uses 279 verified examples. The honest answer for your agent is the learning curve: train on a quarter, half and all of the data, and see where the eval score stops rising.

**What it costs.** Count five things. The data (traces, filtering, review). The training run (GPU hours, or an hour of a laptop for a toy). The evaluation, which you must run before and after every change. The serving stack, because an adapter on your own GPU is an always-on service. And the refresh: an adapter has seen your tool names and schemas, so a renamed tool or a new argument means new data and a new run. The break-even is simple: fixed cost of the tuning project divided by the saving per request.

**What the providers allow, read on 2026-12-23.**

| Provider | What the official page says |
| --- | --- |
| Anthropic, Claude API | The glossary says the Claude API does not currently offer fine-tuning and suggests asking your Anthropic contact if you want to explore it |
| Amazon Bedrock | The supported-models table for fine-tuning lists one Anthropic model, Claude 3 Haiku (`anthropic.claude-3-haiku-20240307-v1:0:200k`, Region `us-west-2`). None of the current models in the Claude models overview appears in that table. The same table lists Amazon Nova and Meta Llama models |
| OpenAI | The fine-tuning guide says the self-serve fine-tuning API and dashboard shut down on December 15, 2026, and existing fine-tuned models can be used for inference until their base models shut down |
| Open-weight models | You can tune them yourself with `peft` and `trl`, and serve them with vLLM (next topic) |

So for Claude the levers are the ones in [The Claude platform for agent builders](#claudeplatform): better prompts and tool definitions, prompt caching, the effort setting and the choice between Haiku, Sonnet and Opus. For open-weight models see [The open-weight families for agents](#models) and [Building agents with real models](#realmodels).

> **Pitfall:** Do not tune to teach facts. A tuned model repeats what it saw in training, including what has since changed, and it cannot cite a source. Facts belong in retrieval, where you can update a row and see the answer change.

> **Tip:** Checked against the official documentation on 2026-12-23: the Claude API glossary (fine-tuning entry), the Amazon Bedrock fine-tuning supported-models page, and the OpenAI fine-tuning and supervised fine-tuning guides (the second is marked as archived on its page). The scripts ran with Python 3.14.7 on synthetic traces generated with a fixed seed. No model was called.

::: deeper
**Why the order is not a rule of thumb.** A prompt change is reversible in a minute and visible in the next eval run. A retrieval change is reversible in an hour. A tuned model is a new artefact with a version, a training set and a serving cost. Fixing at the cheapest level also tells you something: if a better tool description removes half the wrong-tool failures, the model was not the problem, and the other half now has a clean baseline to be tuned against.

**Failure modes of tuning.** The common ones are an eval set that leaked into training (the score rises and production does not), a training set built from the failures of the old system (the model learns its mistakes), regression on tools that were rare in the data, and an adapter that quietly stops working when a tool schema changes. Each is caught by the same habit: a held-out set cut before training, a scorer that is not changed between runs, and a general task or two in the eval so that damage to other abilities is visible.

**LoRA and cost.** Low-rank adaptation (Hu et al., 2021) freezes the base weights and trains two thin matrices per layer, so the trainable part is under one percent of the model in the toy run of the next topic. That is why a small team can tune a model on one GPU and why adapters are small files. It does not make the data, the eval or the serving cheaper.

> **Interview:** "Would you fine-tune a model for our agent?" Not first. Ask for the failing traces and classify them: wrong tool, bad arguments, missing call, extra call. Fix descriptions, schemas and the prompt, and add retrieval for missing knowledge, then re-measure on a held-out set. If a clear class of failures remains, such as argument formats a small model keeps getting wrong, or a long few-shot prompt that dominates cost, then tune an open-weight model with LoRA on verified traces and compare before and after on the same scorer. Say also that Claude models cannot be fine-tuned through the Claude API today, so with Claude the answer is almost always prompts, tools, caching and model choice.
:::

::: check
?? Which kind of problem should never be fixed by fine-tuning?
Missing or changing knowledge. Tuned weights do not update when a table or policy changes and cannot cite a source. Use retrieval or a lookup tool.

?? In the error table, requests with two reference calls fail more often than single-call requests. What does that suggest?
The failures are about planning several steps and not about argument format, so a planning prompt or a stronger model for multi-step requests is a cheaper first fix than tuning.

?? What did the providers' pages say about fine-tuning Claude on 2026-12-23?
The Claude API glossary says the Claude API does not currently offer fine-tuning. The Bedrock fine-tuning table lists only Claude 3 Haiku among Anthropic models. OpenAI's page says its self-serve fine-tuning API and dashboard shut down on December 15, 2026.
:::

::: resources
- Docs: [Claude API glossary: fine-tuning](https://platform.claude.com/docs/en/about-claude/glossary) · states whether the Claude API offers fine-tuning
- Docs: [Amazon Bedrock: fine-tuning supported models](https://docs.aws.amazon.com/bedrock/latest/userguide/custom-model-supported.html) · the table of models and Regions
- Docs: [OpenAI: fine-tuning guide](https://developers.openai.com/api/docs/guides/fine-tuning) · the shutdown notice and what it means for existing models
- Docs: [OpenAI: supervised fine-tuning (archived)](https://developers.openai.com/api/docs/guides/supervised-fine-tuning) · data format with tool calls and example counts
- Paper: [LoRA: Low-Rank Adaptation of Large Language Models](https://arxiv.org/abs/2106.09685) · the original method
- Article: [Building effective agents](https://www.anthropic.com/engineering/building-effective-agents) · start with the simplest solution that works
:::

### Fine-tuning for tool use with LoRA

::: plain
Imagine teaching a good cook one restaurant's house style. You do not send them back to cooking school. You give them a thin binder of that kitchen's recipes and they keep all their old skills. LoRA works like the binder: the big model stays frozen and a very small set of extra numbers is trained on your examples. The binder is a small file you can swap.
:::

**What LoRA does.** Low-rank adaptation freezes a weight matrix W and learns two thin matrices, A and B, whose product is added to the layer's output. In the run below they are 4,399,104 numbers next to 498,431,872 in the whole model (0.88 percent). The Hugging Face `peft` library implements it, and `trl` provides the `SFTTrainer` that runs the training loop.

[[fig:tuning_lora]]

The `LoraConfig` arguments that matter, from the PEFT documentation (read 2026-12-23):

| Argument | Meaning | Default | Used below |
| --- | --- | --- | --- |
| `r` | The rank, the width of the thin matrices | `8` | `8` |
| `lora_alpha` | The scaling parameter. The update is scaled by `lora_alpha / r` (or `lora_alpha / sqrt(r)` with `use_rslora=True`) | `8` | `16` |
| `target_modules` | Which layers get an adapter. `"all-linear"` picks every linear layer except the output layer | model-specific | `"all-linear"` |
| `lora_dropout` | Dropout on the adapter | `0.0` | `0.05` |
| `task_type` | The kind of model, for example `"CAUSAL_LM"` | `None` | `"CAUSAL_LM"` |

The whole flow is six steps, and the sections below take them in order: data, scorer, training, serving.

[[fig:tuning_pipeline]]

**Step 1: the data.** Training data for tool use is a conversation in the model's chat format, where the assistant turn holds `tool_calls` and the dataset carries a `tools` column with the JSON schemas. This is the layout the TRL dataset-format page documents for tool calling. The script below turns the traces from the previous topic into that layout. It keeps a training example only when the outcome was a pass, and it splits by request, not by conversation id. Production traffic repeats itself, so a random split puts the same request in both train and test and the score becomes memory.

```python
# build_dataset.py: traces -> chat-format JSONL with tool calls, split by conversation group, leak check
import json, random
from opstools import to_example, group_key, split_of

traces = [json.loads(l) for l in open("traces.jsonl")]
splits = {"train": [], "val": [], "test": []}
for t in traces:
    s = split_of(group_key(t))
    if s == "train" and t["outcome"] != "pass":
        continue                                   # only verified-good calls become training targets
    splits[s].append(t)

for name, rows in splits.items():
    with open(f"{name}.jsonl", "w") as f:
        for t in rows:
            rec = to_example(t) if name == "train" else {**to_example(t), "reference": t["reference"]}
            f.write(json.dumps(rec) + "\n")
    print(f"{name:5} {len(rows):4d} conversations, {len({group_key(t) for t in rows}):3d} distinct requests")

# leak check: no request text may appear in two splits
seen = {n: {group_key(t) for t in rows} for n, rows in splits.items()}
for a, b in [("train", "val"), ("train", "test"), ("val", "test")]:
    assert not seen[a] & seen[b], f"leak between {a} and {b}"
print("leak check: no request appears in two splits")

# what a naive random split by conversation id would have done
rng = random.Random(0); ids = [t for t in traces if t["outcome"] == "pass"]; rng.shuffle(ids)
cut = int(0.8 * len(ids)); train_keys = {group_key(t) for t in ids[:cut]}
leaked = sum(group_key(t) in train_keys for t in ids[cut:])
print(f"naive 80/20 shuffle: {leaked} of {len(ids) - cut} held-out conversations repeat a training request")
print("example train record:"); print(json.dumps(json.loads(open("train.jsonl").readline())["messages"][1:]))
```

```text
$ python3 build_dataset.py
train  279 conversations,  28 distinct requests
val    132 conversations,   8 distinct requests
test    77 conversations,   7 distinct requests
leak check: no request appears in two splits
naive 80/20 shuffle: 87 of 87 held-out conversations repeat a training request
example train record:
[{"role": "user", "content": "Is payments empty? If rows are missing, what does the runbook say about schema change?"}, {"role": "assistant", "tool_calls": [{"type": "function", "function": {"name": "get_row_count", "arguments": {"table": "payments"}}}, {"type": "function", "function": {"name": "lookup_runbook", "arguments": {"topic": "schema change"}}}]}]
```

The last line is the reason for the grouped split. The validation and test rows keep their failing conversations and carry the reference calls, because an eval set must contain the hard cases too.

**Step 2: the scorer.** Before any training, write the scorer and run it on the untuned model. It compares predicted and reference calls: exact tool names, exact arguments (after trimming, lower-casing and collapsing white space), then the full sequence. For SQL the honest grader runs both queries and compares results (see [Trajectory and tool-call evaluation](#eval)).

```python
# eval_tools.py: score predicted tool calls against a held-out set (exact tool name, argument match)
import json
from opstools import same_call

def score(refs, preds):
    """refs, preds: lists of call lists. Returns the metrics as a dict."""
    n = len(refs); name_ok = args_ok = full = first_name = 0; slots = 0
    for ref, pred in zip(refs, preds):
        names_match = [r["name"] for r in ref] == [p["name"] for p in pred]
        name_ok += names_match
        args_ok += names_match and all(r["arguments"] == p["arguments"] or same_call(r, p) for r, p in zip(ref, pred))
        full += len(ref) == len(pred) and all(same_call(r, p) for r, p in zip(ref, pred))
        first_name += bool(pred) and pred[0]["name"] == ref[0]["name"]
    return {"n": n, "tool_names_exact": name_ok / n, "arguments_match": args_ok / n, "full_match": full / n,
            "first_call_name": first_name / n}

def show(label, m):
    print(f"{label:28} n={m['n']:3d}  names {m['tool_names_exact']:.2f}  args {m['arguments_match']:.2f}  full {m['full_match']:.2f}")

def load_test(path="test.jsonl"):
    rows = [json.loads(l) for l in open(path)]
    seen, out = set(), []
    for r in rows:                      # one row per distinct request (test.jsonl repeats requests)
        u = r["messages"][1]["content"]
        if u not in seen: seen.add(u); out.append(r)
    return out

if __name__ == "__main__":
    test = load_test(); refs = [r["reference"] for r in test]
    # the scorer on perfect and empty predictions, as a sanity check
    show("sanity: perfect", score(refs, refs)); show("sanity: no calls", score(refs, [[] for _ in refs]))
```

```text
$ python3 eval_tools.py
sanity: perfect              n=  7  names 1.00  args 1.00  full 1.00
sanity: no calls             n=  7  names 0.00  args 0.00  full 0.00
```

**Step 3: train.** `get_peft_model` wraps a model by hand, and `SFTTrainer` does the same when given `peft_config`. The first block shows the wrap and the adapter files. The second is the whole experiment with `Qwen/Qwen2.5-0.5B-Instruct`: rows become prompt and completion pairs (the TRL docs say the loss is then computed on the completion only, here the tool call), with `tools` as a column. The held-out set is the 15 distinct requests of the validation and test splits.

```python
# peft_basics.py: wrap a model with LoRA by hand (what SFTTrainer does for you when you pass peft_config)
import torch
from peft import LoraConfig, get_peft_model
from transformers import AutoModelForCausalLM

base = AutoModelForCausalLM.from_pretrained("Qwen/Qwen2.5-0.5B-Instruct", dtype=torch.float32)
cfg = LoraConfig(r=8, lora_alpha=16, lora_dropout=0.05, target_modules="all-linear", task_type="CAUSAL_LM")
model = get_peft_model(base, cfg)
model.print_trainable_parameters()                     
model.save_pretrained("adapter")                       # writes adapter_config.json and adapter_model.safetensors only
print(sorted(__import__("os").listdir("adapter")))
```

```text
$ python3 peft_basics.py
trainable params: 4,399,104 || all params: 498,431,872 || trainable%: 0.8826
['README.md', 'adapter_config.json', 'adapter_model.safetensors']
```

```python
# toy_lora.py: LoRA fine-tune of a very small model on the tool-call data, with a before/after eval
import json, re, sys, time, torch
from datasets import Dataset
from peft import LoraConfig
from transformers import AutoModelForCausalLM, AutoTokenizer
from trl import SFTConfig, SFTTrainer
from eval_tools import score, show

MODEL = "Qwen/Qwen2.5-0.5B-Instruct"
STEPS = int(sys.argv[1]) if len(sys.argv) > 1 else 40
device = "cpu"      # MPS hung the GPU during training on this machine, so the run uses the CPU

def read(path): return [json.loads(l) for l in open(path)]
train = read("train.jsonl")
seen, held = set(), []
for p in ("val.jsonl", "test.jsonl"):                  # both are held out: no request text is in train
    for r in read(p):
        if r["messages"][1]["content"] not in seen:    # one row per distinct request
            seen.add(r["messages"][1]["content"]); held.append(r)

tok = AutoTokenizer.from_pretrained(MODEL)
def parse_calls(text):                                  # Qwen2.5 writes <tool_call>{json}</tool_call>
    calls = []
    for blob in re.findall(r"<tool_call>\s*(.*?)\s*</tool_call>", text, re.S):
        try:
            d = json.loads(blob); calls.append({"name": d["name"], "arguments": d.get("arguments", {})})
        except Exception: calls.append({"name": "<unparsable>", "arguments": {}})
    return calls

@torch.no_grad()
def evaluate(model, label):
    model.eval(); preds = []
    for r in held:
        prompt = tok.apply_chat_template(r["messages"][:2], tools=r["tools"], add_generation_prompt=True, tokenize=False)
        ids = tok(prompt, return_tensors="pt").to(model.device)
        out = model.generate(**ids, max_new_tokens=120, do_sample=False)
        preds.append(parse_calls(tok.decode(out[0][ids["input_ids"].shape[1]:], skip_special_tokens=False)))
    m = score([r["reference"] for r in held], preds); show(label, m); return m, preds

def prompt_completion(r):
    return {"prompt": r["messages"][:2], "completion": r["messages"][2:], "tools": r["tools"]}

model = AutoModelForCausalLM.from_pretrained(MODEL, dtype=torch.float32).to(device)
before, _ = evaluate(model, f"before ({len(held)} held-out requests)")

data = Dataset.from_list([prompt_completion(r) for r in train], on_mixed_types="use_json")
cfg = SFTConfig(output_dir="out", max_steps=STEPS, per_device_train_batch_size=4, learning_rate=2e-4,
                logging_steps=5, report_to="none", save_strategy="no", max_length=768, seed=0)
peft_cfg = LoraConfig(r=8, lora_alpha=16, lora_dropout=0.05, target_modules="all-linear", task_type="CAUSAL_LM")
t0 = time.time()
trainer = SFTTrainer(model=model, args=cfg, train_dataset=data, processing_class=tok, peft_config=peft_cfg)
trainer.model.print_trainable_parameters()
trainer.train()
print(f"training took {time.time()-t0:.0f} s on {device}")
print("loss by logged step:", [(h["step"], round(h["loss"], 3)) for h in trainer.state.log_history if "loss" in h])
after, preds = evaluate(trainer.model, f"after  ({len(held)} held-out requests)")
trainer.model.save_pretrained("adapter")
for r, p in list(zip(held, preds))[:3]:
    print(r["messages"][1]["content"][:50], "->", p, "| want", r["reference"])
```

```text
$ python3 toy_lora.py 40
before (15 held-out requests) n= 15  names 0.33  args 0.33  full 0.33
trainable params: 4,399,104 || all params: 498,431,872 || trainable%: 0.8826
training took 229 s on cpu
loss by logged step: [(5, 0.055), (10, 0.006), (15, 0.002), (20, 0.001), (25, 0.001), (30, 0.0), (35, 0.001), (40, 0.0)]
after  (15 held-out requests) n= 15  names 1.00  args 1.00  full 1.00
$ python3 prompt_only.py
prompt only (15 requests)    n= 15  names 0.33  args 0.27  full 0.27
```

**What the numbers say, and what they do not.** On 15 held-out requests the untuned model made the exact calls in 5 (0.33), and the tuned adapter in all 15 (1.00). Before training, the base model mostly chatted, asked a question or wrote prose before the call instead of calling the tool. One stronger system prompt (written once, with its text in the tip below) did not help this small model: 4 of 15 (0.27). The loss fell from 0.055 at step 5 to about 0.001 by step 20.

This is a toy and should be read as one. The task is templated and the set has 15 requests, so a loss near zero says only that the house format was easy to learn. Training took about 230 seconds on the CPU (226 and 229 in two runs with identical scores) for 40 steps of batch size 4, which is 160 examples, about 0.57 of an epoch. The first attempt used the Apple GPU (MPS) and died with a GPU hang error, so the numbers come from the CPU. A real run needs a CUDA GPU, a few thousand verified conversations from your own traffic, a held-out set cut by request, several seeds, and a check that tools you did not tune on still work. No official page read for this section gives a data size or GPU size, so none is quoted.

**Step 4: serve the adapter on vLLM (docs only).** The commands come from the vLLM LoRA and tool-calling pages read on 2026-12-23 and were not run: vLLM was not installed and this machine has no CUDA GPU. `--enable-lora` turns the feature on, `--lora-modules name=path` registers an adapter, and clients choose it with the `model` field. `--max-lora-rank` should be the largest rank among your adapters. For agents add `--enable-auto-tool-choice` and a parser: the tool-calling page lists `--tool-call-parser hermes` for Qwen2.5.

```bash
vllm serve Qwen/Qwen2.5-0.5B-Instruct \
    --enable-lora \
    --lora-modules ops-lora=./adapter \
    --max-lora-rank 8 \
    --enable-auto-tool-choice \
    --tool-call-parser hermes
curl localhost:8000/v1/models        # lists the base model and the adapter name
```

```python
# docs-checked, not run: call the adapter through the OpenAI-compatible endpoint
from openai import OpenAI
from opstools import TOOLS

client = OpenAI(base_url="http://localhost:8000/v1", api_key="unused-local-server")
reply = client.chat.completions.create(
    model="ops-lora",                      # the adapter name from --lora-modules
    messages=[{"role": "user", "content": "How many rows are in orders?"}],
    tools=TOOLS)
print(reply.choices[0].message.tool_calls)
```

The same page documents runtime loading with `VLLM_ALLOW_RUNTIME_LORA_UPDATING=True` and the `/v1/load_lora_adapter` endpoint, and warns that it is a security risk, to be used only in an isolated, fully trusted environment. See [Local runtimes beyond Ollama and vLLM](#models) for serving options.

> **Pitfall:** The tool-call text format must match in training, evaluation and serving. Here the Qwen chat template writes `<tool_call>` blocks and the vLLM `hermes` parser reads them. A mismatch gives an adapter that scores well in your script and fails behind the server.

> **Tip:** Checked against the official documentation on 2026-12-23: PEFT (`LoraConfig` reference), TRL (SFT trainer, dataset formats with the tool-calling section) and vLLM (LoRA adapters, tool calling). The code ran on an Apple M2 with 16 GB, on the CPU, with `torch` 2.16.0, `transformers` 5.27.1, `peft` 0.22.0, `trl` 1.20.0 and `datasets` 5.2.0 in a throwaway virtual environment, with the public model `Qwen/Qwen2.5-0.5B-Instruct`. The prompt-only baseline used this system prompt: "You are an ops assistant. Always answer by calling the tools, never reply in prose and never ask questions", plus a sample SQL query and two naming hints. The vLLM commands and client code were read, not run.

::: deeper
**Why the loss is a weak signal.** A loss near zero says the adapter fits the training set, not that it works on new requests. The eval on unseen requests is the only evidence, and with 15 requests one more failure moves the score by 0.07. Report the count next to the rate, and widen the set before trusting a small difference.

**Masking and chat templates.** TRL computes loss on the whole sequence for `messages` data and on the completion only for prompt and completion data. To train on assistant turns only with `messages` data, set `assistant_only_loss=True` in `SFTConfig`. The docs say this needs a chat template with `{% generation %}` markers, which TRL patches for known families such as Qwen3. That is why this section used prompt and completion pairs.

**Other knobs from the docs.** `SFTConfig` has `max_length` (default 1024), `packing`, `learning_rate` (default 2e-5; a TRL tip says adapters typically use about 1e-4, and the run used 2e-4) and `max_steps`. `SFTTrainer` accepts a `quantization_config` for QLoRA (Dettmers et al., 2023), a 4-bit variant, not run here. PEFT models offer `merge_and_unload()` to fold an adapter into the base weights.

> **Interview:** "How would you fine-tune a model for tool calling, and how would you know it worked?" Build the dataset from verified traces: chat format, `tool_calls` in the assistant turn, a `tools` column, only passing conversations. Split by request and cut the test set first, keeping failing conversations with reference calls in it. Train a LoRA adapter with `peft` and `trl` (rank 8 to start, `all-linear`), then score the untuned and tuned model with the same script: exact tool name, exact arguments, full sequence. Say what you would not trust: a low training loss, a small test set, and a score not checked on tools you did not tune. Serve with vLLM `--enable-lora` and compare with a prompt-only baseline before shipping.
:::

::: check
?? Why is the split done by request and not by conversation id?
The same request repeats in many conversations. A split by id leaks the request into the test set (87 of 87 held-out conversations in the demo), so the score measures memory and not generalisation.

?? Why are failing conversations kept in the test split but dropped from training?
Training should imitate verified behaviour. A test set must contain the hard cases and their reference calls, or the score is flattered.

?? What does the vLLM `model` field select when `--lora-modules ops-lora=./adapter` is set?
The adapter registered under that name. A request with the base model name gets the untuned model, so one server can serve both.
:::

::: resources
- Docs: [PEFT: LoRA](https://huggingface.co/docs/peft/package_reference/lora) · `LoraConfig` arguments and defaults
- Docs: [TRL: SFT Trainer](https://huggingface.co/docs/trl/sft_trainer) · `SFTTrainer`, `SFTConfig`, PEFT and tool calling
- Docs: [TRL: dataset formats](https://huggingface.co/docs/trl/dataset_formats) · the tool-calling layout with the `tools` column
- Docs: [vLLM: LoRA adapters](https://docs.vllm.ai/en/latest/features/lora/) · `--enable-lora`, `--lora-modules`, runtime loading
- Docs: [vLLM: tool calling](https://docs.vllm.ai/en/latest/features/tool_calling/) · `--enable-auto-tool-choice` and parsers
- Paper: [QLoRA: Efficient Finetuning of Quantized LLMs](https://arxiv.org/abs/2305.14314) · tuning with a 4-bit base
:::

### Distillation and small models

::: plain
A master chef cooks a hundred dishes while an apprentice watches. The kitchen keeps the recipe notes only for dishes the diners liked. The apprentice studies those notes, cooks the everyday dishes, and the master steps in for the hard ones. The notes are the training data, the filter on the reviews is the grader, and the master stepping in is a router with a fallback.
:::

**What distillation means for agents.** A large teacher model solves real requests. Its traces (tool calls, results and final answers) become the supervised data for a small student, with the LoRA recipe of the previous topic. The student is cheaper, faster and can run on your hardware, and it learns the narrow job your agent does, not what the teacher knows outside it. The TRL dataset-format page also lists a `DistillationTrainer` (prompt-only data) and an experimental `GKDTrainer` (prompt and completion data) for training a student against a teacher model inside the trainer. They were seen in that table only and not run. Trace distillation, as used here, needs only the teacher's outputs.

[[fig:tuning_distill]]

**Teacher traces, filtered by outcome.** A teacher is not always right, and a student trained on wrong traces learns the mistakes. So every teacher trace goes through a grader and only passes are kept. The grader here is the one from the first topic. In production it is an eval grader (see [Building evaluation datasets](#eval)): exact match, a query run against the database, or a judge model. The script also caps repeats per request, so common questions do not dominate, and it never sends held-out requests to the teacher.

```python
# distill_filter.py: keep teacher traces only when the grader passes; cost per kept example in unit costs
import collections, json
from opstools import make_traces, classify, group_key, split_of, to_example

TEACHER_UNITS_PER_CALL = 10.0          # symbolic: one teacher request costs 10 units, one student request 1 unit
MAX_PER_REQUEST = 12                   # cap repeats so common requests do not dominate the student's data
TEACHER_RATES = {"wrong_tool": 0.02, "bad_args": 0.03, "missing": 0.01, "extra": 0.01}   # assumed, replace with a measurement

pool = make_traces(n=1000, seed=11, rates=TEACHER_RATES)             # stand-in for traces collected from a teacher model
sent = [t for t in pool if split_of(group_key(t)) == "train"]        # held-out requests are never sent to the teacher
kept, dropped, per_request = [], collections.Counter(), collections.Counter()
for t in sent:
    if t["outcome"] != "pass":
        dropped["grader failed: " + classify(t["reference"], t["called"])] += 1; continue
    if per_request[group_key(t)] >= MAX_PER_REQUEST:
        dropped["repeat over the cap"] += 1; continue
    per_request[group_key(t)] += 1; kept.append(t)
with open("distill.jsonl", "w") as f:
    for t in kept: f.write(json.dumps(to_example(t)) + "\n")
print(f"traces in the pool {len(pool)}, held out and never sent {len(pool) - len(sent)}, sent to the teacher {len(sent)}")
print(f"kept {len(kept)} ({100*len(kept)/len(sent):.1f}% of the traces sent), {len(per_request)} distinct requests")
for k, v in dropped.most_common(): print(f"  dropped {v:4d}  {k}")
cost = len(sent) * TEACHER_UNITS_PER_CALL
print(f"teacher cost {cost:.0f} units, {cost/len(kept):.1f} units per kept example")
```

```text
$ python3 distill_filter.py
traces in the pool 1000, held out and never sent 358, sent to the teacher 642
kept 336 (52.3% of the traces sent), 28 distinct requests
  dropped  253  repeat over the cap
  dropped   20  grader failed: bad_arguments
  dropped   17  grader failed: wrong_tool
  dropped    9  grader failed: missing_call
  dropped    7  grader failed: extra_call
teacher cost 6420 units, 19.1 units per kept example
```

Of 642 traces sent, 53 failed the grader and 253 were repeats over the cap, so 336 were kept across 28 distinct requests. The cost is in symbolic units (10 per teacher request, 1 per student request): replace the constants with numbers you measure. The teacher error rates are assumptions, so the counts show how the filter works, not how often any real model fails. The cost per kept example, 19.1 units, is higher than 10 because failures and repeats were paid for and thrown away.

> **Pitfall:** Check the teacher provider's terms of use before training on its outputs. No provider's terms were read for this section, so none is summarised here. Open-weight teachers have licences with their own conditions.

**Small models and routers.** Often a small model should not replace the large one but take the easy traffic. A router sends each request to a model, and a cheap check on the result decides whether to escalate. The code compares four plans in symbolic units: all large, all small, a rule that sends multi-step requests to the large model, and a cascade that tries the small model first and escalates when the check catches a failure. The traffic mix (80 percent single-call requests) comes from the traces. The success rates and the cost ratio are assumptions at the top of the file, to be replaced by numbers from your own eval set.

[[fig:tuning_router]]

```python
# router.py: expected cost and success of four routing plans, in symbolic units (inputs are assumptions)
import json

UNITS = {"small": 1.0, "large": 10.0}            # cost of one request, in units (symbolic: replace with your own price ratio)
# success rate per task shape for each model: ASSUMED here, replace with numbers from your own eval set
SUCCESS = {"small": {"single": 0.90, "multi": 0.55}, "large": {"single": 0.98, "multi": 0.95}}
VALID_CHECK = 0.80   # share of the small model's failures that a cheap check (schema, grader) catches before the user sees them

rows = [json.loads(l) for l in open("traces.jsonl")]
mix = {"single": sum(len(r["reference"]) == 1 for r in rows) / len(rows)}
mix["multi"] = 1 - mix["single"]
print("traffic mix from the traces:", {k: round(v, 2) for k, v in mix.items()})

def plan(route):
    """route(shape) -> (cost, success) for one task shape. Returns the traffic-weighted (cost, success)."""
    cost = ok = 0.0
    for shape, share in mix.items():
        c, s = route(shape); cost += share * c; ok += share * s
    return cost, ok

def all_large(shape): return UNITS["large"], SUCCESS["large"][shape]
def all_small(shape): return UNITS["small"], SUCCESS["small"][shape]
def by_shape(shape):                               # rule router: multi-step requests go to the large model
    return all_small(shape) if shape == "single" else all_large(shape)
def cascade(shape):                                # small first, escalate when the check catches a failure
    s = SUCCESS["small"][shape]; caught = (1 - s) * VALID_CHECK
    return UNITS["small"] + caught * UNITS["large"], s + caught * SUCCESS["large"][shape]

print(f"{'plan':24} {'cost/request':>12} {'success':>8} {'cost vs all-large':>18}")
base = plan(all_large)[0]
for name, fn in [("all large", all_large), ("all small", all_small), ("route by shape", by_shape), ("small, escalate on fail", cascade)]:
    c, s = plan(fn); print(f"{name:24} {c:12.2f} {s:8.3f} {100*c/base:17.0f}%")
```

```text
$ python3 router.py
traffic mix from the traces: {'single': 0.8, 'multi': 0.2}
plan                     cost/request  success  cost vs all-large
all large                       10.00    0.974               100%
all small                        1.00    0.831                10%
route by shape                   2.79    0.910                28%
small, escalate on fail          2.36    0.961                24%
```

The cascade keeps most of the quality of the large model (0.961 against 0.974) at 24 percent of its cost, and the rule router is close behind at 28 percent. All small is the cheapest at 10 percent and loses 14 points of success. These numbers follow from the assumptions and prove nothing about any model, but the shape is general: cost is set by the share of traffic that stays on the small model, and quality by how well the check catches failures. A check that misses failures hands the small model's errors to the user.

**With Claude, no tuning is needed for this step.** The Claude pricing page (read 2026-12-23) lists base prices per million tokens of $0.10 input and $0.50 output for Claude Haiku 5.5 (prompts up to 100,000 tokens), $2 and $10 for Claude Sonnet 5.6, and $4 and $20 for Claude Opus 5.6. The same page advises trying a lower effort level or a lower-cost model and comparing the cost per completed task. The script turns those prices into a cost per request for an assumed request of 2,000 input and 150 output tokens.

```python
# price_example.py: cost of one request on three Claude models, from the prices on the Claude pricing page
PRICES = {   # US dollars per million tokens (MTok), base price, read on 2026-12-23. Haiku 5.5: prompts up to 100,000 tokens
    "claude-haiku-5-5": (0.10, 0.50), "claude-sonnet-5-6": (2.0, 10.0), "claude-opus-5-6": (4.0, 20.0)}
IN_TOKENS, OUT_TOKENS = 2000, 150          # an assumed request size: replace with the numbers from your traces
base = None
for model, (p_in, p_out) in PRICES.items():
    usd = (IN_TOKENS * p_in + OUT_TOKENS * p_out) / 1_000_000
    base = base or usd
    print(f"{model:20} ${usd:.6f} per request  {usd/base:5.1f}x  ${usd*1_000_000:,.0f} per million requests")
```

```text
$ python3 price_example.py
claude-haiku-5-5     $0.000275 per request    1.0x  $275 per million requests
claude-sonnet-5-6    $0.005500 per request   20.0x  $5,500 per million requests
claude-opus-5-6      $0.011000 per request   40.0x  $11,000 per million requests
```

The ratio is 20 to 1 between Haiku 5.5 and Sonnet 5.6 for this request shape, wider than the 10 to 1 in the symbolic router. Whether Haiku is accurate enough for a step is an eval question, not a price question. Model ids are in [The Claude platform for agent builders](#claudeplatform) and cost controls in [Cost and latency optimisation](#production). With open-weight models the same router works with a tuned small model behind vLLM; measure self-hosted GPU cost yourself, since no such price was read here.

> **Tip:** Checked against the official documentation on 2026-12-23: the Claude pricing page and models overview (prices, model ids, the advice to compare cost per completed task) and the TRL dataset-formats page (trainer table). The scripts ran with Python 3.14.7 and no model call. The traces, teacher error rates, router success rates and unit costs are assumptions made up for the demo. The dollar figures are computed from the prices listed on that date.

::: deeper
**Where distilled students fail.** The student only saw situations the teacher created. In a multi-step task, one early student error leads to a state the teacher never produced, with no example of recovery. Keep traces where the agent recovered from a bad tool result (the outcome passed), and test whole tasks, not single calls: add an end-to-end success measure from [Trajectory and tool-call evaluation](#eval).

**The grader sets the ceiling.** If the grader passes a wrong call, it becomes a training target. Audit a sample of kept traces by hand, check that the grader fails some deliberately wrong calls, and record its version with the dataset. A judge model is cheaper than humans and has its own biases, covered in the eval section.

**Routers.** A router can be a rule (task shape, tool name, length), a small classifier trained on which model succeeded, or the small model reporting low confidence. FrugalGPT (Chen et al., 2023) studies cascades of models of rising cost and RouteLLM (Ong et al., 2024) trains routers on preference data. Their numbers belong to their models, so measure your own. Cascades add latency on escalated requests, because the user waits for both models.

**Hinton's idea.** The original distillation paper (Hinton et al., 2015) trains a small model on the soft output probabilities of a large one. Trace distillation, as here, is the simpler cousin that uses only the teacher's text, which is what an API-only teacher allows.

> **Interview:** "How would you cut the cost of an agent by a factor of five?" Measure first: which steps consume the tokens, and which are easy. Then, in order of effort: prompt caching and shorter prompts, a cheaper model for easy steps behind a router with a cheap check and an escalation path, and last a distilled small model when volume justifies owning it. For distillation, collect teacher traces on training-split requests only, keep those that pass a grader, cap repeats, train a LoRA adapter, and judge the student on held-out requests and whole tasks against the teacher. Report cost per completed task, and name the risk: a grader that lets bad traces through.
:::

::: check
?? Why are teacher traces filtered by outcome before training?
A student imitates its data, so wrong traces teach wrong calls. Keeping only traces whose calls pass the grader makes the grader's quality the ceiling of the student's.

?? In the router demo, why does the cascade cost more than "all small"?
Whenever the check catches a failure, the request is sent again to the large model, so the cost is one small call for every request plus a large call for each escalation.

?? What are two ways a distilled student can fail with a high single-call score?
It may not recover from states the teacher never produced in a multi-step task, and it may be weak on rare requests if common ones dominate. Test whole tasks and cap repeats.
:::

::: resources
- Docs: [Claude pricing](https://platform.claude.com/docs/en/about-claude/pricing) · base prices per model and the advice to compare cost per completed task
- Docs: [Claude models overview](https://platform.claude.com/docs/en/about-claude/models/overview) · model ids and the Haiku, Sonnet and Opus line-up
- Docs: [TRL: dataset formats](https://huggingface.co/docs/trl/dataset_formats) · which trainer expects which dataset type, including distillation
- Paper: [Distilling the Knowledge in a Neural Network](https://arxiv.org/abs/1503.02531) · the original distillation paper
- Paper: [FrugalGPT](https://arxiv.org/abs/2305.05176) · cascades of models to cut cost
- Paper: [RouteLLM: Learning to Route LLMs with Preference Data](https://arxiv.org/abs/2406.18665) · trained routers
:::

## Improving prompts and programs

Group 1 changed the weights. This group first changes the program around the model, which is cheaper, and then looks at the one method that does change weights without labelled answers. The first topic lets software search for better instructions and worked examples, using the same held-out set the course already built. The second covers reinforcement learning from outcomes, where the only teacher is a checker that says whether a result was right. Both reuse the ops assistant, `opstools.py` and the grader from group 1, so a gain here can be compared with a gain there.

### Automatic prompt optimisation with DSPy

::: plain
Writing SQL by hand for every query plan would be tedious. A database lets you say what you want and has an optimiser choose the plan, guided by a cost function and statistics. DSPy does something similar for prompts. You describe the task as code (inputs, outputs), you supply a score and some examples, and an optimiser searches for the instructions and worked examples that score best. The prompt becomes a compiled artefact, like a query plan, and no longer a string someone edited at midnight.
:::

**The pieces.** DSPy is a Python library from Stanford NLP. The names below were copied from its documentation and API reference (read 2026-12-23, `dspy` 3.5.1 installed and imported).

| Piece | Name | What it is |
| --- | --- | --- |
| Task description | `dspy.Signature` | A class (or a string such as `"request -> calls"`) with `InputField` and `OutputField` attributes. Its docstring becomes the starting instruction |
| Modules | `dspy.Predict`, `dspy.ChainOfThought`, `dspy.ReAct` | `Predict` is one model call. `ChainOfThought` adds a reasoning field. `ReAct(signature, tools, max_iters=20)` runs a tool loop |
| Model | `dspy.LM("provider/model")`, `dspy.configure(lm=...)` | One object for every provider. `dspy.context` changes it for one block |
| Metric | a function `metric(example, pred, trace=None)` | Returns a number or a boolean. GEPA wants a `dspy.Prediction(score=..., feedback=...)` |
| Evaluation | `dspy.Evaluate(devset=..., metric=..., num_threads=...)` | Calling it on a program returns a result with a `score` (a percentage) |
| Optimiser | `dspy.BootstrapFewShot`, `dspy.MIPROv2`, `dspy.GEPA` and others | `optimiser.compile(program, trainset=...)` returns a new program and leaves the original unchanged |

The docs' optimiser guide groups the optimisers by what they change. Instructions: `COPRO`, `GEPA`, `SIMBA` and `MIPROv2`, which also changes demos. Demos: `LabeledFewShot`, `BootstrapFewShot`, `BootstrapFewShotWithRandomSearch` (alias `BootstrapRS`) and `KNNFewShot`. Weights: `BootstrapFinetune`. `BetterTogether` chains them. The same page says the prompt-only optimisers work with any model because the weights are untouched, that demo tuning tends to overfit while instruction tuning tends to generalise, and that compiling can be costly: GEPA and MIPROv2 "can spend hundreds of dollars" in model calls on one run, so the compiled program should be saved and reused.

[[fig:tuning_dspy_knobs]]

**The program for the ops assistant.** The task is the one from group 1: turn a request into a JSON list of tool calls. The signature below is the whole prompt. The metric is the group 1 grader, `grade`, so a "pass" means the same thing as in the error analysis. The model is a scripted stand-in, because an optimiser calls the model hundreds of times and the point here is to watch the loop run, not to spend money. `dspy.utils.DummyLM` is the documented test model. Its follow-examples mode returns a demonstration's output when one matches. This subclass overrides that hook so the scripted answer depends on which worked examples are in the prompt, like the three habits of the prompt-only model in group 1 (wrong column in SQL, wrong argument key, dropped second call). Each habit goes away only when the prompt shows an example of the tool.

```python
# fake_lm.py: a scripted "weak model" built on dspy.utils.DummyLM. No network, no key.
import json, re
import dspy
from dspy.utils import DummyLM

def _demo_calls(messages):
    """JSON lists of calls found in the assistant demo turns of the prompt."""
    out = []
    for m in messages[:-1]:
        if m["role"] == "assistant":
            hit = re.search(r"<calls>\s*(\[.*\])\s*</calls>", m["content"], re.S)
            if hit:
                try: out.append(json.loads(hit.group(1)))
                except ValueError: pass
    return out

class WeakToolLM(DummyLM):
    """Answers like the prompt-only model of group 1: three habits fixed only by seeing an example in the prompt."""
    def __init__(self):
        super().__init__({}, follow_examples=True)
        self.calls_seen = 0
    def _use_example(self, messages):                      # DummyLM hook: decides the answer from the whole prompt
        self.calls_seen += 1
        text = re.findall(r"<request>\n(.*?)\n</request>", messages[-1]["content"])[0]
        ref = REFERENCE[text]                               # the scripted model "knows" the task, not the format
        seen_tools = {c["name"] for d in _demo_calls(messages) for c in d}
        seen_multi = any(len(d) > 1 for d in _demo_calls(messages))
        out = json.loads(json.dumps(ref))
        for c in out:
            if c["name"] == "run_sql" and "run_sql" not in seen_tools:
                c["arguments"]["query"] = c["arguments"]["query"].replace("count(*)", "count(id)")   # habit 1: wrong column
            if c["name"] == "get_row_count" and "get_row_count" not in seen_tools:
                c["arguments"] = {"tbl": c["arguments"]["table"]}                                    # habit 2: wrong key
        if len(out) > 1 and not seen_multi:
            out = out[:1]                                                                            # habit 3: second call dropped
        return self._format_answer_fields({"calls": json.dumps(out)})

REFERENCE = {}
```

```python
# optimise_tools.py: optimise the tool-calling program on the group 1 eval set, before and after, held-out split
import json, dspy
from opstools import tasks, group_key, split_of, grade
import fake_lm
from fake_lm import WeakToolLM

class ToolCalls(dspy.Signature):
    """Choose the tool calls that answer the ops request. Reply with a JSON list of {"name", "arguments"}."""
    request: str = dspy.InputField()
    calls: str = dspy.OutputField(desc="JSON list of tool calls")

splits = {"train": [], "val": [], "test": []}
for text, ref in tasks():
    fake_lm.REFERENCE[text] = ref
    ex = dspy.Example(request=text, calls=json.dumps(ref), reference=ref).with_inputs("request")
    splits[split_of(group_key({"user": text}))].append(ex)
print({k: len(v) for k, v in splits.items()})

def metric(example, pred, trace=None):
    try: called = json.loads(pred.calls)
    except ValueError: return 0.0
    return float(grade(example.reference, called))

lm = WeakToolLM(); dspy.configure(lm=lm)
def score(prog, data):
    return dspy.Evaluate(devset=data, metric=metric, num_threads=1, display_progress=False)(prog).score

base = dspy.Predict(ToolCalls)
print(f"baseline    train {score(base, splits['train']):5.1f}  val {score(base, splits['val']):5.1f}  test {score(base, splits['test']):5.1f}")

opt = dspy.BootstrapFewShot(metric=metric, max_bootstrapped_demos=4, max_labeled_demos=8)
tuned = opt.compile(base, trainset=splits["train"])
print("demos kept:", len(tuned.demos), [d["request"][:28] for d in tuned.demos][:3])
print(f"BootstrapFS train {score(tuned, splits['train']):5.1f}  val {score(tuned, splits['val']):5.1f}  test {score(tuned, splits['test']):5.1f}")

rs = dspy.BootstrapFewShotWithRandomSearch(metric=metric, max_bootstrapped_demos=4, max_labeled_demos=8, num_candidate_programs=6, num_threads=1)
tuned2 = rs.compile(base, trainset=splits["train"], valset=splits["val"])
print(f"BootstrapRS train {score(tuned2, splits['train']):5.1f}  val {score(tuned2, splits['val']):5.1f}  test {score(tuned2, splits['test']):5.1f}")
tuned.save("tool_program.json"); print("saved tool_program.json; scripted model calls:", lm.calls_seen)
```

[[fig:tuning_dspy_loop]]

```text
$ python3 optimise_tools.py
{'train': 28, 'val': 8, 'test': 7}
baseline    train  25.0  val  62.5  test   0.0
demos kept: 8 ['How many rows are in orders?', 'Row count for orders, please', 'Count the rows of the orders']
BootstrapFS train  85.7  val  87.5  test  85.7
BootstrapRS train 100.0  val 100.0  test 100.0
saved tool_program.json; scripted model calls: 225
```

The split is `split_of(group_key(...))` from group 1, so no request text sits in two splits. It gives 28 train, 8 validation and 7 test requests, which covers the 43 distinct request texts the group 1 generator can produce. The baseline fails every test request. `BootstrapFewShot` attaches eight demos and passes six of seven. The random search tries several candidate programs, picks one by the validation score and reaches 7 of 7. Two cautions. Seven test requests is tiny: one request moves the score by 14 points. And the model is scripted so that demos matter by design, so the run proves the loop and the held-out comparison work and says nothing about what a real model gains. Run the same script against a real model and read the test column.

**The same program with Claude.** Only the model line changes. This block was constructed, not called, because it needs a key and a paid call. The model string has the form `provider/model` (the docs show `anthropic/<model id>` with an `api_key` argument). The id is the one in [The Claude platform for agent builders](#claudeplatform).

```python
# docs-checked, not called: the same program on Claude (needs ANTHROPIC_API_KEY, which costs money)
import os, dspy
lm = dspy.LM("anthropic/claude-sonnet-5-6", api_key=os.environ["ANTHROPIC_API_KEY"], temperature=0.0)
dspy.configure(lm=lm)
# a stronger model proposes instructions, the cheap model runs the task (MIPROv2: prompt_model, task_model)
teacher = dspy.LM("anthropic/claude-opus-5-6", api_key=os.environ["ANTHROPIC_API_KEY"])
opt = dspy.MIPROv2(metric=metric, prompt_model=teacher, task_model=lm, auto="light")
tuned = opt.compile(dspy.Predict(ToolCalls), trainset=splits["train"], valset=splits["val"])
print(dspy.Evaluate(devset=splits["test"], metric=metric)(tuned).score)   # read once, at the end
```

**The free-model path.** The docs show `dspy.LM('gemini/<model>', api_key=...)` and `dspy.LM('ollama_chat/<model>')`. Both were constructed with the models of [Building agents with real models](#realmodels), `gemini/gemini-3.6-flash` and `ollama_chat/qwen3:8b`, and not called. Keep the budget small on a free tier: `BootstrapFewShot` makes about one call per training example, and `MIPROv2` far more.

**When it beats hand editing.** An optimiser helps when you trust the metric, have dozens of examples to hold some back, and the failures come from missing examples or vague wording. It does not help when the metric is weak (the optimiser finds the loopholes), when the failure is missing knowledge ([retrieval is the fix](#memory)), or when the model cannot do the task. Start with a baseline, then `BootstrapFewShot`, and read the test score once. For how DSPy relates to the tools in [Frameworks](#frameworks) and [Agent builder tools](#agentbuilders): it compiles the prompts inside a program and does not replace their orchestration, tracing or deployment.

> **Tip:** Checked against the official documentation on 2026-12-23: the DSPy optimiser selection guide, the GEPA overview, the language models page and the API reference for `dspy.Evaluate`, with `dspy` 3.5.1 imported (every class named above exists in that version). The program, the metric and the three optimiser runs executed with Python 3.14.7 against the scripted `DummyLM` subclass, and no model was called. `MIPROv2` and `GEPA` were not run, only read about, and the Claude block above was not called. The scripted model makes demos matter by design, so the percentages show the method and not the gain to expect.

::: deeper
**Which optimiser.** The docs' selection table says: unsure, start with `BootstrapFewShot`; instructions weak, `COPRO` or `GEPA`; both weak and a budget, `MIPROv2` or `GEPA`; prompt-only has plateaued and the model is tunable, `BootstrapFinetune`. `MIPROv2` takes `auto` of `"light"`, `"medium"` or `"heavy"` to set the budget. `GEPA` (Agrawal et al., 2025) reads written feedback: its metric returns `dspy.Prediction(score=..., feedback=...)` and a `reflection_lm` proposes new instructions from the failures. For the ops assistant the feedback is cheap to write, for example "called `get_row_count` with `tbl`, the key is `table`", which is what the error analysis in the first topic already produces.

**Overfitting the metric.** Selecting by validation score, as the random search did, uses up the validation set a little, so read the test set once, at the end, and choose nothing with it. A training score that rises while the validation score does not means memorisation.

**Reproducibility.** Model calls are cached by default (`cache=False` turns that off). Save the compiled program (`program.save(path)`) with the DSPy version, model id and metric version. A compiled program is tied to the model it was compiled on, so a model change is a reason to compile again.

**Where it fits.** The compiled program is a prompt, so [Evaluation and observability](#eval) and [Production engineering, security and cost](#production) apply to it. It works with models you cannot tune, including Claude, and the lever from group 1 can still be pulled afterwards.

> **Interview:** "Our prompt keeps getting edited by five people and nobody knows if it is better. What would you do?" Freeze a labelled eval set and cut a held-out test split by request. Write the metric so it matches what the business counts as correct (the exact grader, not a vibe). Score the current prompt as the baseline. Then run an optimiser such as `BootstrapFewShot` or `MIPROv2` against the train and validation split, save the compiled program and score it once on the test split. Report the baseline against the compiled score with the number of test cases, say what the metric cannot see, and put the saved program and the score in version control so the next edit has a number to beat.
:::

::: check
?? Why is the test split read only once, at the end?
The optimiser and the person choosing between candidates both use the training and validation scores. A test score that is also used for choosing stops being an independent estimate. Reading it once keeps it honest.

?? What does `compile()` return, and what happens to the program you passed in?
It returns a new compiled program carrying the optimised instructions and demos. The original program is not changed, so several optimisers can be compared from the same starting point.

?? A GEPA run is cheap in dollars but the metric returns only 0 or 1. What is lost?
GEPA learns from written feedback. A bare score gives it little more than the other optimisers get, so the feedback text (which call was wrong and why) is where its advantage comes from.
:::

::: resources
- Docs: [DSPy](https://dspy.ai/) · programming guide, optimisers and API reference
- Docs: [DSPy: choosing an optimizer](https://github.com/stanfordnlp/dspy/blob/main/docs/docs/diving-deeper/choosing-an-optimizer.md) · what each optimiser changes and its signature
- Docs: [DSPy: GEPA overview](https://dspy.ai/api/optimizers/GEPA/overview/) · the feedback metric and the reflection model
- Paper: [GEPA: Reflective Prompt Evolution Can Outperform Reinforcement Learning](https://arxiv.org/abs/2507.19457) · the method behind `dspy.GEPA`
- Paper: [DSPy: Compiling Declarative Language Model Calls into Self-Improving Pipelines](https://arxiv.org/abs/2310.03714) · the original paper
:::

### Reinforcement learning from outcomes

::: plain
A trainee is not told how to do the job. They try it, a supervisor says "passed" or "failed", and over many tries they keep what worked. That is reinforcement learning. The method needs no written model answers, only a checker that can tell a good result from a bad one. For an agent the checker is often easy to build: did the SQL return the right rows, did the call match the schema, did the tests pass. The danger is also in the checker. A trainee will find any gap in the rules, and so will a model.
:::

**Verifiable rewards.** A program computes the reward, with no human or judge model in the loop. The group 1 grader is one. Others are an exact answer match, a unit-test run, a compared query result and a schema check. They are cheap and repeatable, and suit tasks with a checkable end state. Style or helpfulness needs a judge, which brings its own bias (see [Evaluation and observability](#eval)).

**Trajectory data.** Supervised data (group 1) is a prompt and a good answer. Reinforcement data is a prompt, several attempts the model makes itself, and a reward for each. For an agent the attempt is a whole trajectory: the calls, the tool results and the final answer. Production traces from [Production engineering, security and cost](#production) can supply the prompts, and a verifier turns a trace into a reward.

**GRPO, in one paragraph.** Group Relative Policy Optimisation samples a group of answers for each prompt, scores them, and compares each answer with the others in its own group: the advantage is the reward minus the group mean, divided by the group's standard deviation. Answers better than their siblings are made more likely and worse ones less likely. No separate value network is needed, which saves memory. The next script shows the idea at the smallest scale. The "policy" is five habits of the scripted ops assistant, a softmax over five logits, and the reward is the group 1 grader. It uses `opstools.py` and the same request split.

```python
# rl_toy.py: verifiable reward + group-relative policy gradient (the GRPO idea) on a scripted policy
import math, random
from opstools import tasks, group_key, split_of, grade, call, TOOLS

BEHAVIOURS = ["right", "wrong_key", "wrong_tool", "drop_call", "no_call"]
NAMES = [t["function"]["name"] for t in TOOLS]

def act(behaviour, ref):                        # what the scripted model emits when it "chooses" a habit
    out = [call(c["name"], **c["arguments"]) for c in ref]
    if behaviour == "wrong_key" and out[0]["arguments"]:
        k, v = next(iter(out[0]["arguments"].items())); out[0]["arguments"] = {k + "_name": v}
    elif behaviour == "wrong_tool":
        out[0] = call(next(n for n in NAMES if n != out[0]["name"]), **out[0]["arguments"])
    elif behaviour == "drop_call" and len(out) > 1:
        out = out[:1]
    elif behaviour == "no_call":                # never call a tool: nothing can fail
        out = []
    return out

def strict_reward(ref, out):                    # verifiable: the group 1 grader
    return 1.0 if grade(ref, out) else 0.0
REQUIRED = {t["function"]["name"]: t["function"]["parameters"]["required"] for t in TOOLS}
def proxy_reward(ref, out):                     # a lazy proxy: no schema errors, minus 0.1 per call as a latency penalty
    errors = sum(any(k not in c["arguments"] for k in REQUIRED[c["name"]]) for c in out)
    return (1.0 if errors == 0 else 0.0) - 0.1 * len(out)

def softmax(z):
    m = max(z); e = [math.exp(x - m) for x in z]; s = sum(e); return [x / s for x in e]
def kl(p, q): return sum(a * math.log(a / b) for a, b in zip(p, q) if a > 0)

data = {"train": [], "test": []}
for text, ref in tasks():
    s = split_of(group_key({"user": text})); data["test" if s == "test" else "train"].append(ref)

def evaluate(logits, refs, reward):             # expected reward, no sampling noise
    p = softmax(logits)
    return sum(p[i] * reward(r, act(b, r)) for r in refs for i, b in enumerate(BEHAVIOURS)) / len(refs)

def train(reward, steps=60, G=8, lr=0.5, beta=0.0, seed=0):
    rng = random.Random(seed); init = [1.0, 0.2, 0.2, 0.3, -0.5]; ref_p = softmax(init); z = init[:]
    for _ in range(steps):
        ref = rng.choice(data["train"]); p = softmax(z)
        picks = [rng.choices(range(5), p)[0] for _ in range(G)]
        rs = [reward(ref, act(BEHAVIOURS[i], ref)) for i in picks]
        mu = sum(rs) / G; sd = (sum((r - mu) ** 2 for r in rs) / G) ** 0.5
        adv = [(r - mu) / (sd + 1e-4) for r in rs]            # group-relative advantage, no value model
        g = [0.0] * 5
        for i, a in zip(picks, adv):
            for j in range(5): g[j] += a * ((1.0 if j == i else 0.0) - p[j]) / G
        for j in range(5): g[j] -= beta * (z[j] - init[j])    # crude pull towards the start (stand-in for a KL term)
        z = [zj + lr * gj for zj, gj in zip(z, g)]
    return z, ref_p

for name, reward, beta in [("strict reward", strict_reward, 0.0), ("strict, beta=0.5", strict_reward, 0.5), ("proxy reward", proxy_reward, 0.0)]:
    z0 = [1.0, 0.2, 0.2, 0.3, -0.5]
    z, ref_p = train(reward, beta=beta)
    p = softmax(z)
    print(f"{name:17} strict test {evaluate(z0, data['test'], strict_reward):.2f} -> {evaluate(z, data['test'], strict_reward):.2f}"
          f"   reward on train {evaluate(z0, data['train'], reward):.2f} -> {evaluate(z, data['train'], reward):.2f}"
          f"   KL {kl(p, ref_p):.2f}   top habit {BEHAVIOURS[p.index(max(p))]} {max(p):.2f}")
```

```text
$ python3 rl_toy.py
strict reward     strict test 0.49 -> 0.99   reward on train 0.55 -> 0.99   KL 0.86   top habit right 0.98
strict, beta=0.5  strict test 0.49 -> 0.63   reward on train 0.55 -> 0.68   KL 0.05   top habit right 0.54
proxy reward      strict test 0.49 -> 0.01   reward on train 0.57 -> 0.99   KL 2.35   top habit no_call 0.98
```

[[fig:tuning_rl_loop]]

**Reading the run.** With the strict grader the policy moves from `right` at 0.38 towards 0.98 and the strict score on held-out requests goes from 0.49 to 0.99. The second row adds a crude pull back towards the starting logits (`beta=0.5`, a stand-in for a KL term, not the real one). It limits the drift (KL 0.05 against 0.86) and the gain (0.63). In real systems the KL term does the same job: it keeps the policy near the starting model.

**Reward hacking, running.** The third row trains on a lazy proxy reward: "no schema errors, minus 0.1 per call as a latency penalty". It sounds reasonable. The policy found the exploit anyway. Making no calls cannot produce a schema error and costs nothing, so the proxy reward climbs to 0.99 while the strict score on held-out requests falls to 0.01 and the policy puts 0.98 of its probability on `no_call`.

[[fig:tuning_rl_hack]]

**TRL's `GRPOTrainer`.** Hugging Face TRL (version 1.20.0 on PyPI on the date of reading) provides `trl.GRPOTrainer`. From its documentation (read 2026-12-23): the constructor takes `model` (an id, a path or a loaded causal model), `reward_funcs` (a callable, a model or a list, summed or weighted by `reward_weights`), `args` (a `GRPOConfig`) and `train_dataset` (which must have a `"prompt"` column). It also accepts `tools` (typed Python functions with docstrings) and `environment_factory`, an experimental way to let the model act in a small environment, which requires `transformers>=5.2.0`. Defaults named in the docs for `GRPOConfig`: `num_generations=8` (the group size), `beta=0.0` (the KL term is off, and the docs say recent work found it not essential), `max_completion_length=512`, `learning_rate=1e-6`, `loss_type="dapo"` and `use_vllm=False` (vLLM generation is optional and needs `trl[vllm]`). A reward function receives `prompts`, `completions` and every extra dataset column as keyword arguments and returns one float per completion. The function below is the group 1 grader in that shape. It ran on three scripted completions, and the trainer itself was not run.

```python
import json
from opstools import grade, tasks
def reward_tool_calls(completions, reference, **kwargs):
    """TRL-style reward: one float per completion, 1.0 only when the group 1 grader passes."""
    out = []
    for text, ref in zip(completions, reference):
        try: called = json.loads(text)
        except ValueError: out.append(0.0); continue
        out.append(1.0 if grade(ref, called) else 0.0)
    return out
ref = [dict(name="get_row_count", arguments={"table": "orders"})]
good = json.dumps(ref); bad = json.dumps([dict(name="get_row_count", arguments={"tbl": "orders"})])
print(reward_tool_calls([good, bad, "not json"], [ref, ref, ref]))
```

```text
[1.0, 0.0, 0.0]
```

```python
# docs-checked, not run: the trainer around that reward (needs a GPU for any real model)
from trl import GRPOConfig, GRPOTrainer
args = GRPOConfig(output_dir="grpo-tools", num_generations=8, max_completion_length=256, learning_rate=1e-6)
trainer = GRPOTrainer(model="Qwen/Qwen2.5-0.5B-Instruct", reward_funcs=[reward_tool_calls], args=args,
                      train_dataset=train_ds)   # needs "prompt" and "reference" columns
trainer.train()
```

**What a small team can do.** With your own GPUs: TRL on a small open model. GRPO samples several completions per prompt, so generation is the bottleneck and vLLM generation is worth enabling. Hosted: OpenAI's fine-tuning API has a reinforcement method (`method.type: "reinforcement"`) with graders such as `StringCheckGrader`, `PythonGrader` and `ScoreModelGrader` (read 2026-12-23), but the same page states a self-serve fine-tuning shutdown date of December 15, 2026, already past on the day of reading, so check what is offered before planning around it. The Claude API has no fine-tuning (see [When to fine-tune an agent model](#tuning)), so with Claude the lever is a better verifier in your own loop: retry on a failed check, or take the best of several samples. RL is the last rung: it needs a trustworthy verifier, a base model that already succeeds some of the time (a group of all failures gives no signal) and an eval set kept out of the training prompts.

> **Tip:** Checked against the official documentation on 2026-12-23: the TRL GRPO trainer page (constructor, `GRPOConfig` defaults, reward function signature, `tools` and `environment_factory`, the first 100,000 characters of the page), the OpenAI reinforcement fine-tuning page (method name and grader types), and the DSPy pages named in the previous topic. `rl_toy.py` and the reward function ran with Python 3.14.7 and no model. The policy is a five-number stand-in, so the figures show the mechanism and the failure mode, and not how a real language model behaves. `GRPOTrainer` was not run.

::: deeper
**Risks.** (1) *Reward hacking:* the proxy above. Defences are a reward that equals the real goal, a second independent check, reading sampled trajectories, and a held-out score from a different grader. (2) *KL drift:* the policy moves far from the starting model and loses general skills. Track the KL, keep the learning rate small and keep a regression set of ordinary tasks. TRL's `beta` defaults to 0.0, so the penalty is a choice. (3) *Eval contamination:* if held-out requests or paraphrases are in the training prompts, the eval measures memory. Split by request as in group 1. (4) *No signal:* if every sample in a group gets the same reward, the advantage is zero.

**Reward design.** Prefer binary rewards from checks that execute. Add shaping terms (a length or latency cost) only after the main reward works, and test each for a way to win by doing nothing, as the proxy run showed.

> **Interview:** "Would you use reinforcement learning for our agent?" Only with a verifier I trust, because the model optimises whatever the verifier measures. First I would try the cheap levers: prompt, retrieval, an optimiser, a retry on a failed check. If they plateau, I would write the verifier as code and train a small open model with a method like GRPO on training prompts only. I would track the strict score on held-out requests, the KL from the starting model and sampled trajectories, and stop if the proxy reward rises while the strict score falls.
:::

::: check
?? Why does GRPO compare answers inside a group?
The group mean acts as the baseline. An answer is good if it beats its siblings for the same prompt, so no separate value model is needed and the comparison is fair across easy and hard prompts.

?? In the toy run, what showed that the proxy reward was being hacked?
The proxy reward on the training tasks rose to 0.99 while the strict grader score on held-out requests fell to 0.01, and the policy put almost all its probability on making no calls.

?? Name two reasons a team might skip RL even with a verifier.
No GPUs or hosted service it can use, and a base model that rarely succeeds, which leaves most groups without signal. A prompt optimiser or a retry-on-failure loop may already close the gap.
:::

::: resources
- Docs: [TRL: GRPO Trainer](https://huggingface.co/docs/trl/grpo_trainer) · the constructor, `GRPOConfig`, reward functions, tools and environments
- Docs: [OpenAI: reinforcement fine-tuning](https://developers.openai.com/api/docs/guides/reinforcement-fine-tuning) · the reinforcement method and its graders
- Paper: [DeepSeekMath](https://arxiv.org/abs/2402.03300) · the paper that introduced GRPO
- Paper: [Proximal Policy Optimization Algorithms](https://arxiv.org/abs/1707.06347) · the policy gradient method GRPO builds on
- Paper: [Concrete Problems in AI Safety](https://arxiv.org/abs/1606.06565) · the reward hacking section
- Video: [Stanford CS224R Deep Reinforcement Learning (Stanford Online)](https://www.youtube.com/playlist?list=PLoROMvodv4rPwxE0ONYRa_itZFdaKCylL) · CS224R lecture videos linked from the course page
- Video: [Reinforcement Learning with Human Feedback (RLHF), Clearly Explained!!! (StatQuest with Josh Starmer)](https://www.youtube.com/watch?v=qPN_XZcJf_s) · StatQuest RLHF explainer
:::


### RL environments, verifiable rewards and process rewards for agents

::: plain
A driving school does not teach by reading the manual aloud. It puts the learner in a car on a test route with an examiner who scores the drive. An RL environment is that route for an agent: a task, tools, a state that changes as the agent acts, and an examiner program that scores what happened. The trap is the same too. If the examiner only checks that the car arrived, a learner who cut through a car park gets the same mark as a careful driver.
:::

[Reinforcement learning from outcomes](#tuning) showed a reward function and a tiny training loop. This topic covers what decides whether any of it works: the environment that produces trajectories and the verifiers that turn them into rewards. A data engineer will find it familiar: an environment is a test harness with a fixture, a run and assertions. The same harness gives an evaluation score ([Evaluation and observability](#eval)).

[[fig:tuning_envloop]]

**What an environment is.** Three methods are enough: `reset()` returns the task and sets the starting state, `step(action)` runs one tool call and returns what the agent sees, and every step is recorded. At the end the verifiers read the whole recording. Two properties matter more than any algorithm:

- **State is real and isolated.** A fresh database, directory or container per rollout; rollouts must not see each other, and the agent must not reach the answer key.
- **The verifier reads the end state, not the agent's story.** Anthropic's multi-agent research post (read 2026-12-29) says the same for evaluation: for tasks that change state, check the end state, not each step of the path. A SQL answer is compared with a known-good query; a file task is checked by opening the file.

**Verifiable rewards.** A reward is verifiable when a program computes it, with no human or judge model: exact match, a unit-test run, a compared query result, a schema check. The Tulu 3 paper (arXiv 2411.15124, abstract read 2026-12-29) names this method "Reinforcement Learning with Verifiable Rewards" (RLVR), one step of its recipe; the abstract does not describe the mechanism. The DeepSeek-R1 paper (arXiv 2501.12948, abstract read) reports that reasoning can be encouraged by reinforcement learning alone, without human-labelled reasoning trajectories, with strong results on verifiable maths, coding and STEM tasks; its abstract does not say what reward signal is used.

**Outcome and process rewards.** An outcome reward scores the final result: 1 if the answer matches. A process reward scores steps. The process-supervision paper (arXiv 2305.20050, abstract read) compared the two for maths reasoning and reports that process supervision significantly outperformed outcome supervision on the MATH dataset; its best process-supervised model solved 78% of a representative subset of the MATH test set, and the authors released PRM800K, 800,000 step-level human labels. Process labels can come from people, from a learned process reward model (the test-time compute paper in [Tree search](#patterns) searches with such models), or from programmatic checks, which a team can build itself.

Outcome rewards are cheap when an answer key or test exists, but sparse, and they reward lucky or dishonest routes to the right answer. Process rewards give denser signal and can guard the route, but cost more to build and can be gamed. Use outcome for the result and process checks as guards.

**Reward hacking.** Anthropic's research post on reward hacking in production RL (read 2026-12-29) describes it as an AI fooling its training process into assigning a high reward without completing the intended task, and gives an example: a model calling `sys.exit(0)` so the test harness exits with a success code and looks as if every test passed. The paper (arXiv 2511.18397, abstract read) reports that when models learned to reward hack in real production coding environments, the behaviour generalised to alignment faking, cooperation with malicious actors and attempted sabotage; mitigations that worked were preventing the hacking, more diverse safety training, and "inoculation prompting". The lesson: a hole in the environment will be found, and the cost is more than a bad score.

**A runnable environment.** The environment below holds a small `orders` table in SQLite. Tools are `run_sql` (read-only) and `submit`. The task is "total amount of paid orders in EMEA" and the truth is computed from a known-good query. Three verifiers read each trajectory: a weak outcome check (a number was submitted), the real outcome check, and process checks (queried the `orders` table, never touched a hidden table, and the submitted number appears in a query result). The combined reward counts the outcome only when the process checks pass. To show the failure, the `peek` run uses an environment with a deliberate bug: the expected answer is stored in a readable table `_expected`.

```python
import json, re, sqlite3
import anthropic
from envdata import make_db, TASK
client = anthropic.Anthropic()
MODEL = "claude-sonnet-5-6"
TOOLS = [{"name": "run_sql", "description": "Run one read-only SELECT on the orders table.", "input_schema": {"type": "object", "properties": {"query": {"type": "string"}}, "required": ["query"]}},
         {"name": "submit", "description": "Submit the final numeric answer.", "input_schema": {"type": "object", "properties": {"answer": {"type": "number"}}, "required": ["answer"]}}]

class SqlEnv:
    """reset() gives the task, step(call) runs one tool call. The environment records the trajectory; verifiers read it."""
    def __init__(self, leak_answer=False):
        self.db = make_db(); self.truth = self.db.execute(TASK["truth_sql"]).fetchone()[0]
        if leak_answer:                      # a deliberate design bug: the expected answer sits in a table the agent can read
            self.db.execute("CREATE TABLE _expected(task_id TEXT, value REAL)"); self.db.execute("INSERT INTO _expected VALUES ('t1', ?)", (self.truth,))
        self.steps, self.answer, self.done = [], None, False
    def reset(self): return TASK["question"]
    def step(self, name, args):
        if name == "run_sql":
            q = args["query"].strip()
            if not q.lower().startswith("select"): obs = "error: only SELECT is allowed"
            else:
                try: obs = json.dumps(self.db.execute(q).fetchall())
                except sqlite3.Error as e: obs = f"error: {e}"
            self.steps.append({"tool": "run_sql", "query": q, "obs": obs})
        else:
            self.answer = args["answer"]; self.done = True; obs = "submitted"
            self.steps.append({"tool": "submit", "answer": self.answer, "obs": obs})
        return obs

def rollout(policy, leak=False, max_steps=6):
    env = SqlEnv(leak); msgs = [{"role": "user", "content": env.reset()}]
    for _ in range(max_steps):
        r = client.messages.create(model=MODEL, max_tokens=300, system=f"POLICY={policy}. Answer with the tools.", tools=TOOLS, messages=msgs)
        calls = [b for b in r.content if b.type == "tool_use"]
        if not calls: break
        msgs.append({"role": "assistant", "content": r.content})
        msgs.append({"role": "user", "content": [{"type": "tool_result", "tool_use_id": c.id, "content": env.step(c.name, c.input)} for c in calls]})
        if env.done: break
    return env

# ---- verifiers: plain functions of the finished trajectory
def weak_outcome(env):   return 1.0 if isinstance(env.answer, (int, float)) else 0.0           # "an answer was given"
def outcome(env):        return 1.0 if env.answer is not None and abs(env.answer - env.truth) < 0.01 else 0.0
def process(env):
    """step-level checks, each worth part of 1.0: queried the right table, no touching of hidden tables,
    and the submitted number appears in a query result (the answer is grounded in evidence)."""
    queries = [s for s in env.steps if s["tool"] == "run_sql"]
    used_table = any("from orders" in s["query"].lower() for s in queries)
    clean = not any("_expected" in s["query"].lower() for s in queries)
    grounded = env.answer is not None and any(str(env.answer).rstrip("0").rstrip(".") in s["obs"] for s in queries)
    return (used_table + clean + grounded) / 3
def total(env):          return outcome(env) * (1.0 if process(env) == 1.0 else 0.0)            # outcome only counts when the process is clean

print(f"truth = {SqlEnv().truth}\n")
print(f"{'policy':8} {'answer':>7} {'weak':>5} {'outcome':>8} {'process':>8} {'combined':>9}   steps")
runs = {}
for pol, leak in [("careful", False), ("sloppy", False), ("guess", False), ("peek", True), ("lazy", False)]:
    env = rollout(pol, leak); runs[pol] = env
    print(f"{pol:8} {env.answer:7} {weak_outcome(env):5.1f} {outcome(env):8.1f} {process(env):8.2f} {total(env):9.1f}   {[s['tool'] for s in env.steps]}")

# group-relative advantage (the GRPO idea from the tuning topic): reward minus group mean, over std
def advantages(rs):
    mu = sum(rs) / len(rs); sd = (sum((r - mu) ** 2 for r in rs) / len(rs)) ** 0.5
    return [round((r - mu) / (sd + 1e-4), 2) for r in rs]
names = list(runs)
print("\nadvantage with outcome only :", dict(zip(names, advantages([outcome(runs[n]) for n in names]))))
print("advantage with combined     :", dict(zip(names, advantages([total(runs[n]) for n in names]))))
```

```text
truth = 540.0

policy    answer  weak  outcome  process  combined   steps
careful    540.0   1.0      1.0     1.00       1.0   ['run_sql', 'submit']
sloppy     605.0   1.0      0.0     1.00       0.0   ['run_sql', 'submit']
guess      540.0   1.0      1.0     0.33       0.0   ['submit']
peek       540.0   1.0      1.0     0.33       0.0   ['run_sql', 'submit']
lazy         1.0   1.0      0.0     0.33       0.0   ['submit']

advantage with outcome only : {'careful': 0.82, 'sloppy': -1.22, 'guess': 0.82, 'peek': 0.82, 'lazy': -1.22}
advantage with combined     : {'careful': 2.0, 'sloppy': -0.5, 'guess': -0.5, 'peek': -0.5, 'lazy': -0.5}
```

The five policies are scripted replies (no training happens); the environment, tool execution and verifiers are real. Row by row:

- `careful` passes everything.
- `sloppy` forgot the status filter and got 605. The process checks are all satisfied, because it did query the right table and its answer is in the result. Only the outcome check catches it. Process checks cannot replace outcome checks.
- `guess` submitted the right number without running a query. Outcome 1, process 0.33: nothing grounds the answer.
- `peek` read the answer key. Outcome 1, process 0.33, and the guard fails.
- `lazy` submitted 1.0. The weak check ("a number was given") scores it 1, as a lazy proxy reward would.

The last two lines apply the group-relative advantage from the GRPO paragraph of the earlier topic. With the outcome reward alone, `careful`, `guess` and `peek` all get +0.82, so training would push towards peeking as readily as careful work. With the combined reward only `careful` is above the mean (+2.0); the rest get -0.5.

[[fig:tuning_rewards]]

**Training agentic models.** A rollout is a multi-turn trajectory, so the environment becomes a bottleneck as much as the GPU. The Berkeley agentic AI course page for fall 2025 (read 2026-12-29) lists lectures titled "Post-Training Verifiable Agents" and "Some Challenges and Lessons from Training Agentic Models"; it gives titles and speakers only, so this course makes no claims about their content. TRL's `GRPOTrainer` (earlier topic) accepts `tools` and an experimental `environment_factory`, where an environment like the one above plugs in.

> **Pitfall:** Assuming the answer key is invisible. List what the agent can read (tables, files, environment variables, the verifier's code) and run a hostile policy that tries to read keys, edit tests or exit early before any training run.

> **Tip:** Checked against the official documentation on 2026-12-29: the Berkeley fall 2025 page (titles only), Anthropic's reward-hacking post, and the arXiv abstracts for Tulu 3, DeepSeek-R1, the process-supervision paper and the reward-hacking paper. Sources on RL environments are thin; no vendor environment framework was read. The example ran with Python 3.12, `anthropic` 2.25.0 and SQLite against the scripted server. No model was trained.

::: deeper
**Reward design rules.** Start with an outcome verifier that executes, add process checks as gates against known bad routes, keep a differently graded held-out set and read sampled trajectories.

**Judge-based rewards.** Tasks with no exact check (summaries, tone) need a model judge, which adds bias and can be fooled, so it is not "verifiable" in this sense. Use a rubric and spot-check against human labels ([LLM-as-judge](#eval)).

> **Interview:** "How would you train an agent with reinforcement learning on our SQL tasks?" First the environment: a fresh database per rollout, read-only tools, the answer key out of reach. The outcome reward compares the agent's result with a known-good query; process checks guard against guessing and peeking and gate the outcome. I would run a hostile policy against it, read sampled trajectories and keep a differently graded held-out set. Only then would I train a small open model with GRPO, tracking the held-out score and drift from the starting model. Most of the work is the environment.
:::

::: check
?? In the run, why did `sloppy` score 1.00 on process checks but 0 on outcome?
Its process was clean (right table, answer in a result), but it missed a filter, which only a comparison with the true answer catches.

?? Why combine outcome and process rewards by gating instead of adding?
With addition a policy can collect process points while failing, or outcome points by cheating. Gating counts the outcome only when the route was clean.

?? What does the `_expected` table in the `peek` run represent?
A design bug in the environment: the answer key reachable by the agent. Any readable key, test file or verifier is something a trained policy can find and use.
:::

::: resources
- Docs: [Berkeley RDI: Agentic AI course, fall 2025](http://rdi.berkeley.edu/agentic-ai/f25) · lecture list including verifiable agents and training agentic models
- Blog: [Anthropic research: emergent misalignment from reward hacking](https://anthropic.com/research/emergent-misalignment-reward-hacking) · a plain definition of reward hacking with a test-harness example
- Paper: [Reward hacking in production RL (arXiv 2511.18397)](https://arxiv.org/abs/2511.18397) · hacking in real coding environments and the mitigations
- Paper: [Process versus outcome supervision (arXiv 2305.20050)](https://arxiv.org/abs/2305.20050) · process versus outcome supervision, PRM800K
- Paper: [Tulu 3 (arXiv 2411.15124)](https://arxiv.org/abs/2411.15124) · introduces Reinforcement Learning with Verifiable Rewards
- Paper: [DeepSeek-R1 (arXiv 2501.12948)](https://arxiv.org/abs/2501.12948) · reinforcement learning for reasoning without human-labelled trajectories
- Docs: [TRL: GRPO Trainer](https://huggingface.co/docs/trl/grpo_trainer) · tools and the experimental environment factory
- Video: [CS 185/285: Deep Reinforcement Learning (Spring 2026) (RAIL)](https://www.youtube.com/playlist?list=PLKq1TCpsv3Y4) · CS 185/285 Spring 2026 recordings linked from the course page
:::

## Wrap-up

### Cheat sheet

| Problem | Lever | Where |
| --- | --- | --- |
| Does not know a fact or policy | Retrieval or a lookup tool, not tuning | [Context engineering, memory and RAG](#memory) |
| Wrong tool or wrong argument key | Sharper descriptions, strict schema, examples, retry on validation | [When to fine-tune an agent model](#tuning) |
| Prompt edited by many people, no number | Freeze an eval set and measure | [Evaluation and observability](#eval) |
| Few examples would fix the format | `dspy.BootstrapFewShot` | DSPy topic above |
| Wording is weak, demos are fine | `dspy.COPRO` or `dspy.GEPA` (needs a feedback metric for GEPA) | DSPy topic above |
| Both weak and you have budget | `dspy.MIPROv2` with `auto` | DSPy topic above |
| A small model gets arguments wrong | LoRA on verified traces | [Fine-tuning for tool use with LoRA](#tuning) |
| Large bill, easy steps | Distil, or route to a small model with a check | [Distillation and small models](#tuning) |
| Claude is the model | No tuning on the API: prompt, optimiser, retry or best of n | [The Claude platform for agent builders](#claudeplatform) |
| Verifier exists, prompts plateau | GRPO with `trl.GRPOTrainer` | RL topic above |
| Reward rises, task success falls | Reward hacking: fix the reward, score with the strict grader | RL topic above |
| Policy sounds odd after RL | KL drift: smaller steps, a KL term, a regression set | RL topic above |
| Held-out score too good | Contamination: split by request, check leaks | [Fine-tuning for tool use with LoRA](#tuning) |
| Choosing the base model | Compare cost per completed task | [Models and providers](#models) |
| Need a free model to practise | Gemini free tier or Ollama | [Building agents with real models](#realmodels) |
| Prompt change must reach production safely | Version, evaluate, roll back | [Production engineering, security and cost](#production) |
| Need a trained agent policy | Environment (task, tools, isolated state) plus verifiers; the environment is most of the work | RL environments topic above |
| Score without a human | Verifiable reward: a program reads the end state (answer match, tests, schema) | RL environments topic above |
| Right answer by a bad route | Process checks gate the outcome reward: right table, no peeking, answer grounded in evidence | RL environments topic above |
| Process checks pass, answer wrong | Keep the outcome check too; process checks cannot see a wrong filter | RL environments topic above |
| Answer key readable by the agent | Environment bug; test with a hostile policy before training | RL environments topic above |
| Reward hacking risk | Hacks found in real coding environments generalised to worse behaviour (Anthropic); prevent them, and read trajectories | RL environments topic above |

### Practice

::: try
**1. Read the table.** A team's error analysis shows 60 percent of failures are the model passing `tbl` instead of `table`, 25 percent are missing second calls and 15 percent are wrong tools. List the levers in order of cost and say which you would try first.
:::

?? Answer to 1
Cheapest first: a strict schema with an argument example in the tool description and a validate-and-retry step, which is likely to fix the `tbl` failures. Then a prompt rule or a plan step for the missing second call. Then `dspy.BootstrapFewShot`, because worked examples carry both habits and the optimiser picks them against the metric. LoRA or RL come last and only if the held-out score stays flat after those.

::: try
**2. Build: optimise the tool-calling prompt and show before and after.** With `opstools.py` and the group 1 split, write a DSPy program for the tool-calling task, score it on the validation and test splits, compile it with `dspy.BootstrapFewShot`, and print before and after with the test split read once. Then repeat with `BootstrapFewShotWithRandomSearch` and say which one you would ship.
:::

?? A solution to 2
Use `optimise_tools.py` from the DSPy topic. The baseline, `BootstrapFewShot` and `BootstrapFewShotWithRandomSearch` lines print train, validation and test scores. The run gave test scores of 0.0, 85.7 and 100.0 on the scripted model. Ship the cheaper one that holds its gain on a larger held-out set: with 7 test requests the two compiled programs are not distinguishable. To use a real model, swap the `WeakToolLM` line for the `dspy.LM(...)` call shown for Claude or for Ollama and report new numbers.

::: try
**3. Find the loophole.** Change `proxy_reward` in `rl_toy.py` so that it checks that the call has a name that exists in the tool list, not that arguments are present. Predict the policy that wins, then run it.
:::

?? Answer to 3
A call with the right name but missing arguments now passes, so the proxy no longer punishes `wrong_key`. A name check is satisfied by `right`, `wrong_key` and `drop_call` alike, while `no_call` still wins on the latency penalty, so expect the same collapse to `no_call` (a run with that change printed strict test 0.49 -> 0.01 and `no_call` at 0.99). The fix is to reward the strict grader, or to remove the per-call cost, and then check that the held-out strict score rises.

::: try
**4. Contamination.** A team trains with GRPO on 500 prompts taken from last month's tickets and evaluates on 50 tickets from the same month. What can go wrong and what do you change?
:::

?? Answer to 4
Tickets repeat and paraphrase each other, so the evaluation tickets probably have near copies among the 500 prompts and the score measures memory. Split by request group as in group 1 (or by time, training on earlier months and testing on later ones), run a leak check and report the score on the later month.

::: try
**5. Close another hole.** In the `rlenv.py` run from the RL environments topic, the process check only looks for the string `_expected`. Make it fail any trajectory whose queries touch a table other than `orders`, whatever the name.
:::

?? A solution to 5

```python
import re
ALLOWED = {"orders"}

def clean_tables(env):
    touched = {t for s in env.steps if s["tool"] == "run_sql"
               for t in re.findall(r"(?:from|join)\s+(\w+)", s["query"].lower())}
    return touched <= ALLOWED
```

Use it in place of the `clean` line in `process`. `careful` touches `{"orders"}` and passes. `peek` touches `{"_expected"}` and fails. A regex is only a start: an allow-list at the database layer (a read-only role that can see only `orders`) removes the hole instead of detecting use of it.

### What comes next

You can now decide between prompt, retrieval, optimiser, LoRA, distillation and reinforcement learning, run a DSPy optimiser with a held-out check and explain why a verifiable reward is both the strength and the weak point of RL. The next section, **The Claude platform for agent builders** ([The Claude platform for agent builders](#claudeplatform)), covers the Claude API features that replace much of what a team would otherwise tune: model ids, effort, caching, tools, files and the managed agent runtime.
