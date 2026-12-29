import json
from fastapi.testclient import TestClient
from ui_server import app

c = TestClient(app)
def run(payload):
    with c.stream("POST", "/agent", json=payload) as r:
        for line in r.iter_lines():
            if line.startswith("data: "):
                e = json.loads(line[6:])
                print(e["type"], {k: v for k, v in e.items() if k != "type"})

print("--- run 1: the user asks")
run({"threadId": "t1", "message": "Order A-1042 arrived damaged. Check it and refund it."})
print("--- run 2: the person approves")
run({"threadId": "t1", "resume": [{"interruptId": "toolu_refund1", "approved": True}]})
