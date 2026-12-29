/* transformers: tokens, attention, scaling, post-training and inference, original drawings */
Object.assign(FIGS, {

transformers_bpe:{ t:"Byte-pair encoding merges the most frequent pair, again and again", cap:"Illustrative word. Each step finds the most frequent adjacent pair in the training text and replaces it with one new token, so common strings become single tokens and rare strings stay in pieces.",
  svg:S("tb1", 250, "Four rows showing the word lower as separate characters, then after merging l and o, then lo and w, then low and e",
  T(20, 24, "start: single characters (bytes)", "sm", "start") +
  B(20, 34, 56, 34, "box", ["l"]) + B(84, 34, 56, 34, "box", ["o"]) + B(148, 34, 56, 34, "box", ["w"]) + B(212, 34, 56, 34, "box", ["e"]) + B(276, 34, 56, 34, "box", ["r"]) +
  T(420, 56, "5 tokens", "b", "start") +
  T(20, 94, "merge 1: most frequent pair (l, o) becomes lo", "sm", "start") +
  B(20, 104, 120, 34, "sp", ["lo"]) + B(148, 104, 56, 34, "box", ["w"]) + B(212, 104, 56, 34, "box", ["e"]) + B(276, 104, 56, 34, "box", ["r"]) +
  T(420, 126, "4 tokens", "b", "start") +
  T(20, 164, "merge 2: (lo, w) becomes low   |   merge 3: (low, e) becomes lowe", "sm", "start") +
  B(20, 174, 184, 34, "sp", ["low"]) + B(212, 174, 56, 34, "box", ["e"]) + B(276, 174, 56, 34, "box", ["r"]) +
  T(420, 196, "3 tokens after two merges", "b", "start") +
  T(420, 226, "the merge list, in order, is the tokenizer", "sm", "start")) },

transformers_tokencost:{ t:"Tokens decide what text costs and how much fits", cap:"The tokenizer turns text into ids before the model sees anything. Price and context window are both counted in those tokens, so the same text can cost different amounts under different tokenizers.",
  svg:S("tb2", 250, "Text goes through a tokenizer to token ids, then the model; the bill and the context window are both counted in tokens",
  B(20, 40, 120, 56, "box", ["Text", "your prompt"]) + B(200, 40, 140, 56, "pr", ["Tokenizer", "vocabulary, merges"]) + B(400, 40, 130, 56, "box", ["Token ids", "[464, 1366, ...]"]) + B(590, 40, 150, 56, "sp", ["Language model", "predicts next id"]) +
  A("tb2", "M140 68 L198 68") + A("tb2", "M340 68 L398 68") + A("tb2", "M530 68 L588 68") +
  B(200, 150, 150, 56, "okf", ["Bill", "tokens x price"]) + B(400, 150, 150, 56, "okf", ["Context window", "limit in tokens"]) +
  A("tb2", "M465 98 L465 148", "dash") + A("tb2", "M270 98 L270 148", "dash") +
  T(380, 240, "a different tokenizer gives a different count for the same text", "sm", "middle")) },

transformers_qkv:{ t:"Self-attention in six steps", cap:"Each token vector is projected three ways. Query-key scores say how much each token should read from each other token. After masking and a softmax, the weights average the value vectors.",
  svg:S("tb3", 250, "Token vectors are projected to queries, keys and values; scores are queries times keys divided by root d_k, masked, softmaxed, and used to average values",
  B(20, 30, 100, 50, "box", ["Token", "vectors X"]) + B(170, 10, 100, 40, "pr", ["Q = X Wq"]) + B(170, 60, 100, 40, "pr", ["K = X Wk"]) + B(170, 110, 100, 40, "pr", ["V = X Wv"]) +
  A("tb3", "M120 48 L168 32") + A("tb3", "M120 55 L168 80") + A("tb3", "M120 62 L168 130") +
  B(330, 20, 130, 60, "sp", ["Scores", "Q K^T / sqrt(d_k)"]) + B(510, 20, 100, 60, "ka", ["Mask", "no future"]) + B(650, 20, 90, 60, "sp", ["Softmax", "rows sum to 1"]) +
  A("tb3", "M270 30 L328 45") + A("tb3", "M270 80 L328 62") + A("tb3", "M460 50 L508 50") + A("tb3", "M610 50 L648 50") +
  B(330, 170, 230, 56, "okf", ["Output = weights x V", "each token: a weighted average"]) +
  A("tb3", "M695 82 L695 198 L562 198") + A("tb3", "M270 130 L328 190") +
  T(380, 244, "the output has the same shape as the input, so layers can be stacked", "sm", "middle")) },

transformers_block:{ t:"One transformer block, repeated", cap:"A decoder block normalises, applies attention, adds the result back to its input, normalises again, applies a feed-forward network and adds again. The dashed paths are the residual connections.",
  svg:S("tb4", 260, "Input goes through layer norm, attention, an add with the input, layer norm, a feed-forward network and another add, repeated for each layer, then a final norm and an output layer",
  B(10, 50, 80, 50, "box", ["Input", "x"]) + B(120, 50, 90, 50, "box", ["LayerNorm"]) + B(240, 50, 100, 50, "sp", ["Attention", "mixes tokens"]) + B(370, 50, 60, 50, "okf", ["+"]) +
  B(460, 50, 90, 50, "box", ["LayerNorm"]) + B(580, 50, 100, 50, "pr", ["Feed-forward", "per token"]) + B(710, 50, 40, 50, "okf", ["+"]) +
  A("tb4", "M90 75 L118 75") + A("tb4", "M210 75 L238 75") + A("tb4", "M340 75 L368 75") + A("tb4", "M430 75 L458 75") + A("tb4", "M550 75 L578 75") + A("tb4", "M680 75 L708 75") +
  A("tb4", "M105 50 L105 22 L400 22 L400 48", "dash") + A("tb4", "M445 50 L445 22 L730 22 L730 48", "dash") +
  T(380, 150, "stack this block N times (N layers), then:", "sm", "middle") +
  B(150, 170, 160, 50, "box", ["Final LayerNorm"]) + B(360, 170, 250, 50, "sp", ["Output layer", "one score per vocabulary token"]) + A("tb4", "M310 195 L358 195") +
  T(380, 248, "most current models normalise before each sub-layer, as drawn; the original paper normalised after the add", "sm", "middle")) },

transformers_scaling:{ t:"Loss falls as a power law, with a floor", cap:"On log axes a power law is a straight line. The curve is drawn from the form of the published laws with made-up scale, for shape only. The floor is the loss no model reaches because text is partly unpredictable.",
  svg:S("tb5", 270, "Schematic: loss decreases as a straight line on log-log axes as model size or data grows, approaching an irreducible floor",
  '<path class="ln" d="M70 20 L70 220 L720 220"/>' +
  '<path class="dash" d="M70 180 L720 180"/>' +
  '<path class="acc" d="M90 40 L170 66 L250 90 L330 112 L410 130 L490 146 L570 158 L650 167 L710 172"/>' +
  '<circle cx="170" cy="66" r="4" class="sp"/><circle cx="330" cy="112" r="4" class="sp"/><circle cx="490" cy="146" r="4" class="sp"/><circle cx="650" cy="167" r="4" class="sp"/>' +
  T(715, 198, "irreducible floor", "sm", "end") + T(400, 250, "parameters, tokens or compute (log scale), more to the right", "sm", "middle") +
  T(20, 120, "loss", "sm", "start") + T(260, 66, "bigger model, same data or compute split: loss keeps falling", "sm", "start") +
  T(260, 205, "gains shrink: each 10x buys a smaller drop", "sm", "start")) },

transformers_stages:{ t:"From next-token predictor to assistant", cap:"Pretraining teaches language and knowledge from raw text. Supervised fine-tuning teaches the format of following instructions. Preference tuning pushes outputs toward what people or a written constitution prefer.",
  svg:S("tb6", 250, "Three stages: pretraining on large text, supervised fine-tuning on demonstrations, preference tuning with comparisons, giving an assistant",
  B(20, 30, 200, 60, "box", ["1. Pretraining", "predict the next token"]) + B(280, 30, 200, 60, "pr", ["2. Supervised tuning", "imitate good answers"]) + B(540, 30, 200, 60, "sp", ["3. Preference tuning", "RLHF, DPO, AI feedback"]) +
  A("tb6", "M220 60 L278 60") + A("tb6", "M480 60 L538 60") +
  B(20, 130, 200, 60, "fill", ["Data", "very large text corpus"]) + B(280, 130, 200, 60, "fill", ["Data", "prompts with written answers"]) + B(540, 130, 200, 60, "fill", ["Data", "pairs: better and worse answer"]) +
  A("tb6", "M120 128 L120 92", "dash") + A("tb6", "M380 128 L380 92", "dash") + A("tb6", "M640 128 L640 92", "dash") +
  T(380, 230, "each stage starts from the weights the previous stage produced", "sm", "middle")) },

transformers_posttrain:{ t:"RLHF and DPO use the same preference data", cap:"RLHF learns a separate reward model, then optimises the policy against it with a penalty for drifting from the reference. DPO folds both steps into one loss on the policy and a frozen reference.",
  svg:S("tb7", 310, "RLHF lane: preference pairs train a reward model, then reinforcement learning optimises the policy with a KL penalty. DPO lane: preference pairs and a frozen reference give one loss on the policy",
  T(20, 24, "RLHF (InstructGPT recipe)", "b", "start") +
  B(20, 36, 150, 54, "box", ["Preference pairs"]) + B(220, 36, 150, 54, "pr", ["Reward model", "scores an answer"]) + B(420, 36, 170, 54, "sp", ["RL (PPO)", "maximise reward"]) + B(630, 36, 110, 54, "okf", ["Policy"]) +
  A("tb7", "M170 63 L218 63") + A("tb7", "M370 63 L418 63") + A("tb7", "M590 63 L628 63") +
  T(505, 112, "minus a KL penalty to the reference", "sm", "middle") +
  T(20, 160, "DPO", "b", "start") +
  B(20, 172, 150, 54, "box", ["Preference pairs"]) + B(220, 172, 220, 54, "sp", ["One loss: -log sigmoid(", "beta * log-ratio gap)"]) + B(520, 172, 130, 54, "okf", ["Policy"]) + B(250, 244, 160, 44, "fill", ["Reference", "frozen copy"]) +
  A("tb7", "M170 199 L218 199") + A("tb7", "M440 199 L518 199") + A("tb7", "M330 244 L330 228", "dash") +
  T(380, 306, "no separate reward model and no sampling loop in DPO", "sm", "middle")) },

transformers_kvcache:{ t:"What the KV cache saves", cap:"At step 4, generation without a cache recomputes keys and values for every earlier token. With a cache only the new token is computed, and the stored keys and values are read back.",
  svg:S("tb8", 250, "Without a cache all four tokens have their keys and values recomputed at step four; with a cache three are read from memory and only the new one is computed",
  T(20, 24, "without a cache: step 4 recomputes K and V for all 4 tokens", "b", "start") +
  B(20, 36, 120, 44, "ka", ["token 1"]) + B(150, 36, 120, 44, "ka", ["token 2"]) + B(280, 36, 120, 44, "ka", ["token 3"]) + B(410, 36, 120, 44, "ka", ["token 4"]) + T(560, 63, "work grows with length", "sm", "start") +
  T(20, 134, "with a cache: step 4 reads 3 stored entries and computes 1", "b", "start") +
  B(20, 146, 120, 44, "okf", ["token 1", "stored"]) + B(150, 146, 120, 44, "okf", ["token 2", "stored"]) + B(280, 146, 120, 44, "okf", ["token 3", "stored"]) + B(410, 146, 120, 44, "sp", ["token 4", "new"]) + T(560, 173, "one new entry per step", "sm", "start") +
  T(380, 232, "the price: the stored keys and values must stay in memory for as long as the sequence runs", "sm", "middle")) },

transformers_kvmem:{ t:"KV cache memory grows with context length", cap:"Example from the formula in the text with illustrative dimensions (32 layers, 8 key-value heads, head size 128, 16-bit values): 128 KiB per token for one sequence. The cache for 128,000 tokens is about 15.6 GiB.",
  svg:S("tb9", 270, "Bar chart: KV cache for one sequence is about 1.0 GiB at 8,000 tokens, 15.6 GiB at 128,000 tokens and 122 GiB at 1,000,000 tokens, for illustrative dimensions",
  '<path class="ln" d="M60 220 L720 220"/>' +
  '<rect class="sp" x="140" y="217" width="100" height="3" rx="1"/><rect class="pr" x="340" y="196" width="100" height="24" rx="3"/><rect class="ka" x="540" y="40" width="100" height="180" rx="3"/>' +
  T(190, 209, "1.0 GiB", "b", "middle") + T(390, 188, "15.6 GiB", "b", "middle") + T(590, 32, "122 GiB", "b", "middle") +
  T(190, 240, "8,000 tokens", "sm", "middle") + T(390, 240, "128,000 tokens", "sm", "middle") + T(590, 240, "1,000,000 tokens", "sm", "middle") +
  T(380, 262, "bars to scale; one sequence, every extra user in a batch adds the same again", "sm", "middle")) }

});
