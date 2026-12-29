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
