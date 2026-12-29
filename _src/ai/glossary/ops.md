Terms for running agents in production: serving open-weight models, gateways and routing, deployment on Kubernetes, reliability patterns, latency and cost.

## A to Z

### Air-gapped deployment

Running a system with no connection to the internet. Weights, container images, packages and charts are brought in with checksums and signatures, and all telemetry is turned off.

Learn more: [Agent identity, secrets and networking in the enterprise](agentic-ai-guide.html#platforms:1.0)

### Backpressure

Keeping a burst of events from becoming a burst of parallel model calls, by capping concurrency, batching similar events and setting a daily budget with an alert.

Learn more: [Event-driven, scheduled and ambient agents](agentic-ai-guide.html#production:4.1)

### Baseline measurement

Timing the task as people do it today, on a sample, before the agent exists. Value is then the time saved minus the time spent reviewing, counting only what is real.

Learn more: [Business case, ROI and change management for agent rollouts](agentic-ai-guide.html#roles:1.1)

### Batch API

A provider endpoint that processes many requests asynchronously, usually within hours, at a lower price. Good for nightly classification, documentation and evaluation runs.

Learn more: [Cost and latency optimisation](agentic-ai-guide.html#production:2.0)

### Cache breakpoint

A `cache_control` marker on a content block. The cache covers the prefix in the order tools, system, then messages, up to that block.

Learn more: [Prompt caching in practice](agentic-ai-guide.html#claudeplatform:0.3)

### Cache read and write tokens

The usage fields `cache_creation_input_tokens` and `cache_read_input_tokens`, which show how much input was written to or read from the cache. A write costs more than normal input and a read costs a small fraction.

Learn more: [Prompt caching in practice](agentic-ai-guide.html#claudeplatform:0.3)

### Canary release

Sending a small share of users to a new version, split by a stable hash of the user id so each user keeps one version, and comparing a metric chosen in advance. Decide the minimum number of runs first, as a tiny canary tells you nothing.

Learn more: [Release management for agents: versioning, canaries and rollback](agentic-ai-guide.html#production:4.0)

### Circuit breaker

A guard that stops calling a failing dependency for a while after repeated errors, and sends traffic to a fallback, so a broken model or tool does not slow every request.

Learn more: [Reliability patterns for agents](agentic-ai-guide.html#production:0.0)

### Cloudflare Agents

Cloudflare's agent runtime where each agent is a Durable Object with its own identity, local SQL storage and recoverable execution. It is an edge runtime near the user, not a model on the user's device.

Learn more: [On-device and edge agents](agentic-ai-guide.html#interfaces:1.0)

### Continuous batching

A serving technique that adds new requests to the running batch and removes finished ones at every step, instead of waiting for a whole batch to finish. A main reason vLLM serves many more users per GPU.

Learn more: [Serving open-weight models on-prem: vLLM, Ollama and TGI](agentic-ai-guide.html#platforms:0.0)

### Cost per successful task

Total spend divided by the number of runs that actually succeeded. The honest cost metric for agents, because cheap runs that fail are not cheap.

Learn more: [Cost and latency optimisation](agentic-ai-guide.html#production:2.0)

### Durable execution

Running a long workflow so that every step is recorded and the run can resume exactly where it stopped after a crash or a long wait. Engines include Temporal; LangGraph checkpoints give a lighter version.

Learn more: [Durable execution and long-running agents](agentic-ai-guide.html#production:0.1)

### Eval gate

A rule a candidate version must pass before release, such as an absolute score floor and no regression against the current production version on a frozen set. Keep a list of critical cases that must never regress.

Learn more: [Release management for agents: versioning, canaries and rollback](agentic-ai-guide.html#production:4.0)

### Event deduplication

Refusing to process the same event id twice, because queues and webhooks usually deliver at least once. Treat it like an idempotent pipeline load.

Learn more: [Event-driven, scheduled and ambient agents](agentic-ai-guide.html#production:4.1)

### Exponential backoff with jitter

Retrying a failed call after waits that grow each time (1, 2, 4 seconds and so on) with random variation, so many clients do not retry in lockstep. Honour any `retry-after` header.

Learn more: [Reliability patterns for agents](agentic-ai-guide.html#production:0.0)

### Fallback

A backup path when the main one fails, such as a second model or a degraded answer. Test fallbacks on the evaluation set before you need them.

Learn more: [Reliability patterns for agents](agentic-ai-guide.html#production:0.0)

### Gemini Nano and AICore

Gemini Nano is Google's small model that runs on Android devices, and AICore is the Android system service that runs it on the device hardware and keeps it up to date. Prompts run locally, which keeps data on the device and allows offline use.

Learn more: [On-device and edge agents](agentic-ai-guide.html#interfaces:1.0)

### GGUF

A single-file model format used by llama.cpp and Ollama, usually holding quantised weights. Suited to CPUs, Apple Silicon and small deployments.

Learn more: [Serving open-weight models on-prem: vLLM, Ollama and TGI](agentic-ai-guide.html#platforms:0.0)

### Holdout group

A group that keeps the old process for a few weeks after launch. It measures an agent's value better than a before-and-after comparison, because volume and mix of work change.

Learn more: [Business case, ROI and change management for agent rollouts](agentic-ai-guide.html#roles:1.1)

### Human handover

Passing a conversation to a person as a state on the thread: the bot goes silent, a person is notified with the transcript so far, and the history is handed over so the customer does not repeat themselves. Decide who can give the thread back.

Learn more: [Chat platform and telephony agents: Slack, Teams, WhatsApp, SMS, email and phone](agentic-ai-guide.html#interfaces:0.1)

### Hybrid inference

Running a task on the device when it can and falling back to a cloud model when it cannot, because on-device models have token, hardware and capability limits. Firebase AI Logic's Hybrid API is the example the docs give.

Learn more: [On-device and edge agents](agentic-ai-guide.html#interfaces:1.0)

### Idempotency key

A unique key for an operation, such as run id plus tool plus normalised arguments, stored with the effect so a retried call returns the earlier result instead of doing the work twice.

Learn more: [Reliability patterns for agents](agentic-ai-guide.html#production:0.0)

### Inference

Running a trained model to produce output, as opposed to training it. Inference cost and latency dominate the running cost of agents.

Learn more: [Serving open-weight models on-prem: vLLM, Ollama and TGI](agentic-ai-guide.html#platforms:0.0)

### KV cache

The stored attention keys and values for tokens already processed, so each new token does not recompute them. It grows with context length and batch size and often limits how many requests a GPU can hold.

Learn more: [Serving open-weight models on-prem: vLLM, Ollama and TGI](agentic-ai-guide.html#platforms:0.0)

### LiteLLM

An open-source library and proxy that gives one OpenAI-style API over many model providers and local servers, with routing, fallbacks, virtual keys, budgets and spend logs in PostgreSQL.

Learn more: [LLM gateways and model routing: LiteLLM and alternatives](agentic-ai-guide.html#platforms:0.1)

### llama.cpp

An open-source C++ inference engine that runs quantised GGUF models on CPUs, Apple Silicon and modest GPUs. Ollama is built on it.

Learn more: [Serving open-weight models on-prem: vLLM, Ollama and TGI](agentic-ai-guide.html#platforms:0.0)

### LLM gateway

A service between applications and models that provides one API, routing and fallbacks, keys and budgets per team, logging and cost tracking, and policy checks.

Learn more: [LLM gateways and model routing: LiteLLM and alternatives](agentic-ai-guide.html#platforms:0.1)

### Message Batches

The Claude API for submitting many requests together with a `custom_id` each, at a 50 percent discount and with results later. It suits evals, backfills and nightly jobs.

Learn more: [Batch, Files and the usage and cost APIs](agentic-ai-guide.html#claudeplatform:0.4)

### ML Kit AgentRunner

The ML Kit GenAI API that runs an on-device agent loop over Gemini Nano with typed Kotlin tools, a maxTurns cap that defaults to 10 and optional human-confirmation hooks. The docs mark it as a preview with no SLA.

Learn more: [On-device and edge agents](agentic-ai-guide.html#interfaces:1.0)

### Ollama

A tool for downloading and running open-weight models locally with one command, serving an OpenAI-compatible API. Good for laptops and small teams; raise its default context length for agents.

Learn more: [Serving open-weight models on-prem: vLLM, Ollama and TGI](agentic-ai-guide.html#platforms:0.0)

### OpenAI-compatible endpoint

An HTTP API that follows OpenAI's Chat Completions format, offered by vLLM, Ollama, SGLang and gateways. It lets most frameworks switch to a local model by changing `base_url`.

Learn more: [Serving open-weight models on-prem: vLLM, Ollama and TGI](agentic-ai-guide.html#platforms:0.0)

### Orchestration budget

A limit written into a Cortex agent's specification, in seconds and tokens, on what one run may spend. It caps cost and runaway loops from inside the platform.

Learn more: [Snowflake Cortex Agents](agentic-ai-guide.html#dataplatforms:0.0)

### PagedAttention

vLLM's technique for storing the KV cache in small fixed-size blocks allocated on demand, like pages of virtual memory. Almost no memory is wasted and shared prefixes are stored once.

Learn more: [Serving open-weight models on-prem: vLLM, Ollama and TGI](agentic-ai-guide.html#platforms:0.0)

### Payback period

Build cost divided by net monthly value, in months. If any input is a guess, test the result at the low and high end of the guess.

Learn more: [Business case, ROI and change management for agent rollouts](agentic-ai-guide.html#roles:1.1)

### Phased rollout

Moving an agent through shadow mode, suggestions a person reviews, wider use and limited automation with audits. Each phase has a gate, a metric and a threshold agreed in advance.

Learn more: [Business case, ROI and change management for agent rollouts](agentic-ai-guide.html#roles:1.1)

### Prefill and decode

The two phases of generation: prefill processes the whole prompt at once (setting time to first token), decode produces output one token at a time. Agents are prefill-heavy, so prefix caching matters a lot.

Learn more: [Cost and latency optimisation](agentic-ai-guide.html#production:2.0)

### Prefix caching

Reusing the KV cache for prompt prefixes that requests share, such as a long system prompt and tool list, so they are not recomputed. The self-hosted counterpart of a provider's prompt caching.

Learn more: [Serving open-weight models on-prem: vLLM, Ollama and TGI](agentic-ai-guide.html#platforms:0.0)

### Prompt alias

A movable name, such as production or staging, that points at an immutable prompt version. Rolling back means moving the alias to an earlier version; Langfuse calls the same idea a label.

Learn more: [Release management for agents: versioning, canaries and rollback](agentic-ai-guide.html#production:4.0)

### Prompt registry

A store of immutable, numbered prompt versions with aliases, such as Langfuse prompt management or the MLflow prompt registry. Because SDKs cache prompts, a rollback may take effect only after the cache expires.

Learn more: [Release management for agents: versioning, canaries and rollback](agentic-ai-guide.html#production:4.0)

### Quantisation

Storing model weights (and sometimes the KV cache) with fewer bits, such as FP8 or INT4 (AWQ, GPTQ), to cut memory and speed up serving at a small quality cost. FP8 is usually very close to BF16.

Learn more: [Serving open-weight models on-prem: vLLM, Ollama and TGI](agentic-ai-guide.html#platforms:0.0)

### Rainbow deployment

A release method that shifts traffic to a new version gradually, so agents in the middle of a run are not all upgraded at once. Anthropic's research post describes it for long-running agents.

Learn more: [Release management for agents: versioning, canaries and rollback](agentic-ai-guide.html#production:4.0)

### Rate limit

A cap a provider or gateway puts on requests or tokens per minute. Exceeding it returns HTTP 429; retry with backoff, keep concurrency below the quota, and use caching and batching.

Learn more: [Working with model APIs](agentic-ai-guide.html#foundations:0.2)

### Read-back confirmation

Having a voice agent say an identifier back and wait for a yes before acting, because speech to text is weakest on codes, names and numbers.

Learn more: [Testing and operating voice agents](agentic-ai-guide.html#multimodal:0.2)

### Request signature verification

Checking that a webhook really came from the platform, such as Slack's X-Slack-Signature, an HMAC over the version, timestamp and raw body. Also reject timestamps more than five minutes old so replays fail.

Learn more: [Chat platform and telephony agents: Slack, Teams, WhatsApp, SMS, email and phone](agentic-ai-guide.html#interfaces:0.1)

### Retry budget

A cap on retries as a share of normal traffic, about 10% in Google's SRE guidance, so retries cannot overwhelm a struggling service.

Learn more: [Reliability patterns for agents](agentic-ai-guide.html#production:0.0)

### Scripted call test

A test that replays a caller with timing against a voice agent and checks what it said, which tools it called and what was cut off. It uses word frames and not recorded audio, so a speech-to-text update does not change results.

Learn more: [Testing and operating voice agents](agentic-ai-guide.html#multimodal:0.2)

### Server-sent events (SSE)

A plain HTTP response that stays open so a server can push a stream of events to a browser. The course's agent endpoint uses it to send AG-UI-style events for progress and approvals.

Learn more: [Generative UI and agent front-ends](agentic-ai-guide.html#interfaces:0.0)

### SGLang

An open-source serving engine for LLMs, comparable to vLLM, with a radix-tree prefix cache that suits heavy prefix reuse and structured output.

Learn more: [Serving open-weight models on-prem: vLLM, Ollama and TGI](agentic-ai-guide.html#platforms:0.0)

### SIP trunk

A phone-network connection that reaches voice agent code, supported by LiveKit and Pipecat, as an alternative to a telephony provider's WebSocket media stream.

Learn more: [Voice agent architectures](agentic-ai-guide.html#multimodal:0.0)

### Slack Events API

The way Slack delivers messages to a bot: an HTTP POST with a JSON envelope to your request URL. Answer with a 2xx quickly, expect retries and deduplicate on event_id.

Learn more: [Chat platform and telephony agents: Slack, Teams, WhatsApp, SMS, email and phone](agentic-ai-guide.html#interfaces:0.1)

### Speculative decoding

A speed-up in which a small draft model proposes several tokens and the large model checks them in one pass, keeping only the ones it agrees with. Output is unchanged; latency drops.

Learn more: [Cost and latency optimisation](agentic-ai-guide.html#production:2.0)

### Step limit

A hard cap on the number of model calls or tool calls in one agent run. With a deadline and a token budget it bounds cost and stops runaway loops.

Learn more: [Reliability patterns for agents](agentic-ai-guide.html#production:0.0)

### Streaming

Sending output to the client as it is generated, usually over server-sent events (SSE). For agents, stream typed events such as status, tool start and finish, text and approval requests, not only text.

Learn more: [Agent UX: streaming, progress and trust](agentic-ai-guide.html#production:2.1)

### Temporal

An open-source durable execution engine. Workflows are deterministic code that orchestrates activities (model and tool calls) with timeouts and retry policies, and survive crashes by replaying their history.

Learn more: [Durable execution and long-running agents](agentic-ai-guide.html#production:0.1)

### Tensor parallelism

Splitting each layer of a model across several GPUs in one node so a model too big for one GPU can run. Needs fast links such as NVLink; pipeline parallelism splits by layers instead.

Learn more: [Serving open-weight models on-prem: vLLM, Ollama and TGI](agentic-ai-guide.html#platforms:0.0)

### Text Generation Inference (TGI)

Hugging Face's model server. It is now in maintenance mode; start new deployments on vLLM or SGLang.

Learn more: [Serving open-weight models on-prem: vLLM, Ollama and TGI](agentic-ai-guide.html#platforms:0.0)

### thread_ts

The Slack field holding the timestamp of a thread's parent message. Reply with the parent's ts as thread_ts to post in the thread, and key conversation state by channel plus thread_ts.

Learn more: [Chat platform and telephony agents: Slack, Teams, WhatsApp, SMS, email and phone](agentic-ai-guide.html#interfaces:0.1)

### Time to first audio

The gap between the caller's last sound and the agent's first sound. In a cascade it is the sum of the stages, and the 95th percentile matters more than the average.

Learn more: [Realtime APIs and voice frameworks](agentic-ai-guide.html#multimodal:0.1)

### Time to first token (TTFT)

How long a user waits before the first output token appears, driven by queueing and prompt processing. Users feel it most; prefix caching and streaming reduce it.

Learn more: [Cost and latency optimisation](agentic-ai-guide.html#production:2.0)

### Token budget

A cap on tokens spent per run, user or team, enforced by the agent or the gateway. Keeps one runaway conversation from spending a month's allowance.

Learn more: [Cost and latency optimisation](agentic-ai-guide.html#production:2.0)

### Twilio incoming-message webhook

A form-encoded POST that Twilio sends for each SMS or WhatsApp message, with From, To, Body and MessageSid, expecting TwiML in the response. It has no thread field, so the sender's number is the usual key.

Learn more: [Chat platform and telephony agents: Slack, Teams, WhatsApp, SMS, email and phone](agentic-ai-guide.html#interfaces:0.1)

### Unit economics of an agent

The cost and value of one successful run. Take cost from traces, including retries, tool-loop calls, tool costs and review time, and add fixed monthly costs such as monitoring and evaluation upkeep.

Learn more: [Business case, ROI and change management for agent rollouts](agentic-ai-guide.html#roles:1.1)

### vLLM

The most widely used open-source server for open-weight LLMs, with PagedAttention, continuous batching, prefix caching, quantisation and an OpenAI-compatible API. Tool calling needs `--enable-auto-tool-choice` and the right `--tool-call-parser`.

Learn more: [Serving open-weight models on-prem: vLLM, Ollama and TGI](agentic-ai-guide.html#platforms:0.0)

### WhatsApp customer service window

The 24-hour period after a customer's message during which an agent may send free-form replies. Outside it only approved templates are allowed.

Learn more: [Chat platform and telephony agents: Slack, Teams, WhatsApp, SMS, email and phone](agentic-ai-guide.html#interfaces:0.1)

### Workspace

The unit in a Claude organization for keys, files, batches, caches and limits, with its own spend limit.

Learn more: [Batch, Files and the usage and cost APIs](agentic-ai-guide.html#claudeplatform:0.4)
