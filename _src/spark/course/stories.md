This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Why stories matter as much as technique

::: plain
Senior candidates are hired for judgment, ownership and impact, and the only evidence of those is what you have done. Every loop includes behavioural questions, and technical rounds often turn into "tell me about a time you…". A strong technical candidate with vague stories regularly loses to a slightly weaker one with crisp, quantified stories.
:::



### The STAR structure

- **Situation**: one or two sentences of context (team, system, scale).
- **Task**: what you were responsible for and why it mattered.
- **Action**: what *you* did, specifically, including the reasoning and alternatives you rejected. This should be most of the answer.
- **Result**: measurable outcome (time, cost, reliability, adoption) and what you learned or changed afterwards.

Keep the first telling to about two minutes, then let the interviewer dig. Expect follow-ups such as "what would you do differently?", "how did you measure that?", "who disagreed?".

### The five stories to prepare

1. **Performance or cost win**: symptom, the evidence you used (UI, plans), root cause, the change, before-and-after numbers.
2. **Production incident**: timeline, how you narrowed the cause under pressure, the fix, the post-mortem and prevention.
3. **Data correctness bug**: how it was found, impact, the fix and backfill, the checks you added so it cannot recur silently.
4. **Migration or upgrade**: for example Spark 3 to 4, Hive to a lakehouse table format, ZooKeeper to KRaft, batch to streaming. Planning, risks, validation, rollout and rollback.
5. **Disagreement or influence**: pushing back on a requirement or design with data, and how you committed to the outcome.

Many questions map onto these five: "biggest technical challenge", "a time you failed", "a time you took ownership beyond your role", "a decision with incomplete data".

### A worked example (performance)

> **Example:** An illustrative story. *Situation:* our nightly sessionization job over 6 TB of clickstream had grown from 50 minutes to over 4 hours, delaying the 7 a.m. dashboards. *Task:* I owned the pipeline and needed it back under an hour without a bigger cluster. *Action:* the stage page showed one task reading 380 GB while the median read 1.2 GB; key counts showed 31% of events had an empty `user_id` from a new SDK version. I routed those events to a separate path (they can't be sessionized anyway), raised shuffle partitions from 200 to 4,000 for the remaining data, and added a data-quality check on empty ids that alerts the SDK team. *Result:* runtime 38 minutes, cost down about 70%, and the SDK bug was fixed within a week because the alert made it visible.

Notice: specific numbers, the evidence, what *I* did, and a prevention step.

### Company-specific framing

- **Amazon** evaluates Leadership Principles (Customer Obsession, Ownership, Dive Deep, Bias for Action and others) in every round; map each story to two or three principles and be ready for several stories per round.
- Many companies probe **ownership** (did you go beyond the ticket?), **impact** (did it matter to the business?), and **collaboration** (how did you work with other teams?).

### Before the interview

- Know your **resume's numbers** cold: data volumes, cluster sizes, latency and SLAs, team size.
- Prepare one story per resume line you would be asked about.
- Re-read the latest Spark and Kafka release notes: Spark now ships quarterly.
- Practise drawing architecture diagrams quickly; clear boxes and arrows early set up a design round well.
- Do mock interviews and, if possible, record yourself to cut filler and vagueness.

### Check yourself

::: check
?? What does STAR stand for, and which part should take the most time?
Situation, Task, Action, Result; Action should take most of the time.

?? Name the five stories every candidate should prepare.
A performance or cost win, a production incident, a data correctness bug, a migration, and a disagreement or influence story.

?? What makes a Result strong?
Specific, measured outcomes (time, cost, reliability, adoption) plus what changed afterwards to prevent recurrence.

?? How should you prepare for Amazon behavioural questions?
Map each story to several Leadership Principles and prepare multiple stories, since principles are assessed in every round.
:::

## Stories to prepare (STAR format)

The essentials of this area, one topic at a time.

### The biggest performance improvement you delivered (before/after runtime and cost)

Situation, the evidence you gathered, the change, and quantified results.

### A production incident you debugged under pressure

Timeline, how you narrowed the cause, the fix, and the prevention you added.

### A data correctness bug you found and how you prevented recurrence

Show ownership beyond the fix: tests, data quality checks, alerts.

### A migration (Spark 2 to 3, 3 to 4, Hive to lakehouse, ZooKeeper to KRaft)

Planning, risk management, validation and rollout.

### A design decision you made and the trade-off you accepted

Name the alternatives and why you chose one.

### A time you pushed back on a requirement

Disagree with data, commit to the outcome.

### Mentoring or improving team practices

Show influence beyond your own code.

## Before the interview

The essentials of this area, one topic at a time.

### Know your resume's numbers cold: data volumes, cluster sizes, SLAs

Vague numbers undermine otherwise strong answers.

### Re-read the latest Spark and Kafka release notes

Spark now ships every quarter; know the current versions.

### Practice drawing architecture diagrams quickly

Clear boxes and arrows in the first five minutes set up the whole design round.

### Mock interviews for coding and design

Practise with peers or paid services and review recordings.
