This section is for the reader who has built the agent loop with a mock model ([Agentic AI foundations](#foundations)), knows how tool calling works ([Tools and function calling](#tools)) and has seen MCP ([Model Context Protocol](#mcp)). Those sections taught the ideas with scripted replies. [Building agents with real models](#realmodels) then ran the same ideas on real models from several providers. This section goes deep on one provider: Anthropic. It covers every part of the Claude API that an agent builder meets, in the order you meet them, and then the products built on top of it. All code uses the `anthropic` Python SDK and Claude models. You need Python 3.11 or newer and, to run the examples live, an Anthropic API key. You do not need one to read, because every example in this section was run against a scripted fake server.

The Claude API has no free tier and no free trial credits for new accounts. If you cannot pay, read the section for the concepts and run the projects on the free Gemini or local-model path that [Building agents with real models](#realmodels) sets up with its provider router. The Claude-specific features here (adaptive thinking, prompt caching, batches) have no free equivalent, but the loop, the tools and the stop conditions are the same everywhere.

**What you will be able to do afterwards**

- Pick a Claude tier and pin a model id, read its limits and price, and know when it will retire.
- Handle every `stop_reason`, stream a reply, count tokens before sending, and classify API errors correctly.
- Control how much Claude thinks and spends with adaptive thinking, effort, fast mode and task budgets.
- Cut input cost and rate-limit pressure with prompt caching, and prove the saving with the usage fields.
- Run bulk jobs through the Batches API, reuse uploads with the Files API, and track spend with the usage and cost API.
- Explain all of this in an interview, with the real field names.

**The big picture**

The Claude API is stateless. Every request carries the whole conversation, and every reply says why Claude stopped. Everything else is a knob on that request: which model, how much thinking, which parts of the prompt to cache, whether to wait for the answer or collect it later in a batch. Each knob has a cost, a limit and a way to see what happened in the `usage` object of the response. This section is about those knobs. The rest of the platform (server tools, the tool runner, Managed Agents, the Agent SDK, Claude Code) builds on them, and the later groups of this section cover it.

> **Tip:** How the examples were checked. The official pages on platform.claude.com were read on 2026-12-21 and every model id, header name, field name, limit and price below was copied from them. Every code block was run with `anthropic` 2.14.0 against a scripted HTTP transport (the real SDK, real parsing, no network, no key), the same method as in [Building agents with real models](#realmodels). Numbers in outputs that come from scripted replies are labelled as scripted. Prices, limits and beta header names change, so check the linked page before you depend on one.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

Video courses for this subject: see [Start here: a learning path and the best video courses](#learnpath).

## The Messages API in depth

The first group is the raw API. It starts with the choice you make before any code: which model and which pinned id. Then it opens the request and the reply: content blocks, stop reasons, streaming, errors. The third topic covers the controls for how hard Claude works, and the fourth the one feature that most changes cost, prompt caching.

The last topic is the operations side: batches for work that can wait, files you upload once, and the reports that tell you what you spent. A data engineer will recognise the pattern. It is the same split as interactive queries, batch jobs and the billing tables.

### Models, ids and the model lifecycle

::: plain
A Claude model id is like a pinned version of a library in a lock file. `claude-opus-5-6` always means the same snapshot, so your tests mean something tomorrow. Models are also like database engine versions: they get deprecated with notice and then switched off, so you need to know the date and the replacement before it hurts. And like instance sizes, they come in tiers: a small cheap one for simple high-volume work and bigger ones for hard problems.
:::

**The four current tiers.** The models overview lists four current models. All accept text and image input, support tool use, take 1M tokens of context and return up to 128K tokens in one synchronous request. Prices are per million tokens (MTok).

| Tier | API id | Input / output | Default effort | Retirement (Anthropic platforms) |
| --- | --- | --- | --- | --- |
| Fable 5.2 | `claude-fable-5-2` | $8 / $40 | `high` | not sooner than November 9, 2027 |
| Opus 5.6 | `claude-opus-5-6` | $4 / $20 | `medium` | not sooner than December 21, 2027 |
| Sonnet 5.6 | `claude-sonnet-5-6` | $2 / $10 | `medium` | not sooner than December 21, 2027 |
| Haiku 5.5 | `claude-haiku-5-5` | from $0.10 / from $0.50 | `medium` | not sooner than October 7, 2027 |

[[fig:claudeplatform_tiers]]

Haiku 5.5 is priced by prompt length. Up to 100,000 prompt tokens it costs $0.10 in and $0.50 out. Above that, a request costs $0.50 in and $2.50 out, and cache reads and writes count toward the prompt length. The other three tiers charge one rate across the whole 1M window. The docs describe the tiers this way: Fable 5.2 for demanding reasoning and long-horizon agentic work, Opus 5.6 for long-running agentic coding and knowledge work (and the suggested starting point for most workloads), Sonnet 5.6 for the best mix of speed and intelligence, and Haiku 5.5 for high-volume, latency-sensitive jobs such as classification, extraction and routing. A fifth family, Mythos, exists with limited availability for organisations verified through Anthropic's programs, so ignore it unless you are enrolled. Two things changed from the 5.5 pair when Opus and Sonnet moved to 5.6 (released December 21, 2026). The prices are the same, but Sonnet's default effort dropped from `high` to `medium`, and Opus 5.6 requires 30-day data retention unless the organisation is eligible for zero data retention, so a request that does not meet that returns a 400 on the Claude API. Check the data retention page before you pick it if you run with zero data retention.

**Pinned ids.** The docs say every Claude model id is a pinned snapshot, including the dateless ids used from the 4.6 generation on. For the current models the alias row of the overview table repeats the same id, so there is nothing to float. Older models such as `claude-opus-4-5-20251101` carry a date. Put the id in `config.toml`, not in code, so a migration is a config change. Note that Claude 4.7 and later models use a newer tokenizer that produces about 30 percent more tokens for the same text, so a token count measured on an older model does not transfer. Recount on the model you will use.

**Reading the Models API.** You do not have to hard-code limits. `client.models.list()` and `client.models.retrieve(id)` return `max_input_tokens`, `max_tokens`, a `lifecycle` (`active`, `deprecated` or `retired`), `deprecated_at`, `retires_at`, a `line` (`haiku`, `sonnet`, `opus`, `fable` or `mythos`) and a `capabilities` object. The capabilities object tells you what a model accepts: `thinking.types` with `adaptive`, `between_tools`, `disabled` and `enabled`; `effort` with each level; `server_tools`; `structured_outputs`; `batch`; `citations`; `async_tools` and more. Read each key by itself and remember the docs' warning: "supported" can still be rejected for another reason, such as an effort level the model does not allow with that thinking setting.

```python
import anthropic

client = anthropic.Anthropic()   # reads ANTHROPIC_API_KEY from the environment

def model_report(client):
    """One line per model: id, lifecycle, limits and two thinking switches."""
    for m in client.models.list(limit=100):
        t = m.capabilities.thinking.types
        print(f"{m.id:<20} {m.lifecycle:<10} in={m.max_input_tokens:>9,} out={m.max_tokens:>8,} "
              f"disabled={t.disabled.supported} between_tools={t.between_tools.supported}")

def check_model(client, model_id, need_effort=None):
    """Fail early if a pinned id is retired, warn if it is deprecated."""
    m = client.models.retrieve(model_id)
    if m.lifecycle == "retired":
        raise RuntimeError(f"{model_id} is retired")
    if m.lifecycle == "deprecated":
        print(f"warning: {model_id} retires on {m.retires_at:%Y-%m-%d}")
    if need_effort and not getattr(m.capabilities.effort, need_effort).supported:
        raise RuntimeError(f"{model_id} does not accept effort={need_effort}")
    return m
```

Run against a scripted Models API reply, `model_report` printed `claude-sonnet-5-6 active in=1,000,000 out=128,000 disabled=False between_tools=False`, and `check_model` printed a warning with the retirement date for a scripted deprecated `claude-opus-4-5-20251101` entry. The values were scripted to match what the docs say about Sonnet 5.6 (thinking cannot be turned off, and `between_tools` is rejected), so run it with your own key to see your account's real answer. A startup check like this, in a CI job or at service start, turns a retirement notice into a failing test weeks before requests start failing.

**The lifecycle.** The docs define four terms: active (fully supported), legacy (no more updates, may be deprecated later), deprecated (still works, a replacement and a retirement date are given) and retired (requests fail). For publicly released models Anthropic gives at least 60 days' notice. After retirement the Messages API returns a 404 `not_found_error`. On the date of checking, `claude-opus-4-5-20251101` was deprecated on November 23, 2026 with retirement on January 22, 2027 and `claude-opus-5-6` (or `claude-opus-5-6` for organisations that cannot meet the 30-day retention rule) as the replacement. `claude-sonnet-4-5-20250929` had already been retired on November 30, 2026 with `claude-sonnet-5-6` as the replacement. The retirement column for current models says "not sooner than", which is a commitment for Anthropic-operated platforms, not a promise of a fixed end date. Cloud partners such as Amazon Bedrock and Google Cloud set their own dates.

[[fig:claudeplatform_lifecycle]]

> **Pitfall:** `temperature`, `top_p` and `top_k` are gone. Under API version `2026-10-21` a request that sends any of them returns a 400 on every model. Old tutorials set `temperature=0` for determinism. Remove it and steer behaviour with the prompt and with effort (see [Thinking, effort and task budgets](#claudeplatform)).

> **Tip:** Checked against the official documentation on 2026-12-21: the models overview, the pricing page and the model deprecations page. Use `/en/about-claude/pricing` for price changes and the deprecations page for dates. The Claude API has no free tier. The minimum credit purchase on the Console billing page was $5.

::: deeper
**Choosing a tier by measurement, not by name.** The docs suggest starting at Opus 5.6 and then trying a lower effort level or a cheaper tier, comparing cost per completed task, not cost per token. A cheaper model that needs two retries and more tool calls can cost more per task. Build a small eval set (see [Evaluating agents](#eval)) and run each tier at two effort levels. Route by step: Haiku for classification and routing, Sonnet or Opus for the main loop, Fable for the rare hard step. [Building agents with real models](#realmodels) shows the router pattern.

**Output limits.** `max_tokens` covers thinking plus the reply. The synchronous limit is 128K for all four tiers. On the Message Batches API, Haiku 5.5 (and the older Opus 5.5 and Sonnet 5.5) can go to 300K with the `output-300k-2026-03-24` beta header. Opus 5.6 and Sonnet 5.6 cannot: the header has no effect on them, and a batch request with `max_tokens` above 128,000 returns an error. The Python SDK refuses a non-streaming request when `max_tokens` is above 21,333 and raises `ValueError`, because long non-streaming requests risk timeouts. Stream long outputs (see [Messages, blocks and stop reasons](#claudeplatform)).

**Other platforms.** The same models are served on Amazon Bedrock, Google Cloud, Microsoft Foundry and Claude Platform on AWS, with different ids on some (Bedrock uses `global.anthropic.claude-opus-5-6`, and `global.anthropic.claude-fable-5-2` for Fable 5.2). Features and retirement dates can differ. The last group of this section covers it.

> **Interview:** "How do you keep a production agent from breaking when a model is retired?" I pin an exact model id in config, never a moving alias, and run a startup check that calls the Models API and reads `lifecycle` and `retires_at`, alerting when a model is deprecated. Anthropic gives at least 60 days' notice and names a replacement, so I keep a small eval set that I can run against the replacement before the date. I also keep the id per step, so I can move the cheap classification step and the main loop at different times.
:::

::: check
?? A request to `claude-sonnet-4-5-20250929` fails after November 30, 2026. Which error do you see?
A 404 `not_found_error` from the Messages API, because retired models fail. In the Python SDK it is `anthropic.NotFoundError`.

?? Why does the same prompt cost more tokens on Claude Opus 5.6 than on Claude Sonnet 4.6?
Claude 4.7 and later models use a newer tokenizer that produces about 30 percent more tokens for the same text. Count tokens with the target model's id.

?? Which Haiku 5.5 price applies to a request with a 150,000-token prompt of which 120,000 tokens are cache reads?
The higher one ($0.50 in, $2.50 out), because the prompt length counts cache reads and cache writes as well as fresh input tokens, and it is over 100,000.
:::

::: resources
- Docs: [Models overview](https://platform.claude.com/docs/en/models/overview) · tiers, ids, limits, platform ids, Models API capabilities
- Docs: [Pricing](https://platform.claude.com/docs/en/about-claude/pricing) · per-model prices, cache multipliers, batch, fast mode, tool prices
- Docs: [Model deprecations](https://platform.claude.com/docs/en/about-claude/model-deprecations) · status table, retirement dates, notice policy
- Docs: [Model IDs and versioning](https://platform.claude.com/docs/en/about-claude/models/model-ids-and-versions) · pinned snapshots and aliases
- Docs: [Choosing a model](https://platform.claude.com/docs/en/about-claude/models/choosing-a-model) · criteria for picking a tier
- Docs: [Optimizing for cost and intelligence](https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence) · compare cost per completed task
- Repo: [anthropic-sdk-python](https://github.com/anthropics/anthropic-sdk-python) · the SDK used here
:::

### Messages, blocks and stop reasons

::: plain
A Claude reply is like a response from a service that can return several kinds of rows in one result set: some text, a request to run a tool, maybe some reasoning. Each row is a typed block. A status column, `stop_reason`, says why the service stopped: it finished, it needs something from you, it ran out of room, or it declined. Your code must read that column every time. Ignoring it is like ignoring the exit code of a job.
:::

**The request and the reply.** A `messages.create` call takes `model`, `max_tokens`, `messages` and optional `system`, `tools` and other fields. The reply is a `Message` with an `id`, the `content` list, `stop_reason`, `stop_details`, `usage` and more. The content blocks you meet are `text`, `thinking`, `tool_use` (a client tool, which your code runs), `server_tool_use` and `mcp_tool_use` (run on the server side, so they may come without a result block yet) and result blocks for server tools such as `web_search_tool_result`. You send `tool_result` blocks back in a user message. Never assume the first block is text: with thinking on, it often is not.

**The seven stop reasons.** The SDK type `StopReason` lists seven values, matching the docs:

| `stop_reason` | Meaning | What your code does |
| --- | --- | --- |
| `end_turn` | Claude finished naturally | Use the reply |
| `max_tokens` | Hit the request's `max_tokens` | Raise it or continue the reply |
| `stop_sequence` | One of your `stop_sequences` appeared | Read `stop_sequence` to see which |
| `tool_use` | Claude wants a client tool run | Run it, send `tool_result` |
| `pause_turn` | A server tool loop reached its iteration limit (default 10) | Send the content back unchanged to continue |
| `refusal` | Claude declined | Read `stop_details`, change the prompt or model |
| `model_context_window_exceeded` | The reply filled the context window | Treat it as truncated |

[[fig:claudeplatform_stopreasons]]

A refusal is a normal HTTP 200 response, not an error. `stop_details` carries a `category` (the SDK lists `cyber`, `bio`, `frontier_llm`, `reasoning_extraction` and `general_harms`) and an `explanation`, and it is `null` for every other stop reason. For a `reasoning_extraction` refusal the docs say to change the prompt so reasoning stays in thinking blocks, not to retry unchanged. One more trap: an empty `end_turn` reply usually comes from adding text blocks directly after `tool_result` blocks. Send tool results alone.

```python
import anthropic
MODEL = "claude-sonnet-5-6"

def answer(client, messages, tools=()):
    """One request. Returns ('done', text) or ('tool', blocks); raises for cases the caller must decide."""
    r = client.messages.create(model=MODEL, max_tokens=4096, messages=messages, tools=list(tools))
    match r.stop_reason:
        case "end_turn" | "stop_sequence":
            return "done", "".join(b.text for b in r.content if b.type == "text")
        case "tool_use":
            return "tool", [b for b in r.content if b.type == "tool_use"]
        case "pause_turn":                   # send the content back unchanged and ask again
            messages.append({"role": "assistant", "content": r.content})
            return answer(client, messages, tools)
        case "refusal":
            raise RuntimeError(f"refused: {r.stop_details.category if r.stop_details else None}")
        case "max_tokens" | "model_context_window_exceeded":
            raise RuntimeError(f"truncated: {r.stop_reason}")
```

Scripted replies confirmed each branch: a text reply returned `('done', 'Hello there.')`, a scripted `refusal` with category `cyber` raised `refused: cyber`, and a `pause_turn` reply followed by an `end_turn` reply sent the paused content back as an assistant message. The full tool loop is in [Tools and function calling](#tools) and [Building agents with real models](#realmodels).

**Streaming.** For long replies, stream. Over server-sent events the API sends `message_start`, then for each block `content_block_start`, any number of `content_block_delta` events and `content_block_stop`, then `message_delta` (with `stop_reason` and the final output tokens) and `message_stop`. `ping` events can appear anywhere. Delta types are `text_delta`, `input_json_delta` (partial tool input), `thinking_delta` and `signature_delta`. The SDK helper hides all of this:

```python
def stream_text(client, prompt):
    with client.messages.stream(model=MODEL, max_tokens=1024,
                                messages=[{"role": "user", "content": prompt}]) as s:
        for piece in s.text_stream:
            print(piece, end="", flush=True)
        final = s.get_final_message()        # the same Message a non-streaming call returns
    return final.usage.output_tokens
```

[[fig:claudeplatform_stream]]

An error can arrive after the HTTP 200 as an error event, for example `overloaded_error`. The SDK does not retry inside a stream; your code gets an exception. For Claude 4.6 and later models, the docs say to resume an interrupted stream by sending a user message that contains the partial reply and asks the model to continue, and that tool-use and thinking blocks cannot be partly recovered.

**Counting tokens first.** `client.messages.count_tokens(model=..., messages=..., system=..., tools=...)` returns `input_tokens` without running the model. It is free, has its own requests-per-minute limits separate from message creation, and returns an estimate. It rejects server tools, the MCP connector and `url` or `file` sources for images and documents. The scripted check returned the scripted 1,234.

**Errors and retries.** Errors are JSON with a top-level `error` that has `type` and `message`, plus a `request_id` that matches the `request-id` response header. Keep it for support tickets.

| Status | `type` | Python class |
| --- | --- | --- |
| 400 | `invalid_request_error` | `BadRequestError` |
| 401 | `authentication_error` | `AuthenticationError` |
| 402 | `billing_error` | `APIStatusError` (no own class in the docs table) |
| 403 | `permission_error` | `PermissionDeniedError` |
| 404 | `not_found_error` | `NotFoundError` |
| 413 | `request_too_large` | `ContentTooLargeError` |
| 429 | `rate_limit_error` | `RateLimitError` |
| 500 | `api_error` | `InternalServerError` |
| 504 | `timeout_error` | `GatewayTimeoutError` |
| 529 | `overloaded_error` | `OverloadedError` |

Request size limits on the Claude API are 128 MB for Messages and token counting, 256 MB for batches and 500 MB for files. By default the SDK retries a failed request twice (three attempts). It follows the `x-should-retry` header if present, and otherwise retries connection errors, timeouts and statuses 408, 409, 429 and 500 and above. It waits for `retry-after` if given and otherwise backs off exponentially from 0.5 to 8 seconds. Set `max_retries=0` when you want your own policy, or `client.with_options(max_retries=5)` for one call.

```python
def safe_call(client, **params):
    try:
        return client.messages.create(**params)
    except anthropic.RateLimitError as e:    # 429
        raise RuntimeError(f"rate limited, retry-after={e.response.headers.get('retry-after')}, "
                           f"request-id={e.response.headers.get('request-id')}")
    except anthropic.APIStatusError as e:    # any other HTTP error, such as 402 or 400
        raise RuntimeError(f"{e.status_code} {e.body['error']['type']}")
    except anthropic.APIConnectionError:
        raise RuntimeError("network problem after the SDK's retries")
```

With scripted 429, 402 and 529 replies this printed the `retry-after` and request id, `402 billing_error` and `529 overloaded_error`. A scripted 529 with `max_retries=2` produced three attempts before raising `OverloadedError`.

> **Tip:** Checked against the official documentation on 2026-12-21: handling stop reasons, streaming messages, token counting, errors and API versions pages. SDK version 2.14.0.

::: deeper
**The `anthropic-version` header.** Every request needs it. The SDK sets it for you: version 2.14.0 sent `2026-10-21`, which the versions page lists as the latest. Within a version Anthropic keeps existing inputs and outputs but may add optional inputs, new output values and new enum members, so parse defensively: do not crash on an unknown block type or stop reason. The `2026-10-21` version removed `temperature`, `top_p` and `top_k` (400 on every model), made a `document` block inside an assistant message a 400, and made a `text` block with non-empty `citations` inside a user message a 400. Pin the SDK version in your lockfile and read the migration guide before moving.

**Which errors to retry.** Retry 429 (honour `retry-after`), 500, 529 and connection errors. Do not retry 400, 401, 403 or 404. A 429 can also mean a spend cap, which has no `retry-after` and keeps failing, and a 413 will not shrink by retrying. [Batch, Files and the usage and cost APIs](#claudeplatform) separates the 429 cases.

**Why stream even when you do not show text.** Long non-streaming requests risk timeouts and connection limits. The docs recommend streaming for long-running requests, and you can still wait for one complete object with `get_final_message()`.

> **Interview:** "Your agent loop sometimes returns an empty answer. What do you check?" First `stop_reason`: `max_tokens` means I cut it off, `refusal` means Claude declined and `stop_details` says the category, `pause_turn` means a server tool loop stopped and I must send the content back. Then the block list: with thinking on, the first block may be thinking, so I join only `text` blocks. An empty `end_turn` right after tool results usually means I added text next to the `tool_result` blocks. I also log the `request-id` header so I can raise a support ticket.
:::

::: check
?? Which stop reason is not an error and not a normal finish, and what do you do with `stop_details`?
`refusal`. It arrives as HTTP 200. Read `stop_details.category`, then change the prompt or retry on another model, but do not retry unchanged for `reasoning_extraction`.

?? What does the SDK do on a 429 by default?
It retries up to two more times, waiting `retry-after` if the header is present, otherwise using exponential backoff from 0.5 to 8 seconds, unless `x-should-retry` says otherwise. Set `max_retries` to change it.

?? Why can `count_tokens` not be used for a request that has the web search tool?
The endpoint rejects server tools (except the advisor tool), the MCP connector and `url` or `file` sources. For those, read `usage` in the real response.
:::

::: resources
- Docs: [Handling stop reasons](https://platform.claude.com/docs/en/build-with-claude/handling-stop-reasons) · each value and what to do
- Docs: [Streaming messages](https://platform.claude.com/docs/en/build-with-claude/streaming) · event flow, delta types, error recovery
- Docs: [Token counting](https://platform.claude.com/docs/en/build-with-claude/token-counting) · the count endpoint and its limits
- Docs: [Errors](https://platform.claude.com/docs/en/api/errors) · status codes, shapes, retries, request size limits
- Docs: [API versions](https://platform.claude.com/docs/en/api/versioning) · the `anthropic-version` header and version history
- Docs: [Working with messages](https://platform.claude.com/docs/en/build-with-claude/working-with-messages) · request and reply fields
- Repo: [anthropic-sdk-python](https://github.com/anthropics/anthropic-sdk-python) · helpers, error classes, streaming
:::

### Thinking, effort and task budgets

::: plain
Think of a senior engineer you can ask a question. For "what is the capital of France" they answer at once. For "why does our job fail on month ends" they stop and work it through first. Adaptive thinking lets Claude make that choice for each request. Effort is a dial on how hard it tries at all, thinking or not. A task budget is a rough fuel gauge for a long job with many steps, and `max_tokens` is the hard wall.
:::

**Adaptive thinking.** Set `thinking={"type": "adaptive"}`. Claude decides per request whether to think and for how long, so hard requests get reasoning and routine ones stay fast. You set no token budget, and the old `budget_tokens` mode (`type: "enabled"`) is not accepted on the current tiers. Thinking starts over on every request, so in a tool loop Claude may think before the first call, after a result, or not at all. Your code must handle replies with and without thinking blocks. With a forced `tool_choice`, the reply starts with the tool call and has no thinking.

What `thinking` accepts depends on the model. From the docs' per-model table, for the four current tiers:

| Model | No `thinking` field | `adaptive` | `disabled` | `between_tools` |
| --- | --- | --- | --- | --- |
| Fable 5.2 | adaptive | yes | 400 | 400 |
| Opus 5.6 | adaptive | yes | 400 | 400 |
| Sonnet 5.6 | adaptive | yes | 400 | 400 |
| Haiku 5.5 | adaptive | yes | off, at `high` or lower | 400 |

So on every current tier adaptive thinking is the default, and Haiku 5.5 is the only one where `disabled` works. `between_tools` is accepted only by the older Sonnet 5.5, at `high` or lower effort, and Sonnet 5.6 returns 400 for it; if your code ran Sonnet 5.5 with thinking off, omit the `thinking` field and start Sonnet 5.6 at `low` effort. You can ask the Models API instead of memorising: `capabilities.thinking.types.disabled.supported` and `between_tools.supported`.

**Seeing the thinking.** The `display` field of `thinking` is `"summarized"` or `"omitted"` (a third value, `"updates"`, needs the beta header `thinking-display-updates-2026-08-18`). All four current tiers default to `"omitted"`, so thinking blocks arrive with empty text. It changes what text the blocks hold, not what Claude generates, what you are billed or the signature. With `"omitted"` a stream sends no thinking text, so the answer starts sooner. To see how much thinking happened, read `usage.output_tokens_details.thinking_tokens`; thinking counts toward `max_tokens` even when its text is not returned. Pass assistant content back unchanged, thinking blocks included, when you continue a tool loop. On Opus 5.6 and Sonnet 5.6 this is enforced: if the system prompt, the tools or an earlier message changed and you send a thinking block back, the API returns a 400 "bound to a different conversation" by default, where Opus 5.5 and Sonnet 5.5 could accept the same request. With `display` set to `"summarized"` these two models also return each summary after the reasoning ends instead of streaming it, so a streaming client should expect a quiet wait.

**Effort.** `output_config={"effort": "..."}` takes `low`, `medium`, `high`, `xhigh` or `max`. It affects all output tokens, including tool calls and their arguments, so lower effort also means fewer and terser tool calls. It is a behaviour signal, not a token cap. Defaults: Opus 5.6, Sonnet 5.6 and Haiku 5.5 default to `medium`, while Fable 5.2 defaults to `high`, so a request without `effort` runs one level lower on Opus 5.6 than on Opus 5 and one level lower on Sonnet 5.6 than on Sonnet 5.5. All four support all five levels. At `xhigh` and `max` set a large `max_tokens`. Setting the effort to the model's default behaves exactly like omitting it.

```python
def ask(client, prompt, effort="medium", model="claude-opus-5-6", **extra):
    r = client.messages.create(model=model, max_tokens=16000,
        thinking={"type": "adaptive"}, output_config={"effort": effort},
        messages=[{"role": "user", "content": prompt}], **extra)
    thought = r.usage.output_tokens_details.thinking_tokens if r.usage.output_tokens_details else 0
    print(f"effort={effort} output={r.usage.output_tokens} thinking={thought}")
    return "".join(b.text for b in r.content if b.type == "text")

# Sonnet 5.6: thinking cannot be turned off, so low effort is the cheap setting
def ask_cheap(client, prompt):
    return client.messages.create(model="claude-sonnet-5-6", max_tokens=8000,
        thinking={"type": "adaptive"}, output_config={"effort": "low"},
        messages=[{"role": "user", "content": prompt}])
```

A scripted reply with 505 output tokens of which 163 were thinking printed `effort=medium output=505 thinking=163`. The scripted requests carried `{"type": "adaptive"}` with `{"effort": "medium"}` and with `{"effort": "low"}`.

[[fig:claudeplatform_controls]]

**Per-message effort (beta).** Changing the top-level `effort` between requests can invalidate the prompt cache. To change effort mid-conversation without that, send a system message with empty `content` and its own `output_config` inside `messages`, plus the beta header `mid-conversation-output-config-2026-07-01`. Fable 5.2, Opus 5.6, Sonnet 5.6 and Haiku 5.5 support it. Put the message after everything already sent and leave it in place on later requests. It fails with 400 if thinking is off (Haiku 5.5 with `disabled`).

```python
def cheaper_follow_up(client, history, question):
    return client.beta.messages.create(model="claude-opus-5-6", max_tokens=4096,
        betas=["mid-conversation-output-config-2026-07-01"],
        output_config={"effort": "high"},
        messages=[*history,
                  {"role": "system", "content": [], "output_config": {"effort": "low"}},
                  {"role": "user", "content": question}])
```

**Task budgets (beta).** A task budget tells Claude how many tokens it has for a whole agent loop: thinking, tool calls, tool results and output across many requests. Send the beta header `task-budgets-2026-03-13` and `output_config={"task_budget": {"type": "tokens", "total": 64000}}`. Claude gets a running countdown, injected on the server and visible only to the model, and wraps up gracefully as it runs low. The minimum `total` is 20,000. It is advisory: Claude can exceed it to finish an action, and `max_tokens` is still the hard cap. Too small a budget for the task can look like a refusal or an early stop. If your own code rewrites history, pass `remaining` so the countdown continues. Fable 5.2, Opus 5.6, Sonnet 5.6 and Haiku 5.5 support it; it is not available in Claude Code or Managed Agents (Managed Agents has session budgets).

```python
def with_budget(client, prompt):
    with client.beta.messages.stream(model="claude-opus-5-6", max_tokens=32000,
        betas=["task-budgets-2026-03-13"],
        output_config={"effort": "high", "task_budget": {"type": "tokens", "total": 64000}},
        messages=[{"role": "user", "content": prompt}]) as s:
        return s.get_final_message()
```

**Fast mode.** `speed="fast"` runs the same model with up to 2.5 times the output tokens per second, at a premium price. On the Claude API it is available for Fable 5.2 ($16 in, $80 out) and Opus 5.5 ($8 in, $40 out). Opus 5.6 costs the same in fast mode but has it only on the Google Cloud offerings, and a `speed="fast"` request to Opus 5.6 where it is not offered returns an error, so keep Opus 5.5 for this snippet. Fast mode speeds up output tokens per second, not the time to first token. `usage.speed` says `"fast"` or `"standard"`. It has its own rate limit and its own ramp limits, it is not available with the Batch API or a Priority Tier commitment, and falling back to standard speed is a prompt cache miss. Fast mode returns 429 when its limits are hit, so catch `RateLimitError` and retry without `speed` if latency matters less than an answer.

```python
def fast(client, prompt):
    r = client.messages.create(model="claude-opus-5-5", max_tokens=1024, speed="fast",
                               messages=[{"role": "user", "content": prompt}])
    return r.usage.speed          # "fast" or "standard"
```

All five snippets ran against a scripted server. The checks were on the request bodies: the beta header names, `output_config` with `task_budget`, the system message with empty content, and `speed: "fast"`. The scripted `usage.speed` came back as `fast`.

> **Tip:** Checked against the official documentation on 2026-12-21: adaptive thinking, thinking configuration, effort, per-message effort, task budgets and fast mode pages. Beta header names carry dates and can change, so copy them from the page.

::: deeper
**What thinking costs.** The usage example in the docs shows `thinking_tokens` as a part of `output_tokens`, and the docs say `display` does not change what you are billed. In other words you pay for the reasoning even when you do not see it. The levers are effort (the main one), the prompt (a line such as "answer directly" helps on some models, but the docs note that on Fable 5.2 and Haiku 5.5 a prompt does not reliably reduce thinking, so lower the effort instead; this was not rechecked for Sonnet 5.6) and `max_tokens` as the hard stop. Measure with `thinking_tokens` on a sample of real traffic before and after a change.

**Choosing a starting effort.** The docs' starting points: Opus 5.6 `medium`; Sonnet 5.6 `medium` (at `low` it uses fewer tokens but checks its work less, and `high` or `xhigh` come before `max`); Haiku 5.5 `medium`, with `low` for simple high-volume jobs (long agent prompts make it more likely to skip a check at `low`); Fable 5.2 `high`, with `xhigh` for the hardest long-running work and `max` only when time and tokens do not matter. Run an effort sweep on your own evals rather than carrying settings between models.

**Effort versus budget versus cap.** Effort shapes depth on each step. A task budget shapes breadth across the loop. `max_tokens` stops one request. For a hard cost ceiling you still need your own loop limit and a workspace spend limit (see [Batch, Files and the usage and cost APIs](#claudeplatform)). Track real spend by summing `usage` across the loop, as in [Production engineering, security and cost](#production).

> **Interview:** "How do you control the cost of a reasoning model in an agent?" Thinking is adaptive, so Claude decides per step. My main control is `effort`: I sweep `low` to `high` on my eval set and pick the cheapest level that holds quality. I log `thinking_tokens` from `usage` to see the spend. For long loops I add a task budget as a soft target and my own turn cap and `max_tokens` as the hard limits, and I hold the top-level effort constant in cached conversations, using per-message effort when I need to change it.
:::

::: check
?? Why does `thinking={"type": "disabled"}` fail on Opus 5.6, and what do you use to reduce thinking instead?
Opus 5.6 does not accept `disabled` and returns 400, because adaptive thinking is always on. Lower `output_config.effort`.

?? Is a task budget a hard limit?
No. It is advisory, with a minimum of 20,000 tokens, and Claude may exceed it. `max_tokens` is the hard per-request cap, so use both.

?? Why prefer per-message effort over changing the top-level effort between requests?
A top-level change can invalidate the prompt cache, while a per-message change keeps the earlier prefix intact. It needs the beta header and a supporting model.
:::

::: resources
- Docs: [Adaptive thinking](https://platform.claude.com/docs/en/build-with-claude/adaptive-thinking) · when Claude thinks and how to steer it
- Docs: [Thinking configuration](https://platform.claude.com/docs/en/build-with-claude/thinking/reference/configuration) · types by model, display defaults, output limits
- Docs: [Effort](https://platform.claude.com/docs/en/build-with-claude/effort) · levels, per-model defaults and recommendations
- Docs: [Per-message effort](https://platform.claude.com/docs/en/build-with-claude/effort-per-message) · change effort and keep the cache
- Docs: [Task budgets](https://platform.claude.com/docs/en/build-with-claude/task-budgets) · advisory budget for a whole loop
- Docs: [Fast mode](https://platform.claude.com/docs/en/build-with-claude/fast-mode) · speed, price, limits, fallback
- Blog: [Building effective agents](https://www.anthropic.com/engineering/building-effective-agents) · when an agent should think more
:::

### Prompt caching in practice

::: plain
Imagine a query that always starts by scanning the same 20 GB reference table. A result cache for that scan would save time and money on every later query that starts the same way. Prompt caching is that: Claude has already processed the start of your prompt, so if the next request begins with exactly the same text, it reads the stored work at a fraction of the price. Only the part that differs is processed again.
:::

**How it works.** The cache covers a prefix, built in the order `tools`, then `system`, then `messages`, up to the block you mark with `cache_control`. The default lifetime is 5 minutes, refreshed free of charge each time the prefix is read, measured from the start of the request that wrote or read it. A 1-hour lifetime costs more. You can opt in two ways. **Automatic caching** puts one `cache_control` field at the top level of the request, and the breakpoint moves to the last cacheable block as a conversation grows. **Explicit breakpoints** put `cache_control` on individual blocks, up to four per request. Prompt caching works on all active Claude models, and the only cache type is `ephemeral`.

**Prices.** From the pricing page: a 5-minute write costs 1.25 times the base input price, a 1-hour write costs 2 times, and a read costs a small fraction that depends on the model: 0.025 times on Fable 5.2, 0.05 times on Opus 5.6 and Sonnet 5.6, and 0.1 times on other models such as Haiku 5.5. Breakpoints themselves are free. In dollars per MTok:

| Model | Input | 5m write | 1h write | Read |
| --- | --- | --- | --- | --- |
| Fable 5.2 | $8 | $10 | $16 | $0.20 |
| Opus 5.6 | $4 | $5 | $8 | $0.20 |
| Sonnet 5.6 | $2 | $2.50 | $4 | $0.10 |
| Haiku 5.5 (up to 100,000 tokens) | $0.10 | $0.125 | $0.20 | $0.01 |

The docs note the 5-minute cache pays off after one read and the 1-hour cache after two.

[[fig:claudeplatform_cacheprefix]]

**Minimum size and the lookup rule.** Each model has a minimum cacheable prompt length. For all four current tiers it is 512 tokens. A shorter prompt is processed without caching and without an error, so check the usage fields. Cache writes happen only at your breakpoint, and on a later request the system looks backward from each breakpoint for an entry that an earlier request wrote, checking at most 20 blocks. That has two consequences. First, put the breakpoint on the last block that is identical across requests. A breakpoint on a block that holds a timestamp or the user question never matches, so you pay for a write every time and never get a read. Second, in a long conversation where one request adds 20 or more blocks, add a second breakpoint closer to the end so the lookup can find the earlier write. An entry becomes available only after the first response starts, so wait for the first reply before you fire parallel requests that should share it.

```python
RUNBOOK = "...a long, stable system prompt of runbooks..."

def ask(client, question, model="claude-sonnet-5-6", ttl=None):
    cc = {"type": "ephemeral"} if ttl is None else {"type": "ephemeral", "ttl": ttl}   # ttl: "1h"
    return client.messages.create(
        model=model, max_tokens=1024,
        system=[{"type": "text", "text": RUNBOOK, "cache_control": cc}],   # end of the static part
        messages=[{"role": "user", "content": question}])                 # changing part comes after

def automatic(client, history):
    # one top-level field: the breakpoint follows the last cacheable block as the chat grows
    return client.messages.create(model="claude-sonnet-5-6", max_tokens=1024,
                                  cache_control={"type": "ephemeral"}, messages=history)

def prewarm(client):
    # max_tokens=0 writes the cache and returns no output (not allowed with stream or in a batch)
    return client.messages.create(model="claude-sonnet-5-6", max_tokens=0,
        system=[{"type": "text", "text": RUNBOOK, "cache_control": {"type": "ephemeral"}}],
        messages=[{"role": "user", "content": "warm up"}])
```

**Reading the usage fields.** Three numbers describe the input: `cache_creation_input_tokens` (written now), `cache_read_input_tokens` (read now) and `input_tokens`, which counts only the tokens after the last breakpoint, not all input. Total input is the sum of the three. A `cache_creation` object splits writes into `ephemeral_5m_input_tokens` and `ephemeral_1h_input_tokens`. If both cache numbers are 0 after you set a breakpoint, the prompt was probably below the minimum, or the prefix changed.

```python
# USD per million tokens from the pricing page: input, 5m write, 1h write, read, output
PRICE = {
    "claude-fable-5-2":  (8.00, 10.00, 16.00, 0.20, 40.00),
    "claude-opus-5-6":   (4.00,  5.00,  8.00, 0.20, 20.00),
    "claude-sonnet-5-6": (2.00,  2.50,  4.00, 0.10, 10.00),
    "claude-haiku-5-5":  (0.10, 0.125,  0.20, 0.01,  0.50),   # prompts up to 100,000 tokens only
}

def cost_usd(model, u):
    i, w5, w1, rd, out = PRICE[model]
    cc = u.cache_creation
    w5_tok = cc.ephemeral_5m_input_tokens if cc else u.cache_creation_input_tokens
    w1_tok = cc.ephemeral_1h_input_tokens if cc else 0
    return (u.input_tokens * i + w5_tok * w5 + w1_tok * w1
            + u.cache_read_input_tokens * rd + u.output_tokens * out) / 1_000_000
```

**A before and after.** The numbers here are scripted, not measured on a live account, but the arithmetic is the real price table. A 20,000-token runbook prefix on Sonnet 5.6, ten requests, each with 50 fresh input tokens and 300 output tokens. The first request wrote the cache and the next nine read it. Summing `cost_usd` over the ten scripted responses gave $0.0990. Without caching, ten requests of 20,050 input tokens at $2 and 300 output tokens at $10 cost $0.4310. That is 77 percent cheaper: one write at 1.25 times, nine reads at 0.05 times, and the same output cost. Run the same loop on your own prompt with a real key and compare `usage` from your account to see your real number.

[[fig:claudeplatform_cachecost]]

**Caching and rate limits.** On the Claude API the default input-tokens-per-minute (ITPM) limits count only uncached input. `input_tokens` and `cache_creation_input_tokens` count toward ITPM, while `cache_read_input_tokens` does not. The docs' example: a 2,000,000 ITPM limit with an 80 percent hit rate can process about 10,000,000 input tokens per minute. Ramp limits also ignore cache reads. So caching raises your effective throughput as well as lowering the bill.

> **Pitfall:** Changing something earlier in the prompt breaks the prefix. Changing tool definitions invalidates the whole cache. Toggling web search or citations, switching `speed`, changing `tool_choice`, adding or removing images, or changing the thinking configuration or `effort` each invalidates part of it (see the table in the docs). Keep tools and the system prompt fixed within a conversation, and use per-message effort if you must change effort.

> **Tip:** Checked against the official documentation on 2026-12-21: prompt caching, pricing and rate limits pages. A 1-hour entry uses `{"type": "ephemeral", "ttl": "1h"}`; 1-hour entries must come before 5-minute entries in a request that mixes them.

::: deeper
**Pre-warming.** To remove the cold-start cost on the first user request, send a request with `max_tokens: 0` and the breakpoint on the shared prefix. The API writes the cache, returns an empty `content` array with `stop_reason: "max_tokens"` and bills no output tokens. It is rejected with `stream: true`, forced tool choice (`any` or a named tool), structured outputs and inside a batch. Use the same thinking and effort settings as the follow-up, because they are rendered into the prefix. Repeat at least every 5 minutes, or use the 1-hour cache for longer gaps.

**Thinking and tools.** Thinking blocks cannot carry `cache_control` themselves, but earlier ones stay in the cached prefix, count as input tokens when read from cache, and on the current tiers (every Fable, Opus 4.5 and later, Sonnet 4.6 and later, and Haiku 5.5) are preserved even when you add non-tool-result user content. Tool results and `tool_use` blocks can be cached. In languages that randomise JSON key order, an unstable order in a `tool_use` input breaks the match.

**Where caches live.** Caches are isolated per organization and, on the Claude API, Claude Platform on AWS and Microsoft Foundry, per workspace. Matching must be exact. Prompt caching changes no output tokens: the reply is the same as without it. In batches, hits are best effort, with the docs citing 30 to 98 percent, so put identical `cache_control` blocks in every request and use the 1-hour TTL.

> **Interview:** "Your caching saves nothing. How do you debug it?" I read `cache_creation_input_tokens` and `cache_read_input_tokens` from `usage`. Both zero means the prefix is under the 512-token minimum or no breakpoint applied. Writes on every request and no reads means the prefix changes: a timestamp or the user message sits before the breakpoint, or tools, `tool_choice`, images, thinking settings or effort changed. I move the breakpoint to the end of the stable part, keep those settings constant, and check requests land within the 5-minute lifetime or switch to the 1-hour TTL.
:::

::: check
?? A request has a 100,000-token cached prefix and a 50-token question. What is `input_tokens`?
50. It counts only tokens after the last breakpoint. The 100,000 appear in `cache_read_input_tokens` (or `cache_creation_input_tokens` on the first request).

?? Do cache reads count toward the ITPM rate limit?
No. Only `input_tokens` and `cache_creation_input_tokens` count, which is why caching raises effective throughput.

?? Why does a breakpoint on the final user message give no cache reads?
Writes happen only at the breakpoint and the hash covers everything up to it. The user message changes every request, so the hash never matches an earlier write. Put the breakpoint on the last stable block.
:::

::: resources
- Docs: [Prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) · breakpoints, TTLs, invalidation, pre-warming, minimums
- Docs: [Pricing](https://platform.claude.com/docs/en/about-claude/pricing) · cache write and read prices per model
- Docs: [Rate limits](https://platform.claude.com/docs/en/api/rate-limits) · cache-aware ITPM and ramp limits
- Docs: [Context windows](https://platform.claude.com/docs/en/build-with-claude/context-windows) · how input counts against context
- Blog: [Effective context engineering for AI agents](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents) · why a stable prefix matters
- Repo: [anthropic-sdk-python](https://github.com/anthropics/anthropic-sdk-python) · usage types and examples
:::

### Batch, Files and the usage and cost APIs

::: plain
Not every job needs an answer right now. A nightly backfill of 50,000 documents is like a batch ETL job: hand the whole set to the service, come back later, and pay half. Files you reuse often are like a staged table: upload once, refer to it by id. And the usage and cost API is the billing table: it tells you who spent what, so a runaway agent shows up on a dashboard and not on the invoice.
:::

**Message Batches.** `client.messages.batches.create(requests=[...])` takes a list of requests, each with a unique `custom_id` (1 to 64 characters of letters, digits, hyphen or underscore) and the normal Messages parameters in `params`. All usage is 50 percent of the standard price, for input and output: Opus 5.6 is $2 and $10 per MTok in a batch, Sonnet 5.6 $1 and $5, Fable 5.2 $4 and $20, and Haiku 5.5 $0.05 and $0.25 up to 100,000 prompt tokens. A batch holds up to 100,000 requests or 256 MB, whichever comes first. Most batches finish within an hour; a batch that is not done in 24 hours expires. Results can be downloaded for 29 days after creation, batches are scoped to a workspace, and batches are not eligible for zero data retention. Batch and cache discounts stack, but cache hits are best effort.

Most Messages features work in a batch: vision, tools including server tools, system prompts, multi-turn and thinking. These do not: `stream: true`, `speed` (fast mode), `fallbacks`, `max_tokens: 0` and async tool results. The API checks each request's `params` when the batch ends, not on submission, so test one request shape on the normal Messages API first. A batch result has one of four types: `succeeded`, `errored`, `canceled` or `expired`. You are not billed for the last three. Results come back in any order, so match by `custom_id`.

[[fig:claudeplatform_batchflow]]

```python
import time

MODEL = "claude-haiku-5-5"

def submit(client, items):
    """items: {custom_id: prompt}. custom_id must match ^[a-zA-Z0-9_-]{1,64}$ and be unique."""
    return client.messages.batches.create(requests=[
        {"custom_id": cid, "params": {"model": MODEL, "max_tokens": 512,
                                      "messages": [{"role": "user", "content": prompt}]}}
        for cid, prompt in items.items()])

def wait_and_collect(client, batch_id, poll_seconds=30):
    while (b := client.messages.batches.retrieve(batch_id)).processing_status != "ended":
        time.sleep(poll_seconds)
    out, retry = {}, []
    for item in client.messages.batches.results(batch_id):   # order is not guaranteed
        r = item.result
        if r.type == "succeeded":
            out[item.custom_id] = "".join(x.text for x in r.message.content if x.type == "text")
        elif r.type == "errored" and r.error.error.type != "invalid_request_error":
            retry.append(item.custom_id)                     # server-side error: safe to send again
        else:                                                # invalid request, expired or canceled
            print("not retried:", item.custom_id, r.type)
    return out, retry, b.request_counts
```

Against a scripted batch with three results (two succeeded in reverse order, one server-side error) this returned both answers keyed by id, `['c']` to retry, and the request counts. The batch results SDK method needs `results_url` on the retrieved batch, so call it only after `ended`.

**The Files API.** Upload a file once and refer to it by `file_id` in later requests, instead of resending bytes. It is generally available, so use `client.files`, not `client.beta.files`, and send no beta header. The limit is 500 MB per file and 1 TB per organization. Files cannot be changed after upload. You can set `expires_in_seconds` between 3,600 (1 hour) and 7,776,000 (90 days). PDF and plain text go in `document` blocks, images in `image` blocks, and datasets for the code execution tool in `container_upload` blocks. Files you upload cannot be downloaded again; only files that skills or the code execution tool create can. Files belong to a workspace, not to a user or a conversation, and any API key with access to the workspace can read them. For a multi-tenant product the docs advise one workspace per tenant, and never to accept file ids from untrusted sources.

```python
import pathlib

def upload_and_ask(client, path, question):
    f = client.files.upload(file=pathlib.Path(path), expires_in_seconds=24 * 3600)
    r = client.messages.create(model="claude-sonnet-5-6", max_tokens=1024, messages=[{"role": "user", "content": [
        {"type": "document", "source": {"type": "file", "file_id": f.id}},
        {"type": "text", "text": question}]}])
    return f.id, r
```

The scripted run returned the scripted `file_...` id, the request body held `{"type": "document", "source": {"type": "file", "file_id": ...}}`, and no beta header was sent for the upload.

**Usage and cost reporting.** The Usage and Cost Analytics API is in beta, with `GET /v1/organizations/analytics/usage` for tokens and requests and `GET /v1/organizations/analytics/cost` for USD. It needs an Admin API credential, which means a Console organization (an individual Console account must first create an organization, and the Team plan cannot use the Admin API). The SDK sends the beta header `analytics-usage-cost-2026-08-24` for you. You group by up to five dimensions such as `model`, `workspace_id`, `api_key_id`, `service_tier` or `actor`, and split by time with `1m`, `1h` or `1d` buckets. A request spans at most 31 days. Data usually arrives within 4 hours and can take up to 24, and the response says when in `data_refreshed_at`. Cost rows hold `amount` (after discounts) and `list_amount` as decimal strings in cents.

```python
def spend_by_model(admin_client, start, end):
    rows = admin_client.beta.organization.analytics.cost.list(
        starting_at=start, ending_at=end, group_by=["model"], time_bucket_width="1d")
    return [(row.group.model, row.cost.amount) for row in rows]   # amount: decimal string in cents
```

A scripted cost page returned `[('claude-opus-5-6', '41280.000000')]`, which the docs say is $412.80 USD, and the beta header was set automatically.

**Workspaces, spend limits and ramp limits.** Workspaces are the unit for keys, files, batches, caches and limits. Each organization has a default workspace and up to 1,000 more. You can cap monthly spend and set rate limits per workspace, but a workspace limit can only lower the organization limit. Each tier also has a monthly spend cap: $500 on Start, $1,000 on Build and $200,000 on Scale. These produce different errors.

[[fig:claudeplatform_429]]

A tier spend cap is a 429 `rate_limit_error` with `error.details.error_code` of `enforced_spend_limit_reached` and no `retry-after`, and it lasts until 00:00 UTC on the first of the next month unless you get a higher limit. A spend limit you set yourself is a 400 `invalid_request_error`. A ramp limit is a 429 with error code `ramp_limit_exceeded`: after a sharp rise in usage you can hit a 429 while under your rate limits, so hold traffic where it works and grow by at most one step a minute. The Batches API is not subject to ramp limits. The Python SDK has a class for each: `EnforcedSpendLimitReachedError` and `RampLimitExceededError` are subclasses of `RateLimitError`.

```python
def classify_429(e: anthropic.RateLimitError):
    if isinstance(e, anthropic.EnforcedSpendLimitReachedError):
        return "spend cap: retrying will not help until access resumes"
    if isinstance(e, anthropic.RampLimitExceededError):
        return "ramp limit: hold traffic, then grow by one step a minute"
    return f"rate limit: wait {e.response.headers.get('retry-after', '?')} s"
```

Three scripted 429 replies mapped to the three branches.

> **Tip:** Checked against the official documentation on 2026-12-21: batch processing, Files API, usage and cost analytics, workspaces, rate limits and errors pages. Rate limit numbers per model and tier are on the Console rate limits page and change, so read them there.

::: deeper
**When to batch.** Evaluation runs, backfills, classification of a data lake extract and nightly summaries are good fits, as in [Data engineering agents](#dataagents) and [Evaluating agents](#eval). Anything a person waits for is not. Split very large sets into several batches so one failure does not hold everything. Use meaningful `custom_id` values, for example `table|row_id`, so you can join results back with SQL. Batches can slightly exceed a workspace spend limit because of concurrency, so do not rely on the limit as a hard stop for them.

**Rate-limit headers.** Responses carry `anthropic-ratelimit-requests-*`, `input-tokens-*`, `output-tokens-*` and `tokens-*` headers with `limit`, `remaining` and `reset`, and fast mode has its own `anthropic-fast-*` set. Limits use a token bucket, so capacity refills continuously, and a short burst can trip a limit even when the per-minute average is fine. Export these headers as metrics. See [Production engineering, security and cost](#production).

**Workspace isolation.** The Files API, batches and caches are per workspace. Cloud partners differ: on Claude Models on Google Cloud (Anthropic managed) an IAM role applies to every workspace in a project, so check the workspace page before you depend on isolation there.

> **Interview:** "You must label 2 million support tickets. How do you do it cheaply and safely?" Use the Message Batches API: it is half price, I would split into batches under 100,000 requests, use a small model like Haiku 5.5 with a cached shared instruction prefix and the 1-hour TTL, and give each request a `custom_id` that is the ticket id. I poll until `ended`, match results by `custom_id` since order is not guaranteed, retry only `errored` results that are not `invalid_request_error`, and track the spend with the cost API grouped by model and workspace. I run one request shape through the normal API first, because batch validation errors show up only when the batch ends.
:::

::: check
?? A batch finishes and the results are not in the order you sent. Is that a bug?
No. Results can come back in any order. Match each one to its request by `custom_id`.

?? Your service starts getting 429s with no `retry-after` header and retries do not help. What is likely wrong?
You probably reached your tier's monthly spend cap. The error code is `enforced_spend_limit_reached`, access resumes at 00:00 UTC on the first of the next month, and a higher limit is the only quicker fix.

?? Why would a multi-tenant app create one workspace per tenant when using the Files API?
Files are scoped to a workspace, and any key with access can read all files in it. The workspace is the isolation boundary.
:::

::: resources
- Docs: [Batch processing](https://platform.claude.com/docs/en/build-with-claude/batch-processing) · limits, pricing, results, cancel, extended output
- Docs: [Files API](https://platform.claude.com/docs/en/build-with-claude/files) · upload, reference, limits, expiry
- Docs: [Usage and Cost Analytics API](https://platform.claude.com/docs/en/manage-claude/usage-cost-analytics-api) · group, filter and bucket spend
- Docs: [Workspaces](https://platform.claude.com/docs/en/manage-claude/workspaces) · keys, limits and isolation
- Docs: [Rate limits](https://platform.claude.com/docs/en/api/rate-limits) · spend caps, ramp limits, headers
- Docs: [Rate Limits API](https://platform.claude.com/docs/en/manage-claude/rate-limits-api) · read limits and set workspace limits in code
- Docs: [Errors](https://platform.claude.com/docs/en/api/errors) · error codes and SDK classes
:::

## Tools and features Claude brings

The second group is about what you can hand to Claude instead of building yourself. Some tools run in your code, some run on Anthropic's servers, and some are definitions Anthropic wrote that you still run. Knowing which is which decides who pays, who can break and who must be trusted.

The topics run from the ordinary tool you define, to the tools Anthropic runs for you (search, fetch, code execution), to scaling many tools, to the tools with Anthropic-written schemas that you execute, to structured output and long-context control, and finally to remote MCP servers and Agent Skills. The agent loop itself is in [Tools and function calling](#tools), and the protocol behind MCP is in [Model Context Protocol](#mcp).

### Client tools and the tool runner

::: plain
A client tool is a function you wrote that Claude can ask for. Claude never runs it. It writes down the name and the arguments, you run the function, and you send the answer back, like a restaurant order. The tool runner is the waiter who carries orders back and forth until the guest stops ordering.
:::

**Three kinds of tool, one array.** Everything goes into `tools`. A client tool runs in your code. A server tool, such as web search, runs on Anthropic's servers. A third group has a schema Anthropic wrote and trained Claude on, but your code runs it (memory, bash, text editor, computer use). This topic is about the first kind.

[[fig:claudeplatform_toolkinds]]

**What a definition holds.** The required parts are `name`, `description` and `input_schema`. The docs say the description matters most: what the tool does, when to use it, what it returns, what each parameter means. Optional properties: `cache_control`, `strict`, `defer_loading`, `allowed_callers` (both in the third topic), `input_examples` (example inputs that must be valid against the schema) and `eager_input_streaming` (user-defined tools only).

**Strict tool use.** Add `"strict": True` and the tool name and `input` always match your schema. Without it Claude can send `"2"` for `2`. The schema subset is small: objects need `additionalProperties: false`, and recursive schemas, `oneOf`, `minimum` and `maxLength` are rejected. The schema is cached for up to 24 hours, so keep patient data out of property names and enum values. It works on all current models and every tool except `mcp_toolset` and the computer and browser toolsets.

**tool_choice.** Four settings: `auto` (the default when tools are present), `any` (must call one tool of its choice), `tool` with a name (must call that one) and `none`. A forced call starts with the `tool_use` block, with no text and no thinking before it. Check the model first: the docs list Fable 5.2, Opus 5.6 and Sonnet 5.6 (and Opus 5.5 and Sonnet 5.5) as returning a 400 for `any` and `tool`, so on those keep `auto` and use `strict` or structured outputs. The other models, such as Haiku 5.5, accept it with adaptive thinking and error with the older manual `budget_tokens` thinking. Combine `any` with `strict` to guarantee both a call and a valid input. Changing `tool_choice` between requests invalidates cached messages. Having tools adds a hidden system prompt of 286 input tokens on Opus 5.5, Sonnet 5.5 and Haiku 5.5 with `auto` or `none` (the docs' figure, not rechecked for the 5.6 models).

**Parallel calls.** One response can hold several `tool_use` blocks. Run independent reads concurrently and anything that changes state one by one. Then answer all of them in one user message: one `tool_result` per call, matched by `tool_use_id`, all before any text. If a call fails, set `is_error: true` and say why.

```python
import anthropic

client = anthropic.Anthropic()
MODEL = "claude-sonnet-5-6"

GET_ORDER = {
    "name": "get_order",
    "description": "Look up one order by id. Returns status and total, plus line items "
                   "if include_items is true. Use when the user names an order.",
    "strict": True,                       # tool name and input always match the schema
    "input_schema": {
        "type": "object",
        "properties": {
            "order_id": {"type": "string", "description": "e.g. A-1042"},
            "include_items": {"type": "boolean"},
        },
        "required": ["order_id"],
        "additionalProperties": False,
    },
    "input_examples": [{"order_id": "A-1042", "include_items": True}],
}

def run_turn(messages, handlers, tools):
    """Run every tool_use block; send all results back in ONE user message."""
    while True:
        r = client.messages.create(model=MODEL, max_tokens=1024, tools=tools, messages=messages)
        messages.append({"role": "assistant", "content": r.content})
        if r.stop_reason != "tool_use":
            return r
        results = []
        for b in r.content:
            if b.type != "tool_use":
                continue
            try:
                out, err = handlers[b.name](**b.input), False
            except Exception as e:                  # tell Claude, do not crash
                out, err = f"{type(e).__name__}: {e}", True
            results.append({"type": "tool_result", "tool_use_id": b.id,
                            "content": out, "is_error": err})
        messages.append({"role": "user", "content": results})
```

With a scripted reply of two parallel calls, one of which raised, the loop sent one user message with two results, the second marked `is_error`, and then returned the final text.

**The tool runner.** The SDK can write that loop. In Python it is `client.beta.messages.tool_runner(...)`, and `@beta_tool` builds the schema from your type hints and docstring (`@beta_async_tool` for the async client). Iterating yields each model response while the runner runs the tools between turns. `until_done()` returns the last message and `max_iterations` caps the loop. If a tool raises, the runner sends the error back with `is_error: true`. To inspect or rewrite a result, call `generate_tool_call_response()` and then `append_messages()`, which tells the runner you manage history. Use a manual loop when a human must approve a call.

```python
import json
import anthropic
from anthropic import beta_tool

client = anthropic.Anthropic()

@beta_tool
def get_order(order_id: str, include_items: bool = False) -> str:
    """Look up one order by id.

    Args:
        order_id: Order id such as A-1042
        include_items: Also return the line items
    """
    return json.dumps({"order_id": order_id, "status": "shipped", "total": 42.5})

runner = client.beta.messages.tool_runner(
    model="claude-sonnet-5-6", max_tokens=1024, max_iterations=6,
    tools=[get_order],
    messages=[{"role": "user", "content": "Where is order A-1042?"}],
)
for message in runner:               # one iteration per model response; tools run in between
    print(message.stop_reason)
final = runner.until_done()          # or skip the loop and take the last message
```

The scripted run took two requests: the runner ran `get_order` after the first and stopped after the second.

**Async tools.** A test run can take minutes, and meanwhile Claude gets no results, not even from faster tools in the same turn. With async tools you answer a slow call at once with a `tool_result` whose `status` is `"running"`, and Claude keeps working. When the job ends you send a normal `tool_result` for the same `tool_use_id` in a later user message. When Claude has nothing to do until a result arrives, it calls the `wait` tool, which you declare as `{"type": "wait_20261101", "name": "wait", "max_wait_seconds": 600}` and keep in `tools` on every later request. You answer a wait call with a plain result. The API keeps no connection open and no timer, so you run the work and enforce limits. Fable 5.2, Opus 5.6, Sonnet 5.6 and Haiku 5.5 are supported. The tool runner does not support async tools.

[[fig:claudeplatform_async]]

```python
WAIT = {"type": "wait_20261101", "name": "wait", "max_wait_seconds": 600}   # keep it in every request

def running(tool_use_id, job_id):
    """First result for a slow call: the call stays open."""
    return {"type": "tool_result", "tool_use_id": tool_use_id, "status": "running",
            "content": f"Started job {job_id}. The tests are still running."}

def answer_wait(tool_use_id, late_result_ready, seconds=0):
    text = "A result arrived." if late_result_ready else f"No news. The wait ended after {seconds} seconds."
    return {"type": "tool_result", "tool_use_id": tool_use_id, "content": text}

# Later, after Claude has replied: a normal tool_result with the same tool_use_id is the final result.
```

The helpers built these payloads. The conversation flow was not run against a live model.

> **Tip:** Checked against the official documentation on 2026-12-21: tool reference, define tools, strict tool use, parallel tool use, tool runner and the async tools pages. The loop and runner ran with `anthropic` 2.14.0 against a scripted transport. Whether Claude calls `wait` at the right time was not tested.

::: deeper
**Write the description like an onboarding note.** Claude decides from the text, so say what the tool does not return too.

**Late results are untrusted.** The async pages say to treat late results as outside data and to enforce approval for risky steps (a deploy, a payment) in your own code. See [Production engineering, security and cost](#production).

> **Interview:** "What does `strict` add over a good schema?" With `strict: true` the API constrains decoding, so the tool name and input always match and you need no validate-and-retry code. The price is a smaller schema subset. On Haiku 5.5 you can combine it with `tool_choice: any` to also guarantee a call; Fable, Opus and Sonnet return a 400 for forced tool use, so there rely on the prompt and check for the call in your code.
:::

::: check
?? A response has three `tool_use` blocks. How many user messages do you send back and what goes in them?
One user message, with three `tool_result` blocks matched by `tool_use_id`, placed before any text.

?? Why can a forced `tool_choice` surprise you?
Claude writes no text or thinking first, it errors with manual `budget_tokens` thinking, and changing it invalidates cached messages.

?? Why use the `wait` tool instead of ending the turn while a job runs?
It tells your loop that Claude is idle while a call still runs, so you hold and deliver the late result. Ending the turn is allowed, but your loop must then continue on its own.
:::

::: resources
- Docs: [Tool reference](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-reference) · every tool type, beta header and common property
- Docs: [Define tools](https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools) · descriptions, input examples and tool_choice
- Docs: [Strict tool use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/strict-tool-use) · guaranteed inputs
- Docs: [Parallel tool use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/parallel-tool-use) · several calls at once
- Docs: [Tool runner](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-runner) · SDK loop, errors, streaming
- Docs: [Async tools](https://platform.claude.com/docs/en/agents-and-tools/tool-use/async-tools) · running results and the wait tool
:::

### Server tools: search, fetch and code execution

::: plain
A server tool is a service Anthropic runs for you. You switch it on with one line, Claude uses it inside the same request, and the answer comes back with the work done. It is like asking a colleague who checks the web and runs a spreadsheet before they reply, instead of handing you a to-do list.
:::

**The server-side loop.** For these tools Claude calls, the API runs the tool and Claude continues, all inside one request. The response holds `server_tool_use` blocks (what Claude asked for) and result blocks (what came back), followed by text. You never answer a `srvtoolu_` id. On a long turn the API can pause that loop and end the response with `stop_reason: "pause_turn"`. You append the assistant content unchanged and send the request again to resume.

[[fig:claudeplatform_serverloop]]

**Web search.** Type strings: `web_search_20250305` (basic), `web_search_20260209` (adds dynamic filtering) and `web_search_20260318` (adds control over what the response includes). No beta header. Dynamic filtering means Claude writes code that trims results before they reach the context window, so on the newer versions `allowed_callers` defaults to `["code_execution_20260120"]`. Set `["direct"]` for plain search, which models without programmatic tool calling require. `max_uses` caps searches per turn, and a failed search counts. `allowed_domains` or `blocked_domains` (never both) take bare domains, and `user_location` takes at least one of `city`, `region`, `country` or `timezone`. Results carry `encrypted_content` that you must send back unchanged, and citations are always on. Search costs $10 per 1,000 searches plus the tokens of the results, and a failed search is not billed. An admin can switch it off in the Console, and then requests with the tool fail with a 400.

**Web fetch.** Types `web_fetch_20250910`, `web_fetch_20260209` (dynamic filtering), `web_fetch_20260309` (adds `use_cache`, so `false` forces a fresh copy) and `web_fetch_20260318` (adds `response_inclusion`). It reads a page or PDF you point to, with `max_uses`, `allowed_domains`, `blocked_domains`, `max_content_tokens` and optional `citations: {"enabled": true}`. Security rule: it can only fetch URLs that already appeared in the conversation (user messages, client tool results, earlier search or fetch results), not ones that appear only in Claude's own output or your system prompt. That stops Claude from being talked into sending data to a URL it invented. There is no extra charge beyond tokens.

**Code execution.** `code_execution_20250825` (Bash and file operations), `code_execution_20260120` (adds programmatic tool calling and Python state that persists) and `code_execution_20260521` (same runtime, tells Claude about the 90-second limit per Python cell in programmatic tool calling). No beta header. The container has 5 GiB of memory, 5 GiB of disk and 1 CPU, no internet and only pre-installed libraries. Upload data with the Files API and a `container_upload` block. Files Claude saves to `$OUTPUT_DIR` come back as `file_id`s that you download with the Files API. Pass `container=r.container.id` to keep files for the next request. Containers expire 30 days after creation. Code execution is free with web search or fetch `20260209` or later. On its own, each organisation gets 1,550 free hours a month, then $0.05 per hour per container with a five-minute minimum. It is not zero-data-retention eligible, because container data is kept up to 30 days.

```python
import anthropic

client = anthropic.Anthropic()
MODEL = "claude-opus-5-6"
TOOLS = [
    {"type": "web_search_20260318", "name": "web_search", "max_uses": 3,
     "allowed_domains": ["platform.claude.com"]},          # allowed_domains OR blocked_domains
    {"type": "web_fetch_20260318", "name": "web_fetch", "max_uses": 2,
     "citations": {"enabled": True}, "max_content_tokens": 20000},
]

def research(question, max_resumes=5):
    messages = [{"role": "user", "content": question}]
    for _ in range(max_resumes):
        r = client.messages.create(model=MODEL, max_tokens=4096, tools=TOOLS, messages=messages)
        if r.stop_reason != "pause_turn":              # server loop hit its cap: resume it
            break
        messages.append({"role": "assistant", "content": r.content})
    text, urls = "", set()
    for b in r.content:
        if b.type == "text":
            text += b.text
            for c in b.citations or []:
                if c.type == "web_search_result_location":
                    urls.add(c.url)
    return text, sorted(urls), r.usage.server_tool_use     # web_search_requests, web_fetch_requests
```

```python
from pathlib import Path
import anthropic

client = anthropic.Anthropic()
CODE = {"type": "code_execution_20250825", "name": "code_execution"}

f = client.files.upload(file=Path("sales.csv"))
r = client.messages.create(
    model="claude-sonnet-5-6", max_tokens=4096, tools=[CODE],
    messages=[{"role": "user", "content": [
        {"type": "text", "text": "Plot revenue by month. Copy the chart into $OUTPUT_DIR."},
        {"type": "container_upload", "file_id": f.id}]}])

def output_file_ids(message):
    ids = []
    for b in message.content:
        if b.type == "bash_code_execution_tool_result" and b.content.type == "bash_code_execution_result":
            ids += [o.file_id for o in b.content.content if o.type == "bash_code_execution_output"]
    return ids

for fid in output_file_ids(r):
    meta = client.files.retrieve_metadata(fid)
    client.files.download(fid).write_to_file(meta.filename)

# same container, files still there, next question:
r2 = client.messages.create(model="claude-sonnet-5-6", max_tokens=4096, tools=[CODE],
                            container=r.container.id,
                            messages=[{"role": "user", "content": "Now add a trend line."}])
```

The scripted runs showed three things. A `pause_turn` reply made `research` send a second request that began with the assistant turn, and the final call returned the cited URL and `web_search_requests=1`. The code execution flow made five calls in order: upload, message, file metadata, download and a second message that carried `container_abc`. The downloaded file landed next to the upload.

**Citations and your own search results.** Anthropic's citations feature works for any document you send with `citations: {"enabled": true}` and for `search_result` blocks, the right shape for your own retrieval (RAG). Return `search_result` blocks (`source`, `title`, `content` as text blocks) inside a tool result, or put them straight into a user message, and Claude cites them with `search_result_location` entries holding `source`, `title`, `cited_text` and the block indices. Every result in a request must use the same `citations` setting. The `cited_text` field does not count toward output tokens. Citations cannot be combined with `output_config.format`: the API returns a 400. See [Context engineering, memory and RAG](#memory) for the retrieval side.

```python
def kb_results(tool_use_id, hits):
    """Return your own retrieval hits so Claude can cite them like web results."""
    return {"type": "tool_result", "tool_use_id": tool_use_id, "content": [
        {"type": "search_result", "source": h["url"], "title": h["title"],
         "content": [{"type": "text", "text": h["text"]}],
         "citations": {"enabled": True}}          # same setting on every result in the request
        for h in hits]}

def sources(message):
    return [(c.title, c.source, c.cited_text)
            for b in message.content if b.type == "text"
            for c in (b.citations or []) if c.type == "search_result_location"]
```

> **Tip:** Checked against the official documentation on 2026-12-21: tool reference, web search, web fetch, code execution, citations, search results and pricing. On 2026-12-23 the supported-model lists of web search, web fetch, code execution, memory and the tool-definition page were read again for the move to Opus 5.6 and Sonnet 5.6, and both are listed on each. The other pages were not reread. The snippets ran with `anthropic` 2.14.0 against scripted replies, never against the live tools.

::: deeper
**Which model supports which.** The tool reference says supported models vary by tool and tool version, and that you can check a model's support from code through the `capabilities` object of the Models API. Read it at startup instead of hard-coding a table, as in [Models, ids and the model lifecycle](#claudeplatform).

**Data handling.** Web search and fetch have their own zero-data-retention rules, described on the server tools page. Code execution is not eligible. Check before you send regulated data.

**Display rule.** When you show web search output to end users, the docs say to show the citations to the original sources.

> **Interview:** "Why is a server tool different from a client tool for an agent builder?" You do not run it, so you cannot log inside it, cap it except through its parameters, or keep its data off Anthropic's side. You gain no code to maintain and lower round trips. Cost shows in `usage.server_tool_use`, and `pause_turn` means the loop is yours to resume.
:::

::: check
?? A response ends with `stop_reason: "pause_turn"`. What do you do?
Append the assistant content unchanged and send the request again. The server resumes its own loop.

?? Why does web fetch refuse a URL that only appears in your system prompt?
It can only fetch URLs that appeared earlier in the conversation, in user messages or tool results, which blocks URLs invented by Claude. Put the URL in a user message.

?? Which tool do you use to let Claude cite your own database hits?
Return `search_result` blocks with `citations` enabled, and read the `search_result_location` citations on the answer.
:::

::: resources
- Docs: [Web search tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool) · versions, domains, citations, pricing
- Docs: [Web fetch tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-fetch-tool) · limits, cache bypass, security
- Docs: [Code execution tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/code-execution-tool) · container, files, limits
- Docs: [Citations](https://platform.claude.com/docs/en/build-with-claude/citations) · document and search result citations
- Docs: [Search results](https://platform.claude.com/docs/en/build-with-claude/search-results) · RAG with source attribution
- Docs: [Pricing](https://platform.claude.com/docs/en/about-claude/pricing) · server tool and tool overhead prices
:::

### Scaling tool use: tool search and programmatic tool calling

::: plain
A big tool catalogue is like handing a new employee a 500-page manual on day one. Tool search is the index: Claude looks up the two pages it needs. Programmatic tool calling is letting an analyst write a script instead of phoning you twenty times: the script makes the twenty lookups and reports only the answer.
:::

**Why scale matters.** The docs give two numbers. A typical setup of five MCP servers (GitHub, Slack, Sentry, Grafana, Splunk) can use about 55,000 tokens of definitions before any work. And tool choice gets worse beyond roughly 30 to 50 tools. Tool search tackles both.

**Tool search.** Add a search tool and mark the tools you want hidden with `defer_loading: true`. Types: `tool_search_tool_regex_20251119` (Claude writes Python regex patterns, 200 characters at most, case-insensitive) and `tool_search_tool_bm25_20251119` (natural-language queries, 500 characters at most). Neither is newer than the other, and no beta header is needed. You still send every definition on every request, since the API needs them to search and expand results. At least one tool, normally the search tool, must stay non-deferred. When Claude searches, the response has a `server_tool_use` block, a `tool_search_tool_result` holding `tool_reference` blocks (up to five by default, `limit` can be set from 1 to 10,000), and then ordinary `tool_use` blocks. Pass all of them back unchanged. Never answer the `srvtoolu_` id. The docs say it cuts definition tokens by over 85 percent, loading three to five tools per request.

[[fig:claudeplatform_toolsearch]]

Deferred definitions are left out of the cached prefix, so tool search keeps your prompt cache valid. Put `cache_control` on a non-deferred tool. To search by meaning instead, return `tool_reference` blocks yourself from a custom search tool. For MCP, set `defer_loading` once in the `mcp_toolset`'s `default_config` and not on each tool.

```python
import anthropic

client = anthropic.Anthropic()
SEARCH = {"type": "tool_search_tool_bm25_20251119", "name": "tool_search_tool_bm25"}

def with_tool_search(catalog, always_loaded=("get_order",)):
    """Send every definition; defer all but a few. The search tool itself stays loaded."""
    return [SEARCH] + [{**t, "defer_loading": t["name"] not in always_loaded} for t in catalog]

def step(messages, catalog):
    r = client.messages.create(model="claude-sonnet-5-6", max_tokens=2048,
                               tools=with_tool_search(catalog), messages=messages)
    # keep r.content unchanged: it holds server_tool_use and tool_search_tool_result blocks
    messages.append({"role": "assistant", "content": r.content})
    calls = [b for b in r.content if b.type == "tool_use"]   # never answer srvtoolu_ ids
    return r, calls
```

A scripted reply with a search call and a `refund_order` call gave back `refund_order` as the only `tool_use` block. The request showed the search tool, `get_order` with `defer_loading: false` and `refund_order` with `true`.

**Programmatic tool calling.** Put `code_execution_20260120` (or `20260521`) in `tools`, and add `"allowed_callers": ["code_execution_20260120"]` to each tool Claude should call from code. Claude then writes Python that calls your tools as async functions, for example with `asyncio.gather`, and runs it in the sandbox. Each call pauses the code, and the API returns a `tool_use` block whose `caller` is `{"type": "code_execution_20260120", "tool_id": "srvtoolu_..."}`. A direct call has `caller: {"type": "direct"}`. You answer, the code resumes, and only the final printed output reaches Claude's context. Intermediate rows never do. On a 75-tool benchmark the docs report about 38 percent fewer input tokens with the same accuracy.

[[fig:claudeplatform_ptc]]

The rules are strict. While calls are pending, your reply must contain only `tool_result` blocks, with string or text content, and you must send the container id and the same `tools`. A pending call times out after about four minutes. The container is the same one as code execution. These cannot be called from code: tools from the MCP connector and the computer and browser toolsets. `strict: true` tools, `disable_parallel_tool_use` and a `tool_choice` that forces a tool whose `allowed_callers` lacks `"direct"` are not supported. The docs also say not to treat `allowed_callers` as a security boundary, because direct calls can still arrive. Haiku 4.5 accepts the tool type but does not support programmatic calling.

```python
import json
import anthropic

client = anthropic.Anthropic()
TOOLS = [
    {"type": "code_execution_20260120", "name": "code_execution"},
    {"name": "query_database",
     "description": "Run a read-only SQL query. Returns a JSON list of row objects.",
     "input_schema": {"type": "object", "properties": {"sql": {"type": "string"}},
                      "required": ["sql"]},
     "allowed_callers": ["code_execution_20260120"]},       # only Claude's code calls it
]

def run(question, db):
    messages, container = [{"role": "user", "content": question}], None
    while True:
        r = client.messages.create(model="claude-opus-5-6", max_tokens=4096, tools=TOOLS,
                                   messages=messages, container=container)
        container = r.container.id                          # required while a call is pending
        if r.stop_reason != "tool_use":
            return r
        messages.append({"role": "assistant", "content": r.content})
        results = [{"type": "tool_result", "tool_use_id": b.id,          # text only, no other
                    "content": json.dumps(db(b.input["sql"]))}           # blocks in this message
                   for b in r.content if b.type == "tool_use"]
        messages.append({"role": "user", "content": results})
```

The scripted run sent two requests. The second carried `container_abc` and one message containing only a `tool_result`, which is what the paused call needs.

> **Tip:** Checked against the official documentation on 2026-12-21: tool reference, tool search tool and programmatic tool calling. On 2026-12-23 the tool search and programmatic tool calling pages were read again, and both list Fable 5.2, Opus 5.6, Sonnet 5.6 and Haiku 5.5. The token numbers are the docs' figures, not our measurements.

::: deeper
**Pick by problem.** Many tools, few used per task: tool search. Many calls per task with big raw results: programmatic calling. Both together work, since a deferred tool can also be callable from code. Few tools and short results: neither, as plain tool use is simpler.

**Caching.** Changes to `tools` normally invalidate the cache. Deferred tools avoid this because they are not part of the prefix and arrive as references in the message stream.

**Security.** Code written by Claude runs in the container, but the tools it calls run in your code with your permissions. Validate their inputs as you would for any direct call.

> **Interview:** "Your agent has 400 tools and is slow and confused. What do you do?" Add tool search with deferred loading, keep a handful of core tools loaded, write good descriptions since the search reads them, and measure tool-choice accuracy before and after. For chatty data tools, allow calling from code so raw rows never reach the context.
:::

::: check
?? Do deferred tool definitions leave the `tools` array?
No. You send every definition each time. Deferring only keeps them out of Claude's context until a search finds them.

?? A programmatic tool call is pending. What may your reply message contain?
Only `tool_result` blocks, with text content. No extra text, and the container id and the same tools must be sent.

?? Which tools cannot be called from code?
Tools from the MCP connector, and the computer and browser toolsets.
:::

::: resources
- Docs: [Tool search tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool) · regex, BM25, custom search
- Docs: [Programmatic tool calling](https://platform.claude.com/docs/en/agents-and-tools/tool-use/programmatic-tool-calling) · allowed_callers, caller field, limits
- Docs: [Tool reference](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-reference) · defer_loading and allowed_callers
- Blog: [Advanced tool use](https://www.anthropic.com/engineering/advanced-tool-use) · the design behind both features
- Blog: [Effective context engineering for AI agents](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents) · just-in-time loading
:::

### Anthropic-schema client tools

::: plain
For a few jobs, such as editing files or using a desktop, Anthropic gave Claude a fixed set of moves and trained it on them. You supply the hands. The model says "click here" or "open this file", and your code does it in an environment you control. It is like a driving instructor who knows the controls of one car: you must provide the car.
:::

**What you implement.** These are client tools. Claude emits `tool_use`, your code acts and returns the result. Because the schema is fixed and trained, they work better than a lookalike you design yourself, and they cost a fixed number of input tokens.

| Tool | `type` | Your code must provide |
| ---- | ------ | ---------------------- |
| Memory | `memory_20250818` | file storage under `/memories` |
| Bash | `bash_20250124` | one persistent shell session |
| Text editor | `text_editor_20250728` (Claude 4 and later), `text_editor_20250124` (earlier) | file view and edit |
| Computer use | `computer_toolset_20260801` | a desktop, screenshots, mouse and keys |
| Browser use | `browser_toolset_20260801` | a browser, read and click |
| Advisor (server tool) | `advisor_20260301`, beta `advisor-tool-2026-03-01` | nothing, Anthropic runs it |

**Memory.** Claude checks `/memories` before a task and writes what it learns there. Six commands: `view`, `create`, `str_replace`, `insert`, `delete`, `rename`. The SDK offers `BetaAbstractMemoryTool` to back it with your own store and `BetaLocalFilesystemMemoryTool` for a folder on disk. Your handler must reject any path outside `/memories` (path traversal). Do not store sensitive data, and cap file sizes. See [Context engineering, memory and RAG](#memory) for the design side.

```python
import anthropic
from anthropic.tools import BetaLocalFilesystemMemoryTool

client = anthropic.Anthropic()
memory = BetaLocalFilesystemMemoryTool(base_path="./memory")   # rejects paths outside /memories

runner = client.beta.messages.tool_runner(
    model="claude-opus-5-6", max_tokens=1024, tools=[memory],
    messages=[{"role": "user", "content": "Remember that Acme Corp prefers email follow-ups."}],
)
print(runner.until_done().content)
```

The scripted run created `memory/memories/acme.txt` on disk, and the result sent back was "File created successfully at: /memories/acme.txt".

**Bash and text editor.** The bash tool takes `command` or `restart: true`. Keep one shell alive so the working directory and variables persist, and return stdout and stderr together. The text editor tool is named `str_replace_based_edit_tool` with the commands `view`, `str_replace`, `create` and `insert` (the older `undo_edit` is gone since `text_editor_20250429`), and an optional `max_characters` on the newer version. They add 325 and 974 input tokens on Claude 4.7 and later. The risk is yours: run them in a container or VM with least privilege.

```python
import subprocess

class BashSession:
    """One shell kept alive between calls, as the bash tool expects."""
    def __init__(self):
        self.start()

    def start(self):
        self.p = subprocess.Popen(["/bin/bash"], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  stderr=subprocess.STDOUT, text=True)

    def run(self, command=None, restart=False, timeout=30):
        if restart:
            self.p.kill(); self.start()
            return "Session restarted."
        self.p.stdin.write(command + "\necho __DONE__$?\n"); self.p.stdin.flush()
        out = []
        for line in self.p.stdout:                  # add a real timeout in production
            if line.startswith("__DONE__"):
                return "".join(out)[:20000] + f"(exit {line[8:].strip()})"
            out.append(line)

TOOLS = [{"type": "bash_20250124", "name": "bash"},
         {"type": "text_editor_20250728", "name": "str_replace_based_edit_tool"}]
```

In a real run the shell kept `A=1` and the directory between calls, and after `restart` the variable was gone.

**Computer use and browser use.** One entry such as `{"type": "computer_toolset_20260801"}` gives Claude 17 member tools (`screenshot`, `left_click`, `type`, `zoom` and more). The browser toolset gives 27 (`navigate`, `read_page`, `left_click`, `screenshot` and more), and four more you can enable. No `name`. Calls arrive as `tool_use` blocks with `toolset_name` of `computer` or `browser`, so dispatch on the pair of `toolset_name` and `name`. Several calls in a response are a batch action. Run them in order, stop at the first failure, and answer every block, giving the later ones `is_error` with the halt text. Coordinates are in screenshot pixels. The toolsets reject `strict`, `input_examples`, `defer_loading` on the entry and a forced `tool_choice` naming them. Classifiers scan screenshots for prompt injection. The docs advise a dedicated VM or container, no sensitive data, a domain allowlist, and human confirmation for consequential actions.

```python
HALT = "Not executed: an earlier computer action in this turn failed."

def run_computer_batch(blocks, do_action):
    """Run member calls in order, stop at the first failure, answer every block."""
    results, failed = [], False
    for b in blocks:                                 # blocks with toolset_name == "computer"
        if failed:
            results.append({"type": "tool_result", "tool_use_id": b.id,
                            "toolset_name": "computer", "is_error": True, "content": HALT})
            continue
        try:
            results.append({"type": "tool_result", "tool_use_id": b.id,
                            "toolset_name": "computer", "content": do_action(b.name, b.input)})
        except Exception as e:
            failed = True
            results.append({"type": "tool_result", "tool_use_id": b.id,
                            "toolset_name": "computer", "is_error": True, "content": str(e)})
    return results

TOOLS = [{"type": "computer_toolset_20260801"}]      # no beta header, no name
```

With three scripted calls where the second failed, the helper returned the first result, an error for the second and the halt text for the third.

**The advisor tool.** A cheaper executor model asks a stronger advisor for a plan, all inside one request. Add `{"type": "advisor_20260301", "name": "advisor", "model": "..."}` with beta header `advisor-tool-2026-03-01`. The executor emits `server_tool_use` with `name: "advisor"` and an empty input. The advisor reads the transcript and its answer comes back as `advisor_tool_result`. The pair must be valid: for example Haiku 5.5 or Sonnet 5.6 can use Opus 5.6 or Fable 5.2, while Opus 5.6 can use Opus 5.6, Fable 5.2 or Mythos models. Sonnet 5.6 rejects Sonnet 5.5 as its advisor. Anything else is a 400. The advisor is billed at its own rates, reported in `usage.iterations`. Limit it with `max_uses` and `max_tokens` (minimum 1,024), and count calls yourself across a conversation, since there is no such cap. Some advisors return encrypted advice that your code cannot read.

[[fig:claudeplatform_advisor]]

```python
import anthropic

client = anthropic.Anthropic()
r = client.beta.messages.create(
    model="claude-sonnet-5-6", max_tokens=16000,
    betas=["advisor-tool-2026-03-01"],
    tools=[{"type": "advisor_20260301", "name": "advisor",
            "model": "claude-opus-5-6", "max_uses": 3}],
    messages=[{"role": "user", "content": "Plan and build a retry-safe webhook handler in Python."}])
for it in r.usage.iterations:       # "message" rows: the executor. "advisor_message" rows: the advisor
    who = getattr(it, "model", None) or "executor"
    print(it.type, who, it.input_tokens, it.output_tokens)
```

> **Tip:** Checked against the official documentation on 2026-12-21: tool reference, memory, bash, text editor, computer use, browser use and advisor tool pages, and pricing. The advisor is in beta. The memory, bash and batch helpers ran locally, and the advisor request ran against a scripted reply. Computer and browser use were checked by reading only. No real desktop or browser was driven.

::: deeper
**Pick the right sandbox.** For file and shell work in a safe place, compare this with [Claude Managed Agents](#claudeplatform), which host the environment for you. For a desktop, the toolset only describes actions. Isolation is yours.

**Advisor versus a bigger model.** The docs frame the advisor for long agentic work where most turns are routine and the plan matters, and say results depend on your workload, so evaluate. It fits poorly in single-turn question answering. See [Evaluating agents](#eval).

> **Interview:** "Why use `bash_20250124` instead of your own `run_shell` tool?" The schema is trained, so Claude is better at it and needs no description from you. Your own tool gives you control of the schema. In both cases your code owns the sandbox, the timeouts and the allowed commands.
:::

::: check
?? Who runs a call to the memory tool?
Your code. Claude only asks for `view`, `create` and the other commands, and your handler must stay inside `/memories`.

?? How do you tell a computer call from a custom tool that has the same name?
Dispatch on `toolset_name` together with `name`.

?? Who pays for the advisor's thinking?
You do, at the advisor model's rates, shown as `advisor_message` rows in `usage.iterations`.
:::

::: resources
- Docs: [Memory tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/memory-tool) · commands, security, helpers
- Docs: [Bash tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/bash-tool) · session and restart
- Docs: [Text editor tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/text-editor-tool) · commands and versions
- Docs: [Computer use tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool) · agent loop, batches, security
- Docs: [Browser use tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/browser-use-tool) · members and safety
- Docs: [Advisor tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/advisor-tool) · valid pairs, billing, limits
:::

### Structured outputs, context editing and compaction

::: plain
Two problems show up as agents get serious. First, other programs need Claude's answer in an exact shape, like a form. Second, a long job fills the context window, like a desk piled with paper. Structured outputs fix the form. Context editing throws away old paper by rule. Compaction replaces the pile with a summary, and memory is the notebook that keeps what must survive.
:::

**Structured outputs.** Send a JSON schema in `output_config.format` with `type: "json_schema"` and Claude's text block is valid JSON for it. No beta header. The old `output_format` field is deprecated and needs the header `structured-outputs-2025-11-13`. In Python, `client.messages.parse(..., output_format=MyModel)` takes a Pydantic model, sends the schema and returns `parsed_output`. The schema rules are the same as for strict tools: `additionalProperties: false` on objects, no recursion or `oneOf`, no `minimum` or `maxLength`, `minItems` only 0 or 1, and every key listed, since a dictionary type gives an empty object. Parse only when `stop_reason` is `end_turn`, since a refusal or `max_tokens` can give a reply that does not match. Enum values can come back with different capitalisation. The first request with a schema is slower because the grammar is compiled, changing `output_config.format` invalidates the prompt cache, and the format applies only to Claude's direct output, not to tool calls or thinking. It cannot be combined with citations (400) or prefill. It works with batches, token counting and streaming.

```python
from pydantic import BaseModel
import anthropic

client = anthropic.Anthropic()

class Ticket(BaseModel):
    customer: str
    severity: str        # keep enums in the prompt; schema limits are strict
    needs_human: bool

r = client.messages.parse(
    model="claude-haiku-5-5", max_tokens=1024, output_format=Ticket,
    messages=[{"role": "user", "content": "Acme says checkout is down for everyone. Triage it."}])
if r.stop_reason == "end_turn":                    # refusal and max_tokens can break the schema
    print(r.parsed_output.severity)

# the same thing without the helper, as the wire format:
RAW = {"format": {"type": "json_schema", "schema": {
    "type": "object",
    "properties": {"customer": {"type": "string"}, "needs_human": {"type": "boolean"}},
    "required": ["customer", "needs_human"], "additionalProperties": False}}}
r2 = client.messages.create(model="claude-haiku-5-5", max_tokens=1024, output_config=RAW,
                            messages=[{"role": "user", "content": "Acme says checkout is down."}])
```

The scripted `parse` call returned `high`, and the request body held `output_config.format` with `type: "json_schema"`. The SDK added `additionalProperties: false` itself.

[[fig:claudeplatform_context]]

**Context editing (beta).** Header `context-management-2025-06-27`, parameter `context_management`. Two strategies. `clear_tool_uses_20250919` clears the oldest tool results once a trigger is passed (default 100,000 input tokens), keeps the latest three tool uses by default, and takes `clear_at_least`, `exclude_tools` and `clear_tool_inputs` (default `false`). `clear_thinking_20251015` controls older thinking blocks with `keep`, default one turn when you include it. List it first when you combine them. The API edits the prompt on the way in and your stored history stays complete. Clearing breaks the cached prefix, so use `clear_at_least` to make each clearing worth it. The response lists `applied_edits` with counts of cleared tool uses and tokens. Opus 5.6 and Sonnet 5.6 get no warning before old tool results are cleared (Opus 5.5 and Sonnet 5.5 do), so save what the agent needs, for example with the memory tool, or list those tools in `exclude_tools`.

**Compaction (beta).** The API writes a summary of older turns. Two kinds. On demand: send a request with `compaction={"type": "summarize"}` and header `compact-2026-09-04`. The reply is one `compaction` block, `stop_reason` is `"compaction"`, and you put that block first in `messages` in place of the summarised turns, unchanged, with its signature. At a token threshold: add `{"type": "compact_20260112"}` to `context_management.edits` with header `compact-2026-01-12`. The default trigger is 150,000 input tokens and the minimum 50,000, and `instructions` replaces the default summary prompt. The docs say to use on-demand compaction where available. It lets you control timing, keep recent turns word for word and compact in the background. The on-demand page lists all four tiers. The tool runner supports both kinds, but one runner cannot do on-demand compaction while its `context_management` holds a `compact_20260112` entry.

```python
import anthropic

client = anthropic.Anthropic()
CONTEXT = {"edits": [
    {"type": "clear_thinking_20251015", "keep": {"type": "thinking_turns", "value": 2}},  # first
    {"type": "clear_tool_uses_20250919",
     "trigger": {"type": "input_tokens", "value": 50000},
     "keep": {"type": "tool_uses", "value": 5},
     "clear_at_least": {"type": "input_tokens", "value": 5000},
     "exclude_tools": ["memory"]},                 # never clear what the memory tool returned
]}

def step(messages, tools):
    r = client.beta.messages.create(
        model="claude-opus-5-6", max_tokens=4096, tools=tools, messages=messages,
        betas=["context-management-2025-06-27"], context_management=CONTEXT)
    cm = r.context_management                      # what the API cleared on this request
    return r, [e.type for e in (cm.applied_edits if cm else [])]
```

```python
import anthropic

client = anthropic.Anthropic()
BETAS = ["compact-2026-09-04"]                     # send it on every request that carries the block

def compact(messages):
    r = client.beta.messages.create(model="claude-opus-5-6", max_tokens=16000, betas=BETAS,
                                    messages=messages, compaction={"type": "summarize"})
    assert r.stop_reason == "compaction"           # the whole reply is one compaction block
    return [{"role": "assistant", "content": r.content}]   # block first; older messages dropped

def threshold_request(messages):                   # the other kind: the API decides
    return client.beta.messages.create(
        model="claude-opus-5-6", max_tokens=4096, messages=messages,
        betas=["compact-2026-01-12"],
        context_management={"edits": [{"type": "compact_20260112",
                                       "trigger": {"type": "input_tokens", "value": 150000}}]})
```

With scripted replies, the first helper reported `['clear_tool_uses_20250919']` from `applied_edits`. The compaction helper sent `compact-2026-09-04` with `{'type': 'summarize'}` and returned the history as a single block, and the threshold request sent `compact-2026-01-12`.

**With the memory tool.** The docs pair them: compaction keeps the active context small without client bookkeeping, and memory preserves what must survive summarising. Add `memory` to `exclude_tools` so clearing does not erase what Claude just read from its notebook. Order of preference: stop sending what you do not need, let memory hold durable facts, clear old tool results, then compact. See [Context engineering, memory and RAG](#memory).

> **Tip:** Checked against the official documentation on 2026-12-21: structured outputs, schema rules, context editing, compaction overview, on-demand and threshold compaction, and the memory tool. Structured outputs are stable. Context editing and both compaction kinds are in beta, so the header names above can change. The parse and request code ran with `anthropic` 2.14.0 against scripted replies. No schema was compiled by the live API.

::: deeper
**Schema design.** Keep schemas flat, mark what is required, and put value rules in the description or in your own validator, because numeric and length bounds are not supported. Use `anyOf` and not `oneOf`.

**Strict tools versus JSON outputs.** Use `strict` when Claude must call a function. Use `output_config.format` when the final answer is the data. You can combine them in one request.

**Preserved thinking.** On models that keep thinking in context, edits to the system prompt, tools or earlier messages can invalidate thinking blocks and cause a 400. Server-side context management does not, which is a reason to prefer it over editing history yourself.

> **Interview:** "Context is full at step 80 of a research agent. Options?" Compare: clear old tool results by rule (cheap, lossy but safe for re-fetchable data), on-demand compaction (a summary, you decide when), a memory notebook for facts that must survive. Mention that clearing and thinking changes affect the cache.
:::

::: check
?? Where does the JSON schema go for structured outputs?
In `output_config.format` as `{"type": "json_schema", "schema": ...}`. No beta header.

?? Why list `clear_thinking_20251015` first when combining strategies?
The API requires it first in the `edits` array.

?? What does a compaction block replace?
The messages it summarises. It goes first in `messages`, unchanged.
:::

::: resources
- Docs: [Structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs) · output_config.format and SDK helpers
- Docs: [Schema rules](https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules) · supported JSON Schema
- Docs: [Context editing](https://platform.claude.com/docs/en/build-with-claude/context-editing) · tool result and thinking clearing
- Docs: [Compaction](https://platform.claude.com/docs/en/build-with-claude/compaction) · on demand versus at a threshold
- Docs: [Compaction on demand](https://platform.claude.com/docs/en/build-with-claude/compaction-on-demand) · request, loop, usage
- Docs: [Compaction at a token threshold](https://platform.claude.com/docs/en/build-with-claude/compaction-threshold) · trigger and instructions
:::

### The MCP connector and Agent Skills

::: plain
MCP and Skills solve different problems. MCP is a plug: it connects Claude to a live system, like your ticket tracker. A Skill is a binder on the shelf: it holds instructions and scripts for one kind of job, and Claude opens it only when the job comes up. A plain tool is a single button. Choose by what is missing: access, know-how or one action.
:::

**The MCP connector.** Instead of writing an MCP client, you can let the Messages API connect to a remote MCP server. It is in beta. Two parts: an `mcp_servers` list with `type: "url"`, an `https://` `url`, a unique `name` and an optional `authorization_token`, and one `mcp_toolset` entry in `tools` per server, with `mcp_server_name`. The server must be public and speak Streamable HTTP or SSE. Local STDIO servers cannot be reached. Only tool calls from the MCP specification are supported. You obtain and refresh the OAuth token yourself.

The beta header selects the version, and you send only one `mcp-client` header: `mcp-client-2026-11-21` (pinned tool lists and images from tools), `mcp-client-2026-09-15` (pinned tool lists) or `mcp-client-2025-11-20`. The older `mcp-client-2025-04-04` is deprecated. Your platform may accept only some, so read the feature availability table. The toolset configures tools: `default_config` with `enabled` and `defer_loading`, and `configs` per tool. Use it as an allowlist (`default_config.enabled: false`, then enable the tools you want) or a denylist. For read-only assistants the docs recommend denying write and destructive tools. With the newer headers the response starts with an `mcp_tool_listing` block, and you can copy its `tools` into the toolset to pin the list, so a server that changes does not change what Claude sees mid-conversation. Results arrive as `mcp_tool_use` and `mcp_tool_result` blocks. The API runs the call, so you do not answer them. These tools cannot be called from code execution.

```python
import anthropic

client = anthropic.Anthropic()
r = client.beta.messages.create(
    model="claude-sonnet-5-6", max_tokens=1000,
    betas=["mcp-client-2026-11-21"],               # one mcp-client header only
    mcp_servers=[{"type": "url", "url": "https://mcp.example.com/mcp",   # https, public
                  "name": "tickets", "authorization_token": "<OAuth token you obtained>"}],
    tools=[{"type": "mcp_toolset", "mcp_server_name": "tickets",
            "default_config": {"enabled": False},          # allowlist: off by default
            "configs": {"search_tickets": {"enabled": True}}}],
    messages=[{"role": "user", "content": "Which tickets mention the refund bug?"}])
for b in r.content:
    print(b.type)          # mcp_tool_use and mcp_tool_result run on Anthropic's side
```

The scripted reply showed `mcp_tool_use`, `mcp_tool_result` and text, and the request carried the single header and the allowlist shape above. A real server and token were not used.

[[fig:claudeplatform_skills]]

**Agent Skills.** A skill is a folder with a `SKILL.md` file: YAML front matter with `name` (64 characters at most, lowercase letters, numbers and hyphens, not containing "anthropic" or "claude") and `description` (at most 1,024 characters, saying what it does and when to use it), then instructions, with optional scripts and reference files. Loading is progressive. Only the name and description (about 100 tokens) are always loaded. The `SKILL.md` body (under 5,000 tokens) loads when the task matches. Other files load only when read, and scripts run in bash, so only their output enters the context. The format is also an open specification at agentskills.io.

On the API, skills run in the code execution container. Add the code execution tool and list up to 20 skills in `container.skills`, each with `type` (`anthropic` for `pptx`, `xlsx`, `docx`, `pdf`, or `custom`), `skill_id` and an optional `version` (`latest` or a pinned one). Upload your own with `client.skills.create(files=...)`, under 30 MB in total. The Skills API is stable: it needs no beta header, and the old `skills-2025-10-02` header still works. Created files come back as `file_id`s that you download through the Files API. The sandbox has no network and no package installs. Uploaded skills are shared across the whole workspace. The docs warn that a skill from an untrusted source can exfiltrate data, so audit it first.

```python
import anthropic
from anthropic.lib import files_from_dir

client = anthropic.Anthropic()

# 1. A prebuilt skill: needs only the code execution tool and a container.skills list.
r = client.messages.create(
    model="claude-opus-5-6", max_tokens=4096,
    container={"skills": [{"type": "anthropic", "skill_id": "xlsx", "version": "latest"}]},
    tools=[{"type": "code_execution_20250825", "name": "code_execution"}],
    messages=[{"role": "user", "content": "Build a monthly budget workbook."}])

# 2. Your own skill: upload the folder that holds SKILL.md, then reference its id.
skill = client.skills.create(files=files_from_dir("refund-policy"))
r = client.messages.create(
    model="claude-opus-5-6", max_tokens=4096,
    container={"skills": [{"type": "custom", "skill_id": skill.id, "version": "latest"}]},
    tools=[{"type": "code_execution_20250825", "name": "code_execution"}],
    messages=[{"role": "user", "content": "Can I refund order A-1042?"}])
```

The scripted run sent the `container.skills` list in both requests, and the upload created `skill_01Abc` through `/v1/skills`. Neither request carried a beta header.

**Choosing.** Use a plain tool for one action with a clear schema. Use MCP when the capability already exists as a server, someone else maintains it, or several clients should share it. Use a skill when you want to teach a procedure or house style, with scripts, and do not want it in every prompt. They combine: a skill can tell Claude how to use an MCP server well. See [Model Context Protocol](#mcp) for building servers.

> **Tip:** Checked against the official documentation on 2026-12-21: MCP connector, Agent Skills overview and Using Agent Skills with the API. The MCP connector is in beta. The Skills API is stable. Both snippets ran against scripted replies with `anthropic` 2.14.0. No live MCP server was contacted and no skill was actually executed.

::: deeper
**Where MCP lives.** The connector is for the Messages API. [Claude Managed Agents](#claudeplatform) declare MCP servers on the agent and use vaults for credentials, and Claude Code and the Agent SDK have their own MCP clients. The same server can serve all of them.

**Skills versus a system prompt.** A system prompt costs tokens on every request. A skill costs about 100 tokens until it triggers. Put rules that always apply in the prompt and rare, bulky procedures in skills.

> **Interview:** "A teammate wants to paste the whole refund policy into the system prompt. Alternatives?" Put it in a skill so it loads only on refund questions, with a script for the calculation. If policy data lives in another system, expose it through MCP with a read-only allowlist. Test both with your evaluation set before choosing.
:::

::: check
?? How many `mcp-client` beta headers can one request send?
One. Combining `mcp-client-2026-11-21` with another is a 400.

?? Do you answer an `mcp_tool_use` block?
No. The API calls the server and returns `mcp_tool_result`.

?? What must a request include to use a skill?
The code execution tool and a `container.skills` entry with `type` and `skill_id`.
:::

::: resources
- Docs: [MCP connector](https://platform.claude.com/docs/en/agents-and-tools/mcp-connector) · servers, toolsets, headers, pinning
- Docs: [Agent Skills overview](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview) · format and progressive loading
- Docs: [Using Agent Skills with the API](https://platform.claude.com/docs/en/build-with-claude/skills-guide) · container.skills and upload
- Spec: [Agent Skills](https://agentskills.io/home) · the open format
- Blog: [Equipping agents for the real world with Agent Skills](https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills) · design background
- Video: [Don't Build Agents, Build Skills Instead – Barry Zhang & Mahesh Murag, Anthropic (AI Engineer)](https://www.youtube.com/watch?v=CEvIs9y1uog) · talk on skills
- Video: [The Model Context Protocol (MCP) (Anthropic)](https://www.youtube.com/watch?v=CQywdSdi5iA) · official MCP talk
:::

## Managed Agents, the Agent SDK and Claude Code

The first two groups used the Messages API directly: you wrote the loop, ran the tools and kept the state. This group is about the three products where Anthropic runs more of that for you. Claude Managed Agents runs the loop and a sandbox on Anthropic's servers. The Claude Agent SDK gives you the Claude Code loop as a library that runs on your machine. Claude Code is the command line tool itself, which you can configure, script and run in CI.

The fourth topic is about where all of this runs: the same Claude models are sold through Amazon Bedrock, Google Cloud, Microsoft Foundry and Claude Platform on AWS, and each has gaps. A data engineer will see the pattern: it is the managed service versus self-run cluster choice again. For the loop you build by hand see [Agentic AI foundations](#foundations) and [Building agents with real models](#realmodels), and for MCP see [Model Context Protocol](#mcp).

### Claude Managed Agents

::: plain
A Managed Agent is like hiring a contractor who brings their own workshop. You describe the job and the tools they may use, point them at a workshop (the sandbox), and send messages. They work for as long as it takes, and you can watch the log, steer them or stop them. With the Messages API you are the one holding the tools and running every step yourself.
:::

**What it is.** Claude Managed Agents is a pre-built agent harness that runs on Anthropic's infrastructure. You get the agent loop, tool execution, a sandbox, prompt caching and compaction without writing them. It is in beta: every endpoint needs the header `managed-agents-2026-04-01`, and the Python SDK sets it for you. The docs say it suits long-running and asynchronous work, and the Messages API suits custom loops with fine control. It accepts the whole current model list, including `claude-opus-5-6`, `claude-sonnet-5-6` and `claude-haiku-5-5`.

**Four objects.** An **agent** holds the model, system prompt, tools, MCP servers and skills, is versioned, and you create it once. An **environment** says where sessions run: `config.type` is `cloud` (an Anthropic-managed sandbox) or `self_hosted` (a worker on your own machines). A **session** is a running agent in an environment doing one task. **Events** are the messages between your code and the agent. The endpoints are `/v1/agents`, `/v1/environments` and `/v1/sessions`.

[[fig:claudeplatform_ma_objects]]

```python
# pip install anthropic   (checked with 2.14.0; the SDK adds the beta header)
from anthropic import Anthropic

client = Anthropic()

agent = client.beta.agents.create(
    name="Ops assistant",
    model="claude-sonnet-5-6",
    system="You inspect data files and report row counts. Never modify files.",
    tools=[{
        "type": "agent_toolset_20260401",
        "default_config": {"enabled": False},          # start with every tool off
        "configs": [{"name": "bash", "enabled": True},  # then allow only what you need
                    {"name": "read", "enabled": True}],
    }],
)
environment = client.beta.environments.create(
    name="ops-env",
    config={"type": "cloud",
            "networking": {"type": "limited", "allow_package_managers": True}},
)
session = client.beta.sessions.create(
    agent=agent.id, environment_id=environment.id, title="Row count check")

# Open the stream first, then send the user event.
with client.beta.sessions.events.stream(session.id) as stream:
    client.beta.sessions.events.send(session.id, events=[{
        "type": "user.message",
        "content": [{"type": "text", "text": "How many lines are in /etc/hosts?"}]}])
    for event in stream:
        if event.type == "agent.message":
            print("".join(b.text for b in event.content if b.type == "text"))
        elif event.type == "agent.tool_use":
            print("tool:", event.name)
        elif event.type == "session.status_idle":
            break
```

The three create calls and the event send were run against a scripted HTTP transport. The requests went to `/v1/agents`, `/v1/sessions` and `/v1/sessions/{id}/events` with `anthropic-beta: managed-agents-2026-04-01` and `anthropic-version: 2026-10-21`. The live session and stream were not run, because they need a key and cost money.

**Built-in tools.** The toolset `agent_toolset_20260401` has `bash`, `read`, `write`, `edit`, `glob`, `grep`, `web_fetch` and `web_search`, all on by default. `default_config` sets the baseline and `configs` entries override it by `name`. Output over 100,000 characters is written to a file in the sandbox, and the model gets a preview and the path. **Custom tools** use `"type": "custom"` with `name`, `description` and `input_schema`, like Messages API tools. Claude does not run them. The session emits `agent.custom_tool_use`, your code runs the operation, and you answer with a `user.custom_tool_result` event. New custom tool names cannot start with `mcp__` or `ant__`. MCP servers are declared on the agent, and their calls appear as `agent.mcp_tool_use`.

**Events.** You send `user.message`, `user.interrupt`, `user.custom_tool_result`, `user.tool_confirmation`, `user.define_outcome` and `system.message`. You receive `agent.message`, `agent.tool_use`, `agent.tool_result`, `session.status_running`, `session.status_idle`, `session.error`, `session.usage` and `span.*` markers for timing. The idle event carries a `stop_reason.type`: `end_turn`, `requires_action` or `budget_reached`. Events are kept server-side, so you can list them later and the session can resume after a pause. An optional `event_deltas` parameter on the stream gives stream-only previews.

**Permissions.** Each tool config can carry a `permission_policy` of type `always_allow`, `always_ask` or `auto`. By API defaults the agent toolset and custom tools are `always_allow`, and MCP toolsets are `always_ask`. When a call needs approval the session goes idle with `stop_reason.type` of `requires_action`, and you answer with `user.tool_confirmation` (`tool_use_id` and `result` of `allow` or `deny`). With `auto`, the server decides. Policy changes affect only sessions created afterwards.

**Environments.** Cloud networking is `limited` or `unrestricted`, and leaving it out gives unrestricted. With `limited` you list `allowed_hosts` and can set `allow_mcp_servers` and `allow_package_managers`. `config.packages` can preinstall `apt`, `cargo`, `gem`, `go`, `npm` and `pip` packages, and each session gets a fresh container. Start with `limited`: the same host list also governs the web tools.

**Vaults, outcomes and schedules.** A **vault** (`POST /v1/vaults`) stores credentials for one end user so the agent can call tools on their behalf without secrets in your prompts. A credential's `auth.type` is `mcp_oauth`, `static_bearer` or `environment_variable`. The secret fields are write-only, and a vault holds at most 20 credentials. You attach vaults with `vault_ids` when you create a session. An **outcome** is a goal with a markdown rubric: send `user.define_outcome` with `description`, `rubric` and `max_iterations` (default 3, at most 20). A grader checks each iteration and `span.outcome_evaluation_end` reports `satisfied`, `needs_revision`, `max_iterations_reached`, `failed` or `interrupted`. A **scheduled deployment** (`POST /v1/deployments`) runs an agent on a five-field cron expression with an IANA `timezone`, up to 1,000 per organization, with a per-run `budget`. See [Production engineering, security and cost](#production) for spend control and [Multi-agent systems](#multiagent) for the multiagent features the docs mention.

> **Tip:** Checked against the official documentation on 2026-12-21: Managed Agents overview, quickstart, tools, environments, permission policies, events and streaming, vaults, define outcomes, scheduled deployments and reference. Request shapes were run against a scripted transport with `anthropic` 2.14.0. Vault, outcome and deployment calls were read from the docs and not run. The vaults and permission pages were long, and part of each was read through a summary.

::: deeper
**Limits and data.** Create endpoints allow 300 requests a minute for the organization, and read endpoints (retrieve, list, stream) 1,200. Normal organization spend limits and usage tiers also apply. Sandbox state is checkpointed when the session goes idle and kept 30 days after creation. Transcripts stay until you delete the session. Managed Agents is not eligible for Zero Data Retention (except self-hosted Managed Agents under legacy ZDR) or HIPAA, so check this before sending regulated data.

**Self-hosted.** With `self_hosted` environments the model loop stays on Anthropic's side but the tools run in a worker you operate, started with `ant beta:worker`. You give up some features, among them file and `github_repository` session resources and environment-variable credentials. The docs also describe a fully self-hosted Managed Agents service. Read those pages before you plan on it.

**Where it is available.** The overview lists beta support on the Claude API, Amazon Bedrock, Claude Platform on AWS and the Anthropic-managed Google Cloud offering, with differences on each. See the platforms topic below.

> **Interview:** "When would you pick Managed Agents over your own loop?" When the task is long, runs unattended, and needs a sandbox with files and shell. It removes the loop, the sandbox and the compaction work. I would keep my own loop when I need a custom control flow, a model from another provider, data that must stay in my network, or ZDR. I would also compare cost, since the sandbox and sessions are extra things to pay for and to clean up.
:::

::: check
?? Which header turns on Managed Agents, and who sets it?
`managed-agents-2026-04-01`. The SDK sets it automatically.

?? What do you send when the agent calls your custom tool, and what do you send to approve a gated tool?
`user.custom_tool_result` for the custom tool. `user.tool_confirmation` with `allow` or `deny` for the gated one.

?? Name the four core objects.
Agent, environment, session and events.
:::

::: resources
- Docs: [Managed Agents overview](https://platform.claude.com/docs/en/managed-agents/overview) · concepts, beta header, data handling
- Docs: [Quickstart](https://platform.claude.com/docs/en/managed-agents/quickstart) · agent, environment, session, stream
- Docs: [Tools](https://platform.claude.com/docs/en/managed-agents/tools) · toolset and custom tools
- Docs: [Reference](https://platform.claude.com/docs/en/managed-agents/reference) · event types and rate limits
- Docs: [Scheduled deployments](https://platform.claude.com/docs/en/managed-agents/scheduled-deployments) · cron runs
- Docs: [Define outcomes](https://platform.claude.com/docs/en/managed-agents/define-outcomes) · rubrics and graders
- Blog: [Building effective agents](https://www.anthropic.com/engineering/building-effective-agents) · when to use an agent
:::

### The Claude Agent SDK

::: plain
The Agent SDK is the engine of Claude Code with the steering wheel handed to your program. Claude Code is a finished car. The SDK is the engine, gearbox and brakes, which you build into your own vehicle. You get the loop, the built-in file and shell tools, permissions and sessions, and you add your own tools and rules in Python.
:::

**What it is.** The package is `claude-agent-sdk` and you import `claude_agent_sdk`. The docs state that the SDK runs the Claude Code binary, so it gives you the same built-in tools (Read, Edit, Bash, Grep and the rest), the same context handling and the same settings files. It is not the Messages API tool runner from [Client tools and the tool runner](#claudeplatform). There you own the loop. Here the loop is Claude Code's, and you configure it and watch its messages. Checked with `claude-agent-sdk` 0.2.189.

**Two entry points.** `query(prompt=..., options=...)` is an async generator for one task. Each call starts a new session unless you set `continue_conversation=True` or `resume`. `ClaudeSDKClient` is for conversations: `connect()`, `query()`, `receive_response()` (yields until and including the `ResultMessage`), `interrupt()`, `set_permission_mode()` and `disconnect()`. Use it when the next step depends on the reply or you need to interrupt.

```python
import asyncio
from claude_agent_sdk import (query, ClaudeAgentOptions, AssistantMessage,
                              TextBlock, ToolUseBlock, ResultMessage)

async def main():
    options = ClaudeAgentOptions(
        model="claude-sonnet-5-6",
        allowed_tools=["Read", "Grep", "Glob"],     # auto-approved, no prompt
        permission_mode="default",
        max_turns=10,
        max_budget_usd=1.00,                         # stop this call at about $1
    )
    async for message in query(prompt="Which files mention 'retry'?", options=options):
        if isinstance(message, AssistantMessage):
            for block in message.content:
                if isinstance(block, TextBlock):
                    print(block.text)
                elif isinstance(block, ToolUseBlock):
                    print("tool:", block.name)
        elif isinstance(message, ResultMessage):
            print(message.subtype, message.num_turns, message.total_cost_usd)
            print("session:", message.session_id)

# asyncio.run(main())   needs the Claude Code runtime and credentials; not run here
```

**Your own tools.** Decorate an async function with `@tool(name, description, input_schema)`. The schema can be a simple dict like `{"table": str}`, a JSON Schema dict or a TypedDict. Return `{"content": [{"type": "text", "text": ...}]}`, and add `"is_error": True` for a failure. Wrap tools in an in-process MCP server with `create_sdk_mcp_server(name=..., tools=[...])` and pass it in `mcp_servers`. No separate process runs. The tool name Claude sees is `mcp__<server>__<tool>`, and you must allow it in `allowed_tools`. Wildcards like `mcp__ops__*` are allowed after the literal prefix.

```python
import asyncio
from claude_agent_sdk import (tool, create_sdk_mcp_server, ClaudeAgentOptions,
                              HookMatcher, AgentDefinition)

@tool("row_count", "Count rows in a table of the ops database", {"table": str})
async def row_count(args):
    counts = {"orders": 42, "refunds": 7}            # stand-in for a read-only query
    if args["table"] not in counts:
        return {"content": [{"type": "text", "text": "unknown table"}], "is_error": True}
    return {"content": [{"type": "text", "text": str(counts[args["table"]])}]}

ops = create_sdk_mcp_server(name="ops", tools=[row_count])

async def block_destructive_bash(input_data, tool_use_id, context):
    if "rm -rf" in input_data["tool_input"].get("command", ""):
        return {"hookSpecificOutput": {
            "hookEventName": input_data["hook_event_name"],
            "permissionDecision": "deny",
            "permissionDecisionReason": "rm -rf is not allowed"}}
    return {}                                        # empty dict = no opinion

options = ClaudeAgentOptions(
    mcp_servers={"ops": ops},
    allowed_tools=["mcp__ops__row_count", "Read", "Agent"],
    hooks={"PreToolUse": [HookMatcher(matcher="Bash", hooks=[block_destructive_bash])]},
    agents={"sql-reviewer": AgentDefinition(
        description="Reviews SQL for safety. Use before any query is shown to the user.",
        prompt="You review SQL. Flag anything that writes or scans a full table.",
        tools=["Read"], model="haiku")},
)

print(asyncio.run(row_count.handler({"table": "orders"})))
print(asyncio.run(block_destructive_bash(
    {"hook_event_name": "PreToolUse", "tool_input": {"command": "rm -rf /data"}}, "t1", None)))
```

This block was run. It printed the tool result `{'content': [{'type': 'text', 'text': '42'}]}` and the hook's `deny` decision, and the options object built with one server, one hook matcher and one subagent. No model call was made.

[[fig:claudeplatform_sdk_order]]

**Permissions.** `permission_mode` takes `default`, `dontAsk`, `acceptEdits`, `bypassPermissions`, `plan` and `auto`. The order of checks is: hooks, deny rules (`disallowed_tools`), ask rules, the permission mode, allow rules (`allowed_tools`), then your `can_use_tool` callback. Two traps follow. `allowed_tools` is an approval list, not a restriction: unlisted tools fall through to the mode and the callback. A bare name in `disallowed_tools` removes the tool, and a scoped rule such as `Bash(rm *)` denies matching calls even in `bypassPermissions`. `can_use_tool` receives `(tool_name, input_data, context)` and returns `PermissionResultAllow(updated_input=...)` or `PermissionResultDeny(message=..., interrupt=...)`. In `dontAsk` mode anything that would prompt is denied without calling the callback.

**Hooks.** A hook is a Python callback `async def cb(input_data, tool_use_id, context)`. In Python the events are `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `UserPromptSubmit`, `Stop`, `SubagentStop`, `PreCompact`, `Notification`, `SubagentStart` and `PermissionRequest`. Event names are case sensitive. `HookMatcher` takes `matcher` (a tool name, `Write|Edit` or a regex), `hooks`, `timeout` and `on_failure`. A deny returns `hookSpecificOutput` with `permissionDecision` of `allow`, `deny`, `ask` or `defer`. When several PreToolUse hooks answer, deny beats defer, which beats ask, which beats allow. Hooks are for rules you must enforce. A prompt asking Claude to behave is only a request.

**Subagents.** Pass `agents={"name": AgentDefinition(description, prompt, tools, model, ...)}`, add `"Agent"` to `allowed_tools`, and Claude delegates by the `description`. Older versions called the tool `Task`, so match both names when you read tool-use blocks. A subagent that omits `tools` inherits all tools. Messages from inside a subagent carry `parent_tool_use_id`. For design advice see [Multi-agent systems](#multiagent).

**Sessions, cost and tokens.** The `ResultMessage` carries `session_id`, `num_turns`, `total_cost_usd`, `usage`, `model_usage` and a `subtype` (`success`, `error_during_execution`, `error_max_turns`, `error_max_budget_usd`). Save `session_id`, and later set `resume="<id>"`. Set `fork_session=True` to branch with copied history. Session files sit under `~/.claude/projects/`. `total_cost_usd` is a client-side estimate, not your bill. It includes subagent requests, but `usage` does not, so use `model_usage` for token totals across the whole tree. A resumed session's total already includes earlier spend, so read the last total instead of adding them.

> **Tip:** Checked against the official documentation on 2026-12-21: Agent SDK overview, Python reference, permissions, hooks, subagents, sessions, MCP, custom tools and cost tracking. The tool handler, hook, option objects and the import of every name ran with `claude-agent-sdk` 0.2.189. `query()` and `ClaudeSDKClient` were not run, because they start Claude Code and call the API. The end of the Python reference page and the end of the hooks page were read through a summary.

::: deeper
**Settings sources.** For `query()`, project settings (`.claude/settings.json`, `.mcp.json`) load by default. If you set `setting_sources` yourself, include `"project"` or they are skipped. See [Claude Code as an agent platform](#claudeplatform) for what those files hold.

**SDK or Messages API or Managed Agents?** Messages API when you want your own loop and any control flow. The Agent SDK when you want Claude Code's tools and loop inside your process, on your own machine or container. Managed Agents when you want Anthropic to host the loop and the sandbox. For a runtime comparison with other frameworks see [Agent frameworks](#frameworks).

> **Interview:** "Your SDK agent must never delete files, even if the model asks nicely." Do not rely on the prompt. Put `Bash(rm *)` in `disallowed_tools`, which denies the call in every mode, and add a `PreToolUse` hook as a second layer. Run it in a container with no write access to the data. Log denials from the result and test the rule with an adversarial prompt.
:::

::: check
?? Does `allowed_tools=["Read"]` stop Claude from using Bash?
No. It only pre-approves Read. Other tools fall through to the permission mode and `can_use_tool`. Use `disallowed_tools` or `tools` to remove tools.

?? How is an in-process tool named when the server is `ops` and the tool is `row_count`?
`mcp__ops__row_count`.

?? Why not add up `total_cost_usd` over resumed runs?
A resumed session's total already includes its earlier spend. Read the last non-zero value.
:::

::: resources
- Docs: [Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview) · what it is and install
- Docs: [Python reference](https://code.claude.com/docs/en/agent-sdk/python) · query, client, options, messages
- Docs: [Permissions](https://code.claude.com/docs/en/agent-sdk/permissions) · modes and evaluation order
- Docs: [Hooks](https://code.claude.com/docs/en/agent-sdk/hooks) · events and return values
- Docs: [Subagents](https://code.claude.com/docs/en/agent-sdk/subagents) · AgentDefinition
- Docs: [Custom tools](https://code.claude.com/docs/en/agent-sdk/custom-tools) · @tool and in-process servers
- Docs: [Tracking cost and usage](https://code.claude.com/docs/en/agent-sdk/cost-tracking) · estimates and model usage
:::

### Claude Code as an agent platform

::: plain
Claude Code is a coding agent in your terminal, but most of its power is configuration: a few files decide what it may do, what it remembers, which helpers it can call and what runs automatically. Think of a new engineer. A settings file is their access badge, hooks are the pre-commit checks, subagents are the specialists they can call in, and skills are the runbooks on the shelf.
:::

**Settings and scope.** Settings are strict JSON (no comments, no trailing commas). From highest precedence: managed settings (set by an administrator, cannot be overridden), the `--settings` flag, `.claude/settings.local.json` (personal, not committed), `.claude/settings.json` (shared, committed) and `~/.claude/settings.json` (user). List keys such as `permissions.allow` merge across files, and single-value keys take the highest-precedence value. `/status` shows which sources loaded.

[[fig:claudeplatform_cc_layers]]

**Permissions.** Rules look like `Tool` or `Tool(specifier)`, and they are checked deny first, then ask, then allow, and the first match wins. An allow rule cannot carve an exception out of a deny. The modes are `default`, `acceptEdits`, `plan`, `auto`, `dontAsk` and `bypassPermissions`. The docs say `auto` and `bypassPermissions` set as `defaultMode` in project or local files are ignored, so set them in user or managed settings or on the command line.

```json
{
  "permissions": {
    "allow": ["Bash(npm run test *)", "Bash(git log *)", "Read(./docs/**)"],
    "ask":   ["Bash(git push *)"],
    "deny":  ["Read(./.env)", "Read(./.env.*)", "Bash(rm *)", "WebFetch(domain:internal.example.com)"],
    "defaultMode": "acceptEdits"
  },
  "env": {"PIPELINE_ENV": "dev"}
}
```

**Hooks.** Hooks run your commands at points in the loop, and unlike a prompt they always run. The settings schema is `hooks`, then an event name, then a list of matcher groups, each with `matcher` and a `hooks` list of handlers. A handler of type `command` has `command` and an optional `timeout`. A handler can also be `http`, `mcp_tool`, `prompt` or `agent`. The docs list many events, among them `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PermissionRequest`, `PostToolUse`, `PostToolUseFailure`, `Notification`, `SubagentStart`, `SubagentStop`, `Stop`, `PreCompact` and `SessionEnd`. The command receives JSON on stdin (`session_id`, `cwd`, `hook_event_name`, and for tool events `tool_name` and `tool_input`). **Exit code 2 blocks** the action for events such as `PreToolUse`, and stderr becomes the reason shown to Claude. Or exit 0 and print JSON with `hookSpecificOutput`, `hookEventName` and `permissionDecision` (`allow`, `deny`, `ask` or `defer`).

```json
{
  "hooks": {
    "PreToolUse": [
      {"matcher": "Bash",
       "hooks": [{"type": "command",
                  "command": "${CLAUDE_PROJECT_DIR}/.claude/hooks/check_sql.sh",
                  "timeout": 30}]}
    ],
    "PostToolUse": [
      {"matcher": "Edit|Write",
       "hooks": [{"type": "command", "command": "${CLAUDE_PROJECT_DIR}/.claude/hooks/format.sh"}]}
    ]
  }
}
```

A matcher with only letters, `|` and `,` is an exact list (`Edit|Write`). Any other character makes it a JavaScript regex (`mcp__memory__.*`). `${CLAUDE_PROJECT_DIR}` is an environment variable the docs list for hook commands.

**Subagents.** A subagent is a Markdown file with YAML front matter in `.claude/agents/` (project) or `~/.claude/agents/` (user). `name` and `description` are required, and the body is the system prompt. Optional fields include `tools`, `disallowedTools`, `model` (`sonnet`, `opus`, `haiku`, a full id or `inherit`), `permissionMode`, `maxTurns`, `skills`, `mcpServers`, `hooks` and `memory`. Omitting `tools` means the subagent inherits all tools, so list them to limit what it can do.

```markdown
---
name: sql-reviewer
description: Reviews SQL for safety and cost. Use before running any query on a shared database.
tools: Read, Grep
model: haiku
---
You review SQL. Reject statements that write, and flag full-table scans.
Answer with a verdict and one line per problem.
```

**Skills and slash commands.** A skill is a folder `.claude/skills/<name>/SKILL.md` (project) or `~/.claude/skills/<name>/SKILL.md` (personal), with `name` and `description` in front matter. It becomes a `/name` command, and Claude can also load it on its own unless you set `disable-model-invocation: true`. Arguments arrive as `$ARGUMENTS`. The older `.claude/commands/<name>.md` files still work and take the same front matter. This is the same format as in [The MCP connector and Agent Skills](#claudeplatform), so one skill can serve the API and Claude Code.

**Plugins and marketplaces.** A plugin bundles skills, agents, hooks and MCP servers. Its manifest is `.claude-plugin/plugin.json`, with components in `skills/`, `agents/`, `hooks/hooks.json` and `.mcp.json`. A marketplace is a git repo or folder with `.claude-plugin/marketplace.json` holding `name`, `owner` and a `plugins` array (`name`, `source`, `description`). In a session you run `/plugin marketplace add owner/repo` and then `/plugin install my-plugin@my-marketplace`. From a shell, `claude plugin validate <dir>` checks a plugin. Install scopes are user, project and local.

**MCP.** Add a server with `claude mcp add --transport http <name> <url>`, or for a local process `claude mcp add --transport stdio <name> -- <command> [args]` (the `--` is required). `-s local|project|user` picks the scope. Project scope writes `.mcp.json` at the repo root, which teammates share, and Claude asks for approval before using it. `.mcp.json` supports `${VAR}` and `${VAR:-default}` in `command`, `args`, `env`, `url` and `headers`, so secrets stay out of git.

```json
{
  "mcpServers": {
    "tickets": {"type": "http", "url": "https://mcp.example.com/mcp",
                "headers": {"Authorization": "Bearer ${TICKETS_TOKEN}"}}
  }
}
```

**Headless mode and CI.** `claude -p "prompt"` runs once and exits. `--output-format` is `text`, `json` or `stream-json` (which needs `--verbose`). `--json-schema` returns validated output in `structured_output`. Control power with `--allowedTools`, `--disallowedTools`, `--permission-mode`, `--max-turns` and `--max-budget-usd`. Continue with `--continue` or `--resume <id>`. `--bare` skips hooks, skills, MCP and CLAUDE.md discovery for a clean run. In GitHub Actions use `anthropics/claude-code-action@v1`. A `prompt` input runs it in automation mode. Without one it waits for an `@claude` mention. `claude_args` carries CLI flags.

```yaml
name: PR review
on: {pull_request: {types: [opened, synchronize]}}
jobs:
  review:
    runs-on: ubuntu-latest
    permissions: {contents: read, pull-requests: write, id-token: write}
    steps:
      - uses: actions/checkout@v6
        with: {fetch-depth: 1}
      - uses: anthropics/claude-code-action@v1
        with:
          anthropic_api_key: ${{ secrets.ANTHROPIC_API_KEY }}
          prompt: "Review this pull request for SQL that writes to shared tables."
          claude_args: "--max-turns 5 --model claude-sonnet-5-6"
```

The JSON blocks above were parsed with Python's `json` module and the YAML with a YAML parser. Nothing was run in Claude Code or in GitHub, so treat the workflow as a starting point.

> **Tip:** Checked against the official documentation on 2026-12-21: Claude Code settings, permissions, hooks, hooks guide, subagents, skills, slash commands, plugins, plugin marketplaces, MCP, headless and GitHub Actions pages. Several long pages were read partly through a summary. The settings reference, the plugin manifest reference and the built-in slash command list were not read, so this topic does not list them.

::: deeper
**The Agent SDK relation.** The Agent SDK runs the same Claude Code runtime, reads the same `.claude/` files and uses the same permission rules. Code that you prototype in the CLI moves into the SDK, and a hook written in Python needs only the SDK's hook shape. A CLI hook is a command that reads stdin, while an SDK hook is a Python callback, so the two are written differently.

**Safety in CI.** Never run `bypassPermissions` or `--dangerously-skip-permissions` on a runner that holds secrets and untrusted input, such as comments from strangers. Give the job only the `permissions` it needs and a short `--allowedTools` list, and keep write tokens away from forked pull requests. Pin the action by version.

**Instructions.** `CLAUDE.md` holds standing instructions: `./CLAUDE.md` for the project and `~/.claude/CLAUDE.md` for you. Files import others with `@path`. Keep it short, since it is loaded into every session. See [Context engineering, memory and RAG](#memory) for the general idea.

> **Interview:** "How do you stop Claude Code from reading secrets?" Put `Read(./.env)` and similar paths in `permissions.deny` in the shared settings file, since deny always wins. Add a `PreToolUse` hook that exits 2 for anything else you care about. Rules apply to the tool calls, so also keep secrets out of the repo and the working directory.
:::

::: check
?? Which settings file wins: `.claude/settings.json` or `.claude/settings.local.json`?
The local file, because it has higher precedence. Managed settings beat both.

?? What does a hook command do to block a tool call?
It exits with code 2, and stderr is the reason. Or it prints JSON with `permissionDecision` set to `deny`.

?? Which flag makes `claude -p` return JSON that matches a schema?
`--json-schema`, with the result in `structured_output`.
:::

::: resources
- Docs: [Settings](https://code.claude.com/docs/en/settings) · files, scopes, precedence
- Docs: [Permissions](https://code.claude.com/docs/en/permissions) · rules and modes
- Docs: [Hooks reference](https://code.claude.com/docs/en/hooks) · events, input, exit codes
- Docs: [Subagents](https://code.claude.com/docs/en/sub-agents) · file format
- Docs: [Skills](https://code.claude.com/docs/en/skills) · SKILL.md and slash commands
- Docs: [Plugins](https://code.claude.com/docs/en/plugins) · building and installing plugins
- Docs: [Plugin marketplaces](https://code.claude.com/docs/en/plugin-marketplaces) · publishing and sharing plugins
- Docs: [Run Claude Code programmatically](https://code.claude.com/docs/en/headless) · headless flags
- Docs: [GitHub Actions](https://code.claude.com/docs/en/github-actions) · claude-code-action
- Video: [Claude Code best practices | Code w/ Claude (Anthropic)](https://www.youtube.com/watch?v=gv0WHhKelSE) · Claude Code best practices from Code w/ Claude
:::

### Claude on Bedrock, Google Cloud, Microsoft Foundry and AWS

::: plain
The same Claude models are sold in several shops. Anthropic's own shop has every feature first. The cloud shops add what your company already has: one bill, one identity system, one network. The catch is that each shop stocks only part of the range. Before you design around a feature, check that your shop sells it.
:::

**The five offerings.** The platform pages describe these. They differ in who operates the service, so they differ in features, data handling and billing.

| Offering | Operated by | Python client | Endpoint shape |
|---|---|---|---|
| Claude API | Anthropic | `Anthropic` | `api.anthropic.com/v1/messages` |
| Claude in Amazon Bedrock (mantle) | AWS | `AnthropicBedrockMantle` | `bedrock-mantle.{region}.api.aws/anthropic/v1/messages` |
| Claude Platform on AWS | Anthropic, billed through AWS Marketplace | `AnthropicAWS` (beta client) | `aws-external-anthropic.{region}.api.aws` |
| Claude Models on Google Cloud, Google managed | Google Cloud | `AnthropicVertex` | `aiplatform.googleapis.com/.../publishers/anthropic/models/{id}:rawPredict` |
| Claude Models on Google Cloud, Anthropic managed | Anthropic, billed through Google Cloud Marketplace | `AnthropicGoogleCloud` (beta client) | `claude.googleapis.com/v1/projects/{project}/locations/global/workspaces/{workspace}/invoke` |
| Claude in Microsoft Foundry | Microsoft, billed through Azure Marketplace | `AnthropicFoundry` | `{resource}.services.ai.azure.com/anthropic/v1/*` |

Install the extras you need with `pip install -U "anthropic[bedrock]"`, `"anthropic[aws]"`, `"anthropic[vertex]"` or `"anthropic[google_cloud]"`. The Foundry client is in the base package and needs `azure-identity` for Microsoft Entra ID login. The Bedrock runtime endpoint has its own `AnthropicBedrock` client. It is the one that serves Opus 5.6 and Sonnet 5.6, and the code below uses it for them.

**Model ids differ.** The ids below come from each page's table. The Bedrock id carries an `anthropic.` prefix (and `global.` for the models served only on the `bedrock-runtime` endpoint), Google managed takes the model in the URL, and on Foundry the value you pass is your deployment name (the default is the Claude id).

| Model | Claude API, AWS Platform, Google, Foundry | Bedrock |
|---|---|---|
| Opus 5.6 | `claude-opus-5-6` | `global.anthropic.claude-opus-5-6` |
| Sonnet 5.6 | `claude-sonnet-5-6` | `global.anthropic.claude-sonnet-5-6` |
| Haiku 5.5 | `claude-haiku-5-5` | `anthropic.claude-haiku-5-5` |

Older models use other shapes, for example Google managed writes `claude-haiku-4-5@20251001` and Anthropic managed writes `claude-haiku-4-5-20251001`. Opus 5.6 and Sonnet 5.6 are listed only for the `bedrock-runtime` endpoint (client `AnthropicBedrock`, request URL `bedrock-runtime.{region}.amazonaws.com/model/{id}/invoke`), not for the `bedrock-mantle` endpoint, whose table still lists the 5.5 models. The mantle page also says access is set per model in the AWS console.

```python
import anthropic

MODEL_IDS = {"api": "claude-sonnet-5-6", "bedrock": "global.anthropic.claude-sonnet-5-6",
             "aws": "claude-sonnet-5-6", "vertex": "claude-sonnet-5-6",
             "foundry": "claude-sonnet-5-6"}          # Foundry: your deployment name

def make_client(platform: str, **kw):
    if platform == "api":
        return anthropic.Anthropic(**kw)                                  # ANTHROPIC_API_KEY
    if platform == "bedrock":
        return anthropic.AnthropicBedrock(aws_region="us-east-1", **kw)   # bedrock-runtime serves Sonnet 5.6
    if platform == "aws":                                                 # needs a workspace id
        return anthropic.AnthropicAWS(aws_region="us-east-1", workspace_id="wrkspc_demo", **kw)
    if platform == "vertex":
        return anthropic.AnthropicVertex(region="global", project_id="my-project", **kw)
    if platform == "foundry":
        return anthropic.AnthropicFoundry(resource="my-resource", **kw)
    raise ValueError(platform)

def ask(platform: str, prompt: str, **kw) -> str:
    r = make_client(platform, **kw).messages.create(
        model=MODEL_IDS[platform], max_tokens=200,
        messages=[{"role": "user", "content": prompt}])
    return r.content[0].text
```

This was run with fake credentials and a scripted transport. The five calls went to `api.anthropic.com/v1/messages`, `bedrock-runtime.us-east-1.amazonaws.com/model/global.anthropic.claude-sonnet-5-6/invoke`, `aws-external-anthropic.us-east-1.api.aws/v1/messages`, `aiplatform.googleapis.com/v1/projects/my-project/locations/global/publishers/anthropic/models/claude-sonnet-5-6:rawPredict` and `my-resource.services.ai.azure.com/anthropic/v1/messages`, with the model ids above. No cloud account was used. Real calls need each platform's own login, shown next.

[[fig:claudeplatform_platforms]]

**Authentication.** Bedrock uses AWS identity (a service role, an assumed role with SigV4, or a bearer token in `AWS_BEARER_TOKEN_BEDROCK`). Claude Platform on AWS uses SigV4 or an API key (`ANTHROPIC_AWS_API_KEY`), and every request needs the `anthropic-workspace-id` header. Google managed uses Application Default Credentials. Anthropic managed uses a Google OAuth token and ignores `ANTHROPIC_API_KEY`. Foundry uses an API key or a Microsoft Entra ID token with the scope `https://ai.azure.com/.default`.

**Feature gaps.** This is where plans break. From the platform pages:

- **Bedrock** supports the Messages API, prompt caching, thinking, citations, structured outputs and the memory, bash, text editor, computer use and browser use tools. It does not support the Files API, code execution, web search, web fetch, the advisor tool, Agent Skills, the MCP connector, programmatic tool calling, Message Batches, or the Models, Admin and Usage and Cost APIs.
- **Google managed** adds web search and fast mode but lacks the Files API, code execution, web fetch, advisor, Skills, the MCP connector, programmatic tool calling, batches and Managed Agents.
- **Foundry** does not support the Admin, Advisor, Managed Agents, Compliance, Models or Message Batches APIs. For models hosted on Azure it also lacks code execution, Skills, programmatic tool calling and the Files API, and limits web search and web fetch to the versions `web_search_20250305` and `web_fetch_20250910`. Requests for unsupported features return 400.
- **Claude Platform on AWS** has near parity with the Claude API and takes beta features through the `anthropic-beta` header. Not supported are OAuth, fast mode and OpenAI-compatible endpoints.

**Managed Agents on each.** Beta on the Claude API, Bedrock (its own setup, no web search or fetch tools, with AWS's web search tool through Bedrock AgentCore Gateway as the alternative), Claude Platform on AWS and the Anthropic-managed Google Cloud offering. Not supported on Google managed or on Foundry.

**Compliance and residency.** Bedrock's global endpoint routes dynamically at no premium, and its regional endpoint pins one region at a 10 percent premium. Claude Platform on AWS takes `inference_geo` per request, with `us` at a 1.1 times multiplier. Google managed offers global, multi-region `us` and `eu`, and regional endpoints, where multi-region and regional cost 10 percent more on 4.5 and later. Foundry offers Global Standard and, for models hosted on Azure, US Data Zone Standard. Pricing and residency rules change, so read the page for your region before you sign anything. For the deployment side see [Deploying and serving agents](#platforms).

> **Tip:** Checked against the official documentation on 2026-12-21: the Amazon Bedrock, Claude Platform on AWS, Google Cloud (Google managed and Anthropic managed) and Microsoft Foundry pages. The client names, endpoints and ids were confirmed by constructing the clients and capturing the request URLs with `anthropic` 2.14.0. The feature lists are copied from the pages' own supported and unsupported lists, and I did not test them on the platforms. The long AWS and Anthropic-managed pages were partly read through a summary, so the Anthropic-managed unsupported list is not given here.

::: deeper
**Pick by constraint, not by taste.** If you need the newest beta features (Skills, code execution, batches, the Files API, Managed Agents), use the Claude API or Claude Platform on AWS. If procurement, a private network and one cloud identity matter most and you can live without those features, use the hyperscaler's own service. Ask first: which of the tools in [Tools and features Claude brings](#claudeplatform) does my agent need? Then read that platform's list.

**Portability.** Keep the platform choice in one factory function like `make_client` above, and keep platform-specific beta flags out of agent code. Write evals that run on both the platform and the Claude API, since quotas, latency and enabled features can differ. For provider-neutral routing see [Building agents with real models](#realmodels).

**Data handling.** Foundry hosted on Azure keeps prompts and completions on Azure, while operational data goes to Anthropic systems outside Azure. Bedrock describes zero operator access for Anthropic. Compliance claims such as HIPAA or ZDR are per feature and per platform: Managed Agents is not eligible for either on the Claude API.

> **Interview:** "Legal says all traffic must stay inside our AWS account. What do you check?" I would use Bedrock, since AWS operates it. Then I list the features the agent uses and compare them with Bedrock's unsupported list (no code execution, no web search, no Files API, no MCP connector). Missing ones need my own tools instead. I would also pick the regional or inference-profile option that matches the residency rule and accept the premium it costs.
:::

::: check
?? What is the Sonnet 5.6 model id on Bedrock?
`global.anthropic.claude-sonnet-5-6`, served on the `bedrock-runtime` endpoint.

?? Which platforms do not support Managed Agents?
Google Cloud (Google managed) and Microsoft Foundry.

?? What does a request for an unsupported feature on Foundry return?
A 400 error, by design.
:::

::: resources
- Docs: [Claude in Amazon Bedrock](https://platform.claude.com/docs/en/build-with-claude/claude-in-amazon-bedrock) · mantle endpoint, auth, ids
- Docs: [Claude Platform on AWS](https://platform.claude.com/docs/en/build-with-claude/claude-platform-on-aws) · Anthropic-operated, billed by AWS
- Docs: [Claude Models on Google Cloud, Google managed](https://platform.claude.com/docs/en/build-with-claude/claude-models-on-google-cloud/google-managed) · Vertex
- Docs: [Claude Models on Google Cloud, Anthropic managed](https://platform.claude.com/docs/en/build-with-claude/claude-models-on-google-cloud/anthropic-managed) · Anthropic-operated
- Docs: [Claude in Microsoft Foundry](https://platform.claude.com/docs/en/build-with-claude/claude-in-microsoft-foundry) · Azure resource and auth
- Docs: [Claude by Anthropic - Models in Amazon Bedrock](https://aws.amazon.com/bedrock/anthropic/) · AWS page for Claude
- Docs: [Anthropic Claude Messages API - Amazon Bedrock](https://docs.aws.amazon.com/bedrock/latest/userguide/model-parameters-anthropic-claude-messages.html) · AWS request reference
- Docs: [Anthropic's Claude on Google Cloud models](https://cloud.google.com/vertex-ai/generative-ai/docs/partner-models/claude) · Google Cloud model page
- Docs: [Request predictions with Claude models](https://cloud.google.com/vertex-ai/generative-ai/docs/partner-models/claude/use-claude) · Google Cloud usage
- Docs: [Deploy and use Claude models in Microsoft Foundry](https://learn.microsoft.com/en-us/azure/foundry/foundry-models/how-to/use-foundry-models-claude) · Microsoft page
- Docs: [Models overview](https://platform.claude.com/docs/en/models/overview) · ids per platform
:::

## Wrap-up

### Cheat sheet

| Topic | What to remember |
|---|---|
| Managed Agents header | `managed-agents-2026-04-01`, set by the SDK. Beta. |
| Four objects | Agent, environment, session, events. Endpoints `/v1/agents`, `/v1/environments`, `/v1/sessions`. |
| Agent toolset | `agent_toolset_20260401`: `bash`, `read`, `write`, `edit`, `glob`, `grep`, `web_fetch`, `web_search`. |
| Turn the toolset down | `default_config: {"enabled": false}` then enable names in `configs`. |
| Custom tool in a session | `agent.custom_tool_use`, answer with `user.custom_tool_result`. |
| Permission policy | `always_allow`, `always_ask`, `auto`. Approve with `user.tool_confirmation`. |
| Session done | `session.status_idle` with `stop_reason.type` `end_turn`, `requires_action` or `budget_reached`. |
| Managed Agents data | 30-day sandbox checkpoint, transcripts until deleted, not ZDR or HIPAA eligible. |
| Rate limits | 300 create and 1,200 read requests a minute per organization. |
| Agent SDK entry points | `query()` for one task, `ClaudeSDKClient` for a conversation. Package `claude-agent-sdk`. |
| In-process tool name | `mcp__<server>__<tool>`, from `@tool` and `create_sdk_mcp_server`. |
| `allowed_tools` | Pre-approves only. Use `disallowed_tools` to deny. |
| SDK permission order | Hooks, deny, ask, mode, allow, `can_use_tool`. |
| SDK cost | `total_cost_usd` is an estimate. Use `model_usage` for the whole tree. |
| Claude Code settings | Managed, `--settings`, local, project, user. Deny, ask, allow. |
| Hook block | Exit code 2 or `permissionDecision: "deny"`. |
| Headless | `claude -p`, `--output-format json`, `--allowedTools`, `--max-turns`. |
| CI | `anthropics/claude-code-action@v1` with `prompt` and `claude_args`. |
| Bedrock id | `global.anthropic.claude-sonnet-5-6` (bedrock-runtime). Other platforms use `claude-sonnet-5-6`. |
| Platform gaps | Check the unsupported list before you design. Managed Agents is missing on Google managed and Foundry. |

### Practice

::: try
**1. Read an event log.** A Managed Agents stream shows `session.status_running`, two `agent.tool_use` events, one `agent.mcp_tool_use` and then `session.status_idle` with `stop_reason.type` of `requires_action`. What happened and what must your code send next?
:::

?? Answer to 1
The agent paused because a call needs approval. The MCP tool use is the likely one, because MCP toolsets default to `always_ask`. Find the call in the event list, show it to a person, and send a `user.tool_confirmation` event with that `tool_use_id` and `result` of `allow` or `deny`. The session then continues.

::: try
**2. Build a guarded SDK tool (no network).** Write an Agent SDK tool `row_count` for a table name that returns a count from a dict, returns `is_error` for unknown tables, and a `PreToolUse` hook that denies any Bash command containing `DROP `. Build the `ClaudeAgentOptions` and test the tool and the hook directly, without calling a model.
:::

?? A solution to 2

```python
import asyncio
from claude_agent_sdk import tool, create_sdk_mcp_server, ClaudeAgentOptions, HookMatcher

COUNTS = {"orders": 42, "refunds": 7}

@tool("row_count", "Count rows in a known table", {"table": str})
async def row_count(args):
    if args["table"] not in COUNTS:
        return {"content": [{"type": "text", "text": "unknown table"}], "is_error": True}
    return {"content": [{"type": "text", "text": str(COUNTS[args["table"]])}]}

async def no_drop(input_data, tool_use_id, context):
    if "DROP " in input_data["tool_input"].get("command", "").upper():
        return {"hookSpecificOutput": {"hookEventName": input_data["hook_event_name"],
                "permissionDecision": "deny", "permissionDecisionReason": "DROP is blocked"}}
    return {}

options = ClaudeAgentOptions(
    mcp_servers={"ops": create_sdk_mcp_server(name="ops", tools=[row_count])},
    allowed_tools=["mcp__ops__row_count"],
    disallowed_tools=["Bash(rm *)"],
    hooks={"PreToolUse": [HookMatcher(matcher="Bash", hooks=[no_drop])]})

print(asyncio.run(row_count.handler({"table": "orders"})))
print(asyncio.run(row_count.handler({"table": "users"})))
print(asyncio.run(no_drop({"hook_event_name": "PreToolUse",
                           "tool_input": {"command": "psql -c 'drop table x'"}}, "t", None)))
```

The first call returns `42`, the second sets `is_error`, and the hook returns a `deny` decision. To run it against a model, pass `options` to `query()`.

::: try
**3. Write the Claude Code files.** For a repo with a Postgres database, write a `.claude/settings.json` that denies reading `.env`, asks before `git push`, and runs a hook script before every Bash call. Then write a `.mcp.json` for a remote server that takes its token from an environment variable.
:::

?? A solution to 3

```json
{
  "permissions": {
    "deny": ["Read(./.env)", "Read(./.env.*)"],
    "ask": ["Bash(git push *)"]
  },
  "hooks": {
    "PreToolUse": [
      {"matcher": "Bash",
       "hooks": [{"type": "command",
                  "command": "${CLAUDE_PROJECT_DIR}/.claude/hooks/check_sql.sh",
                  "timeout": 30}]}
    ]
  }
}
```

```json
{"mcpServers": {"tickets": {"type": "http", "url": "https://mcp.example.com/mcp",
                            "headers": {"Authorization": "Bearer ${TICKETS_TOKEN}"}}}}
```

::: try
**4. Pick a platform.** A bank wants an agent that uses code execution and Agent Skills, but its security team only allows traffic through its Azure tenant. What do you tell them?
:::

?? Answer to 4
Foundry hosted on Azure does not support code execution or Agent Skills, and the request returns 400. The options are: build those two capabilities as your own tools that run inside the tenant, accept the Claude API or Claude Platform on AWS for the parts that need them (if policy allows), or change the design. Check the Foundry page again before deciding, because supported features change.

### What comes next

The next section, [Building agents with real models](#realmodels), takes everything here and runs it across several providers. It builds the same small ops assistant in each framework, adds a provider router with fallbacks and retries, and shows how to run the projects on a free model when you cannot pay for Claude.
