This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Why data engineers get product questions

::: plain
At product companies, data engineers own the datasets that define metrics like daily active users, retention and revenue. A metric that is defined vaguely or logged wrongly misleads the whole company, so interviewers (especially in Meta-style loops) check whether you can turn a product question into precise metrics, the logging that supports them, and the tables that compute them.
:::



### A framework for "how would you measure success of feature X?"

1. **Understand the goal**: what user problem does the feature solve, and for whom?
2. **North star metric**: the one number that best reflects user value for this feature (for example, messages sent per active user for a messaging feature).
3. **Input metrics**: the drivers you can influence (adoption rate, sessions using the feature, completion rate).
4. **Guardrails**: metrics that must not get worse (app latency, crash rate, reports or blocks, revenue elsewhere).
5. **Define each metric precisely**: event, filters, time window, time zone, deduplication, denominator.
6. **Data needed**: which events and fields must be logged, and the table grain that computes the metric.

### Precise definitions

Vague: "DAU is users who use the app each day." Precise:

> **Example:** DAU(d) = count of distinct `user_id` with at least one qualifying event (app_open, message_send, feed_view; excluding bot-flagged and test accounts) whose event time falls on day d in UTC, computed from `silver.events` deduplicated by `event_id`.

The same precision applies to **retention** (day-N retention: share of users first seen on day d who are active on day d+N), **conversion** (step counts with ordering and a time limit), and **engagement** (events per active user, with a cap to reduce bot effects).

### Diagnosing a metric drop

"DAU dropped 8% yesterday. Investigate." A structured approach:

1. **Is the data right?** Check pipeline health first: late or missing partitions, failed jobs, a logging change in a new app version, a schema change upstream, a time-zone or dedup bug. Many "drops" are data problems.
2. **Is it real and how big?** Compare with the same weekday in previous weeks, holidays, seasonality.
3. **Where is it?** Segment by platform, app version, country, acquisition channel, new vs returning users. A drop isolated to one app version on Android points to a release; one country points to an outage or holiday.
4. **What changed?** Releases, experiments launched, marketing changes, outages, competitor events.
5. **Conclude and act**: root cause, fix, and a monitor so it is caught faster next time.

### Experiments, from the data side

A/B testing is owned by data scientists, but the data engineer makes it trustworthy:

- **Assignment logging**: which unit (user) got which variant, when; assignment must be stable.
- **Exposure logging**: whether the user actually saw the change; analyses often count only exposed users.
- **Sample ratio mismatch (SRM)**: if a 50/50 experiment has 52/48 users, assignment or logging is broken and results cannot be trusted.
- **Metric pipelines** that compute the same definitions for both variants, at the user grain.

### Freshness versus cost and correctness

Real-time metrics are expensive and provisional (late data, approximations). Daily batch metrics are cheaper and final. Many companies show near-real-time trends for monitoring and official numbers from daily pipelines, and you should be able to argue for that split.

### Check yourself

::: check
?? What are a north star metric, input metrics and guardrails?
The main measure of user value; the drivers that move it; and the metrics that must not degrade as a side effect.

?? What makes a metric definition precise?
The exact qualifying events, filters, unit, time window and time zone, deduplication, and denominator.

?? What is the first thing to check when a metric drops sharply?
Data pipeline and logging health: missing partitions, failed jobs, logging or schema changes, time-zone or dedup bugs.

?? What does a sample ratio mismatch indicate?
The observed split differs from the designed split, so assignment or logging is broken and results are unreliable.

?? How would you segment a DAU drop?
By platform, app version, country, acquisition channel and new versus returning users.
:::

## Topics

The essentials of this area, one topic at a time.

### Defining success metrics for a feature: north star, input metrics, guardrails

Pick one metric that captures user value, the inputs that drive it, and guardrails that must not regress (for example latency or reports).

### Metric definitions precise enough to compute: DAU, retention, conversion, engagement

Define the event, the time window, the time zone and how to deduplicate, for example DAU as distinct users with a qualifying event per UTC day.

### Diagnosing a metric drop: segment by time, platform, geography, version; check the pipeline first

First rule out data issues (late or missing partitions, logging bugs), then segment to localize the change.

### A/B testing basics a data engineer needs: assignment logging, exposure, sample ratio mismatch

Log assignment and exposure separately; a sample ratio mismatch means the experiment data is broken.

### Designing the logging and tables that make a metric computable

Specify the events, fields and table grain needed before launch.

### Trading off metric freshness against cost and correctness

Real-time metrics are costly and provisional; daily batch metrics are cheaper and final.
