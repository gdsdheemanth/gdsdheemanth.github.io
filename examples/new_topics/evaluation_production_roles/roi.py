# ILLUSTRATIVE numbers only: replace every input with your own measurements.
tickets_per_month = 4000          # volume the agent could touch
base_minutes      = 12.0          # human handling time per ticket today (measured in your baseline)
review_minutes    = 4.0           # human time to check an agent draft
accept_rate       = 0.70          # share of drafts accepted as is; the rest are redone by hand (review time is wasted)
adoption          = 0.60          # share of eligible tickets that users actually send through the agent
hourly_cost       = 40.0          # loaded cost of one hour of staff time, USD
run_cost          = 0.18          # model + tool cost of one agent run, USD (from traces, incl. retries)
fixed_monthly     = 1500.0        # monitoring, eval upkeep, on-call share, USD
build_cost        = 30000.0       # one-off build and pilot, USD

def monthly(accept, adopt, run_cost=run_cost):
    n = tickets_per_month * adopt
    minutes_with = accept * review_minutes + (1 - accept) * (review_minutes + base_minutes)
    saved_minutes = n * (base_minutes - minutes_with)
    value = saved_minutes / 60 * hourly_cost
    cost = n * run_cost + fixed_monthly
    return value, cost, value - cost

value, cost, net = monthly(accept_rate, adoption)
print(f"value per month  {value:9,.0f}")
print(f"run + fixed cost {cost:9,.0f}")
print(f"net per month    {net:9,.0f}")
print(f"payback (months) {build_cost / net:9.1f}" if net > 0 else "payback: never at these inputs")
print()
print("net per month by acceptance rate (rows) and adoption (columns):")
print("accept   " + "".join(f"{a:>9.0%}" for a in (0.3, 0.6, 0.9)))
for acc in (0.5, 0.7, 0.9):
    print(f"{acc:>6.0%}   " + "".join(f"{monthly(acc, a)[2]:>9,.0f}" for a in (0.3, 0.6, 0.9)))
print()
v, c, n = monthly(accept_rate, adoption, run_cost=run_cost * 15)
print(f"if one run used 15x the tokens (run cost {run_cost*15:.2f}): net per month {n:,.0f}")
