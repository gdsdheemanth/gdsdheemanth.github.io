Terms for what you send a model and what you ask it to send back: prompts and their parts, examples and reasoning techniques, and the ways to get reliable structured output from a model.

## A to Z

### Chain-of-thought (CoT)

Asking or training a model to write out intermediate reasoning steps before its answer. It improves multi-step problems; reasoning models now do it on their own, so explicit "think step by step" prompts matter less.

Learn more: [Prompting for agents](agentic-ai-guide.html#foundations:0.3)

### Constrained decoding

A serving technique that restricts which tokens the model may generate so the output always matches a grammar or JSON Schema. It guarantees the shape of the output, not that the values are true.

Learn more: [Structured outputs and JSON schemas](agentic-ai-guide.html#foundations:1.1)

### Content block

A typed piece of a Claude message, such as text, image, `tool_use`, `tool_result` or thinking. Replies and requests are lists of blocks.

Learn more: [Messages, blocks and stop reasons](agentic-ai-guide.html#claudeplatform:0.1)

### Few-shot prompting

Putting a few worked examples of input and desired output in the prompt so the model copies the pattern. For text-to-SQL, verified question and SQL pairs retrieved by similarity are the most useful examples.

Learn more: [Prompting for agents](agentic-ai-guide.html#foundations:0.3)

### Grammar-constrained generation

Constrained decoding driven by a grammar such as a regular expression, a JSON schema or a context-free grammar. It guarantees the output parses, not that the values are right.

Learn more: [Typed-output libraries: Instructor, Outlines and Guidance](agentic-ai-guide.html#agentbuilders:0.2)

### In-context learning

A model's ability to pick up a task from instructions and examples in the prompt alone, without any change to its weights. Few-shot prompting relies on it.

Learn more: [Prompting for agents](agentic-ai-guide.html#foundations:0.3)

### JSON mode

An older API option that makes the model emit valid JSON of any shape. Structured outputs with a schema have largely replaced it, because valid JSON with the wrong fields is still a failure.

Learn more: [Structured outputs and JSON schemas](agentic-ai-guide.html#foundations:1.1)

### JSON Schema

A standard vocabulary for describing the shape of JSON data: types, required fields, enums, ranges. Tool parameters and structured outputs are both described with it.

Learn more: [Structured outputs and JSON schemas](agentic-ai-guide.html#foundations:1.1)

### Messages and roles

The chat format of model APIs: a list of messages, each with a role such as `user` or `assistant`, plus a system prompt. The API is stateless, so the client resends the whole history on every call.

Learn more: [Working with model APIs](agentic-ai-guide.html#foundations:0.2)

### output_config.format

The Claude API field that takes a JSON schema so the text block is valid JSON for it. It is for a final answer that is data, while strict tool use is for function calls.

Learn more: [Structured outputs, context editing and compaction](agentic-ai-guide.html#claudeplatform:1.4)

### Prefill

Writing the first words of the assistant's reply yourself to force a format, for example starting with `{`. It is not supported on some current models; use structured outputs instead.

Learn more: [Prompting for agents](agentic-ai-guide.html#foundations:0.3)

### Prompt

Everything sent to the model for one call: system prompt, tool definitions, conversation history and the current request. In an agent, most of the prompt is assembled by code, not typed by a person.

Learn more: [Prompting for agents](agentic-ai-guide.html#foundations:0.3)

### Prompt engineering

The craft of writing prompts that make a model behave reliably: clear goals, context, rules with reasons, examples and an output format, tested against an evaluation set. For agents it has grown into context engineering.

Learn more: [Prompting for agents](agentic-ai-guide.html#foundations:0.3)

### Prompt template

A prompt with placeholders that code fills in at run time, such as `{schema}` and `{question}`. Keep templates in the repository like code.

Learn more: [Prompting for agents](agentic-ai-guide.html#foundations:0.3)

### Prompt versioning

Storing prompts in version control, evaluating each change before rollout, and logging the prompt version with every model call, so a regression can be traced to the change that caused it.

Learn more: [Prompting for agents](agentic-ai-guide.html#foundations:0.3)

### Pydantic model

A Python class that declares fields and types and validates data against them. Agent code uses one model both to produce the JSON Schema for the LLM and to check what comes back.

Learn more: [Structured outputs and JSON schemas](agentic-ai-guide.html#foundations:1.1)

### Refusal

A model declining to do something, usually for safety reasons. Claude reports it with the stop reason `refusal`; your loop should handle it as a normal outcome, not a crash.

Learn more: [Working with model APIs](agentic-ai-guide.html#foundations:0.2)

### Repair loop

Sending a specific validation error back to the model and asking it to fix its output, with a small cap on attempts. "Field `amount` must be a number" works far better than "invalid output".

Learn more: [Structured outputs and JSON schemas](agentic-ai-guide.html#foundations:1.1)

### response_model

The argument that Instructor adds to a provider call, naming the Pydantic type the reply must match.

Learn more: [Typed-output libraries: Instructor, Outlines and Guidance](agentic-ai-guide.html#agentbuilders:0.2)

### Role prompting

Telling the model who it is in the system prompt, such as "You are a senior data engineer reviewing SQL". It sets tone and focus but does not replace clear instructions.

Learn more: [Prompting for agents](agentic-ai-guide.html#foundations:0.3)

### Stop sequence

A string that ends generation when the model produces it. Older prompting patterns used them to stop after one step; tool calls and structured outputs make them less necessary.

Learn more: [Working with model APIs](agentic-ai-guide.html#foundations:0.2)

### Structured output

Model output that follows a declared schema, so code can parse it without guessing. Produced by constrained decoding or a forced tool call, then validated.

Learn more: [Structured outputs and JSON schemas](agentic-ai-guide.html#foundations:1.1)

### System prompt

The instructions that frame the whole conversation: role, goals, rules, available context and output format. In the Claude API it is a top-level `system` parameter; in Chat Completions it is a message with role `system`.

Learn more: [Working with model APIs](agentic-ai-guide.html#foundations:0.2)

### Tree of Thoughts (ToT)

A prompting technique in which the model explores several reasoning branches, scores them and backtracks from dead ends, like a search over partial solutions. It costs many calls and is mostly a research technique.

Learn more: [Plan-and-execute](agentic-ai-guide.html#patterns:1.1)

### Validate-and-retry

Checking a model's output against a schema or rule and asking again when it fails. It costs extra calls only on failures and works with any hosted model.

Learn more: [Typed-output libraries: Instructor, Outlines and Guidance](agentic-ai-guide.html#agentbuilders:0.2)

### XML tags

Labelled sections such as `<schema>` and `<question>` used to separate parts of a prompt. They help the model tell instructions from data and let you refer to parts by name.

Learn more: [Prompting for agents](agentic-ai-guide.html#foundations:0.3)

### Zero-shot prompting

Asking a model to do a task with instructions only and no examples. Start here, and add examples when evaluation shows the model misreads the format.

Learn more: [Prompting for agents](agentic-ai-guide.html#foundations:0.3)
