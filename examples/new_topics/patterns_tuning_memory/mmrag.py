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
