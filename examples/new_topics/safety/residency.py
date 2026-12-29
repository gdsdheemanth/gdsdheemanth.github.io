"""Pick the inference geography from a data class, log a record with no raw personal data, and show what the SDK sends."""
import hashlib, json, os, re
import anthropic

POLICY = {"public": "global", "internal": "global", "personal": "us"}   # data class -> inference_geo
EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+")

def redact(text): return EMAIL.sub("<email>", text)

def ask(data_class, prompt, client):
    geo = POLICY[data_class]                              # an unknown class raises KeyError: fail closed
    safe = redact(prompt)
    r = client.messages.create(model="claude-sonnet-5-6", max_tokens=64, inference_geo=geo,
                               messages=[{"role": "user", "content": safe}])
    record = {"data_class": data_class, "inference_geo": geo, "prompt_sha256": hashlib.sha256(prompt.encode()).hexdigest()[:12],
              "chars_sent": len(safe), "stop_reason": r.stop_reason}
    print(json.dumps(record))
    return r

client = anthropic.Anthropic()
ask("personal", "Summarise the complaint from ana@shop.example about order A-1042.", client)
try: ask("secret", "x", client)
except KeyError as e: print("refused unknown data class:", e)
import urllib.request
log = json.load(urllib.request.urlopen("http://127.0.0.1:28911/_log"))
b = log[-1]["body"]; print("request body sent:", {k: b[k] for k in ("model", "inference_geo")}, "|", b["messages"][0]["content"])
