Terms for running agents in production: serving open-weight models, gateways and routing, deployment on Kubernetes, reliability patterns, latency and cost.

## A to Z

### Air-gapped deployment

Running a system with no connection to the internet. Weights, container images, packages and charts are brought in with checksums and signatures, and all telemetry is turned off.

Learn more: [Agent identity, secrets and networking in the enterprise](agentic-ai-guide.html#platforms:1.0)

### Batch API

A provider endpoint that processes many requests asynchronously, usually within hours, at a lower price. Good for nightly classification, documentation and evaluation runs.

Learn more: [Cost and latency optimisation](agentic-ai-guide.html#production:2.0)

### Cache breakpoint

A `cache_control` marker on a content block. The cache covers the prefix in the order tools, system, then messages, up to that block.

Learn more: [Prompt caching in practice](agentic-ai-guide.html#claudeplatform:0.3)

### Cache read and write tokens

The usage fields `cache_creation_input_tokens` and `cache_read_input_tokens`, which show how much input was written to or read from the cache. A write costs more than normal input and a read costs a small fraction.

Learn more: [Prompt caching in practice](agentic-ai-guide.html#claudeplatform:0.3)

### Circuit breaker

A guard that stops calling a failing dependency for a while after repeated errors, and sends traffic to a fallback, so a broken model or tool does not slow every request.

Learn more: [Reliability patterns for agents](agentic-ai-guide.html#production:0.0)

### Continuous batching

A serving technique that adds new requests to the running batch and removes finished ones at every step, instead of waiting for a whole batch to finish. A main reason vLLM serves many more users per GPU.

Learn more: [Serving open-weight models on-prem: vLLM, Ollama and TGI](agentic-ai-guide.html#platforms:0.0)

### Cost per successful task

Total spend divided by the number of runs that actually succeeded. The honest cost metric for agents, because cheap runs that fail are not cheap.

Learn more: [Cost and latency optimisation](agentic-ai-guide.html#production:2.0)

### Durable execution

Running a long workflow so that every step is recorded and the run can resume exactly where it stopped after a crash or a long wait. Engines include Temporal; LangGraph checkpoints give a lighter version.

Learn more: [Durable execution and long-running agents](agentic-ai-guide.html#production:0.1)

### Exponential backoff with jitter

Retrying a failed call after waits that grow each time (1, 2, 4 seconds and so on) with random variation, so many clients do not retry in lockstep. Honour any `retry-after` header.

Learn more: [Reliability patterns for agents](agentic-ai-guide.html#production:0.0)

### Fallback

A backup path when the main one fails, such as a second model or a degraded answer. Test fallbacks on the evaluation set before you need them.

Learn more: [Reliability patterns for agents](agentic-ai-guide.html#production:0.0)

### GGUF

A single-file model format used by llama.cpp and Ollama, usually holding quantised weights. Suited to CPUs, Apple Silicon and small deployments.

Learn more: [Serving open-weight models on-prem: vLLM, Ollama and TGI](agentic-ai-guide.html#platforms:0.0)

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

### Ollama

A tool for downloading and running open-weight models locally with one command, serving an OpenAI-compatible API. Good for laptops and small teams; raise its default context length for agents.

Learn more: [Serving open-weight models on-prem: vLLM, Ollama and TGI](agentic-ai-guide.html#platforms:0.0)

### OpenAI-compatible endpoint

An HTTP API that follows OpenAI's Chat Completions format, offered by vLLM, Ollama, SGLang and gateways. It lets most frameworks switch to a local model by changing `base_url`.

Learn more: [Serving open-weight models on-prem: vLLM, Ollama and TGI](agentic-ai-guide.html#platforms:0.0)

### PagedAttention

vLLM's technique for storing the KV cache in small fixed-size blocks allocated on demand, like pages of virtual memory. Almost no memory is wasted and shared prefixes are stored once.

Learn more: [Serving open-weight models on-prem: vLLM, Ollama and TGI](agentic-ai-guide.html#platforms:0.0)

### Prefill and decode

The two phases of generation: prefill processes the whole prompt at once (setting time to first token), decode produces output one token at a time. Agents are prefill-heavy, so prefix caching matters a lot.

Learn more: [Cost and latency optimisation](agentic-ai-guide.html#production:2.0)

### Prefix caching

Reusing the KV cache for prompt prefixes that requests share, such as a long system prompt and tool list, so they are not recomputed. The self-hosted counterpart of a provider's prompt caching.

Learn more: [Serving open-weight models on-prem: vLLM, Ollama and TGI](agentic-ai-guide.html#platforms:0.0)

### Quantisation

Storing model weights (and sometimes the KV cache) with fewer bits, such as FP8 or INT4 (AWQ, GPTQ), to cut memory and speed up serving at a small quality cost. FP8 is usually very close to BF16.

Learn more: [Serving open-weight models on-prem: vLLM, Ollama and TGI](agentic-ai-guide.html#platforms:0.0)

### Rate limit

A cap a provider or gateway puts on requests or tokens per minute. Exceeding it returns HTTP 429; retry with backoff, keep concurrency below the quota, and use caching and batching.

Learn more: [Working with model APIs](agentic-ai-guide.html#foundations:0.2)

### Read-back confirmation

Having a voice agent say an identifier back and wait for a yes before acting, because speech to text is weakest on codes, names and numbers.

Learn more: [Testing and operating voice agents](agentic-ai-guide.html#multimodal:0.2)

### Retry budget

A cap on retries as a share of normal traffic, about 10% in Google's SRE guidance, so retries cannot overwhelm a struggling service.

Learn more: [Reliability patterns for agents](agentic-ai-guide.html#production:0.0)

### Scripted call test

A test that replays a caller with timing against a voice agent and checks what it said, which tools it called and what was cut off. It uses word frames and not recorded audio, so a speech-to-text update does not change results.

Learn more: [Testing and operating voice agents](agentic-ai-guide.html#multimodal:0.2)

### SGLang

An open-source serving engine for LLMs, comparable to vLLM, with a radix-tree prefix cache that suits heavy prefix reuse and structured output.

Learn more: [Serving open-weight models on-prem: vLLM, Ollama and TGI](agentic-ai-guide.html#platforms:0.0)

### SIP trunk

A phone-network connection that reaches voice agent code, supported by LiveKit and Pipecat, as an alternative to a telephony provider's WebSocket media stream.

Learn more: [Voice agent architectures](agentic-ai-guide.html#multimodal:0.0)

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

### Time to first audio

The gap between the caller's last sound and the agent's first sound. In a cascade it is the sum of the stages, and the 95th percentile matters more than the average.

Learn more: [Realtime APIs and voice frameworks](agentic-ai-guide.html#multimodal:0.1)

### Time to first token (TTFT)

How long a user waits before the first output token appears, driven by queueing and prompt processing. Users feel it most; prefix caching and streaming reduce it.

Learn more: [Cost and latency optimisation](agentic-ai-guide.html#production:2.0)

### Token budget

A cap on tokens spent per run, user or team, enforced by the agent or the gateway. Keeps one runaway conversation from spending a month's allowance.

Learn more: [Cost and latency optimisation](agentic-ai-guide.html#production:2.0)

### vLLM

The most widely used open-source server for open-weight LLMs, with PagedAttention, continuous batching, prefix caching, quantisation and an OpenAI-compatible API. Tool calling needs `--enable-auto-tool-choice` and the right `--tool-call-parser`.

Learn more: [Serving open-weight models on-prem: vLLM, Ollama and TGI](agentic-ai-guide.html#platforms:0.0)

### Workspace

The unit in a Claude organization for keys, files, batches, caches and limits, with its own spend limit.

Learn more: [Batch, Files and the usage and cost APIs](agentic-ai-guide.html#claudeplatform:0.4)
