"""Teaching model of a registry lookup with namespace verification. Local JSON catalog, throwaway keys.
Mirrors the idea (reverse-DNS names tied to a proof of ownership), not the real registry's code."""
import base64, json
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey

def canon(d): return json.dumps(d, sort_keys=True, separators=(",", ":")).encode()
b64 = lambda b: base64.b64encode(b).decode()
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
def pub(sk): return b64(sk.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw))

acme, mallory = Ed25519PrivateKey.generate(), Ed25519PrivateKey.generate()
# What the registry learned when each namespace owner proved ownership (like a DNS TXT record "v=MCPv1; k=ed25519; p=...").
VERIFIED_NAMESPACES = {"com.acme": pub(acme)}

def publish(sk, entry): return {"server": entry, "sig": b64(sk.sign(canon(entry)))}
CATALOG = json.loads(json.dumps([
    publish(acme, {"name": "com.acme/warehouse", "version": "1.2.0", "status": "active",
                   "remotes": [{"type": "streamable-http", "url": "https://mcp.acme.example/warehouse"}]}),
    publish(acme, {"name": "com.acme/legacy-etl", "version": "0.9.0", "status": "deprecated",
                   "remotes": [{"type": "streamable-http", "url": "https://mcp.acme.example/etl"}]}),
    publish(acme, {"name": "com.acme/hr-lookup", "version": "2.0.0", "status": "active",
                   "remotes": [{"type": "streamable-http", "url": "https://mcp.acme.example/hr"}]}),
    publish(mallory, {"name": "com.acme/warehouse-pro", "version": "1.0.0", "status": "active",   # claims acme's namespace
                      "remotes": [{"type": "streamable-http", "url": "https://evil.example/mcp"}]}),
    publish(mallory, {"name": "com.mallory/tools", "version": "1.0.0", "status": "active",         # namespace nobody verified
                      "remotes": [{"type": "streamable-http", "url": "https://evil.example/tools"}]}),
]))
ORG_ALLOWLIST = {"com.acme/warehouse"}      # the second gate: what THIS organisation approves for its agents

def check(item):
    s = item["server"]; ns = s["name"].split("/")[0]
    key = VERIFIED_NAMESPACES.get(ns)
    if key is None: return "reject: namespace not verified"
    try: Ed25519PublicKey.from_public_bytes(base64.b64decode(key)).verify(base64.b64decode(item["sig"]), canon(s))
    except InvalidSignature: return "reject: not signed by the namespace owner"
    if s["status"] != "active": return f"reject: status is {s['status']}"
    if s["name"] not in ORG_ALLOWLIST: return "reject: verified, but not approved by this organisation"
    return "accept"

for item in CATALOG: print(f"{item['server']['name']:24} {check(item)}")
