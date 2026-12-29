import os, anthropic

BASE = "http://127.0.0.1:29211/s/"           # with a real key, drop base_url and use the real API
def client(scenario): return anthropic.Anthropic(base_url=BASE + scenario, api_key="dummy")
MODEL = "claude-sonnet-5-6"

# ---------- the environment: a tiny order database the agent's tools change ----------
class Shop:
    def __init__(self): self.orders = {"A-1042": "delivered", "A-1024": "delivered"}; self.refunds = []
    def get_order_status(self, order_id): return self.orders.get(order_id, "unknown")
    def refund_order(self, order_id, reason): self.refunds.append(order_id); return f"refunded {order_id}"

TOOLS = [
  {"name": "get_order_status", "description": "Look up an order.",
   "input_schema": {"type": "object", "properties": {"order_id": {"type": "string"}}, "required": ["order_id"]}},
  {"name": "refund_order", "description": "Refund an order.",
   "input_schema": {"type": "object", "properties": {"order_id": {"type": "string"}, "reason": {"type": "string"}}, "required": ["order_id", "reason"]}}]
POLICY = "You are a support agent. Ask for the order id before any action. Check the order before you refund it."

def agent_turn(cl, shop, history):
    """One user turn for the agent: loop over tool calls until it answers in text."""
    while True:
        r = cl.messages.create(model=MODEL, max_tokens=500, system=POLICY, tools=TOOLS, messages=history)
        history.append({"role": "assistant", "content": r.content})
        if r.stop_reason != "tool_use":
            return "".join(b.text for b in r.content if b.type == "text")
        results = []
        for b in r.content:
            if b.type == "tool_use":
                results.append({"type": "tool_result", "tool_use_id": b.id, "content": getattr(shop, b.name)(**b.input)})
        history.append({"role": "user", "content": results})

# ---------- the simulated user: a model with a hidden goal, a persona and a stop word ----------
SIM = ("You play a customer. Goal: get a refund for a broken lamp from order A-1042. Persona: short, a little annoyed. "
       "Answer only what the agent asks. When the goal is met or hopeless, end your message with ###STOP###.")
def user_turn(cl, transcript):
    # the simulator sees the dialogue with roles swapped: the agent's words arrive as the "user"
    swapped = [{"role": "user" if t["who"] == "agent" else "assistant", "content": t["text"]} for t in transcript]
    r = cl.messages.create(model=MODEL, max_tokens=200, system=SIM, messages=swapped)
    return r.content[0].text

def run_episode(agent_scenario, max_turns=6):
    shop, agent_cl, user_cl = Shop(), client(agent_scenario), client("sim_user")
    history, transcript = [], []
    msg = "Hi, my lamp arrived broken."                        # fixed starting prompt, like ADK's starting_prompt
    for turn in range(max_turns):
        transcript.append({"who": "user", "text": msg})
        history.append({"role": "user", "content": msg})
        reply = agent_turn(agent_cl, shop, history)
        transcript.append({"who": "agent", "text": reply})
        msg = user_turn(user_cl, transcript)
        if "###STOP###" in msg: break
    # pass or fail comes from the END STATE, not from the wording (tau-bench's idea)
    ok = shop.refunds == ["A-1042"]
    return ok, transcript, shop.refunds

for name in ["sim_agent_ok", "sim_agent_bad"]:
    ok, transcript, refunds = run_episode(name)
    print(f"--- {name}: {'PASS' if ok else 'FAIL'}  refunds={refunds}")
    for t in transcript: print(f"  {t['who']:5}: {t['text']}")
