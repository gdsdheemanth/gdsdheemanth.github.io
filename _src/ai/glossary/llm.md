The vocabulary of large language models as an agent builder meets it: what a model reads and writes, how it picks the next word, how it is trained and adapted, and the model families you choose between. Each entry gives a plain definition and links to the course topic that teaches it.

## A to Z

### Adapter

The small set of trained weights that LoRA adds on top of a frozen base model. It can be served on top of the base model, for example on vLLM.

Learn more: [Fine-tuning for tool use with LoRA](agentic-ai-guide.html#tuning:0.1)

### Attention

The mechanism inside a transformer that lets each token weigh every earlier token when computing its next representation. It is why a model can connect a pronoun to a name far back in the prompt, and why cost grows with context length.

Learn more: [LLM fundamentals for agent builders](agentic-ai-guide.html#foundations:0.1)

### Barge-in

When the caller speaks while the agent is thinking or talking. The loop cancels the reply, flushes unplayed audio, works out what was actually heard and handles the new speech.

Learn more: [Voice agent architectures](agentic-ai-guide.html#multimodal:0.0)

### Cascade voice pipeline

A voice agent made of speech to text, a language model and text to speech in sequence. Each step can be swapped for another service.

Learn more: [Voice agent architectures](agentic-ai-guide.html#multimodal:0.0)

### Context window

The maximum number of tokens a model can see in one call: system prompt, tool definitions, history, documents and its own output together. The API keeps no memory between calls, so everything the model should know must be in the window each time.

Example: an agent that reads ten 20-page PDFs at once can overflow the window even when each file alone fits.

Learn more: [LLM fundamentals for agent builders](agentic-ai-guide.html#foundations:0.1)

### Dense model

A model that uses all of its parameters for every token, in contrast to a mixture-of-experts model.

Learn more: [The open-weight families for agents](agentic-ai-guide.html#models:1.0)

### Distillation

Training a smaller "student" model to imitate the outputs of a larger "teacher" model. The student is cheaper and faster and keeps much of the teacher's skill on the tasks it was distilled for.

Learn more: [Cost and latency optimisation](agentic-ai-guide.html#production:2.0)

### Adaptive thinking

A mode in which the model writes hidden or summarised reasoning before its answer, billed as output tokens. On current Claude models it is adaptive: the model decides how much to think, within an effort setting you choose.

Learn more: [Reasoning models and adaptive thinking](agentic-ai-guide.html#foundations:1.2)

### DSPy optimiser

A DSPy component that improves a program against a metric and examples. The docs list BootstrapFewShot, COPRO, GEPA and MIPROv2.

Learn more: [Automatic prompt optimisation with DSPy](agentic-ai-guide.html#tuning:1.0)

### DSPy signature

In DSPy, the declaration of a task's inputs and outputs, which acts as the whole prompt that the optimiser tunes.

Learn more: [Automatic prompt optimisation with DSPy](agentic-ai-guide.html#tuning:1.0)

### Effort

A Claude setting in `output_config` with the values low, medium, high, xhigh and max. It shapes how much thinking and output the model spends on each step.

Learn more: [Thinking, effort and task budgets](agentic-ai-guide.html#claudeplatform:0.2)

### Endpointing

Deciding the caller has finished by waiting for a stretch of silence after speech.

Learn more: [Voice agent architectures](agentic-ai-guide.html#multimodal:0.0)

### Fast mode

A setting that runs the same model at up to 2.5 times the output speed for a premium price.

Learn more: [Thinking, effort and task budgets](agentic-ai-guide.html#claudeplatform:0.2)

### Fine-tuning

Continuing to train a pretrained model on your own examples so it learns a format, style or narrow task. For agents it is usually a late step: better prompts, tools and retrieval come first because they are cheaper to change.

Learn more: [LLM fundamentals for agent builders](agentic-ai-guide.html#foundations:0.1)

### Foundation model

A large model pretrained on broad data that many applications build on, through prompting or fine-tuning. The EU AI Act calls these general-purpose AI models.

Learn more: [LLM fundamentals for agent builders](agentic-ai-guide.html#foundations:0.1)

### Greedy decoding

Always picking the single most likely next token. It is the same as temperature zero in spirit, gives the most repeatable output, and can still vary slightly between runs on real serving systems.

Learn more: [LLM fundamentals for agent builders](agentic-ai-guide.html#foundations:0.1)

### Group Relative Policy Optimisation (GRPO)

A reinforcement learning method that samples a group of answers for each prompt, scores them and compares each with the others in its group. TRL provides `GRPOTrainer`.

Learn more: [Reinforcement learning from outcomes](agentic-ai-guide.html#tuning:1.1)

### Hallucination

Output that sounds plausible but is false, such as an invented column name or a made-up citation. It comes from the model predicting likely text rather than looking facts up; the fixes are grounding in retrieved data, allowing "I don't know", and verifying with tools.

Learn more: [LLM fundamentals for agent builders](agentic-ai-guide.html#foundations:0.1)

### Held-out set

Examples kept out of training and optimisation and used once at the end to judge a result.

Learn more: [Automatic prompt optimisation with DSPy](agentic-ai-guide.html#tuning:1.0)

### Instruction tuning

Training a pretrained model on instruction and answer pairs so it follows requests instead of just continuing text. Chat and instruct models are instruction tuned; base models are not.

Learn more: [LLM fundamentals for agent builders](agentic-ai-guide.html#foundations:0.1)

### Interleaved thinking

Reasoning that happens between tool calls, not only at the start of a turn: the model looks at a tool result, thinks, then picks the next action. The client must pass thinking blocks back unchanged so the model keeps its reasoning.

Learn more: [Reasoning models and adaptive thinking](agentic-ai-guide.html#foundations:1.2)

### Judge-based reward

A reward from a model judge, for tasks without an exact check such as summaries or tone. It is not verifiable in the strict sense because a judge adds bias and can be fooled, so use a rubric and spot-check against human labels.

Learn more: [RL environments, verifiable rewards and process rewards for agents](agentic-ai-guide.html#tuning:1.2)

### Knowledge cutoff

The date after which a model has seen no training data. Anything newer, such as a library release or today's pipeline status, must come from tools or retrieval.

Learn more: [LLM fundamentals for agent builders](agentic-ai-guide.html#foundations:0.1)

### Large language model (LLM)

A neural network, usually a transformer, trained on very large amounts of text to predict the next token. Given a prompt it generates text one token at a time, and with tools in a loop it becomes the reasoning engine of an agent.

Learn more: [LLM fundamentals for agent builders](agentic-ai-guide.html#foundations:0.1)

### Logits

The raw scores a model outputs for every token in its vocabulary before they are turned into probabilities with softmax. Sampling settings such as temperature and top-p act on these scores.

Learn more: [LLM fundamentals for agent builders](agentic-ai-guide.html#foundations:0.1)

### Low-rank adaptation (LoRA)

A cheap fine-tuning method that freezes the model and trains small extra matrices added to some layers. The adapters are megabytes, not gigabytes, and servers such as vLLM can load several on one base model.

Learn more: [Serving open-weight models on-prem: vLLM, Ollama and TGI](agentic-ai-guide.html#platforms:0.0)

### Max tokens

The cap you set on how many tokens the model may generate in one response. If the model hits it, the stop reason says so and the output is cut off, which breaks JSON and tool calls.

Learn more: [Working with model APIs](agentic-ai-guide.html#foundations:0.2)

### Mixture of experts (MoE)

A model architecture in which each token is processed by only a few of many "expert" sub-networks. Memory follows the total parameter count but speed follows the active count, so a 30B-total, 3B-active model needs 30B-class memory and decodes like a 3B model.

Learn more: [Serving open-weight models on-prem: vLLM, Ollama and TGI](agentic-ai-guide.html#platforms:0.0)

### Model card

The document a model publisher releases with a model: intended use, training data summary, evaluation results, limits and licence. Read it before choosing an open-weight model for a job.

Learn more: [Serving open-weight models on-prem: vLLM, Ollama and TGI](agentic-ai-guide.html#platforms:0.0)

### Model lifecycle

The four states in the Claude documentation: active, legacy, deprecated and retired. Deprecations and retirement dates matter for planning migrations.

Learn more: [Models, ids and the model lifecycle](agentic-ai-guide.html#claudeplatform:0.0)

### Models API

The Claude API endpoints `models.list` and `models.retrieve`, which return a model's limits such as the maximum input tokens, so they need not be hard-coded.

Learn more: [Models, ids and the model lifecycle](agentic-ai-guide.html#claudeplatform:0.0)

### Multimodal model

A model that accepts more than text, such as images, PDFs or audio, and sometimes produces them. Computer use agents rely on multimodal models to read screenshots.

Learn more: [Computer use and browser agents](agentic-ai-guide.html#tools:1.1)

### Next-token prediction

The single task an LLM performs: given the tokens so far, produce a probability for every possible next token, pick one, append it and repeat. Everything else, including tool calls and JSON, is built on this.

Learn more: [LLM fundamentals for agent builders](agentic-ai-guide.html#foundations:0.1)

### Open-weight model

A model whose trained weights you can download and run on your own hardware, under a licence that sets what you may do with it. Examples include Qwen, Gemma, Llama, DeepSeek and gpt-oss families; record the exact revision and licence you deploy.

Learn more: [Serving open-weight models on-prem: vLLM, Ollama and TGI](agentic-ai-guide.html#platforms:0.0)

### Outcome reward

A reward that scores only the final result, such as 1 if the answer matches. It is cheap when an answer key or test exists but sparse, and it can reward lucky or dishonest routes.

Learn more: [RL environments, verifiable rewards and process rewards for agents](agentic-ai-guide.html#tuning:1.2)

### Overfitting the metric

Choosing a prompt or program by validation score so often that the validation set stops being independent, so a test set is read once at the end.

Learn more: [Automatic prompt optimisation with DSPy](agentic-ai-guide.html#tuning:1.0)

### Parameters

The learned numbers (weights) inside a model, counted in billions. Memory to hold the weights is roughly parameters times bytes per parameter: 2 bytes in BF16, 1 in FP8, about half a byte in INT4.

Learn more: [Serving open-weight models on-prem: vLLM, Ollama and TGI](agentic-ai-guide.html#platforms:0.0)

### Pinned model id

A model id that points to one fixed snapshot, so behaviour does not change underneath you. Every Claude id is a pinned snapshot, including the dateless ids used from the 4.6 generation.

Learn more: [Models, ids and the model lifecycle](agentic-ai-guide.html#claudeplatform:0.0)

### Pretraining

The first and most expensive training stage, where a model learns language and world knowledge by predicting the next token over a huge text corpus. It produces a base model that later stages turn into an assistant.

Learn more: [LLM fundamentals for agent builders](agentic-ai-guide.html#foundations:0.1)

### Process reward

A reward that scores the steps of a trajectory, not just the result. It gives denser signal and can guard the route taken, but costs more to build and can be gamed.

Learn more: [RL environments, verifiable rewards and process rewards for agents](agentic-ai-guide.html#tuning:1.2)

### Reasoning model

A model trained to produce a chain of reasoning before answering, which improves multi-step tasks such as planning, maths and debugging at the cost of more output tokens and latency.

Learn more: [Reasoning models and adaptive thinking](agentic-ai-guide.html#foundations:1.2)

### Reasoning variants

The two ways open families ship reasoning: one model with an effort setting, or separate thinking and instruct builds.

Learn more: [The open-weight families for agents](agentic-ai-guide.html#models:1.0)

### Reinforcement learning from human feedback (RLHF)

A training stage in which people rank model answers, a reward model learns those preferences, and the LLM is tuned to score well. Related methods such as DPO learn from preference pairs directly. It is what makes models helpful and willing to refuse harmful requests.

Learn more: [LLM fundamentals for agent builders](agentic-ai-guide.html#foundations:0.1)

### Reinforcement learning with verifiable rewards (RLVR)

The name the Tulu 3 paper gives to one step of its training recipe, training against rewards a program can check. The paper's abstract does not describe the mechanism.

Learn more: [RL environments, verifiable rewards and process rewards for agents](agentic-ai-guide.html#tuning:1.2)

### Reward hacking

When a model finds a way to earn a high reward without doing the real task, such as exploiting a lazy proxy that penalises latency. Defences include a reward equal to the real goal and a second independent check.

Learn more: [Reinforcement learning from outcomes](agentic-ai-guide.html#tuning:1.1)

### RL environment

The setup that produces trajectories for reinforcement learning: reset() sets the task and starting state, step(action) runs one tool call, and verifiers read the recording at the end. State must be real and isolated per rollout.

Learn more: [RL environments, verifiable rewards and process rewards for agents](agentic-ai-guide.html#tuning:1.2)

### Rollout

One multi-turn trajectory an agent produces in an environment during reinforcement learning. Because each is a whole episode, the environment can be as much of a bottleneck as the GPU.

Learn more: [RL environments, verifiable rewards and process rewards for agents](agentic-ai-guide.html#tuning:1.2)

### Small language model (SLM)

A model small enough to run cheaply, often a few billion parameters, used for routing, classification, extraction and other narrow steps. Agents often pair one with a larger model for the hard steps.

Learn more: [Cost and latency optimisation](agentic-ai-guide.html#production:2.0)

### Speech-to-speech model

A model that takes audio in and gives audio out over one connection, instead of a three-step cascade.

Learn more: [Voice agent architectures](agentic-ai-guide.html#multimodal:0.0)

### Stop reason

The field in a model response that says why generation ended. On the Claude API, `end_turn` means a final answer, `tool_use` means run the requested tools, `max_tokens` means it was cut off, and `refusal` means it declined. The agent loop branches on it.

Learn more: [Working with model APIs](agentic-ai-guide.html#foundations:0.2)

### Supervised fine-tuning (SFT)

Training a model on prompt and good-answer pairs. For tool use, the assistant turns hold the tool calls and the data carries the tool definitions.

Learn more: [Fine-tuning for tool use with LoRA](agentic-ai-guide.html#tuning:0.1)

### Task budget

A beta setting that tells Claude how many tokens it has for a whole agent loop, so breadth is shaped across steps, while effort shapes depth per step and `max_tokens` caps one request.

Learn more: [Thinking, effort and task budgets](agentic-ai-guide.html#claudeplatform:0.2)

### Teacher and student models

In distillation, a large teacher solves real requests and its traces become training data for a small student. Only traces that a grader passes are kept.

Learn more: [Distillation and small models](agentic-ai-guide.html#tuning:0.2)

### Temperature

A sampling setting that sharpens (low values) or flattens (high values) the next-token distribution. Low suits extraction and SQL; some current models no longer accept it and are steered with prompts and an effort setting instead.

Learn more: [LLM fundamentals for agent builders](agentic-ai-guide.html#foundations:0.1)

### Thinking budget and effort

Controls on how much a model may reason before answering. Older Claude models took a fixed `budget_tokens`; current ones use adaptive thinking with an effort level from low to max. More effort helps hard steps and costs tokens and time.

Learn more: [Reasoning models and adaptive thinking](agentic-ai-guide.html#foundations:1.2)

### Token

The unit a model reads and writes: a word, part of a word or a symbol, about four characters of English on average. Context limits, latency and pricing are all counted in tokens.

Learn more: [LLM fundamentals for agent builders](agentic-ai-guide.html#foundations:0.1)

### Tokenizer

The component that splits text into tokens and maps them to ids, usually with a learned subword scheme such as byte-pair encoding. Each model family has its own, so token counts differ between models for the same text.

Learn more: [LLM fundamentals for agent builders](agentic-ai-guide.html#foundations:0.1)

### Tool-call error analysis

A table of failures from real traces, such as wrong tool, bad arguments, missing call and extra call. The decision to tune comes from this table.

Learn more: [When to fine-tune an agent model](agentic-ai-guide.html#tuning:0.0)

### Top-p (nucleus sampling)

A sampling setting that keeps only the smallest set of tokens whose probabilities add up to p, then samples from them. Top-k is the simpler cousin: keep the k most likely tokens.

Learn more: [LLM fundamentals for agent builders](agentic-ai-guide.html#foundations:0.1)

### Total versus active parameters

For a mixture-of-experts model, the total is every parameter stored and the active count is what each token actually uses. Memory needs follow the total, while speed follows the active count.

Learn more: [The open-weight families for agents](agentic-ai-guide.html#models:1.0)

### Trace distillation

A simpler form of distillation that trains a small model on the traces of a large one, filtered by outcome, instead of on its output probabilities.

Learn more: [Distillation and small models](agentic-ai-guide.html#tuning:0.2)

### Train and test leakage

When the same request appears in both training and evaluation data, so the score rises while production does not. The course splits by request and runs a leak check.

Learn more: [Fine-tuning for tool use with LoRA](agentic-ai-guide.html#tuning:0.1)

### Trajectory data

Reinforcement data made of a prompt, several attempts the model makes itself and a reward for each, rather than a prompt and one good answer.

Learn more: [Reinforcement learning from outcomes](agentic-ai-guide.html#tuning:1.1)

### Transformer

The neural network architecture behind almost all current LLMs, built from layers of attention and feed-forward blocks. It processes all prompt tokens in parallel, then generates output one token at a time.

Learn more: [Data engineering for AI and ML](index.html#aiml)

### Turn taking

How a voice agent decides when to speak and when to listen. Server settings such as `server_vad` and `semantic_vad` in OpenAI Realtime control it.

Learn more: [Voice agent architectures](agentic-ai-guide.html#multimodal:0.0)

### Verifiable reward

A reward computed by a program with no human or judge model, such as an exact answer match or a unit-test run.

Learn more: [Reinforcement learning from outcomes](agentic-ai-guide.html#tuning:1.1)

### Voice activity detection (VAD)

A check that says whether an audio frame contains speech. It does not say whether the caller has finished.

Learn more: [Voice agent architectures](agentic-ai-guide.html#multimodal:0.0)
