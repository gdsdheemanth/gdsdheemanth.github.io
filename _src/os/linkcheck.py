"""python3 linkcheck.py course/<sid>.md ... -> check every http(s) link; prints BAD, BLOCKED and OTHER lists.
YouTube watch/playlist/channel links are verified through YouTube's oEmbed endpoint (a plain GET returns 200 even for removed videos)."""
import re, sys, subprocess, json, urllib.parse
from concurrent.futures import ThreadPoolExecutor
urls = {}
for f in sys.argv[1:]:
    for u in re.findall(r"\]\((https?://[^)\s]+)\)", open(f).read()):
        urls.setdefault(u, f)
UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36"
def code_of(u, method):
    try:
        r = subprocess.run(["curl", "-s", "-L", "-o", "/dev/null", "-w", "%{http_code}", "--max-time", "20", "-A", UA] + method + [u], capture_output=True, text=True, timeout=30)
        return int(r.stdout.strip() or 0)
    except Exception:
        return 0
def check(u):
    host = urllib.parse.urlparse(u).netloc.lower()
    if host.endswith("youtube.com") or host == "youtu.be":
        path = urllib.parse.urlparse(u).path
        if path.startswith("/watch") or path.startswith("/playlist") or host == "youtu.be":
            c = code_of("https://www.youtube.com/oembed?format=json&url=" + urllib.parse.quote(u, safe=""), [])
            return u, (200 if c == 200 else (404 if c in (400, 401, 403, 404) else c))
        return u, code_of(u, [])      # channel or handle pages: plain reachability only
    for method in (["-I"], []):
        c = code_of(u, method)
        if 200 <= c < 400: return u, c
    return u, c
with ThreadPoolExecutor(16) as ex:
    res = list(ex.map(check, urls))
bad = [(u, c) for u, c in res if c in (0, 404, 410) or (c >= 500)]
blocked = [(u, c) for u, c in res if c in (401, 403, 405, 406, 429, 999)]
other = [(u, c) for u, c in res if not (200 <= c < 400) and (u, c) not in bad and (u, c) not in blocked]
print(json.dumps({"checked": len(res), "ok": sum(1 for _, c in res if 200 <= c < 400), "bad": bad, "blocked": blocked, "other": other}, indent=1))
