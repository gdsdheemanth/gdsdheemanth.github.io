"""Oversight metrics from an approval log (sample data, made up for the demo)."""
from statistics import median
from collections import Counter

# (action_type, outcome, seconds_to_decide)  outcome: approved, edited, rejected
log = ([("reply_howto", "approved", 2)] * 94 + [("reply_howto", "edited", 5)] * 4 + [("reply_howto", "rejected", 9)] * 2 +
       [("backfill", "approved", 40)] * 6 + [("backfill", "edited", 75)] * 3 + [("backfill", "rejected", 60)] * 3)
# (turn_id, who_stopped, reason)  who_stopped: agent or human
stops = [(1, "agent", "choice_between_approaches"), (2, "agent", "needs_credentials"), (3, "human", "missing_context"),
         (4, "agent", "approval_before_acting"), (5, "agent", "choice_between_approaches"), (6, "human", "too_slow")]

def review(action):
    rows = [r for r in log if r[0] == action]
    out = Counter(r[1] for r in rows); n = len(rows); t = median(r[2] for r in rows)
    rate = out["approved"] / n
    flag = "RUBBER STAMP? review the gate" if rate >= 0.9 and t <= 3 else "ok"
    return f"{action:12} n={n:3} approved={rate:4.0%} edited={out['edited']/n:4.0%} rejected={out['rejected']/n:4.0%} median_s={t:4.0f}  {flag}"

for a in ("reply_howto", "backfill"):
    print(review(a))
c = Counter(s[1] for s in stops)
print("stops by who:", dict(c), "| agent reasons:", dict(Counter(s[2] for s in stops if s[1] == "agent")))
