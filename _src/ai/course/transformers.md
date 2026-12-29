This section opens the box that the agent course treats as a black box. [LLM fundamentals for agent builders](#foundations) explains tokens, the context window, sampling and hallucination from the point of view of someone calling a model. Here the same ideas are built up from the mechanism: how text becomes numbers, how attention lets every token read every earlier token, how a model is pretrained and then turned into an assistant, and what happens inside the machine each time it produces a token. Every idea comes with code that was run on a laptop CPU in seconds, with its real output pasted in.

The reader is assumed to be a data engineer who has met neural networks in [Neural networks and deep learning](#deeplearning) (layers, loss, gradient descent) but has never opened a language model. The aim is not to train a frontier model. It is to understand the machine well enough to reason about context limits, cost, latency, caching, fine-tuning and odd behaviour. Where a detail is not needed for agent work, the text says so, so that nothing here becomes a reason to stall.

Sources are the original papers (the transformer paper, the byte-pair encoding paper, the two scaling-law papers, InstructGPT, DPO, Constitutional AI, multi-query and grouped-query attention, PagedAttention, nucleus sampling), the Hugging Face documentation and the READMEs of Karpathy's minbpe and nanoGPT repositories. Every number printed from a paper is marked with the paper that gave it. No parameter count, training cost or benchmark is stated for any commercial model, because none of the pages read gave one. Where a number is made up to show a shape, it is labelled illustrative. For the best video courses on this material (Stanford and others), see [Start here: a learning path and the best video courses](#learnpath).

**What you will be able to do afterwards**

- Explain how byte-pair encoding builds a vocabulary, write a tokenizer in about 40 lines, and say why token counts, not characters, set cost and context use.
- Compute attention by hand in numpy, read an attention weight matrix, and describe a transformer block and what each part is for.
- State what a scaling law says, read its published coefficients, and fit a power law to your own points.
- Describe supervised fine-tuning, reward models, RLHF, DPO and constitutional methods, and compute the DPO loss on a toy batch.
- Explain greedy, temperature, top-k and top-p decoding, implement a KV cache that gives identical outputs, and estimate cache memory from a formula.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.The code in the topics builds on itself: save the listings as `corpus.py`, `tinygpt.py` and the other named files in one folder and run them with Python 3.12, `numpy`, `scipy`, `torch` and `tokenizers` installed.

## How language models work

A language model has two jobs before it can do anything useful: turn text into a sequence of integers, and turn a sequence of integers into a probability for the next integer. The first topic covers the integers and the prediction target. The second covers the network that does the predicting, the transformer.

### Tokenisation and language modelling

::: plain
A language model cannot read letters. It reads numbered pieces of text, like a warehouse that stores parts by part number, not by description. The piece list is built by counting: pairs of symbols that appear next to each other often are glued into one piece. The model's whole job is then a guessing game: given the pieces so far, how likely is each possible next piece? Everything an assistant does is built on getting that game right.
:::

[[fig:transformers_bpe]]

**Why subwords.** Two simple choices both fail. If every word is a token, the vocabulary is huge and any new word (a table name, a typo) is unknown. If every character is a token, nothing is unknown but sequences become very long, and each position carries little meaning. Subword tokenisation sits between: common words stay whole, rare words split into pieces. The Hugging Face tokenizer summary gives the example that a word like "annoyingly" can split into "annoying" and "ly", and notes that subwords suit languages that build long words from parts. Byte-level variants start from the 256 possible byte values, so no input can ever be "unknown": the same page states that GPT-2 uses byte-level BPE with a vocabulary of 50,257, made of 256 byte tokens, 50,000 merges and one end-of-text token.

**Byte-pair encoding (BPE).** Sennrich, Haddow and Birch (2015) adapted a compression trick for word segmentation. Start with a vocabulary of single characters (or bytes). Count every adjacent pair of symbols in the training text. Replace the most frequent pair with a new symbol, and repeat. Each merge adds exactly one entry, so the final vocabulary size is the starting alphabet plus the number of merges, and the number of merges is the only setting. The paper does not merge across word boundaries, which is why the algorithm can run on a word-frequency table. Karpathy's minbpe README describes the byte-level form used by modern models: run on UTF-8 bytes, optionally split text first with a regular expression so that merges never cross between letters, digits and punctuation. To encode new text, apply the learned merges in the order they were learned. To decode, look each id up and join the bytes.

The listing below is a complete tokenizer. It trains on a small corpus of data-engineering sentences and SQL, checks that decoding returns the original text, and then compares token counts with the Hugging Face `tokenizers` library trained on the same corpus with the same vocabulary size.

```python
# bpe.py: a byte-pair-encoding tokenizer in about 40 lines
from collections import Counter

def pair_counts(ids):
    return Counter(zip(ids, ids[1:]))

def merge(ids, pair, new_id):
    out, i = [], 0
    while i < len(ids):
        if i < len(ids) - 1 and (ids[i], ids[i + 1]) == pair:
            out.append(new_id); i += 2          # replace the pair by one new token
        else:
            out.append(ids[i]); i += 1
    return out

def train(text, n_merges):
    ids = list(text.encode("utf-8"))            # start from raw bytes: ids 0..255
    merges = {}                                 # (id, id) -> new id, in the order learned
    for k in range(n_merges):
        counts = pair_counts(ids)
        if not counts: break
        pair = counts.most_common(1)[0][0]      # the most frequent adjacent pair
        merges[pair] = 256 + k
        ids = merge(ids, pair, 256 + k)
    return merges

def encode(text, merges):
    ids = list(text.encode("utf-8"))
    for pair, new_id in merges.items():         # apply merges in the order they were learned
        ids = merge(ids, pair, new_id)
    return ids

def decode(ids, merges):
    vocab = {i: bytes([i]) for i in range(256)}
    for (a, b), new_id in merges.items():
        vocab[new_id] = vocab[a] + vocab[b]
    return b"".join(vocab[i] for i in ids).decode("utf-8", errors="replace")

corpus = ("The data engineer reads the table, joins the table with the dataset, and writes the result. "
          "A pipeline reads data, cleans the data, and loads the data into a warehouse table. "
          "SELECT name, count(*) FROM orders GROUP BY name; SELECT * FROM table WHERE id = 42; ") * 20
merges = train(corpus, 60)
print("vocabulary size:", 256 + len(merges), "| corpus bytes:", len(corpus.encode()), "| corpus tokens:", len(encode(corpus, merges)))
for s in ["The engineer reads the data table.", "SELECT count(*) FROM orders;", "tokenisation", "1234567890"]:
    ids = encode(s, merges)
    assert decode(ids, merges) == s                      # lossless round trip
    print(f"{s!r}: {len(s.encode())} bytes -> {len(ids)} tokens")
print([decode([i], merges) for i in encode("the data table", merges)])

# Compare with the Hugging Face tokenizers library, trained on the same corpus with the same vocabulary size
from tokenizers import Tokenizer, models, trainers, pre_tokenizers
hf = Tokenizer(models.BPE())
hf.pre_tokenizer = pre_tokenizers.ByteLevel(add_prefix_space=False)
hf.train_from_iterator([corpus], trainers.BpeTrainer(vocab_size=256 + 60, initial_alphabet=pre_tokenizers.ByteLevel.alphabet()))
for s in ["The engineer reads the data table.", "SELECT count(*) FROM orders;", "tokenisation", "1234567890"]:
    print(f"{s!r}: mine={len(encode(s, merges))} tokenizers={len(hf.encode(s).ids)}")
```

Output of the run:

```text
vocabulary size: 316 | corpus bytes: 5180 | corpus tokens: 2100
'The engineer reads the data table.': 34 bytes -> 14 tokens
'SELECT count(*) FROM orders;': 28 bytes -> 15 tokens
'tokenisation': 12 bytes -> 12 tokens
'1234567890': 10 bytes -> 10 tokens
['the ', 'data ', 'tabl', 'e']
'The engineer reads the data table.': mine=14 tokenizers=10
'SELECT count(*) FROM orders;': mine=15 tokenizers=15
'tokenisation': mine=12 tokenizers=10
'1234567890': mine=10 tokenizers=10
```

Three things are visible. Text that looks like the training corpus compresses well (the 5,180 corpus bytes became 2,100 tokens). Text unlike the corpus ("tokenisation", a string of digits) stays at one token per byte, because no merge applies. And the library gives a different count for the first sentence (10 against 14) because its pre-tokenizer splits the text into words first and attaches the space to the word, so its merges are learned inside words, while the 40-line version also merges across spaces. A tokenizer is therefore a product of its training text and its rules, which is why two providers' counts differ for the same string.

**Next-token prediction.** A language model assigns a probability to a whole sequence by multiplying next-token probabilities: `P(t1, t2, t3) = P(t1) * P(t2 | t1) * P(t3 | t1, t2)`. Each factor is "the probability of the next token given everything before it". Training adjusts the model so that, on real text, the token that actually came next gets a high probability. The loss is the **cross-entropy**: `loss = -log P(actual next token)`, averaged over all positions. If the model gave probability 1 to the right token the loss would be 0, and a model that guesses uniformly over a vocabulary of size V has loss `log V`.

**Perplexity.** Perplexity is the exponential of the average loss: `perplexity = exp(mean(-log P(token)))`. It reads as "the model is as unsure as if it were choosing among this many equally likely tokens at each step". A perplexity of 13.7 means roughly 14 plausible choices per step. The code below builds the two simplest language models over characters, one that ignores context and one that looks only at the previous character, and scores both on 150 characters held out from the end of a short text. The text lives in `corpus.py`, which later listings import.

```python
# corpus.py: a short text kept inside a file, so every example runs with no download
TEXT = (
    "the data engineer reads the table and writes the result. the pipeline reads the data and "
    "loads the table into the warehouse. a table holds rows and a row holds values. the engineer "
    "checks the data before the pipeline loads it. when a job fails the engineer reads the log "
    "and finds the bad row. a good pipeline is simple and a simple pipeline is easy to fix. the "
    "scheduler starts the job at night and the job writes a file. the file is read by the next "
    "job in the chain. every job has an input and an output and a name. the team keeps the names "
    "short and the logs clear. a join matches rows from two tables by a key. a group by counts "
    "the rows in each group. a window looks at the rows near the current row. the query runs on "
    "the cluster and the cluster splits the work into tasks. each task reads a slice of the data "
    "and sends the result back. when the data grows the cluster grows and the cost grows with it. "
    "the engineer watches the cost and the speed and keeps both low. a model reads the words and "
    "predicts the next word. it learns from many pages of text and guesses what comes next. a "
    "good guess needs the right context and a bad guess needs more data."
)
```

```python
# ppl.py: next-token prediction and perplexity with the simplest language models
import math
from collections import Counter
from corpus import TEXT as text
train, test = text[:-150], text[-150:]            # hold out the last 150 characters
chars = sorted(set(text)); V = len(chars)

uni = Counter(train)
bi = Counter(zip(train, train[1:]))
def p_uni(c):                                      # probability of a character, add-one smoothing
    return (uni[c] + 1) / (len(train) + V)
def p_bi(prev, c):                                 # probability of c given the previous character
    ctx = sum(bi[(prev, x)] for x in chars)
    return (bi[(prev, c)] + 1) / (ctx + V)

def perplexity(probs):
    nll = -sum(math.log(p) for p in probs) / len(probs)   # average negative log-likelihood per character (nats)
    return nll, math.exp(nll)

print("characters in vocabulary:", V, "| a model that guesses uniformly has perplexity", V)
print("unigram nll=%.3f perplexity=%.2f" % perplexity([p_uni(c) for c in test]))
print("bigram  nll=%.3f perplexity=%.2f" % perplexity([p_bi(a, b) for a, b in zip(test, test[1:])]))
```

```text
characters in vocabulary: 27 | a model that guesses uniformly has perplexity 27
unigram nll=2.867 perplexity=17.58
bigram  nll=2.614 perplexity=13.66
```

Using one character of context lowers the perplexity from 17.6 to 13.7 against a guessing baseline of 27. A transformer does the same thing with up to thousands of tokens of context, which is why it can reach far lower perplexity. One caution: perplexity values are only comparable between models that use the same tokenizer and text, because a different tokenizer changes what "one token" means.

[[fig:transformers_tokencost]]

**Why token counts matter.** Providers charge per token and cap context in tokens, so the tokenizer sets both the bill and how much fits. The same document can count differently under different tokenizers, and structured text such as JSON, SQL and numbers often splits into many small tokens, as the digit string above did. Two practical rules follow: count with the tokenizer of the model you are calling, and do not use "characters divided by four" for anything that matters.

**Where this shows up in agents.** Every agent budget is a token budget: tool definitions, tool results and conversation history all consume the context window, and the bill is per token. [LLM fundamentals for agent builders](#foundations) and the token-counting endpoint in [Working with model APIs](#foundations) are the practical side of what this topic explained. [Prompt caching in practice](#claudeplatform) works on exact token prefixes, which is why a one-character change early in a prompt breaks a cache hit. Not needed for agent work: training your own tokenizer. Know that the vocabulary is fixed once the model exists.

> **Pitfall:** Assuming a tokenizer is language-neutral. A vocabulary built mostly from one language splits other languages, code and numbers into more pieces, so the same meaning costs more tokens and fits less context. Measure on your own data.

> **Tip:** Checked against the official documentation on 2026-12-29: the Hugging Face tokenizer summary page, the Sennrich et al. paper (arXiv 1508.07909) and the minbpe README. The code was run on Python 3.12.13 with `numpy` 2.6.0 and `tokenizers` 0.23.3. The `tiktoken` library was not used because it downloads its vocabularies at first use, and these examples need no download.

::: deeper
**Unigram and WordPiece.** The Hugging Face page names these as the other main families; Unigram starts with a large vocabulary and removes the least useful entries instead of merging. The differences rarely matter to a builder: the vocabulary is fixed and splitting is deterministic.

**Special tokens.** Vocabularies also hold control tokens, such as an end-of-text marker, which chat formats use to separate turns; frameworks escape or reject such strings in user text.

> **Interview:** "Why do LLMs charge per token and what makes a token count change?" The model works on integer ids from a fixed vocabulary built by an algorithm such as byte-pair encoding, so cost and context are measured in ids, not characters. The count depends on the tokenizer, the language, and whether the text resembles the tokenizer's training data: prose is cheap, numbers, code, JSON and rare words are expensive. Use the provider's counting tool for the exact model.
:::

::: check
?? In byte-pair encoding, what decides which two symbols are merged next, and what decides when to stop?
The most frequent adjacent pair in the training text is merged next. Training stops after a chosen number of merges, which sets the vocabulary size (starting alphabet plus merges).

?? A model has perplexity 20 on some text. What does that number mean in words?
On average it is as uncertain as if it were choosing among 20 equally likely tokens at each position. It is the exponential of the average negative log-probability of the true tokens.

?? Why can't you compare the perplexity of two models that use different tokenizers?
Perplexity is per token, and different tokenizers cut the same text into different numbers of tokens, so the per-token difficulty is not the same quantity.
:::

::: resources
- Paper: [Neural Machine Translation of Rare Words with Subword Units](https://arxiv.org/abs/1508.07909) · the BPE-for-NLP paper, with the algorithm
- Repo: [karpathy/minbpe](https://github.com/karpathy/minbpe) · minimal byte-level BPE, with a regex splitting tokenizer
- Docs: [Hugging Face: tokenizer summary](https://huggingface.co/docs/transformers/en/tokenizer_summary) · BPE, byte-level BPE, WordPiece and Unigram, with worked examples
- Book: [Dive into Deep Learning, chapter on language models](https://d2l.ai/chapter_recurrent-neural-networks/language-model.html) · probabilities of sequences and perplexity
- Docs: [Hugging Face tokenizers library](https://huggingface.co/docs/tokenizers/index) · training and using tokenizers in Python
- Video: [Let's build the GPT Tokenizer (Andrej Karpathy)](https://www.youtube.com/watch?v=zduSFxRajkE) · Let's build the GPT tokenizer
- Video: [Stanford CS224N Natural Language Processing with Deep Learning I Spring 2024 I Professor Christopher Manning (Stanford Online)](https://www.youtube.com/playlist?list=PLoROMvodv4rOaMFbaqxPDoLWjDaRAdP9D) · CS224N 2024 playlist linked from the course page
:::

### Attention and the transformer architecture

::: plain
Reading a sentence, you keep looking back at earlier words to work out what the current word refers to: in "the engineer reads the table because it is large", "it" points back at "table". Attention is a numeric version of that looking back. Each word asks a question, every earlier word offers a label and some content, and the word takes a weighted mix of the contents of the words whose labels match its question best.
:::

[[fig:transformers_qkv]]

**Queries, keys and values.** Each token starts as a vector (its embedding, a list of numbers learned in training). Three learned matrices project it three ways: a **query** (what this token is looking for), a **key** (what this token offers to be matched on) and a **value** (the content it passes on). The transformer paper (Vaswani et al., 2017) defines attention as `Attention(Q, K, V) = softmax(Q K^T / sqrt(d_k)) V`. In words: take the dot product of each query with every key (a high number means a good match), divide by the square root of the key size `d_k`, turn each row of scores into weights that sum to 1 with a softmax, and return the weighted average of the value vectors. The paper explains the division: for vectors of independent unit-variance numbers, a dot product has variance `d_k`, so without scaling the scores grow with `d_k` and push the softmax into regions with tiny gradients. The first listing shows this on random vectors (the standard deviation of the raw dot product tracks `sqrt(d_k)`, the scaled one stays near 1).

**Masks.** A model that predicts the next token must not see it. A **causal mask** sets the scores of all later positions to minus infinity before the softmax, so their weights become zero. In the printed matrix below the first row can only look at itself and each row looks only at columns up to its own.

**Positions.** Attention alone treats its input as a bag: shuffle the tokens and each output is unchanged apart from the shuffle. Order must be added. The original paper added fixed sinusoidal vectors to the embeddings, `PE(pos, 2i) = sin(pos / 10000^(2i/d_model))` and `PE(pos, 2i+1) = cos(...)`, and found learned position embeddings gave nearly identical results. The RoFormer paper proposed rotary embeddings, which rotate queries and keys so that attention depends on relative distance. For agent work the consequence is enough: models are trained for a maximum number of positions, and behaviour can degrade near and beyond it.

```python
# attn_np.py: scaled dot-product attention in numpy for a 5-word sentence
import numpy as np
rng = np.random.default_rng(0)
words = ["the", "engineer", "reads", "the", "table"]
T, d_model, d_k = len(words), 8, 4
X = rng.normal(size=(T, d_model))                  # one embedding vector per word
Wq, Wk, Wv = (rng.normal(size=(d_model, d_k)) for _ in range(3))
Q, K, V = X @ Wq, X @ Wk, X @ Wv                   # queries, keys, values

scores = Q @ K.T / np.sqrt(d_k)                    # how well each query matches each key, scaled
mask = np.triu(np.ones((T, T), dtype=bool), k=1)   # True above the diagonal = future positions
scores = np.where(mask, -np.inf, scores)           # a word may not look at later words
weights = np.exp(scores - scores.max(axis=1, keepdims=True))
weights /= weights.sum(axis=1, keepdims=True)      # softmax per row: each row sums to 1
out = weights @ V                                  # each output is a weighted average of the value vectors

np.set_printoptions(precision=2, suppress=True)
print("attention weights (rows = word looking, columns = word looked at):")
for w, row in zip(words, weights): print(f"{w:9s}", row)
print("row sums:", weights.sum(axis=1), "| output shape:", out.shape)

# Why divide by sqrt(d_k)? Dot products of unit-variance vectors have variance d_k, so they grow with d_k
for dk in (4, 64, 1024):
    q, k = rng.normal(size=(2000, dk)), rng.normal(size=(2000, dk))
    print(f"d_k={dk:5d}: std of q.k = {(q*k).sum(1).std():6.2f}   after scaling = {((q*k).sum(1)/np.sqrt(dk)).std():.2f}")

# Sinusoidal positional encoding from the paper: PE(pos, 2i) = sin(pos / 10000^(2i/d)), PE(pos, 2i+1) = cos(...)
def pos_enc(T, d):
    pos, i = np.arange(T)[:, None], np.arange(0, d, 2)[None, :]
    pe = np.zeros((T, d)); pe[:, 0::2] = np.sin(pos / 10000 ** (i / d)); pe[:, 1::2] = np.cos(pos / 10000 ** (i / d))
    return pe
print("position encoding, first 3 positions, 8 dims:"); print(pos_enc(3, 8))
```

```text
attention weights (rows = word looking, columns = word looked at):
the       [1. 0. 0. 0. 0.]
engineer  [1. 0. 0. 0. 0.]
reads     [0.81 0.19 0.   0.   0.  ]
the       [0.   0.01 0.98 0.01 0.  ]
table     [0.   0.45 0.04 0.51 0.  ]
row sums: [1. 1. 1. 1. 1.] | output shape: (5, 4)
d_k=    4: std of q.k =   2.04   after scaling = 1.02
d_k=   64: std of q.k =   7.75   after scaling = 0.97
d_k= 1024: std of q.k =  32.41   after scaling = 1.01
position encoding, first 3 positions, 8 dims:
[[ 0.    1.    0.    1.    0.    1.    0.    1.  ]
 [ 0.84  0.54  0.1   1.    0.01  1.    0.    1.  ]
 [ 0.91 -0.42  0.2   0.98  0.02  1.    0.    1.  ]]
```

The weights come from random matrices, so they say nothing about grammar; they show the mechanics. Row "table" gives 0.45 to "engineer" and 0.51 to the second "the", and every row sums to 1. A trained model learns the three matrices so that weights become useful, for example a verb attending to its subject.

**Multi-head attention.** One attention pattern is not enough, since a token may need to look at its subject, at the previous token and at a matching bracket at once. The paper runs `h` attention computations in parallel on smaller slices: with `d_model = 512` and `h = 8` heads, each head uses `d_k = d_v = 64`, and the heads' outputs are concatenated and projected back to `d_model`. The total cost is similar to one full-size head. Each head can learn a different pattern.

[[fig:transformers_block]]

**The transformer block.** The paper's encoder and decoder stacks use `N = 6` identical layers with `d_model = 512` and a feed-forward inner size of `d_ff = 2048`. Each layer has two sub-layers, attention and a position-wise feed-forward network (two linear layers with a non-linearity between, applied to each token separately), and each sub-layer is wrapped in a **residual connection**: the output is the input plus the sub-layer's result, so information and gradients have a direct path through the stack. The paper applied layer normalisation after the addition, `LayerNorm(x + Sublayer(x))`. The code below normalises before each sub-layer instead, the arrangement shown in the figure and common in current implementations. GPT-style language models use only the decoder half with a causal mask, which is why they are called decoder-only. Attention moves information between tokens; the feed-forward network processes each token on its own.

**A small transformer in code.** The listing defines multi-head causal attention, a block, and a character-level GPT in PyTorch, trains it for 300 steps on the short text from the previous topic and samples from it. Save it as `tinygpt.py`; the inference topic imports it.

```python
# tinygpt.py: a small character-level GPT (decoder-only transformer) in PyTorch
import math, time, torch, torch.nn as nn, torch.nn.functional as F
from corpus import TEXT

class Attention(nn.Module):
    def __init__(self, d, n_heads):
        super().__init__()
        self.h, self.dh = n_heads, d // n_heads
        self.qkv = nn.Linear(d, 3 * d)             # one matrix makes queries, keys and values for all heads
        self.proj = nn.Linear(d, d)                # mixes the heads back together
    def forward(self, x):
        B, T, D = x.shape
        q, k, v = self.qkv(x).split(D, dim=2)
        q, k, v = (t.view(B, T, self.h, self.dh).transpose(1, 2) for t in (q, k, v))   # (B, heads, T, dh)
        att = (q @ k.transpose(-2, -1)) / math.sqrt(self.dh)                         # (B, heads, T, T)
        att = att.masked_fill(torch.triu(torch.ones(T, T, dtype=torch.bool), 1), float("-inf"))   # causal mask
        y = F.softmax(att, dim=-1) @ v
        return self.proj(y.transpose(1, 2).reshape(B, T, D))

class Block(nn.Module):
    def __init__(self, d, n_heads):
        super().__init__()
        self.ln1, self.ln2 = nn.LayerNorm(d), nn.LayerNorm(d)
        self.attn = Attention(d, n_heads)
        self.mlp = nn.Sequential(nn.Linear(d, 4 * d), nn.GELU(), nn.Linear(4 * d, d))
    def forward(self, x):
        x = x + self.attn(self.ln1(x))             # residual connection around attention
        return x + self.mlp(self.ln2(x))           # residual connection around the feed-forward network

class TinyGPT(nn.Module):
    def __init__(self, vocab, d=64, n_heads=4, n_layers=2, ctx=64):
        super().__init__()
        self.ctx = ctx
        self.tok, self.pos = nn.Embedding(vocab, d), nn.Embedding(ctx, d)   # token and learned position embeddings
        self.blocks = nn.ModuleList(Block(d, n_heads) for _ in range(n_layers))
        self.ln_f, self.head = nn.LayerNorm(d), nn.Linear(d, vocab)
    def forward(self, idx):
        x = self.tok(idx) + self.pos(torch.arange(idx.shape[1]))
        for b in self.blocks: x = b(x)
        return self.head(self.ln_f(x))             # logits: one score per vocabulary entry, per position

chars = sorted(set(TEXT)); stoi = {c: i for i, c in enumerate(chars)}
encode = lambda s: [stoi[c] for c in s]; decode = lambda ids: "".join(chars[i] for i in ids)

def train(steps=300, seed=0):
    torch.manual_seed(seed)
    data = torch.tensor(encode(TEXT)); model = TinyGPT(len(chars))
    opt = torch.optim.AdamW(model.parameters(), lr=3e-3)
    for step in range(steps):
        ix = torch.randint(len(data) - model.ctx - 1, (32,))                       # 32 random windows of 64 characters
        x = torch.stack([data[i:i + model.ctx] for i in ix])
        y = torch.stack([data[i + 1:i + model.ctx + 1] for i in ix])               # targets: the next character
        loss = F.cross_entropy(model(x).view(-1, len(chars)), y.view(-1))
        opt.zero_grad(); loss.backward(); opt.step()
        if step % 100 == 0 or step == steps - 1: print(f"step {step:3d} loss {loss.item():.3f}")
    return model

if __name__ == "__main__":
    t0 = time.time(); model = train()
    print("parameters:", sum(p.numel() for p in model.parameters()), "| seconds:", round(time.time() - t0, 1))
    print("uniform-guess loss would be", round(math.log(len(chars)), 3))
    ids = torch.tensor([encode("the data ")]); model.eval()
    for _ in range(100):
        p = F.softmax(model(ids[:, -model.ctx:])[0, -1], -1); ids = torch.cat([ids, torch.multinomial(p, 1)[None]], 1)
    print(decode(ids[0].tolist()))
```

```text
step   0 loss 3.402
step 100 loss 1.600
step 200 loss 0.694
step 299 loss 0.193
parameters: 107675 | seconds: 9.7
uniform-guess loss would be 3.296
the data end the cluster splits the worts the work and the cluster and the job writes a file. the end the wam
```

The loss starts near the guessing level (about 3.3) and falls to 0.19. Do not read that as a good model: the text is 1,158 characters and the model has 107,675 parameters, so it has partly memorised the training text, and the sample mixes memorised phrases with nonsense. That is what a small model with a tiny text does, and it is shown here only to make the training loop and generation concrete. A second check confirms that the hand-written attention matches PyTorch's built-in `scaled_dot_product_attention`:

```python
import torch, torch.nn.functional as F
from tinygpt import Attention
torch.manual_seed(0)
att = Attention(64, 4); x = torch.randn(2, 10, 64)
mine = att(x)
q, k, v = att.qkv(x).split(64, dim=2)
q, k, v = (t.view(2, 10, 4, 16).transpose(1, 2) for t in (q, k, v))
ref = att.proj(F.scaled_dot_product_attention(q, k, v, is_causal=True).transpose(1, 2).reshape(2, 10, 64))
print("max difference:", (mine - ref).abs().max().item())
```

```text
max difference: 1.4901161193847656e-07
```

**Where this shows up in agents.** Every token in the context can influence every later one, which makes in-context instructions work and lets a poisoned tool result steer an agent ([Production engineering, security and cost](#production)). Its cost grows with context length, the reason for context limits, for [Context engineering, memory and RAG](#memory) and for the cache costs in the inference topic below. Not needed for agent work: deriving gradients through attention or choosing between position schemes. Read them if you will fine-tune ([Fine-tuning, distillation and small models](#tuning)).

> **Pitfall:** Believing attention weights explain the model's answer. They show where information was mixed in one head of one layer, but the later layers transform the result many times. Treat them as a debugging picture, not a justification.

> **Tip:** Checked against the official documentation on 2026-12-29: the paper "Attention Is All You Need" (arXiv 1706.03762) for the formulas, sizes and the sinusoidal encoding, and the RoFormer abstract (arXiv 2104.09864). The code was run on Python 3.12.13 with `numpy` 2.6.0 and `torch` 2.16.0 on CPU, fixed seeds.

::: deeper
**Cost of attention.** The score matrix has one entry per pair of tokens, so compute and memory for it grow with the square of the sequence length in training and prefill. Attention also needs only a constant number of sequential steps, which let transformers train in parallel across positions where recurrent networks ([Neural networks and deep learning](#deeplearning)) could not.

**Where the weights are.** Inside a block the weights are the attention projections and the two feed-forward matrices. In the listing the feed-forward inner size is four times the model width, the same ratio as the paper's 2048 against 512. The embedding table adds `vocabulary size x model width` more.

> **Interview:** "What does attention compute, and why divide by the square root of the key dimension?" Each token forms a query, compares it with every key by dot product, softmaxes the scores into weights, and returns a weighted average of the values. The division keeps the scores at about unit size: dot products of d_k-dimensional unit-variance vectors have variance d_k, and large scores saturate the softmax so gradients vanish.
:::

::: check
?? What does the causal mask do and why is it needed during training?
It sets the scores of later positions to minus infinity so their weights are zero. Without it a position could read the token it is supposed to predict, and the model would learn to copy instead of predict.

?? Why does a transformer need positional information added to the token embeddings?
Attention only compares tokens by content, so shuffling the input would not change each token's output. Position vectors (sinusoidal, learned or rotary) give the model the order.

?? In the listing, why does `Attention` split the qkv output into heads of size `d / n_heads`?
Each head runs its own attention on a slice of size 16 (64 / 4), so heads can learn different patterns at about the same total cost as one full-width head.
:::

::: resources
- Paper: [Attention Is All You Need](https://arxiv.org/abs/1706.03762) · the original transformer paper: formulas, sizes, positional encoding
- Book: [Dive into Deep Learning: the transformer architecture](https://d2l.ai/chapter_attention-mechanisms-and-transformers/transformer.html) · block diagrams and runnable code
- Blog: [The Illustrated Transformer](https://jalammar.github.io/illustrated-transformer/) · a picture-first walk through the same ideas
- Paper: [RoFormer: rotary position embedding](https://arxiv.org/abs/2104.09864) · the position scheme used by many current models
- Repo: [karpathy/nanoGPT](https://github.com/karpathy/nanoGPT) · a compact GPT in about 300 lines; its README says it is now deprecated in favour of nanochat
- Docs: [PyTorch scaled_dot_product_attention](https://docs.pytorch.org/docs/stable/generated/torch.nn.functional.scaled_dot_product_attention.html) · the built-in used in the check
- Video: [Let's build GPT: from scratch, in code, spelled out. (Andrej Karpathy)](https://www.youtube.com/watch?v=kCc8FmEb1nY) · Let's build GPT in code, part of his technical track
- Video: [Attention is all you need (Transformer) - Model explanation (including math), Inference and Training (Umar Jamil)](https://www.youtube.com/watch?v=bCz4OMemCcA) · Umar Jamil's transformer explanation video
- Video: [Transformer Neural Networks, ChatGPT's foundation, Clearly Explained!!! (StatQuest with Josh Starmer)](https://www.youtube.com/watch?v=zxQyTK8quyY) · StatQuest transformer explainer
:::

## How language models are trained and served

The first group described the finished machine. This group covers where its weights come from and how it is run. Pretraining and post-training are two stages of training with different data and different goals, and inference is the stage you pay for every day.

### Pretraining and scaling laws

::: plain
Pretraining is a very long reading session. The model is shown enormous amounts of text with the next word hidden and is corrected every time it guesses wrong. Nobody tells it facts or grammar; it picks them up because they help it guess. The surprising discovery of the last years is that this works like an engineering process: if you know how much compute and text you have, you can predict fairly well how good the result will be before you start.
:::

[[fig:transformers_scaling]]

**What the objective is.** Pretraining a decoder-only model is the loop from the previous topic at a much larger scale: take windows of text, predict each next token, compute the cross-entropy loss, and update the weights with gradient descent. The nanoGPT README gives a sense of the smallest real version: its `train.py` is about 300 lines, `model.py` another 300, and it reproduces the 124M-parameter GPT-2 model on OpenWebText in about four days on one node with eight A100 40GB GPUs, a figure quoted from the README. The repository is now deprecated in favour of nanochat but remains a good read. Larger runs add engineering, not new ideas: the Megatron-LM paper splits each layer's matrices across GPUs so models too big for one GPU can train, reporting up to 8.3 billion parameters on 512 GPUs.

**Data, compute and parameters.** Three quantities set the outcome. `N` is the number of parameters (the paper counts non-embedding ones), `D` is the number of training tokens, and `C` is the training compute. For a transformer, Kaplan et al. (2020) estimate `C = 6 * N * D` floating-point operations: about `6N` per training token. The listing's last section checks this against numbers in the Chinchilla paper and it matches closely.

**Scaling laws.** Kaplan and colleagues trained many transformers of different sizes and found that test loss follows a power law in each of `N`, `D` and `C` when the other two are not the limit. For parameters: `L(N) = (Nc / N)^alpha_N`, with fitted `alpha_N = 0.076` and `Nc = 8.8e13` (non-embedding parameters), and for data `L(D) = (Dc / D)^alpha_D` with `alpha_D = 0.095` and `Dc = 5.4e13` tokens. With exponent 0.076, doubling the parameters multiplies the loss by `2^-0.076 = 0.949`, about a five per cent drop, and a tenfold larger model multiplies it by 0.839. On log-log axes this is a straight line, the shape in the figure. The coefficients depend on the tokenizer, so absolute losses do not transfer between setups.

Hoffmann et al. (2022, the "Chinchilla" paper) revisited the question of how to split a fixed compute budget between model size and data. They trained over 400 models, from under 70 million to over 16 billion parameters, and concluded that parameters and tokens should grow in equal proportion with compute, unlike the earlier advice to spend most of a compute increase on model size. They checked this by training Chinchilla, 70 billion parameters on 1.4 trillion tokens, with the compute used for the 280-billion-parameter Gopher, and report that the smaller model does better while costing much less to run. They also fit a loss with an explicit floor: `L(N, D) = E + A / N^0.34 + B / D^0.28` with `E = 1.69`, `A = 406.4`, `B = 410.7`. `E` is the loss a perfect model would still have, since text is not fully predictable; the other terms shrink as model and data grow. Their Table 3 gives the compute-optimal token counts for each model size; dividing tokens by parameters gives about 20 for each of the four sizes in the listing below, the source of the rule of thumb "about 20 tokens per parameter". The paper's three methods give somewhat different counts, so treat 20 as rough.

```python
# scaling.py: published coefficients, and a fit of a power law on illustrative points
import numpy as np
from scipy.optimize import curve_fit

# 1. Kaplan et al. 2020, eq. 1.1: L(N) = (Nc / N)^alpha_N, N = non-embedding parameters (loss in nats, their tokenizer)
aN, Nc = 0.076, 8.8e13
L = lambda N: (Nc / N) ** aN
for N in (1e6, 1e8, 1e10):
    print(f"Kaplan L(N={N:.0e}) = {L(N):.2f}")
print("doubling N multiplies loss by", round(2 ** -aN, 3), "| a 10x larger model by", round(10 ** -aN, 3))

# 2. Hoffmann et al. 2022, eq. 10 (their approach 3): L(N, D) = E + A / N^0.34 + B / D^0.28
E_, A, B, a, b = 1.69, 406.4, 410.7, 0.34, 0.28
LH = lambda N, D: E_ + A / N ** a + B / D ** b
print(f"Chinchilla-style 70B params, 1.4T tokens: {LH(70e9, 1.4e12):.3f}")
print(f"280B params, 300B tokens (a Gopher-like split): {LH(280e9, 300e9):.3f}")

# 3. Hoffmann et al., Table 3 (approach 1): training tokens that make a model compute-optimal, and the compute 6 * N * D
for N, D in [(1e9, 20.2e9), (10e9, 205.1e9), (67e9, 1.5e12), (175e9, 3.7e12)]:
    print(f"N={N:.0e} D={D:.1e}: tokens per parameter = {D/N:5.1f}, 6*N*D = {6*N*D:.2e} FLOPs")

# 4. Fitting a power law yourself. ILLUSTRATIVE numbers generated here, not from any real training run.
rng = np.random.default_rng(0)
N = np.array([1e5, 3e5, 1e6, 3e6, 1e7, 3e7]); true = 2.0 + 30 * N ** -0.25
y = true * (1 + rng.normal(0, 0.01, N.size))                 # add 1% noise
f = lambda N, e, a_, b_: e + a_ * N ** -b_                   # loss = irreducible + a * N^-b
(e, a_, b_), _ = curve_fit(f, N, y, p0=[1, 10, 0.2], maxfev=20000)
print(f"fit: loss = {e:.2f} + {a_:.1f} * N^-{b_:.3f}   (generated with 2.00 + 30 * N^-0.250)")
print("log-log slope without the irreducible term:", round(np.polyfit(np.log(N), np.log(y), 1)[0], 3))
```

```text
Kaplan L(N=1e+06) = 4.02
Kaplan L(N=1e+08) = 2.83
Kaplan L(N=1e+10) = 1.99
doubling N multiplies loss by 0.949 | a 10x larger model by 0.839
Chinchilla-style 70B params, 1.4T tokens: 1.937
280B params, 300B tokens (a Gopher-like split): 1.993
N=1e+09 D=2.0e+10: tokens per parameter =  20.2, 6*N*D = 1.21e+20 FLOPs
N=1e+10 D=2.1e+11: tokens per parameter =  20.5, 6*N*D = 1.23e+22 FLOPs
N=7e+10 D=1.5e+12: tokens per parameter =  22.4, 6*N*D = 6.03e+23 FLOPs
N=2e+11 D=3.7e+12: tokens per parameter =  21.1, 6*N*D = 3.88e+24 FLOPs
fit: loss = 1.99 + 29.0 * N^-0.246   (generated with 2.00 + 30 * N^-0.250)
log-log slope without the irreducible term: -0.075
```

Read the output with care. The first lines evaluate the published formulas; they are not measurements. The equation gives 1.937 for 70 billion parameters and 1.4 trillion tokens, and 1.993 for 280 billion parameters and 300 billion tokens (the paper's figure for large models then), so the balanced split has lower loss, though only slightly. The tokens-per-parameter lines use the paper's Table 3, and `6 * N * D` reproduces its 1.21e20 and 1.23e22 FLOPs. The last two lines fit made-up points (a floor of 2.0 plus one per cent noise, no training run): `curve_fit` recovers the exponent when the floor is included (0.246 against 0.25), and a plain log-log line gives a flatter slope (0.075) because the floor bends the curve.

**What scaling laws are good for.** Labs can train small models, fit the curve and extrapolate to decide whether a larger run is worth its compute. The fits predict held-out loss, not task ability, and the two papers disagree on how to split compute, so hold the exponents loosely.

**What pretraining teaches and what it does not.** Pretraining teaches the model to continue text like the text it has seen, so it picks up grammar, facts that appear often enough, code, formats and styles. It does not teach the model to follow your instruction: OpenAI's page on InstructGPT states that the base model is trained to predict the next word on internet text, not to carry out what the user wants, which is why it can be untruthful, toxic or off-task. A base model also has a knowledge cutoff and no access to your private data; [LLM fundamentals for agent builders](#foundations) covers why hallucination follows.

**Where this shows up in agents.** Scaling explains the model menu in [Models, ids and the model lifecycle](#claudeplatform), and a small model trained well is the basis of [Distillation and small models](#tuning). The knowledge cutoff is why agents need tools and retrieval. Not needed for agent work: running pretraining. Know parameters, tokens, compute and the curve's shape so that claims about "bigger" can be read critically.

> **Pitfall:** Quoting "20 tokens per parameter" or the Kaplan exponents as laws of nature. They are fits from specific experiments at specific scales and tokenizers, and the two papers disagree about how to split compute.

> **Tip:** Checked against the official documentation on 2026-12-29: Kaplan et al. 2020 (arXiv 2001.08361, equations 1.1 to 1.3 and Table 5), Hoffmann et al. 2022 (arXiv 2203.15556, equation 10 and Tables 2 and 3), the Megatron-LM abstract (arXiv 1909.08053), the nanoGPT README and OpenAI's InstructGPT page. The code was run on Python 3.12.13 with `numpy` 2.6.0 and `scipy` 1.18.1. The paper's parametric fit was published for its own experiments; no statement is made here about any commercial model's size or training cost.

::: deeper
**Chinchilla's three methods.** The paper estimates the optimum from training curves, from IsoFLOP profiles and from a fitted parametric loss. The exponents for how model size grows with compute are 0.50, 0.49 and 0.46, against 0.73 for Kaplan et al. The methods agree broadly, not exactly, so one "optimal ratio" is a rough guide. The paper also notes that a smaller model costs less to serve, which can justify extra training.

> **Interview:** "What is a scaling law and what did Chinchilla change?" Loss on held-out text falls as a power law in parameters, data and compute, so results at small scale predict results at large scale. Kaplan et al. suggested putting most extra compute into model size; Hoffmann et al. found that parameters and tokens should grow together, roughly 20 tokens per parameter, so earlier large models were undertrained for their size. Add that the fits predict loss, not task ability.
:::

::: check
?? Using `C = 6 * N * D`, how much compute does training a 1-billion-parameter model on 20 billion tokens need?
6 times 1e9 times 2e10 = 1.2e20 floating-point operations, matching the Chinchilla paper's Table 3 entry for 1 billion parameters.

?? What does the constant `E` in `L(N, D) = E + A / N^0.34 + B / D^0.28` represent?
The irreducible loss: the entropy of natural text that no model can remove. The other terms fall toward zero as the model and the data grow, so loss approaches `E` from above.

?? A base model is pretrained on huge text. Why does it still not follow instructions reliably?
Its objective is to continue text, not to do what the reader wants. A prompt can be continued in many plausible ways, so following the instruction has to be taught by post-training.
:::

::: resources
- Paper: [Scaling Laws for Neural Language Models](https://arxiv.org/abs/2001.08361) · Kaplan et al., the power laws in N, D and C
- Paper: [Training Compute-Optimal Large Language Models](https://arxiv.org/abs/2203.15556) · Hoffmann et al., the Chinchilla paper and its three fitting methods
- Paper: [Megatron-LM: model parallelism](https://arxiv.org/abs/1909.08053) · how very large models are split across GPUs
- Repo: [karpathy/nanoGPT](https://github.com/karpathy/nanoGPT) · a small readable pretraining loop; the README gives the GPT-2 reproduction details
- Blog: [OpenAI: Aligning language models to follow instructions](https://openai.com/index/instruction-following/) · why a pretrained model does not follow instructions
- Book: [Dive into Deep Learning](https://d2l.ai/) · pretraining chapters with code
- Video: [Stanford CS336: Language Modeling from Scratch | Spring 2026 (Stanford Online)](https://www.youtube.com/playlist?list=PLoROMvodv4rMqXOcazWaTUHhq-yembLCV) · CS336 playlist linked from the course page
- Video: [Let's reproduce GPT-2 (124M) (Andrej Karpathy)](https://www.youtube.com/watch?v=l8pRSuU81PU) · Let's reproduce GPT-2 (124M)
- Video: [[1hr Talk] Intro to Large Language Models (Andrej Karpathy)](https://www.youtube.com/watch?v=zjkBMFhNj_g) · Karpathy's 1 hour intro to LLMs, named on his site
:::

### Post-training: instruction tuning, RLHF and preference optimisation

::: plain
A pretrained model is a brilliant mimic with no manners: ask a question and it may answer, ramble, or write the next question. Post-training is finishing school: first it imitates good answers, then people (or a written list of principles) compare pairs of its answers and it is nudged toward the winners. The knowledge was already there; this stage shapes how it is used.
:::

[[fig:transformers_stages]]

**Stage 1: supervised fine-tuning (instruction tuning).** InstructGPT (Ouyang et al., 2022) is the clearest public recipe. Labelers write demonstrations of desired behaviour for a set of prompts, and a pretrained GPT-3 model is fine-tuned on them with ordinary supervised learning: the pretraining loss on a small curated set. This teaches the format (instruction in, helpful answer out). It cannot rank two acceptable answers, and demonstrations are expensive to write, so the next stages use comparisons.

**Stage 2: a reward model from comparisons.** Showing people two answers and asking which is better is cheaper and more consistent than asking them to write one. In InstructGPT, labelers rank several outputs per prompt, and a **reward model** is trained to predict the human choice. It is a language model with a scalar output `r(x, y)` for prompt `x` and answer `y`. For each pair with preferred answer `yw` and rejected answer `yl`, the loss is `loss = -log sigmoid(r(x, yw) - r(x, yl))`, averaged over all pairs (the paper averages over every pair from each prompt's ranking). The sigmoid turns the score gap into "the probability that the preferred answer wins"; minimising the loss pushes preferred answers up and rejected ones down. Only the gap matters, so the paper normalises the reward so that labeler demonstrations average zero.

**Stage 3: reinforcement learning from human feedback (RLHF).** The SFT model is then trained to produce answers that the reward model scores highly, using the PPO algorithm (the next section, [Reinforcement learning basics](#rlbasics), explains policy, reward and PPO). The setting is a one-step "bandit": a prompt arrives, the model writes an answer, the reward model scores it and the episode ends. Two additions matter. A per-token **KL penalty** against the SFT model keeps the policy from drifting far, because the paper adds it to mitigate over-optimisation of the reward model, which is an imperfect stand-in for what people want. And in the "PPO-ptx" variant a share of the pretraining loss is mixed in to repair performance regressions on public NLP benchmarks. The objective is `reward - beta * log(policy / SFT)` plus `gamma * pretraining log-likelihood`, where `beta` and `gamma` set the strengths. The headline result: on the paper's prompt distribution, outputs from the 1.3-billion-parameter InstructGPT model were preferred to outputs from the 175-billion-parameter GPT-3, with 100 times fewer parameters. The measure is labeler preference on their prompts, not a benchmark.

[[fig:transformers_posttrain]]

**Direct preference optimisation (DPO).** Rafailov et al. (2023) observed that the RLHF objective (maximise reward with a KL penalty to a reference model) has a closed-form optimal policy, so the reward can be written in terms of the policy itself: `r(x, y) = beta * log(policy(y | x) / reference(y | x))` plus a term that depends only on `x` and cancels when two answers to the same prompt are compared. Substituting this into the pairwise loss gives the DPO loss: `loss = -log sigmoid(beta * (log-ratio of chosen - log-ratio of rejected))`, where a log-ratio is `log(policy / reference)` of the whole answer. No reward model, no sampling loop. The listing below evaluates it on a toy batch of four pairs with made-up log-probabilities (labelled illustrative); in real training the log-probabilities are sums over the answer's tokens from the model being trained and from a frozen reference.

```python
# dpo.py: the reward-model loss and the DPO loss on a toy batch (illustrative numbers)
import torch, torch.nn.functional as F
beta = 0.1
# Summed log-probabilities of the chosen (w) and rejected (l) answers, under the policy being trained and the frozen reference
pol_w = torch.tensor([-12.0, -20.0, -15.0, -30.0], requires_grad=True)
pol_l = torch.tensor([-14.0, -19.0, -18.0, -25.0], requires_grad=True)
ref_w = torch.tensor([-12.5, -21.0, -16.0, -28.0]); ref_l = torch.tensor([-13.0, -19.5, -17.0, -26.0])

# Implicit reward = beta * log(policy / reference). DPO pushes the chosen reward above the rejected reward.
r_w, r_l = beta * (pol_w - ref_w), beta * (pol_l - ref_l)
margin = r_w - r_l
loss = -F.logsigmoid(margin).mean()                            # -log sigmoid(r_w - r_l), averaged over pairs
print("implicit rewards chosen:", [round(v, 2) for v in r_w.tolist()], "rejected:", [round(v, 2) for v in r_l.tolist()])
print("margins:", [round(v, 3) for v in margin.tolist()], "| pairs ranked correctly:", int((margin > 0).sum()), "of 4")
print("DPO loss:", round(loss.item(), 4), "| loss when policy equals reference (margin 0): ", round(-F.logsigmoid(torch.tensor(0.0)).item(), 4))
loss.backward()
print("gradient on chosen log-probs:", [round(g, 3) for g in pol_w.grad.tolist()], "(negative: raising them lowers the loss)")
print("gradient on rejected log-probs:", [round(g, 3) for g in pol_l.grad.tolist()], "(positive: lowering them lowers the loss)")

# The reward-model loss from InstructGPT has the same shape, with scalar rewards from a separate network
rm_w, rm_l = torch.tensor([1.2, 0.3, 2.0]), torch.tensor([0.4, 0.5, -1.0])
print("reward-model loss:", round(-F.logsigmoid(rm_w - rm_l).mean().item(), 4))

# Effect of beta: the same log-ratio gap counts for more when beta is larger
for b_ in (0.01, 0.1, 1.0):
    m = b_ * ((pol_w - ref_w) - (pol_l - ref_l)); print(f"beta={b_}: loss={-F.logsigmoid(m).mean().item():.4f}")
```

```text
implicit rewards chosen: [0.05, 0.1, 0.1, -0.2] rejected: [-0.1, 0.05, -0.1, 0.1]
margins: [0.15, 0.05, 0.2, -0.3] | pairs ranked correctly: 3 of 4
DPO loss: 0.6855 | loss when policy equals reference (margin 0):  0.6931
gradient on chosen log-probs: [-0.012, -0.012, -0.011, -0.014] (negative: raising them lowers the loss)
gradient on rejected log-probs: [0.012, 0.012, 0.011, 0.014] (positive: lowering them lowers the loss)
reward-model loss: 0.4059
beta=0.01: loss=0.6919
beta=0.1: loss=0.6855
beta=1.0: loss=0.9628
```

What it shows. With policy equal to reference every margin is zero and the loss is `log 2 = 0.693`. The gradients raise the chosen answer's log-probability and lower the rejected one's, always relative to the reference, so being different earns nothing by itself. `beta` scales how much a log-ratio gap counts: at `beta = 1.0` the same gaps give large margins and the wrongly ranked fourth pair dominates, so the loss is higher.

**Constitutional methods and AI feedback.** Human comparisons are slow and hide the values behind the choices. Constitutional AI (Bai et al., 2022, Anthropic) replaces much of the labelling with a written list of principles. In a supervised phase the model answers, critiques its answer against a principle, rewrites it, and is fine-tuned on the revisions. In an RL phase a model judges which of two answers better follows a principle, those AI preferences train a preference model, and RL against it is RL from AI feedback (RLAIF). The paper uses about ten simple principles and reports an assistant that is harmless but non-evasive, explaining objections instead of refusing flatly. Anthropic's page says the values become easier to inspect and adjust than values implied by large-scale human choices; the page also notes a revised Claude constitution published on 21 January 2026.

**Why assistants behave as they do.** Answer format, polite tone and instruction-following come from SFT and preference data; refusals and their wording come from the harm-related comparisons or principles. Because the policy was optimised against a learned proxy for approval, it is shaped by whatever the proxy rewards, which is why over-optimisation is a named risk. New situations get a generalisation from the training pairs, not a written rule. Further training with rewards from checkable outcomes, such as passing tests, is covered in [Reinforcement learning from outcomes](#tuning) and [Reasoning models and adaptive thinking](#foundations).

**Where this shows up in agents.** Prompt-following, tool-call formats and refusal behaviour were all instilled here, so changing the system prompt works only within what post-training allows. When you fine-tune an agent model ([When to fine-tune an agent model](#tuning)) you repeat a small version of stage 1, and preference tuning is the tool for style or policy changes that prompts cannot hold. Not needed: implementing PPO. Know what each stage buys so that you can tell a prompt problem from a training problem.

> **Pitfall:** Treating a reward-model score as truth. The reward model is a learned proxy; push a policy hard enough toward it and the proxy stops tracking what people wanted. The KL penalty and held-out human evaluation exist for this reason.

> **Tip:** Checked against the official documentation on 2026-12-29: InstructGPT (arXiv 2203.02155, equations 1 and 2), DPO (arXiv 2305.18290, equation 7), Constitutional AI (arXiv 2212.08073) with Anthropic's research and constitution pages, and OpenAI's instruction-following page. The code was run on Python 3.12.13 with `torch` 2.16.0. The batch is invented to show the loss; nothing is claimed about any commercial model's training data or recipe.

::: deeper
**RLHF versus DPO in practice.** DPO is simpler and needs no sampling during training. The DPO paper calls RLHF a complex and often unstable procedure and DPO stable, performant and computationally lightweight; which works better depends on data and task.

**Reward hacking.** Optimisation finds ways to score well without being good; [Safety, security and governance for agents](#safety) reads the research from the builder's side.

> **Interview:** "Explain how a base model becomes a chat assistant." Three stages: pretraining on next-token prediction; supervised fine-tuning on written demonstrations to teach the instruction-following format; preference tuning from comparisons, either RLHF (train a reward model on pairs, optimise the policy against it with a KL penalty to stay near the SFT model) or DPO (a single loss on chosen-versus-rejected log-ratios against a frozen reference). Constitutional methods replace much of the human labelling with model judgements against written principles. Say it is a proxy, so evaluation still has to check it.
:::

::: check
?? What does the pairwise reward-model loss `-log sigmoid(r(x, yw) - r(x, yl))` encourage?
A larger score for the preferred answer than for the rejected one. It depends only on the score gap, so the absolute level of the reward is arbitrary.

?? Why does RLHF add a KL penalty against the SFT model?
To stop the policy drifting far from sensible outputs while chasing a reward model that is only an imperfect proxy (the paper adds it to mitigate over-optimisation of the reward model).

?? In the DPO listing, what is the loss when the policy equals the reference, and why?
`log 2`, about 0.693. Both log-ratios are zero, so the margin is zero and `-log sigmoid(0) = log 2`.
:::

::: resources
- Paper: [Training language models to follow instructions with human feedback](https://arxiv.org/abs/2203.02155) · InstructGPT: SFT, reward model, PPO with a KL penalty
- Blog: [OpenAI: Aligning language models to follow instructions](https://openai.com/index/instruction-following/) · the same work in plain language
- Paper: [Direct Preference Optimization](https://arxiv.org/abs/2305.18290) · the derivation and the loss
- Paper: [Constitutional AI: Harmlessness from AI Feedback](https://arxiv.org/abs/2212.08073) · critique, revision and RLAIF
- Blog: [Anthropic: Claude's constitution](https://www.anthropic.com/news/claudes-constitution) · what a constitution is and how it is used
- Docs: [Hugging Face TRL](https://huggingface.co/docs/trl/index) · library with SFT, reward model, DPO and PPO trainers
- Video: [Deep Dive into LLMs like ChatGPT (Andrej Karpathy)](https://www.youtube.com/watch?v=7xTGNNLPyMI) · Karpathy's long general-audience LLM video named on his site
- Video: [Reinforcement Learning with Human Feedback (RLHF), Clearly Explained!!! (StatQuest with Josh Starmer)](https://www.youtube.com/watch?v=qPN_XZcJf_s) · StatQuest RLHF explainer
- Video: [Stanford CME295: Transformers and Large Language Models I Autumn 2025 (Stanford Online)](https://www.youtube.com/playlist?list=PLoROMvodv4rOCXd21gf0CF4xr35yINeOy) · CME295 playlist
:::

### Inference: decoding, sampling, the KV cache and long context

::: plain
Writing an answer is like writing with a pen that cannot be unwritten: one word at a time, each chosen after re-reading everything so far. How the next word is picked from the likelihoods (always the top one, or a controlled dice roll) shapes variety and risk. And re-reading everything each time would be wasteful, so the model keeps notes: the KV cache, the main reason long conversations cost memory.
:::

**The generation loop.** Generation has two phases. In **prefill** the model processes the whole prompt at once, in parallel, and produces a probability distribution over the next token. In **decode** it picks one token, appends it, runs the model again for the next one, and repeats until it emits a stop token or reaches a limit., which is why output tokens are slower and dearer than input tokens ([LLM fundamentals for agent builders](#foundations)).

**Choosing the next token.** The model outputs a **logit** (a raw score) per vocabulary entry; a softmax turns scores into probabilities. Then a decoding rule picks one.

- **Greedy:** take the most likely token each time. Deterministic, but the paper "The Curious Case of Neural Text Degeneration" (Holtzman et al., 2019) reports that maximising likelihood as a decoding objective gives text that is bland and strangely repetitive.
- **Temperature:** divide the logits by `T` before the softmax. Below 1 sharpens the distribution toward the top token, above 1 flattens it.
- **Top-k:** keep only the `k` most likely tokens and renormalise.
- **Top-p (nucleus):** keep the smallest set of tokens whose probabilities add up to `p`, and sample from that set. The set is large when the model is unsure and small when confident, unlike a fixed `k`; the paper describes it as allowing diversity while cutting off the unreliable tail.

The listing runs all four on the tiny model from the attention topic (import `tinygpt.py` from there). First it prints the next-character distribution after the prompt "the data " at three temperatures, then it generates 50 characters with each rule and a fixed seed.

```python
# decode.py: decoding strategies and a KV cache on the tiny model from tinygpt.py
import math, torch, torch.nn.functional as F
from tinygpt import train, encode, decode, chars, TinyGPT
model = train(steps=300); model.eval()
prompt = "the data "

@torch.no_grad()
def generate(next_logits, n=50, temperature=1.0, top_k=None, top_p=None, seed=0):
    g = torch.Generator().manual_seed(seed); ids = encode(prompt)
    for _ in range(n):
        logits = next_logits(ids)
        if temperature == 0: ids.append(int(logits.argmax())); continue        # greedy decoding
        probs = F.softmax(logits / temperature, -1)                            # temperature rescales the scores
        if top_k:                                                              # keep only the k most likely tokens
            probs[probs < torch.topk(probs, top_k).values[-1]] = 0
        if top_p:                                                              # keep the smallest set adding up to p
            sp, si = probs.sort(descending=True); keep = sp.cumsum(0) - sp < top_p
            probs[si[~keep]] = 0
        ids.append(int(torch.multinomial(probs / probs.sum(), 1, generator=g)))
    return decode(ids)

# One step in detail: the model's next-character probabilities after the prompt
with torch.no_grad():
    lg = model(torch.tensor([encode(prompt)]))[0, -1]
for T in (0.5, 1.0, 2.0):
    p = F.softmax(lg / T, -1); top = p.topk(4)
    print(f"T={T}: " + "  ".join(f"{chars[i]!r}={v:.3f}" for v, i in zip(top.values.tolist(), top.indices.tolist())),
          "| characters with p > 0.01:", int((p > 0.01).sum()))

full = lambda ids: model(torch.tensor([ids[-model.ctx:]]))[0, -1]              # recompute everything each step
print("greedy       :", generate(full, temperature=0))
print("T=0.8        :", generate(full, temperature=0.8))
print("T=1.5        :", generate(full, temperature=1.5))
print("top-k=3      :", generate(full, top_k=3))
print("top-p=0.9    :", generate(full, top_p=0.9))

# ---- KV cache: keep each layer's keys and values, and compute only the newest token ----
def step(token, pos, cache):
    """One new token. cache[layer] = (K, V) with shape (heads, tokens so far, head_dim)."""
    x = model.tok.weight[token] + model.pos.weight[pos]                         # (d,)
    for li, b in enumerate(model.blocks):
        h = b.ln1(x); q, k, v = b.attn.qkv(h).split(x.shape[0])
        q, k, v = (t.view(b.attn.h, 1, b.attn.dh) for t in (q, k, v))
        K, V = cache.get(li, (k[:, :0], v[:, :0]))
        K, V = torch.cat([K, k], 1), torch.cat([V, v], 1); cache[li] = (K, V)  # append, never recompute
        w = F.softmax(q @ K.transpose(1, 2) / math.sqrt(b.attn.dh), -1)        # (heads, 1, tokens so far)
        x = x + b.attn.proj((w @ V).reshape(-1))
        x = x + b.mlp(b.ln2(x))
    return model.head(model.ln_f(x))

@torch.no_grad()
def greedy_cached(n=50):
    ids, cache = encode(prompt), {}
    for pos, t in enumerate(ids[:-1]): step(t, pos, cache)                      # prefill the prompt
    for _ in range(n):
        ids.append(int(step(ids[-1], len(ids) - 1, cache).argmax()))
    return decode(ids), cache

with torch.no_grad():
    plain = generate(full, temperature=0); cached, cache = greedy_cached()
print("cache gives identical text:", plain == cached)
T0, n = len(prompt), 50
no_cache = sum(range(T0, T0 + n))      # tokens whose keys and values are recomputed, summed over the steps
with_cache = T0 - 1 + n                 # the prompt once (prefill), then one new token per step
print(f"key/value computations per layer while generating {n} tokens: without cache {no_cache}, with cache {with_cache}")
K, V = cache[0]; bytes_ = sum(K.numel() + V.numel() for K, V in cache.values()) * 4
print("cache holds", K.shape[1], "tokens; size in float32:", bytes_, "bytes")

# Memory formula: 2 (K and V) * layers * kv_heads * head_dim * tokens * bytes per value * sequences
def kv_bytes(layers, kv_heads, head_dim, tokens, bytes_per=2, seqs=1):
    return 2 * layers * kv_heads * head_dim * tokens * bytes_per * seqs
print("tiny model check:", kv_bytes(2, 4, 16, K.shape[1], 4), "bytes")
print("OPT-13B per token (2*5120*40*2 bytes):", 2 * 5120 * 40 * 2, "bytes; at 2048 tokens: %.2f GiB" % (2 * 5120 * 40 * 2 * 2048 / 2**30))
print("illustrative 32 layers, 8 KV heads, head_dim 128, fp16, per token:", kv_bytes(32, 8, 128, 1), "bytes")
for T in (8_000, 128_000, 1_000_000):
    print(f"   {T:>9,} tokens, 1 sequence: {kv_bytes(32, 8, 128, T)/2**30:6.1f} GiB")
print("   same, 32 attention heads kept (no sharing): %.1f GiB at 128,000 tokens" % (kv_bytes(32, 32, 128, 128_000)/2**30))
```

```text
step   0 loss 3.402
step 100 loss 1.600
step 200 loss 0.694
step 299 loss 0.193
T=0.5: 'a'=0.988  'e'=0.007  'g'=0.005  'n'=0.000 | characters with p > 0.01: 1
T=1.0: 'a'=0.830  'e'=0.070  'g'=0.060  'n'=0.009 | characters with p > 0.01: 3
T=2.0: 'a'=0.433  'e'=0.125  'g'=0.116  'n'=0.044 | characters with p > 0.01: 12
greedy       : the data and loads the table into the warehouse. a ta table
T=0.8        : the data and loads the table into the warehouse. a ta table
T=1.5        : the data and sends the recks the data a key. the ta grows k
top-k=3      : the data and loads the table into the warehouse. a ta table
top-p=0.9    : the data and loads the table into the warehouse. a ta table
cache gives identical text: True
key/value computations per layer while generating 50 tokens: without cache 1675, with cache 58
cache holds 58 tokens; size in float32: 59392 bytes
tiny model check: 59392 bytes
OPT-13B per token (2*5120*40*2 bytes): 819200 bytes; at 2048 tokens: 1.56 GiB
illustrative 32 layers, 8 KV heads, head_dim 128, fp16, per token: 131072 bytes
       8,000 tokens, 1 sequence:    1.0 GiB
     128,000 tokens, 1 sequence:   15.6 GiB
   1,000,000 tokens, 1 sequence:  122.1 GiB
   same, 32 attention heads kept (no sharing): 62.5 GiB at 128,000 tokens
```

Reading the output: at `T = 0.5` the model gives 'a' 0.988, at `T = 1` 0.83, at `T = 2` 0.43, and the characters with a real chance grow from 1 to 12. Greedy, `T = 0.8`, top-k and top-p all follow the memorised sentence because this tiny model is nearly certain at most steps, so cutting the tail changes nothing; only `T = 1.5` wanders into nonsense. On open-ended text with a larger model, top-k and top-p guard against rare bad tokens.

[[fig:transformers_kvcache]]

**The KV cache.** To compute the new token's output, attention needs its query and the keys and values of every earlier token. Those keys and values do not change when a token is appended (the causal mask means earlier tokens never see later ones), so recomputing them is waste. A **KV cache** stores each layer's keys and values and computes them only for the newest token. In the listing, `step()` keeps per layer a tensor of shape (heads, tokens so far, head size) and `greedy_cached()` prefills the prompt, then generates. The text is identical to the no-cache run, and key-value computations per layer for 50 new tokens fall from 1,675 to 58 (the prompt once, then one per token). Without a cache the projection work grows with the square of the length, with one only linearly.

[[fig:transformers_kvmem]]

**What the cache costs: the memory formula.** Each token adds one key and one value vector per layer, per key-value head. So

`cache bytes = 2 * layers * kv_heads * head_dim * tokens * bytes_per_value * sequences`

where the 2 is for keys and values, `kv_heads` is the number of heads that store keys and values, `head_dim` is the size of each, `bytes_per_value` is 2 for 16-bit numbers, and `sequences` is the number of requests held at once. The PagedAttention paper (Kwon et al., 2023) works one example: for the 13-billion-parameter OPT model, one token needs `2 * 5120 * 40 * 2 = 819,200` bytes (about 800 KB: 5120 is the hidden size, 40 the layers, 2 bytes per FP16 value), so a 2,048-token request needs about 1.6 GB against GPU memory in the tens of GB. The listing reproduces this (1.56 GiB). For the illustrative dimensions in the listing (32 layers, 8 key-value heads, head size 128, 16-bit values, not any named model) a token costs 131,072 bytes, one sequence of 128,000 tokens needs 15.6 GiB, and 1,000,000 tokens would need 122 GiB, for one user. If all 32 attention heads kept their own keys and values the same 128,000 tokens would need 62.5 GiB. That is why models shrink `kv_heads`: multi-query attention (Shazeer, 2019) shares one key-value head across all heads, and grouped-query attention (Ainslie et al., 2023) uses an intermediate number of groups, both with little loss in quality according to the papers.

**Batching.** A server batches requests because the weights are read from memory at each step whatever the batch size, so more sequences per step means more output per weight read. But every sequence carries its own cache, so memory limits the batch. PagedAttention reports that in the systems it profiled only 20.4% to 38.2% of reserved cache memory held real token states; it stores the cache in fixed-size blocks like virtual-memory pages and reports 2 to 4 times higher throughput at the same latency in its tests. This is the heart of vLLM ([Serving open-weight models on-prem: vLLM, Ollama and TGI](#platforms)).

**Long context.** A longer context costs memory (the cache grows linearly with tokens and with every concurrent user), prefill compute (one score per pair of tokens, so faster than linear) and quality (uneven recall: [LLM fundamentals for agent builders](#foundations)). A big window is a capacity limit and a bill, not a promise of good use.

**Where this shows up in agents.** Agents resend a growing history and a long shared prefix, so cache reuse is central: [Prompt caching in practice](#claudeplatform) stores the processed prefix and charges less to read it. Thinking ([Thinking, effort and task budgets](#claudeplatform)) spends extra output tokens, each one another decode step and cache entry. Not needed: writing a serving engine.

> **Pitfall:** Expecting temperature 0 to give identical outputs from a hosted service: hosted models batch requests on shared hardware, and some current models no longer accept sampling parameters.

> **Tip:** Checked against the official documentation on 2026-12-29: the Hugging Face cache page and the papers arXiv 1904.09751, 2309.06180, 1911.02150 and 2305.13245. The code was run on Python 3.12.13 with `torch` 2.16.0 on CPU. The 32-layer, 8-head, 128-size dimensions are illustrative and are not taken from any named model; the OPT-13B numbers are the PagedAttention paper's.

::: deeper
**Speed is memory bandwidth.** Shazeer's paper explains that incremental decoding is slow because of the memory-bandwidth cost of repeatedly loading the large keys and values tensors.

> **Interview:** "Why does a long context cost so much, and what is a KV cache?" To predict each new token, attention needs the keys and values of every earlier token. Caching them avoids recomputing them, but the cache grows linearly with context length and with the number of concurrent requests: `2 * layers * kv_heads * head_dim * tokens * bytes`. At long contexts that memory, not compute, limits how many users a GPU can serve. Grouped-query attention, paged blocks and prompt caching cut the cost.
:::

::: check
?? Why can keys and values of earlier tokens be cached, but the query cannot?
Earlier tokens never attend to later ones (causal mask), so their keys and values stay the same as the sequence grows. Only the newest token's query is needed to produce the next output, and past queries are never reused.

?? A model has 40 layers, 40 key-value heads of size 128, and stores 16-bit values. How many bytes does the cache need per token?
`2 * 40 * 40 * 128 * 2 = 819,200` bytes, about 800 KB, the same per-token figure as the OPT-13B example.

?? Top-p sampling with `p = 0.9` keeps how many tokens when the model is nearly certain?
Very few, often one, because a single token already reaches 0.9. When the model is unsure it keeps many. A fixed `top-k` keeps the same count in both cases.
:::

::: resources
- Paper: [The Curious Case of Neural Text Degeneration](https://arxiv.org/abs/1904.09751) · nucleus (top-p) sampling and why greedy decoding degenerates
- Paper: [Efficient Memory Management for LLM Serving with PagedAttention](https://arxiv.org/abs/2309.06180) · the KV cache size example, paging and vLLM
- Paper: [Fast Transformer Decoding: One Write-Head is All You Need](https://arxiv.org/abs/1911.02150) · multi-query attention
- Paper: [GQA: Training Generalized Multi-Query Transformer Models](https://arxiv.org/abs/2305.13245) · grouped-query attention
- Docs: [Hugging Face: cache strategies](https://huggingface.co/docs/transformers/en/kv_cache) · the KV cache in the transformers library
- Docs: [Hugging Face: generation strategies](https://huggingface.co/docs/transformers/en/generation_strategies) · greedy, sampling, beam search in practice
- Paper: [Lost in the Middle](https://arxiv.org/abs/2307.03172) · how position in a long context affects recall
- Video: [vLLM: Easy, Fast, and Cheap LLM Serving for Everyone - Woosuk Kwon & Xiaoxuan Liu, UC Berkeley (PyTorch Foundation)](https://www.youtube.com/watch?v=9ih0EmcXRHE) · talk on vLLM
- Video: [Deep Dive into LLMs like ChatGPT (Andrej Karpathy)](https://www.youtube.com/watch?v=7xTGNNLPyMI) · Karpathy's long general-audience LLM video named on his site
:::

## Wrap-up

### Cheat sheet

| Task | How |
|---|---|
| Turn text into ids | Subword tokenizer (usually byte-level BPE): merge the most frequent adjacent pair, repeat, vocabulary = alphabet + merges |
| Count tokens for cost | Use the target model's tokenizer or the provider's counting endpoint; code, JSON, numbers and rare words cost more |
| Train a language model | Predict the next token; loss `-log P(true token)` averaged over positions (cross-entropy) |
| Read perplexity | `exp(mean loss)`: the number of equally likely choices the model is torn between; comparable only with the same tokenizer |
| Compute attention | `softmax(Q K^T / sqrt(d_k)) V`; causal mask for decoders; rows of weights sum to 1 |
| Keep order information | Add position vectors (sinusoidal, learned) or rotate queries and keys (rotary); attention alone ignores order |
| Describe a block | LayerNorm, attention, residual add, LayerNorm, feed-forward, residual add; stack N times, then final norm and output layer |
| Estimate training compute | `C = 6 * N * D` FLOPs (parameters times tokens); about 20 tokens per parameter is the Chinchilla rule of thumb |
| Use a scaling law | Fit `L = E + a * N^-b` on small runs, extrapolate loss, not task ability; keep exponents loose |
| Build an assistant | Pretrain, then supervised fine-tune on demonstrations, then preference tuning (RLHF or DPO) or AI feedback |
| Train a reward model | Pairwise loss `-log sigmoid(r_chosen - r_rejected)` on human comparisons |
| Write the DPO loss | `-log sigmoid(beta * (log-ratio chosen - log-ratio rejected))`, with log-ratio = `log(policy / reference)` |
| Choose a decoding rule | Greedy for determinism, temperature for variety, top-k or top-p to cut the unreliable tail |
| Size a KV cache | `2 * layers * kv_heads * head_dim * tokens * bytes * sequences`; grows with context and with users |
| Cut cache cost | Fewer key-value heads (MQA, GQA), paged blocks, a stable shared prefix (prompt caching) |
| Judge a long context | Count memory, prefill compute and recall quality; a bigger window is a limit, not a guarantee |

### Practice

::: try
**1. Tokenizer experiment.** Using `bpe.py`, train once with 20 merges and once with 200 on the same corpus. Print the token count of an English sentence, a SQL statement and a JSON string for each setting. Which text benefits most from extra merges, and why?
:::

?? Answer to 1
Text that resembles the corpus gains most: sentences and SQL keywords that occur in the training text become whole tokens, and counts fall steadily as merges are added. A JSON string with quotes, braces and unseen keys changes little until the corpus contains JSON. The cause is that a merge only exists if its pair was frequent in training, so the tokenizer is only as good as its training text.

::: try
**2. Break the scaling.** In `attn_np.py` remove the `/ np.sqrt(d_k)` and set `d_k = 64`. Print the attention weights. What happens and why does the paper divide?
:::

?? Answer to 2
Without scaling the scores have standard deviation about `sqrt(64) = 8`, so the softmax puts almost all weight on one key per row (nearly one-hot), where its gradient is almost zero. Dividing by `sqrt(d_k)` keeps the scores near unit size, as the printed standard deviations (about 1 after scaling) show.

::: try
**3. Size a cache.** A model has 48 layers, 8 key-value heads of size 128 and stores 16-bit values (illustrative). How much memory does the cache need for 10 users with 32,000 tokens each? What if it stored 32 key-value heads instead of 8?
:::

?? Answer to 3
Per token: `2 * 48 * 8 * 128 * 2 = 196,608` bytes. For 10 sequences of 32,000 tokens: `196,608 * 32,000 * 10 = 6.29e10` bytes, about 58.6 GiB. With 32 key-value heads the figure is four times larger, about 234 GiB, which is why sharing key-value heads matters.

::: try
**4. Build: overfitting on your own tiny model.** Save the topic code as `corpus.py` and `tinygpt.py`, and write `heldout.py` that trains the `TinyGPT` on the first 1,000 characters of `TEXT`, and prints training loss, held-out loss and held-out perplexity on the remaining characters every 50 steps for 300 steps. Then add a stopping rule that keeps the weights from the step with the lowest held-out loss, and sample from them.
:::

?? Answer to 4
The script samples random 64-character windows from each split and prints both losses. The real run gave this output:

```text
step   0 train loss 3.117 held-out loss 3.158 held-out perplexity 23.5
step  50 train loss 1.868 held-out loss 2.631 held-out perplexity 13.9
step 100 train loss 1.508 held-out loss 2.861 held-out perplexity 17.5
step 150 train loss 1.054 held-out loss 3.236 held-out perplexity 25.4
step 200 train loss 0.532 held-out loss 3.782 held-out perplexity 43.9
step 250 train loss 0.259 held-out loss 4.844 held-out perplexity 126.9
step 300 train loss 0.165 held-out loss 4.929 held-out perplexity 138.3
```

Training loss keeps falling while held-out loss is lowest near step 50 and then rises sharply: the model is memorising the 1,000 characters. The stopping rule copies `model.state_dict()` whenever the held-out loss improves and restores it at the end. The lesson matches the scaling papers: a model needs far more data than it has parameters to generalise, and held-out loss, not training loss, is the number to watch.

```python
# heldout.py
import math, torch, torch.nn.functional as F
from tinygpt import TinyGPT, TEXT, encode, chars
data = torch.tensor(encode(TEXT)); tr, va = data[:1000], data[1000:]
def batch(d, n=32, ctx=64):
    ix = torch.randint(len(d) - ctx - 1, (n,))
    return torch.stack([d[i:i+ctx] for i in ix]), torch.stack([d[i+1:i+ctx+1] for i in ix])
def loss_on(model, d):
    with torch.no_grad():
        x, y = batch(d, 64); return F.cross_entropy(model(x).view(-1, len(chars)), y.view(-1)).item()
torch.manual_seed(0); model = TinyGPT(len(chars)); opt = torch.optim.AdamW(model.parameters(), lr=3e-3)
for step in range(301):
    x, y = batch(tr)
    loss = F.cross_entropy(model(x).view(-1, len(chars)), y.view(-1)); opt.zero_grad(); loss.backward(); opt.step()
    if step % 50 == 0:
        t, v = loss_on(model, tr), loss_on(model, va)
        print(f"step {step:3d} train loss {t:.3f} held-out loss {v:.3f} held-out perplexity {math.exp(v):.1f}")
```

### What comes next

You can now describe how text becomes tokens, how attention and the transformer block turn them into a next-token distribution, how pretraining and scaling laws set the quality of a base model, how supervised tuning, RLHF, DPO and constitutional methods turn it into an assistant, and what happens at inference, including decoding rules and the cost of the KV cache. The next section, **Reinforcement learning basics**, teaches the ideas that the RLHF stage borrowed (policy, reward, value and policy-gradient methods such as PPO) from first principles, and prepares you for the reinforcement learning from outcomes that trains reasoning and agent models in [Fine-tuning, distillation and small models](#tuning).
