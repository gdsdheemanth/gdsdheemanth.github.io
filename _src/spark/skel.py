"""python3 skel.py <sid> -> what the section covered before the rewrite: title, part, neighbours, old figures, section references, original topic checklist."""
import json, sys, os, re
V = os.path.dirname(os.path.abspath(__file__))
sk = json.load(open(os.path.join(V, "skeleton.json")))
i = [s["id"] for s in sk].index(sys.argv[1]); s = sk[i]
print(f"# {s['id']}: {s['t']}\n{s['d']}\nPart: {s['part'][0]} (kind {s['part'][1]})\nPrevious: {sk[i-1]['id']} {sk[i-1]['t'] if i else ''}\nNext: {sk[i+1]['id']} {sk[i+1]['t'] if i+1 < len(sk) else '(last)'}")
print("Section-level figures:", s.get("f"))
for r in s.get("r", []): print("Section reference:", r)
print("\nOriginal checklist (cover all of it):")
for g in s["g"][1:]:
    print(f"\n## {g[0]}  figs={g[3] if len(g)>3 else []}")
    for it in g[1]: print("-", it[0])
    for r in (g[2] if len(g) > 2 else []): print("  ref:", r)
print("\nORIGINAL LINKS (every URL must appear in the rewrite):")
for r in s.get("links", []): print("-", r)
