This section is for data engineers heading into loops at product companies, where one round, or one half of a round, is not about Spark or Kafka at all. The interviewer says "how would you measure the success of this feature?" or "daily active users dropped 10% yesterday, what do you do?" and expects an answer that mixes product thinking with data plumbing. It assumes you can already model data, as covered in [Data modeling for data engineering interviews](#modeling), and build pipelines, as covered in [Reference pipelines on Kafka, Spark and a lakehouse](#pipelines). It also leans on the delivery guarantees in [Checkpointing, fault tolerance and exactly-once](#ft). It does not re-teach those. It teaches how to turn a product question into a small set of precise metrics, the events and tables that make them computable, the experiment plumbing that makes A/B tests trustworthy, and a repeatable method for the "metric dropped" question. The Data Engineering course covers the general version of system questions in [system design](index.html#design).

**What you will be able to do afterwards**

- Explain why data engineers are asked product questions, and what the interviewer scores in the answer.
- Propose a north star metric, input metrics, guardrails and a counter-metric for a feature, and say what each one protects against.
- Write a metric definition (DAU, retention, conversion, engagement) precise enough to compute, and name the edge cases that break a loose one: time zones, duplicates, bots, late events, users who merge accounts.
- Say what an experiment platform must log (assignment, exposure), why they are separate, and how to detect a sample ratio mismatch.
- Argue for a split between a fast provisional number and a slow official number, with cost and correctness stated.
- Answer "the metric dropped 10%" with a fixed order of checks, and work one example from first number to root cause.

**The mental model.** A metric is a promise that two people computing the same number from the same data will get the same answer. Everything in this section is a way to keep that promise. A definition fixes what is counted. Logging fixes what is available to count. An experiment platform fixes who is compared with whom. A freshness policy fixes how long the number may change after it is first shown. A diagnosis method fixes the order in which you doubt the number. A senior data engineer is asked these questions because broken promises here cost the company decisions, not just compute.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## From question to metric

The first two topics are about turning a loose product sentence into numbers someone can compute. The first chooses which numbers matter. The second makes each one exact. Practise saying them aloud, because in the interview the structure of your answer is scored as much as the content.

A common failure is to jump to dashboards and tools. The interviewer rarely wants to hear a tool name here. They want to hear the user problem, the single number that proves it is solved, what could go wrong, and what you would have to log.

### Why product questions are asked, and how to define success metrics

::: plain
Imagine a bakery adds a new loaf. "Is it a success?" has no answer until you say what success means. Total loaves sold? Customers who come back? Profit after wasted bread? Each choice sends the baker in a different direction. A metric is the baker agreeing, in advance and in writing, which question the till will answer. A data engineer builds the till, so a vague agreement becomes the data engineer's bug.
:::

**Why a data engineer is asked.** At a product company, analysts and data scientists consume metrics but data engineers own the datasets the metrics come from. If the events are not logged, no analyst can recover them. If the grain of a table is wrong, every number built on it is wrong. Interviewers therefore use product questions to test four things:

| What is tested | What a strong answer shows |
|---|---|
| Product judgement | Names the user problem and the one number that reflects value, not a dozen numbers |
| Precision | Each metric has an event, filter, unit, window, time zone and denominator |
| Data awareness | Says what must be logged and what table grain computes the metric |
| Skepticism | Names how the metric could be gamed, mis-measured or move for the wrong reason |

Meta-style loops make this a named round (often called product sense or analytical execution), but the same questions appear in any company where metrics drive decisions.

**The metric roles.** A good answer separates metrics by the job they do:

| Role | Job | Example for a new "share to story" button |
|---|---|---|
| North star | The one number that best reflects user value from this feature | Stories created per weekly active user |
| Input (driver) metrics | Levers that move the north star and that teams can act on | Share of users who see the button, taps per viewer, completion rate of the share flow |
| Guardrail | Must not get worse; a regression blocks the launch | p95 app latency, crash-free sessions, revenue from other surfaces |
| Counter-metric | Catches the north star being improved the wrong way | Reports and blocks per story, unsubscribe rate, spam rate |
| Diagnostic | Not decisions, only explanations | Funnel step counts, errors by device |

[[fig:product_tree]]

**How to choose the north star.** Work in four short steps.

1. State the user problem and the user: "People want to share a moment without posting to everyone."
2. Pick the action that proves the problem is solved, not the action that is easiest to count. Taps on the button are easy to count and prove little. Stories that a friend then views prove the share worked.
3. Express it per user, per time unit, over a defined population, so the number does not rise just because the app grew: stories per weekly active user, not total stories.
4. Check that you could not raise it while hurting the product. If you could, add a counter-metric for exactly that route.

**Input metrics make the north star actionable.** A north star moves slowly and has many causes. Teams steer by its inputs. A useful decomposition is a product of rates, for example stories per weekly active user = (share who see the feature) × (share of viewers who try it) × (shares per trier). Each factor is owned by a different team (distribution, onboarding, quality). When the north star moves, the product of rates tells you which factor moved, which is the first step of any diagnosis later in this section.

**Guardrails and counter-metrics are different.** A guardrail is a metric you accept might drift and set a limit on, such as latency. A counter-metric is the opposite side of the same behaviour: if the north star rewards sending, the counter-metric measures harm from sending. Stating both shows you understand incentives.

> **Tip:** Say the structure out loud in this order: goal, north star, inputs, guardrails and counter-metric, definitions, data needed. It is the spine of the answer and gives the interviewer places to interrupt and steer.

> **Pitfall:** Naming five north stars. A north star is one number. If you cannot choose, you have not understood the goal. Offer one, say what you would trade it against, and move on.

**Worked example.** Prompt: "A video app launches auto-play previews on the home feed. How do you measure success?" A compact answer:

- Goal: help people find a video they want to watch faster, without wasting data or annoying them.
- North star: videos watched for at least 30 seconds per daily active user. It needs real viewing, not hovering.
- Inputs: share of feed impressions with a preview, preview-to-open rate, open-to-30-second rate.
- Guardrails: p95 feed load time, bytes downloaded per session, crash-free sessions, day-7 retention.
- Counter-metric: share of sessions that end within 5 seconds of feed load (previews could overwhelm and drive people away), plus mutes and "not interested" taps.
- Data needed: a preview-impression event with video id, position and whether the preview actually played, plus the existing watch events.

The last line is what makes the answer a data engineer's answer. It names a new event whose absence would make the north star's input uncomputable.

::: deeper
**Metric hierarchy and metric trees.** Large companies model metrics as a tree: a top company metric, product-area metrics, and feature metrics, each defined as a function of children. The point for a data engineer is that a feature metric must be reconcilable to its parent. If "stories created" in the feature table differs from the same count in the company table, someone will notice at the worst time. Build both from one event source and one definition, which is why a shared metrics layer (a single place where each metric's SQL lives) is common.

**Lagging and leading metrics.** A north star such as 90-day retention is lagging: you wait three months to learn it. Experiments usually need a leading metric that predicts it, found by showing that early behaviour (for example, three sessions in week one) correlates with later retention. The Lean Analytics book calls the single number that matters most at the current stage the "one metric that matters" and stresses that it changes as a product matures, from engagement early to revenue later.

**Goodhart's law.** When a measure becomes a target, it stops being a good measure. Every north star can be gamed by incentives, by product design (notifications that inflate sessions) or by bots. A mature answer names one way the chosen metric could be gamed and the counter-metric or quality filter that limits it. Mentioning that you would audit the top contributors to the metric for abnormal accounts is a strong signal.

**Ratio metrics and Simpson's paradox.** Per-user ratios (stories per active user) hide mix shifts. If a campaign brings many low-engagement new users, the average falls while every segment improves. This is Simpson's paradox. When a ratio moves, report the numerator and denominator separately and look at the mix of segments before deciding the product got worse. This is the core move in the diagnosis topic later.

> **Interview:** "How would you measure the success of group video calls?" A model answer: "The goal is people having conversations they could not have one to one, so I would pick weekly group-call minutes per weekly active user as the north star, restricted to calls with at least three participants who each stayed over a minute. Inputs are call start rate, join success rate and the average number of participants. Guardrails are call setup time, drop rate and one-to-one call volume, because I do not want to cannibalise it. A counter-metric is reports and mutes per call. To compute these I need call start, join, leave and quality events with call id, participant id and timestamps from the client and the server, and a call grain table with one row per call and a participant grain table with one row per join. I would reconcile client and server counts first, since calls that fail to connect only appear on one side."
:::

::: check
?? What is the difference between a guardrail and a counter-metric?
A guardrail is a metric that must not degrade (latency, crashes) and blocks a launch if it does. A counter-metric measures harm created by the same behaviour the north star rewards (reports per message when you reward sending), so improving the north star the wrong way shows up.

?? Why express a north star per user per period instead of as a total?
A total grows when the user base grows even if each user does no more. A per-user rate over a defined population isolates the effect of the feature.

?? Name the first thing a data engineer adds to a metric answer that an analyst might omit.
The events and fields that must be logged, and the table grain that computes the metric, because a metric whose events are not logged cannot be computed later.
:::

::: resources
- Book: [Trustworthy Online Controlled Experiments](https://experimentguide.com/) · Kohavi, Tang and Xu; the reference for goal, driver and guardrail metrics and for trustworthy experiments
- Book: [Lean Analytics](https://leananalyticsbook.com/) · Croll and Yoskovitz; the "one metric that matters" and how it changes by stage
- Article: [Microsoft Experimentation Platform (ExP) publications](https://exp-platform.com/) · papers and talks on metrics and experimentation at scale
- Docs: [System design in the Data Engineering course](index.html#design) · the general version of design rounds on this site
- Docs: [Data modeling for data engineering interviews](#modeling) · grain and key choices that metrics depend on
:::

### Metric definitions that survive edge cases

::: plain
A recipe that says "add some flour" gives a different cake in every kitchen. A metric that says "users who use the app each day" is the same: every analyst fills in the blanks differently, and the blanks are where numbers disagree. A precise definition is a recipe with grams, oven temperature and time. You still need good ingredients, so you also decide which events are logged and how they are cleaned before they reach the recipe.
:::

**The checklist for any definition.** Before writing SQL, write down each of these. Interviewers listen for them.

| Part | Question it answers | Typical trap |
|---|---|---|
| Unit | Count users, devices, sessions, accounts or events? | A person with phone and laptop counted twice |
| Qualifying events | Which events count as "active"? | A background sync counted as activity |
| Filters | Exclude bots, test accounts, employees, banned users? | Internal traffic inflates early numbers |
| Time window | Calendar day, rolling 7 days, 28 days? | Mixing a calendar week with a rolling week |
| Time zone | Which clock decides the day? | Local time per user versus UTC |
| Time source | Client time or server time? | Client clocks are wrong and can be set by users |
| Deduplication | What makes two rows the same event? | Retries and at-least-once delivery duplicate events |
| Denominator | Out of whom is the rate taken? | Retention that excludes users who never returned |

**Daily active users, made precise.** A definition that survives review reads: DAU(d) is the count of distinct `user_id` with at least one qualifying event (`app_open`, `feed_view`, `message_send`) whose server-assigned event time falls on day d in UTC, excluding bot-flagged and test accounts, computed from the silver events table deduplicated by `event_id`. In Spark SQL, on a small sample with a duplicated event, a bot, a background event and an event one minute after midnight, the query below returned 2 users on 1 November and 1 on 2 November. The duplicate was collapsed, the bot and the background sync were excluded, and the post-midnight event went to the next UTC day.

```sql
SELECT to_date(event_ts) AS d, count(DISTINCT user_id) AS dau
FROM (SELECT DISTINCT event_id, user_id, event_ts, event_name, is_bot FROM ev)
WHERE NOT is_bot AND event_name IN ('app_open','feed_view','message_send')
GROUP BY 1 ORDER BY 1
```

Two points to say aloud. First, `to_date(event_ts)` uses the Spark session time zone, so set `spark.sql.session.timeZone` to UTC (or the agreed metric zone) explicitly instead of trusting the cluster default. Second, deduplication should happen once, in the silver layer, and not be repeated in every metric query.

**Retention, made precise.** Day-N retention for the cohort first seen on day d is the share of that cohort with a qualifying event on exactly day d+N (the "classic" version) or on or after day d+N (the "rolling" or "unbounded" version). They differ by a lot, so name which one you use. The cohort is defined by first qualifying event, not first install, unless the question is about installs. The denominator is the whole cohort, including users who never came back, which is why a retention table is built from a cohort table with one row per user and a first-seen date, joined to an activity table with one row per user per active day.

**Conversion, made precise.** A funnel needs ordered steps, a window and a unit. "Checkout conversion" means: of sessions (or users) with a `cart_view`, the share with a `purchase` within 24 hours after, where the purchase comes after the view in event time. Say whether a user who views the cart three times counts once. Say whether the window starts at the first or the last view. The strict ordering requirement is why funnel queries use event time, not arrival time, and why client clock skew matters.

**Engagement, made precise.** Events per active user is easy to inflate by one noisy client or one bot. Common fixes are to count distinct active days or sessions instead of raw events, to cap events per user per day, or to winsorise (clip at a high percentile). State which you use and why.

**The logging and tables that make it computable.** A metric is computable when three layers exist.

1. **Events** with a stable schema: `event_id` (unique, client generated, so retries carry the same id), `event_name`, `user_id` and a device or anonymous id, `client_ts` and `server_ts`, `app_version`, `platform`, `country`, and a payload.
2. **A cleaned fact table** (silver) at event grain: deduplicated, typed, with bot and test flags set from one authoritative source.
3. **Metric tables** at a grain that matches the question: a daily active user table (one row per user per day), a cohort table (one row per user), a sessions table, and for experiments a user-level table with variant (next topic).

> **Pitfall:** Computing every metric straight from raw events, each query with its own filters. Three teams then report three DAUs. Build the metric once on a clean table and let others read it.

> **Tip:** Keep a "definitions" row next to each metric table: owner, SQL version, time zone, and the date the definition last changed. Changes to a definition then become visible events instead of silent breaks.

::: deeper
**Time zones in practice.** Using UTC for the metric day makes pipelines simple and results reproducible, at the price that a user in Singapore has a "day" that straddles two UTC days. Some companies define day by the user's local time for product reporting and use UTC for infrastructure. If you choose local, store the offset or zone with the event, because converting later from a country guess is wrong for travellers and for daylight saving changes. In an interview, pick one, say why, and say what you would do for regional dashboards.

**Event time against processing time.** Metrics must be bucketed by event time, but events arrive late (mobile devices offline for hours). That is why daily metrics are recomputed for several trailing days, and why the freshness topic below separates provisional from final. In streaming, a watermark bounds how late an event may arrive before state is dropped; see [Checkpointing, fault tolerance and exactly-once](#ft) and the Structured Streaming guide for watermark semantics.

**Identity.** "Users" are the hardest unit. A logged-out visitor has a device id, who later logs in and gets a `user_id`. Counting distinct `user_id` ignores logged-out traffic. Counting distinct device ids over-counts people with several devices. A stitched identity table (device id to user id with validity dates) lets you count people, but it is itself slowly changing and must be versioned so a re-run of old data gives the same answer. Account merges and deletions (privacy requests) also change history, so decide whether metrics are restated or frozen at publication.

**Distinct counts at scale.** Exact `count(DISTINCT user_id)` over billions of rows is expensive. Spark SQL has `approx_count_distinct` (HyperLogLog++ based) with a configurable relative error, and sketch libraries allow merging daily sketches into weekly or monthly counts without rescanning. Use exact counts for official daily numbers where affordable and sketches for rolling windows, and say which one a number came from.

> **Interview:** "Define day-7 retention." A model answer: "I need three choices stated. The cohort is users whose first qualifying event is on day d, in UTC, taken from a user-level table so each user appears once. The numerator is cohort users with a qualifying event on exactly day d+7, not any time after; I would also publish the 'on or after' version because the two differ and product teams often mean the second. The denominator is the whole cohort. Qualifying events exclude background syncs and bots. Because mobile events arrive late, I would recompute each cohort for seven days after the target day and mark the number provisional until then."
:::

::: check
?? Why must deduplication use a client-generated `event_id`?
Retries and at-least-once delivery send the same event more than once; only an id created once at the source lets every layer recognise the copies.

?? What is the difference between classic and unbounded day-7 retention?
Classic counts users active on exactly day 7; unbounded counts users active on day 7 or later. The second is always at least as large, so a definition must say which one is used.

?? Why is the denominator of retention the whole cohort?
Users who never returned are part of the cohort; excluding them makes retention look better than it is.
:::

::: resources
- Book: [Trustworthy Online Controlled Experiments](https://experimentguide.com/) · Kohavi, Tang and Xu; chapters on metrics and on data quality
- Book: [Lean Analytics](https://leananalyticsbook.com/) · Croll and Yoskovitz; common metric definitions such as retention and engagement per business model
- Docs: [Spark SQL built-in functions](https://spark.apache.org/docs/latest/api/sql/index.html) · `approx_count_distinct`, `to_date`, window functions
- Docs: [Structured Streaming programming guide](https://spark.apache.org/docs/latest/streaming/index.html) · event time and watermarks
- Docs: [Checkpointing, fault tolerance and exactly-once](#ft) · why duplicates exist and how each hop handles them
:::

## Numbers people can trust

A correct definition still gives a wrong number if the comparison behind it is unfair or the number is shown before it has settled. The next two topics cover the two ways a data engineer protects trust: making experiments comparable, and being honest about how fresh and how final a number is.

### What a data engineer supports in A/B testing

::: plain
A taste test between two sauces works only if people are picked at random, each person tastes the sauce they were given, and you count only people who actually tasted it. If the hungry people all end up with sauce A, or half the tasters never reach the table, the result tells you about the crowd, not the sauce. A data engineer keeps the guest list and the tasting log.
:::

Data scientists design and read experiments. The data engineer builds the records that make the result believable. Four pieces matter: assignment, exposure, the analysis table and the health checks.

**Assignment logging.** Assignment is the decision that unit U is in variant V of experiment E. The common design hashes the unit id with the experiment name and a salt, then maps the hash to a bucket: the same user always lands in the same variant, with no lookup table needed, and different experiments are independent because the salt differs. The pipeline must record, for each unit, `experiment_id`, `variant`, the assignment timestamp and the unit id. Two properties matter: assignment must be stable (a user never flips variant, unless the experiment is restarted deliberately), and it must be logged by the system that decides, not inferred later from behaviour.

**Exposure logging.** Assignment says who could see the change. Exposure says who did. A user assigned to a new checkout page who never reaches checkout was never affected. Including such users dilutes the effect toward zero. An exposure event is logged at the moment the changed experience is rendered or the changed code path runs, with `experiment_id`, `variant`, unit id and timestamp. The analysis then restricts to exposed units. The rule that keeps this honest is symmetry: exposure must be defined and logged identically in control and treatment. If treatment logs exposure when a banner shows and control logs nothing, the exposed populations differ and the comparison is biased.

[[fig:product_ab]]

**The analysis table.** Experiment metrics are computed at the unit grain: one row per exposed unit, with the variant and the metric values over the observation window, starting at first exposure. Per-event computations double count heavy users and break the variance estimates analysts rely on. In Spark SQL, joining assignments, exposures and orders gave, on a small sample with two exposed users, one row per variant with the revenue per exposed user (15.0 in A and 7.0 in B); the user who was assigned but never exposed was correctly left out, and a user with no orders would count as zero through the left join.

```sql
SELECT a.variant, count(*) AS exposed_users, avg(coalesce(o.rev,0)) AS rev_per_user
FROM asg a JOIN expo x USING (user_id)
LEFT JOIN (SELECT user_id, sum(amt) rev FROM ord GROUP BY 1) o USING (user_id)
GROUP BY 1
```

The two details to note are the `LEFT JOIN` with `coalesce(...,0)`, since users who bought nothing belong in the average, and the pre-aggregation of orders per user, which keeps the join at one row per user.

**Sample ratio mismatch (SRM).** If the design says 50/50, the exposed counts should be close to 50/50, within random variation. A chi-square test on the counts gives the probability of seeing a split this lopsided by chance. With 100,000 exposed users, a split of 52,000 to 48,000 gives a chi-square statistic of 160 on one degree of freedom (compare 10.83 for p = 0.001), so the experiment is broken, not unlucky. The same 52/48 on 1,000 users gives 1.6 and is unremarkable. Kohavi and colleagues use a very strict threshold (p below 0.001) so the check rarely fires falsely but catches real damage. When SRM fires, the result is not interpreted at all: the cause is found first.

| Typical SRM cause | How it shows |
|---|---|
| Logging loss on one variant (a crash or a slow page drops exposure events) | Treatment is short, and the shortfall concentrates in one app version or platform |
| Bot filter or redirect applied to one variant only | Shortfall concentrated in one country or user agent |
| Caching, or assignment applied after a filter | Variants differ by returning versus new users |
| Assignment changed mid-experiment | Counts shift at a specific timestamp |
| Join bug between assignment and exposure | Units appear with several variants |

> **Pitfall:** Reading the metric lift before checking SRM. A strong, significant lift in an experiment with SRM is more likely a data bug than a win, because the users who failed to log are rarely a random sample.

> **Tip:** Make the SRM check an automatic gate in the experiment pipeline, computed per experiment per day, and show it before any metric on the results page.

::: deeper
**Unit of randomisation and unit of analysis.** If you randomise by user but analyse by session or page view, observations are correlated within a user and naive standard errors are too small. Keep them equal, or use the delta method or a bootstrap by user. Randomising at a coarser level than the metric (by city, for marketplace or network effects) needs different analysis again. A data engineer's contribution is a table keyed at the randomisation unit.

**Late and missing exposure.** Mobile exposure events arrive late. A daily experiment table is rebuilt for several trailing days, and the results page states the data cut-off. For streaming, a watermark bounds lateness; see [Checkpointing, fault tolerance and exactly-once](#ft). A stable `exposure_id` makes retried exposure events idempotent.

**Outliers and pre-experiment bias.** One whale (a user with huge revenue) can swing a mean. Platforms cap values per user (winsorise) before analysis. CUPED reduces variance by adjusting the metric with the same user's pre-experiment value. The data engineer's part is to provide the pre-period metric in the same unit table, which needs the history to be retained and correct.

**Peeking and duration.** Looking at significance daily and stopping when it first crosses the threshold inflates false positives. Platforms either fix duration in advance (covering at least one full weekly cycle, because weekday and weekend behaviour differ) or use sequential tests. Say that you would present results only after the planned duration.

> **Interview:** "A 50/50 test shows 51.5/48.5 in exposed users after a week. What do you do?" A model answer: "First I compute the SRM test on the counts. With a large sample that split is almost certainly significant, so I treat the experiment as invalid and do not read the metrics. Then I localise: I compare assignment counts against exposure counts for each variant. If assignment is 50/50 and exposure is not, the loss is in logging or in the product path to exposure. I slice by app version, platform and country to find where the gap is, check whether a crash or latency difference makes treatment users drop out before exposure, and look at the join and filter code in the pipeline for asymmetric steps. I fix the cause, restart or restate the experiment, and add the SRM check as a blocking alert."
:::

::: check
?? Why are assignment and exposure logged separately?
Assignment says who could be affected, exposure says who actually saw the change. Analysing only exposed users avoids diluting the effect, while assignment counts are what the randomiser promised and are used to detect logging loss.

?? What does a sample ratio mismatch mean, and what do you do?
The observed split differs from the designed split by more than chance, so assignment or logging is broken. Do not read the results; find the cause (loss in one variant, asymmetric filter, join bug), fix it and rerun.

?? Why compute experiment metrics at the unit grain?
Per-event rows double count heavy users and make the variance too small; one row per randomisation unit keeps the analysis valid.
:::

::: resources
- Book: [Trustworthy Online Controlled Experiments](https://experimentguide.com/) · Kohavi, Tang and Xu; chapters on SRM, assignment and instrumentation
- Book: [Lean Analytics](https://leananalyticsbook.com/) · Croll and Yoskovitz; why and when to run experiments
- Article: [How Not To Run an A/B Test](https://www.evanmiller.org/how-not-to-run-an-ab-test.html) · the peeking problem explained
- Article: [Microsoft Experimentation Platform (ExP) publications](https://exp-platform.com/) · papers on SRM diagnosis and experiment pipelines
- Docs: [Spark SQL built-in functions](https://spark.apache.org/docs/latest/api/sql/index.html) · hashing functions (`xxhash64`, `hash`) used for bucketing
:::

### Freshness, cost and correctness

::: plain
A newspaper prints a morning edition and also runs a live blog. The live blog is fast, incomplete and sometimes corrected. The morning edition is slower, checked and final. Readers know which is which, and the paper does not pay for fact-checkers on every live post. A data platform can do the same: a quick provisional number for watching, and a slow final number for decisions.
:::

Every metric pipeline sits on a triangle: **freshness** (how soon after the event the number is available), **cost** (compute, storage, people and on-call), and **correctness** (how close the number is to what a full, late-data-aware, deduplicated recompute would give). Improving one usually costs another. The interview skill is to say which corner each consumer needs, rather than promising all three.

**Where each corner comes from.**

| Corner | What pushes it up | What it costs |
|---|---|---|
| Freshness | Streaming or micro-batches, small triggers, always-on clusters | Always-on compute, harder recovery, more small files, state to maintain |
| Correctness | Waiting for late events, full deduplication, joins to slow dimensions, reprocessing | Delay, larger state, reruns |
| Cost | Fewer, larger batch jobs, approximate algorithms, short retention of detail | Slower numbers, lower precision |

Why fast numbers are provisional: a mobile event can arrive hours after it happened, so the count for "today" keeps growing after midnight. A streaming job with a watermark of two hours emits a figure that is final only after the watermark passes. A dimension join (country, plan) may not yet have the latest row. Deduplication with bounded state cannot see a duplicate that arrives after the state expired.

**The two-speed design.** The pattern most product companies converge on is a fast path and a slow path that share a definition.

[[fig:product_speeds]]

- **Fast path**: streaming or micro-batch aggregates, freshness of seconds to minutes, state bounded by a watermark, approximations allowed, labelled "provisional". Used for monitoring, launch watching and alerts.
- **Slow path**: a daily or hourly batch over the cleaned table, recomputing the last N days to absorb late events, labelled "final" after N days. Used for dashboards, finance, experiment readouts and anything people quote.
- **Reconciliation**: a job compares fast against slow for the same window and alerts on drift beyond a threshold. Persistent drift means a bug in one path, usually the fast one.

> **Pitfall:** Showing the fast number on an executive dashboard without a label. It will later be restated by a few percent and trust drops. Either label it provisional or hide the incomplete period.

> **Tip:** When asked "should this be real time?", ask what decision changes if the number is available in five minutes instead of tomorrow. If none, batch is the right answer and is far cheaper.

**Choosing the corner per consumer.**

| Consumer | Freshness need | Correctness need | Reasonable design |
|---|---|---|---|
| Incident and launch monitoring | Minutes | Approximate is fine | Streaming counts with a short watermark, compared with the same hour last week |
| Product dashboards | Hours | High | Hourly or daily batch on silver, last three days recomputed |
| Experiment readout | Daily | Very high | Daily unit table, fixed observation windows, SRM gate |
| Finance and board reporting | Days | Exact, auditable | Batch on frozen, versioned snapshots; restatements recorded |
| Fraud or abuse blocking | Seconds | Tolerate false positives | Separate streaming path; not a metric pipeline |

**How correctness is bought back in the slow path.** Three mechanisms matter. A *lookback window* recomputes the trailing days (commonly three to seven) every run, since late events change them; the table format must support overwriting partitions or merging, as the lakehouse formats do (see [the lakehouse in the Data Engineering course](index.html#lakehouse)). *Idempotent writes* make reruns safe: overwrite by partition or merge by key, never append blindly. *Backfills* rebuild history when a definition changes, which needs the raw events retained long enough, and metric tables versioned so old and new definitions can be compared.

::: deeper
**Event time, processing time and watermarks in Structured Streaming.** A windowed aggregation keeps per-window state. With a watermark of, say, two hours, the engine drops state for windows older than the largest event time seen minus two hours, and events older than that are discarded. In append output mode a window is emitted only after the watermark passes its end, so the emitted result is final at the cost of delay. In update mode the window is emitted early and updated as events arrive, giving fast and provisional numbers. This is exactly the fast/slow trade-off inside one engine, and it is worth saying so. See [Checkpointing, fault tolerance and exactly-once](#ft).

**Deduplication state.** `dropDuplicatesWithinWatermark` and `dropDuplicates` with a watermarked event-time column bound dedup state. Duplicates arriving later than the watermark slip through, which is one reason the fast path differs slightly from the batch path. The slow path deduplicates against full history, or at least a wider window.

**Metric freshness as a measurable service level.** Treat freshness as an SLO: the time between the end of the period and the table becoming final, measured and alerted. A freshness alert (the daily table is not complete by 07:00 UTC) is the first signal in most "metric dropped" incidents, which links this topic to the next.

> **Interview:** "Product wants real-time DAU. How do you respond?" A model answer: "I would ask what decision it supports. For launch monitoring, minutes of latency matter, so I would run a streaming count of distinct users with a watermark and show it labelled provisional, compared with the same time last week. I would use an approximate distinct count to keep state small. The official DAU stays in a daily batch on the deduplicated silver table, with the last three days recomputed, because mobile events arrive late and the official number should not change after publication. A reconciliation job compares the two each hour and alerts if the fast number drifts more than a small threshold, which would signal a logging or dedup problem. That gives product speed where it helps, and finance an exact number, at the cost of one extra pipeline."
:::

::: check
?? Why is a real-time metric usually provisional?
Events arrive late, dedup state and dimension joins are bounded, and windows are emitted before all data is in, so the number is later restated.

?? What is the two-speed design?
A fast streaming path for monitoring and a slow batch path for official numbers that shares one definition, with a reconciliation job comparing them.

?? What makes a rerun of a daily metric job safe?
Idempotent writes (overwrite the partition or merge by key), a lookback window, and raw events retained long enough to rebuild.
:::

::: resources
- Docs: [Structured Streaming programming guide](https://spark.apache.org/docs/latest/streaming/index.html) · windows, watermarks, output modes
- Book: [Trustworthy Online Controlled Experiments](https://experimentguide.com/) · near-real-time versus batch metric computation in an experiment platform
- Book: [Lean Analytics](https://leananalyticsbook.com/) · choosing metrics people will act on
- Docs: [Table formats and storage optimization](#storageopt) · overwrite and merge, compaction and retention
- Docs: [Lakehouse in the Data Engineering course](index.html#lakehouse) · table formats that make partition overwrite and merge safe
:::

## When a number moves

The last topic is the question every product company asks: a metric moved and nobody knows why. It combines everything above, because the answer depends on definitions, logging, experiments and freshness.

### "The metric dropped 10%, investigate"

::: plain
A car's fuel gauge suddenly reads half. A good mechanic does not start by rebuilding the engine. First check whether the gauge or its wire is faulty, then whether the tank really is low, then where the fuel could have gone. A metric drop works the same way: doubt the instrument first, the world second.
:::

The question tests structured thinking under uncertainty. There is no single right cause; the grade is for the order of your checks, how you narrow the search, and whether you stop to separate "the data is wrong" from "users changed".

[[fig:product_drop]]

**Step 1: is the data right?** Most sudden drops are data incidents. Check, in this order, because each is cheap:

- Freshness and completeness: did the daily partition finish, are row counts and event counts per hour normal, is any hour or source missing?
- Pipeline changes: a deploy of the job, a changed filter, a new dedup rule, a schema or type change upstream.
- Logging changes: a new app version that renamed or stopped firing an event, a consent or privacy change that removed identifiers, an SDK upgrade.
- Definition drift: a changed time zone, bot list or identity mapping.
- Parallel signals that do not use your pipeline: server-side request logs, app-store downloads, payment counts. If those did not move, the product is probably fine and the instrument is wrong.

If the data is wrong, the answer is to fix it, restate the number and add a check. If it is right, continue.

**Step 2: is it real and how large?** Compare against the same weekday in earlier weeks, not yesterday, since weekly seasonality is strong. Check holidays, daylight saving, school terms and known events. Check whether the size is outside normal variation: the usual range of day-over-day change in the past weeks. A 10% fall in a metric that routinely moves 8% is a different problem from one that normally moves 1%.

**Step 3: where is it?** Decompose before theorising. First split the metric into numerator and denominator, or into its drivers (from the metric tree): active users = new users + returning users. Then slice by one dimension at a time: platform, app version, country, acquisition channel, new against returning, device model, and logged in against logged out. You are looking for a slice that explains most of the change. A uniform fall across every slice usually points to a pipeline problem or a global event. A concentrated fall points to a cause. In Spark SQL, comparing two Mondays by platform on a small sample gave a change of -20 on Android and -1 on iOS, so Android alone explains 95% of the drop.

```sql
SELECT platform,
  sum(IF(d='2026-11-08',dau,0)) - sum(IF(d='2026-11-01',dau,0)) AS delta
FROM m GROUP BY 1 ORDER BY delta
```

Rank slices by their *contribution to the change* (absolute delta divided by total delta), not by their own percentage change, since a tiny segment can fall 90% and explain nothing. Repeat inside the biggest slice with the next dimension (Android, then app version, then country) until one combination remains.

**Step 4: what changed there?** Match the slice with a change record: a release (a version that rolled out to 30% of Android that day), an experiment that went to 100%, a marketing campaign that ended, an outage (check incident logs and server error rates), a holiday in one country, a competitor event or a store policy change. Join the slice's start time to the change calendar. If a version is the slice, check whether the event is logged on that version at all.

**Step 5: conclude and act.** State the cause with its confidence, the size it explains, what you did (fix, rollback, restate), who you told, and what stops it recurring: a monitor on the slice that broke, a test on the event schema, or an anomaly alert with seasonal baselines.

**A worked example.** Prompt: "DAU fell 10% yesterday." The answer in order:

1. Pipeline: yesterday's partition landed on time, row counts per hour are normal, no deploy touched the job. Server-side request logs show an equivalent fall, so the instrument is probably fine.
2. Real and large: DAU is 4.5 million against 5.0 million the previous Tuesday. Normal day-over-day wobble is about 2%, so this is far outside range.
3. Where: new users are unchanged, returning users account for the entire fall. iOS is flat. Android accounts for 92% of the fall. Within Android, version 14.2, released two days earlier, accounts for almost all of it; older versions are flat.
4. What changed: the 14.2 release reached 60% of Android users yesterday. A diff of events shows `app_open` per session on 14.2 fell close to zero while `feed_view` is normal: a refactor moved the event and it no longer fires on cold start. Users on 14.2 who only open the app and read notifications are missing from the count.
5. Act: confirm with the mobile team, ship a client fix, and in the meantime change the DAU definition to treat `feed_view` or any server request as activity. Backfill the affected days, flag them, and add a per-version event-rate monitor.

Notice the conclusion: users did not leave; one logging path broke. That is the commonest finding in practice and the reason to check the pipeline and the logging first.

> **Pitfall:** Proposing product causes ("maybe competitors launched something") before ruling out data causes. It signals that you trust numbers blindly.

> **Tip:** Say your first ten minutes aloud: "I would check freshness and counts, then compare with server logs, then split by platform and version." The structure is the answer, and it shows you will not waste an on-call hour.

::: deeper
**Decomposition arithmetic.** For a ratio R = N / D, a change splits into a numerator effect and a denominator effect, and across segments into a *rate* effect (each segment's rate changed) and a *mix* effect (the share of segments changed). When the total falls but every segment rate is flat, the cause is mix, for example a campaign that brought low-engagement users. This is Simpson's paradox again, and quoting it correctly is a sign of depth. Contribution analysis tools (often called driver analysis) automate this ranking, but you should be able to do it by hand.

**Anomaly detection and false alarms.** Alert on deviation from a seasonal forecast (same weekday and hour in past weeks), not a fixed threshold. Combine several weak signals before paging. Track alert precision: an alert that fires weekly for no reason trains people to ignore it. For data checks, test row counts per hour, null rates and the distinct count of key fields, because many incidents are visible there before any business metric moves.

**Distinguishing instrument from world.** Two independent sources agreeing is strong evidence. If client events fell but server requests and revenue did not, suspect the client logging. If both fell, suspect users. If revenue fell with no change in traffic, suspect pricing or checkout. Keep a short list of cross-check metrics per product.

**Experiment-induced drops.** A launch at 100% or a ramp can move a metric. Check the experiment platform for changes in the window. A holdout (a small group kept on the old experience) lets you tell a launch effect from a seasonal one.

**Post-incident work.** A strong answer ends with prevention: contract tests on event schemas in CI, per-version event-rate dashboards, freshness SLOs, and a runbook that lists the checks in the order above. See [Checkpointing, fault tolerance and exactly-once](#ft) for the pipeline side of replay and repair.

> **Interview:** "Revenue per user is up 8% but total revenue is flat. What happened?" A model answer: "Revenue per user is revenue divided by users, so with flat revenue the denominator fell about 7%. I would check whether the user count is right first, since a dropped partition or a changed bot filter would do this. If it is real, I would ask which users left and whether they were low spenders: losing many low-value users raises the average with no gain in revenue, a mix effect. I would split users by tenure and plan and compare each segment's rate and share between the two periods. If the rates are flat and the mix changed, the product story is about acquisition or retention of low spenders, not about monetisation improving."
:::

::: check
?? Why is the data pipeline checked before segmenting a metric drop?
Many sudden drops are logging, schema or pipeline problems; segmenting a wrong number leads to inventing product explanations.

?? How do you rank the segments of a drop?
By contribution to the change (the segment's absolute delta divided by the total delta), not by its own percentage change.

?? What is the quickest independent check that the instrument, not the users, changed?
Compare with a source that bypasses the pipeline, such as server request logs or payment counts; if they did not move, the product likely did not change.
:::

::: resources
- Book: [Trustworthy Online Controlled Experiments](https://experimentguide.com/) · Kohavi, Tang and Xu; twin checks, data-quality guardrails and diagnosing surprising results
- Book: [Lean Analytics](https://leananalyticsbook.com/) · Croll and Yoskovitz; metrics that are actionable versus vanity numbers
- Article: [Microsoft Experimentation Platform (ExP) publications](https://exp-platform.com/) · papers on diagnosing data-quality problems
- Docs: [Spark SQL built-in functions](https://spark.apache.org/docs/latest/api/sql/index.html) · `IF`, window functions and aggregates used in slicing
- Docs: [Checkpointing, fault tolerance and exactly-once](#ft) · replay and repair when the cause is the pipeline
:::

## Wrap-up

### Cheat sheet

| Idea | What to remember |
|---|---|
| Why asked | Data engineers own the datasets that define metrics; a vague definition or missing event is their bug |
| Answer order | Goal, north star, inputs, guardrails and counter-metric, definitions, data needed |
| North star | One number, per user per period, proving the user problem is solved |
| Guardrail | Must not get worse (latency, crashes); blocks launch |
| Counter-metric | Catches the north star being raised the wrong way (reports per send) |
| Precise definition | Unit, events, filters, window, time zone, time source, dedup, denominator |
| DAU | Distinct users with a qualifying event on the UTC day, bots excluded, deduped by `event_id` |
| Retention | Name the cohort, exact versus on-or-after day N, and use the whole cohort as denominator |
| Conversion | Ordered steps, a time window and a unit, using event time |
| Logging | Client-generated `event_id`, both timestamps, version, platform; dedup and flags once in silver |
| Assignment | Hash of unit and experiment salt; stable; logged by the decider |
| Exposure | Logged when the change renders; same logic in both variants |
| Analysis grain | One row per randomisation unit, exposed only, left join for zeros |
| SRM | Chi-square on exposed counts, p below 0.001 blocks the readout |
| Freshness trade-off | Fast path provisional, slow path final, reconcile the two |
| Late data | Recompute the trailing days; idempotent overwrite or merge |
| Metric drop | Data right, real and large, where, what changed, act |
| Slice ranking | By contribution to the change, not own percentage |
| Mix effect | Total moves while every segment rate is flat |

### Practice

::: try
**1. Metrics for a feature.** A messaging app adds "disappearing messages". Give a north star, three inputs, two guardrails, one counter-metric, and the events you would add to logging.
:::
?? Answer to 1
North star: disappearing messages sent per weekly active user, counted for chats with at least two participants. Inputs: share of chats that enable the setting, messages per enabled chat, share of messages that actually expire correctly. Guardrails: total messages per active user (cannibalisation), p95 send latency. Counter-metric: reports per disappearing message and screenshot-attempt rate, since privacy features attract abuse. New events: `disappearing_enabled` with chat id and timer, `message_expired` with message id, and `screenshot_attempt`, each with the usual `event_id`, both timestamps, version and platform.

::: try
**2. Write the definition.** Define "purchase conversion" for an online shop and name four edge cases the definition must settle.
:::
?? A solution to 2
Conversion is the share of users with a `product_view` on day d who have a `purchase` event within 24 hours after their first view that day, using server event time and the silver table deduplicated by `event_id`. Edge cases: a user who views several products counts once; a purchase before the view does not count; refunded or cancelled orders are excluded or flagged; test and bot accounts are excluded; a logged-out view followed by a logged-in purchase needs the identity mapping; and a late purchase event must still be attributed, so the day is recomputed for a few days.

::: try
**3. Experiment health.** A 50/50 test has 101,200 exposed users in treatment and 98,800 in control. Is something wrong, and what do you check?
:::
?? Answer to 3
The expected counts are 100,000 each, so the chi-square statistic is 2 × 1,200² / 100,000 = 28.8 on one degree of freedom, well above 10.83 (p = 0.001). The split is not chance. Compare assignment counts with exposure counts per variant to see where the loss is, slice by version, platform and country, check for asymmetric filters or crashes, and do not read the metric results until the cause is fixed.

::: try
**4. Production task.** Product asks for real-time DAU and finance says the official DAU must not change after publication. Design the pipelines and name the checks.
:::
?? A solution to 4
Run two paths sharing one definition on the deduplicated silver events. Fast path: a streaming distinct count with a short watermark, labelled provisional, using an approximate distinct count to bound state. Slow path: a daily batch on silver that recomputes the last three days, writes by partition overwrite, and freezes a day once it is older than the lateness bound. Checks: hourly reconciliation of fast against slow with an alert on drift, a freshness alert if the daily partition is not complete by the agreed hour, per-version event-rate monitors, and a recorded reason for every restatement.

::: try
**5. Interview drill.** "Daily active users fell 10% yesterday." Write the first five queries you run.
:::
?? A solution to 5
1. Event and row counts per hour for yesterday against the same weekday in the last four weeks, to check completeness. 2. Server request counts and payment counts for the same period, to compare an independent source. 3. DAU split into new and returning users, to localise the loss. 4. DAU delta by platform, ranked by contribution to the change. 5. Within the top platform, DAU delta by app version and by country, plus the event rate per session per version, to see whether an event stopped firing.

### What comes next

The next section, [Technology comparison questions](#compare), turns the same habit of stating trade-offs into answers about tools: when to pick one engine, format or broker over another, and how to say why in one sentence per side.
