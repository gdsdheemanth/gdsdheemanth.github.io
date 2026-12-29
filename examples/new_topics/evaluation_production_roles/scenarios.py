"""Scripted conversations for the support agent (get_order_status, refund_order).  Shared by every framework."""
import json
from fake_claude import text, tool_use, msg, last_user_text, tool_results, all_text

ORDER_JSON = {"status": "delivered", "amount": 42.5}

def _answer_after_refund(req):
    return text("Order A-1042 was delivered and has been refunded.")

# The same three-turn conversation for every framework: look up, refund, answer.
support_refund = [
    tool_use("get_order_status", {"order_id": "A-1042"}, id="toolu_status1"),
    tool_use("refund_order", {"order_id": "A-1042", "reason": "arrived damaged"}, id="toolu_refund1"),
    text("Order A-1042 was delivered and has been refunded."),
]

# Same, but the refund is not approved: the last turn reads the denial it was given.
approval_denied = [
    tool_use("get_order_status", {"order_id": "A-1042"}, id="toolu_status1"),
    tool_use("refund_order", {"order_id": "A-1042", "reason": "arrived damaged"}, id="toolu_refund1"),
    text("The refund for order A-1042 was not approved, so no money was moved."),
]

# Structured result: one text reply holding JSON that matches the schema.
DECISION = {"order_id": "A-1042", "decision": "refund", "reason": "arrived damaged"}
structured_text = [text(json.dumps(DECISION))]
# First reply is not valid for the schema, the second is: tests retries.
structured_retry = [
    text(json.dumps({"order_id": "A-1042", "decision": "maybe", "reason": "arrived damaged"})),
    text(json.dumps(DECISION)),
]

def _forced_tool(input_):
    """Answer with a tool_use for the (only) forced tool in the request, whatever the framework named it."""
    def f(req):
        tc = req.get("tool_choice") or {}
        name = tc.get("name") or next((t["name"] for t in req.get("tools", [])), "final_result")
        return tool_use(name, input_)
    return f
structured_tool = [_forced_tool(DECISION)]
structured_tool_retry = [_forced_tool({**DECISION, "decision": "maybe"}), _forced_tool(DECISION)]

# Memory: the reply depends on whether the history that was sent contains the order id.
def _memory_turn(req):
    t = last_user_text(req)
    if "status" in t.lower():
        if "A-1042" in all_text(req):
            return text("Your order A-1042 was delivered.")
        return text("Which order do you mean?")
    return text("Thanks, I have noted order A-1042.")
memory = [_memory_turn] * 6

def _auto(input_):
    """Answer in whichever way the framework asked: a forced tool, or JSON text for a JSON-schema request."""
    def f(req):
        tc = req.get("tool_choice") or {}
        if tc.get("type") == "tool":
            return tool_use(tc["name"], input_)
        names = [t["name"] for t in req.get("tools", [])]
        for n in names:
            if n in ("StructuredOutput", "final_result", "Decision", "json_tool_call", "structured_output", "return_decision"):
                return tool_use(n, input_)
        if "output_config" in req or "response_format" in req or "output_format" in req:
            return text(json.dumps(input_))
        return text(json.dumps(input_))
    return f
structured_auto = [_auto(DECISION)]
structured_auto_retry = [_auto({**DECISION, "decision": "maybe"}), _auto(DECISION)]

# For the step-cap demo of frameworks that ask the model for a final answer when the cap is hit.
cap_text = [
    tool_use("get_order_status", {"order_id": "A-1042"}, id="toolu_status1"),
    text("Stopped at the step limit. The order was checked but not refunded."),
]


# ---- group 2 ----
retrieval = [
    tool_use("search_policies", {"query": "PSP file late orders_daily"}, id="toolu_search1"),
    text("The load waits up to two hours for a late PSP file, then the sensor fails [runbook/orders_daily.md#1]."),
]
retrieval_scoped = [
    tool_use("search_policies", {"query": "how long are raw tables kept retention"}, id="toolu_search1"),
    text("The sources do not say."),
]
retrieval_native = [
    tool_use("search_policies", {"query": "PSP file late orders_daily"}, id="toolu_search1"),
    msg([{"type": "text", "text": "The load waits up to two hours for a late PSP file, then the sensor fails.",
          "citations": [{"type": "search_result_location", "cited_text": "orders_daily: ## Late files If the PSP file arrives after 06:00 UTC the load waits up to two hours.",
                         "source": "runbook/orders_daily.md#1", "title": "runbook/orders_daily.md",
                         "search_result_index": 0, "start_block_index": 0, "end_block_index": 1}]}]),
]
mcp_warehouse = [
    tool_use("list_tables", {}, id="toolu_m1"),
    tool_use("run_query", {"sql": "SELECT c.name, SUM(o.amount) AS total FROM orders o JOIN customers c ON c.id = o.customer_id GROUP BY c.name ORDER BY total DESC LIMIT 1"}, id="toolu_m2"),
    text("Acme has the highest order total, 219.9."),
]
# Guardrails: a reply that leaks a card number, then a clean one (for frameworks that retry a rejected reply).
pii_reply = [text("Your refund went to card 4111 1111 1111 1111 for order A-1042."),
             text("Your refund for order A-1042 was sent to the card on file.")]
SCENARIOS = {k: v for k, v in globals().items() if isinstance(v, list) and not k.startswith("_") and k != "SCENARIOS"}

# Handoff teams: answer by what the request offers. A specialist that holds refund_order calls it; any result of it ends the run;
# an agent that only holds a transfer/delegate tool uses it once; otherwise a closing sentence.
def _team(req):
    names = [t.get("name", "") for t in req.get("tools", []) if t.get("name") != "DeferredToolPlaceholder"]
    blob = json.dumps(req["messages"])
    refund = [n for n in names if n.endswith("refund_order")]
    if "refund R-1 issued" in blob or "Refund R-1" in blob:
        return text("Refund R-1 was issued for order A-1042.")
    hand = [t for t in req.get("tools", []) if t.get("name") not in refund and t.get("name") != "DeferredToolPlaceholder"]
    is_specialist = "You are the refund specialist" in json.dumps(req.get("system", ""))
    if refund and (is_specialist or not ("Agent" in names and not tool_results(req))):
        return tool_use("refund_order", {"order_id": "A-1042", "reason": "arrived damaged"}, id="toolu_refund1")
    if hand and not tool_results(req):
        t = hand[0]; props = t.get("input_schema", {}).get("properties", {}); args = {}
        for k, v in props.items():
            if k not in t.get("input_schema", {}).get("required", []): continue
            args[k] = ({"coworker": "Refund specialist", "subagent_type": "refund-specialist"}.get(k, "refund_specialist") if k in ("agent_name", "coworker", "subagent_type") else
                       "Order A-1042 arrived damaged. Refund it." if v.get("type") == "string" else None)
        if t["name"] == "Agent":   # Claude Agent SDK: name the subagent and run it in the foreground
            args["subagent_type"] = "refund-specialist"; args["run_in_background"] = False
        return tool_use(t["name"], {k: v for k, v in args.items() if v is not None}, id="toolu_hand1")
    return text("The refund specialist has issued refund R-1 for order A-1042.")
team = [_team] * 8
SCENARIOS = {k: v for k, v in globals().items() if isinstance(v, list) and not k.startswith("_") and k != "SCENARIOS"}

# ---- new-topics scenarios (eval, production, roles additions) ----
import json as _json

# 1. user simulator: the simulated user answers the agent, then says the stop word
def _user_sim(req):
    said = last_user_text(req)
    if "order id" in said.lower():
        return text("It is order A-1042. The box was crushed and the lamp is broken.")
    return text("Thanks, that is all. ###STOP###")
sim_user = [_user_sim] * 4

def _agent_ok(req):
    res = tool_results(req)
    if not res:
        if "A-1042" in last_user_text(req):
            return tool_use("get_order_status", {"order_id": "A-1042"})
        return text("Sorry about that. Which order id is it?")
    if len(res) == 1:
        return tool_use("refund_order", {"order_id": "A-1042", "reason": "arrived damaged"})
    return text("Order A-1042 is refunded.")
sim_agent_ok = [_agent_ok] * 8

def _agent_bad(req):
    res = tool_results(req)
    if not res:
        if "A-1042" in last_user_text(req):
            return tool_use("refund_order", {"order_id": "A-1024", "reason": "arrived damaged"})  # typo: wrong order
        return text("Sorry about that. Which order id is it?")
    return text("Order A-1042 is refunded.")                      # claims success
sim_agent_bad = [_agent_bad] * 8

# 2. release gate: the answer depends on the system prompt the request carries
def _release_answer(req):
    sysm = req.get("system") or ""
    sysm = sysm if isinstance(sysm, str) else " ".join(b.get("text", "") for b in sysm)
    q = last_user_text(req)
    if "RETURN JSON" in sysm and "terse" not in sysm:
        return text(_json.dumps({"category": "refund" if "refund" in q else "shipping"}))
    if "terse" in sysm:
        return text("refund" if "refund" in q else "shipping")      # v3 drops the JSON format
    return text(_json.dumps({"category": "other"}))
release_eval = [_release_answer] * 80

# 3. ambient agent
def _ambient(req):
    res = tool_results(req); q = last_user_text(req)
    if "late file" in q and not res:
        return tool_use("get_run_status", {"dag": "orders_daily"})
    if res:
        return text("orders_daily is waiting on the upstream file. Suggested action: re-run after the file lands.")
    return text("Nightly digest: 2 events handled, 1 needs review.")
ambient = [_ambient] * 12

# 4. harness: the model reads the progress file in the system prompt and migrates the next table
def _harness(req):
    sysm = req.get("system") or ""
    sysm = sysm if isinstance(sysm, str) else " ".join(b.get("text", "") for b in sysm)
    q = last_user_text(req)
    if q.startswith("SUMMARISE"):
        return text("Summary: tables migrated so far; no errors; next table follows the TODO list.")
    todo = [l.split(":", 1)[1].strip() for l in sysm.splitlines() if l.startswith("TODO:")]
    if todo:
        return tool_use("migrate_table", {"table": todo[0]})
    return text("All tables are migrated.")
harness = [_harness] * 60

SCENARIOS = {k: v for k, v in globals().items() if isinstance(v, list) and not k.startswith("_") and k != "SCENARIOS"}
