This section is for engineers who can do the work of a senior data engineer and now have to prove it in words. It assumes the technical sections it points to and does not repeat them: [Spark conceptual question bank](#qspark), [Streaming and Kafka question bank](#qstream), [System design](#design) and [Data modeling](#modeling). It leans on three earlier sections for raw material: [Incident debugging](#incidents) for outages, [Performance method](#method) for tuning work, and [Query patterns](#querypat) for the plans and numbers behind them. Where behavioural rounds sit in a full interview and how they are scored is covered in [Interview loops](#loops). This section turns what you have done into stories an interviewer can follow, score and remember.

**What you will be able to do afterwards**

- Explain why behavioural evidence carries as much weight as technical skill at senior level, and what an interviewer writes down when you speak.
- Tell any story in the situation, task, action, result shape in about two minutes, with numbers in the situation and the result and your own decisions in the middle.
- Build a bank of six to eight stories that together answer most behavioural questions, and map each one to the questions it can serve.
- Convert Spark and Kafka work (a tuning job, a lag incident, a migration) into before-and-after metrics you can defend.
- Handle the follow-up questions that test whether a story is real, and adjust depth and scope to mid, senior or staff level.
- Rehearse so that the stories sound natural, not recited, and update your resume numbers before the loop.

**The mental model.** A story is a compressed, checkable record of one decision. The interviewer cannot see your past work, so they test it indirectly: is the context specific, is the problem real, are the choices yours, is the outcome measured, and did you learn something? A story passes when each of those is easy to answer from what you said, and the first two follow-up questions find more detail instead of a gap. Everything in this section is about making that true under time pressure.

[[fig:stories_star]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more. The example numbers in this section are illustrative. Use your own real ones, and never invent a figure you cannot defend in a follow-up.

## The shape of a good story

The first group covers why stories matter and how to structure one. The second topic goes from a single story to a bank that covers a whole loop.

### Why stories matter and the STAR shape

::: plain
Imagine hiring a builder. You can ask what a load-bearing wall is, which tests knowledge. Or you can ask about the last extension they built, what went wrong and how they fixed it, which tests judgement and honesty. Anyone can read about walls. Only someone who has built one can describe the day the plaster cracked. Behavioural questions are the second kind, and STAR is just a way to answer them without rambling.
:::

At senior level the technical rounds are necessary but not sufficient. Most candidates who reach the final stage can explain a shuffle. What separates them is evidence of judgement, ownership and impact, and the only evidence available is the work you have already done. That is why every loop has behavioural questions, and why technical rounds often drift into "tell me about a time you...". A candidate with strong technique and vague stories regularly loses to a slightly weaker one with crisp, quantified stories, because the interviewer needs something concrete to write in the feedback form and the vague answer gives them nothing.

**What the interviewer is recording.** Most structured loops score a handful of signals: scope (how big was the problem), ownership (did you drive it or follow), technical depth (do the details hold up), judgement (what did you trade off), communication (could I follow it), and growth (what did you change afterwards). The interviewer writes quotes and facts, not impressions: "reduced runtime from 4 hours to 38 minutes by isolating null keys". Your task is to hand them quotable facts.

**The STAR shape.**

| Part | Share of the answer | What goes in it | Common mistake |
|---|---|---|---|
| Situation | about 15% | Team, system, scale, why it mattered, in one or two sentences | Ten minutes of architecture before anything happens |
| Task | about 10% | What you personally owned and the constraint (deadline, budget, no new hardware) | Saying "we" so the owner is unclear |
| Action | about 50% | What *you* did, the evidence you used, the options you rejected and why | A list of tools instead of decisions |
| Result | about 25% | Measured outcome, what you changed afterwards, what you learned | "It worked" with no number |

The proportions are a guide. The principle is that Action carries the weight: it is the only part that shows your thinking. Situation and Task exist only so Action makes sense.

**Numbers belong at both ends.** A story with a number in the situation and a number in the result has a measurable arc. "The nightly job took over four hours and blocked the 7 a.m. dashboards" opens the arc. "It now takes 38 minutes and costs about 70% less" closes it. The middle shows how. If you do not remember the exact figure, give an honest range and say how you measured it ("roughly 3.5 to 4 hours, from the scheduler history"). Precision you do not have is worse than an honest range.

**The first telling is short.** Aim for about two minutes. That is long enough to carry all four parts and short enough that the interviewer can choose what to dig into. A good two-minute telling leaves obvious hooks (a decision, a disagreement, a surprising cause) and the interviewer's follow-up questions then become the rest of the conversation. If you take six minutes, the interviewer cannot steer, and you have used the time they had for other questions.

**"I" and "we".** Teams do work, and claiming everything is a red flag. But "we decided" hides the person being scored. Use "we" for context and team outcomes and "I" for your decisions: "We owned the pipeline; I found the skew, proposed the split and wrote the check." If a senior colleague made a key call, say so and say what you did around it. Interviewers trust candidates who credit others accurately.

[[fig:stories_arc]]

> **Pitfall:** Answering the technical version of the question. "What was the hardest problem?" is not an invitation to explain how a sort-merge join works. State the problem in one sentence, then spend the time on what you decided and why.

> **Tip:** Write the one-sentence result first, before the rest of the story. If you cannot, the story is not ready, because you do not yet know what it is evidence of.

::: deeper
**Why structure helps both sides.** Interviewers are often trained to take notes against a rubric and to probe with fixed follow-ups. A STAR-shaped answer maps straight onto the rubric, so the interviewer spends effort evaluating instead of reconstructing. Rambling answers force them to guess, and guesses are usually conservative.

**STAR variants.** Some companies teach SOAR (situation, obstacle, action, result) or CAR (context, action, result). They are the same idea. Adding an explicit "Learning" step at the end is worth doing in all of them: the question behind most behavioural questions is whether you improve.

**Leadership-principle loops.** Some employers score every round against named principles such as ownership, customer focus, dive deep, bias for action and disagree-and-commit. Map each story to two or three of them in advance and expect to give several stories per round, because the same principle is probed from different angles. The principle names differ by company, so read the careers page and notice the nouns they use, then reuse those words naturally.

**Fit with the technical rounds.** A story can also be the opening of a technical deep dive. If an interviewer says "walk me through the pipeline you built", you are being asked for a STAR story with extra diagrams. Treat it the same way, and see [Interview loops](#loops) for how that round is scored.

> **Interview:** "Tell me about a project you are proud of." Model answer: "Last year our nightly sessionization job over about 6 TB of clickstream had grown from 50 minutes to over four hours and was missing the 7 a.m. dashboards. I owned the pipeline and had to fix it without a bigger cluster. The stage page showed one task reading 380 GB against a median of 1.2 GB, and a key count showed about a third of events had an empty user id from a new SDK version. I routed those rows to a side path, raised shuffle partitions for the rest, and added an alert on empty ids that went to the SDK team. Runtime dropped to 38 minutes and cost fell roughly 70%, and the SDK bug was fixed within a week because the alert made it visible. What I would do differently is add that data-quality check when the job was first written." This lands because the numbers open and close the arc, the evidence is named, the decisions are the candidate's, and it ends with a lesson.
:::

::: check
?? What does STAR stand for, and which part should take the most time?
Situation, Task, Action, Result. Action should take about half the answer because it is the only part that shows your thinking.

?? Why put a number in both the situation and the result?
It gives the story a measurable arc, so the interviewer has a before and after to quote in the feedback form.

?? When is "we" the wrong word?
When it hides who made the decision being scored. Use "we" for context and team outcomes, and "I" for your own choices and actions.
:::

::: resources
- Article: [Tech Interview Handbook: behavioural interview](https://www.techinterviewhandbook.org/behavioral-interview/) · structure, sample questions and how answers are evaluated
- Docs: [Interview loops, scoring and levels](#loops) · where behavioural rounds sit and how notes become a decision
- Article: [Incident debugging in this course](#incidents) · timelines and evidence you can reuse in an incident story
- Article: [Performance method in this course](#method) · the measure-first routine that gives optimization stories their numbers
:::

### Building a story bank

::: plain
A chef does not invent a new dish for every guest. They have a menu of dishes they know well and pick the one that suits the table. A story bank is your menu: a small set of stories you know completely, each able to answer several different questions. You walk in with six or eight, not sixty.
:::

The goal of a bank is coverage with reuse. Behavioural questions look varied ("a time you failed", "your biggest technical challenge", "a decision with incomplete data") but they draw on a small set of underlying experiences. A good bank has one strong story per type, plus a second option in the types most likely to be asked.

**The core types.**

| Type | What it proves | Raw material from Spark and Kafka work |
|---|---|---|
| Optimization | Diagnosis by evidence, measurable gain, cost awareness | Skewed join, shuffle partitions, file layout, executor sizing |
| Incident | Calm triage, narrowing the cause, prevention | Consumer lag, failed checkpoint, out-of-memory executors, bad deploy |
| Design trade-off | Judgement, alternatives considered, accepting a cost | Batch vs streaming, exactly-once vs idempotent, table format choice |
| Data correctness bug | Ownership beyond the fix | Duplicates after retries, late data dropped, schema drift |
| Migration | Planning, risk control, validation, rollback | Spark 3 to 4, Hive to a lakehouse format, ZooKeeper to KRaft |
| Conflict or disagreement | Pushing back with data, committing to the outcome | A requirement, a deadline, a shared-platform decision |
| Failure | Honesty, recovery, a changed habit | A decision that went wrong, a missed estimate |
| Mentoring or influence | Raising the team, not only your code | Review practice, runbooks, templates, coaching a junior |

**Build each entry on one page.** For every story, write: the one-line summary, the result with numbers, the three hardest decisions you made, the people involved and what each said, the alternatives you rejected, what went wrong, what you would change, and the questions it can answer. Writing the rejected alternatives is the most valuable part, because follow-up questions almost always go there.

**Map stories to questions.** Make a grid with your stories as rows and typical questions as columns. A single incident story might serve "tell me about a failure", "a time you worked under pressure" and "a time you took ownership beyond your role". A good bank means that when a question comes, you choose the best fit instead of improvising. Mark two stories per core theme so you can avoid repeating the same story across rounds. If one interviewer hears the same example the next one heard, the loop looks thin.

**Cover your resume.** Interviewers use the resume as a question generator. Prepare one story per line you would be asked about: each project, each technology you list, each gap or short tenure. Know your resume's numbers cold: data volumes, cluster sizes, event rates, latency targets and SLAs, team size, cost. Vague numbers undermine otherwise strong answers, and a number you cannot explain is worse than none.

**Mine the right places.** Memory is unreliable, so use sources: pull requests and design documents, post-mortem reports, dashboards, ticket histories, Slack threads from the incident, performance review documents and your promotion packet. These give you dates, numbers and names that memory has lost. Update the numbers while you are there, in the same units you will say aloud.

**Pick the right size.** A story is the right size when it fits in two minutes, has a clear decision you owned, and runs a few weeks to a few months. A year-long program is too big (pick one episode inside it). A twenty-minute fix is too small unless the lesson was large.

> **Pitfall:** All your stories being triumphs. Interviewers distrust candidates who cannot name a real mistake. Include at least one story where something went wrong, ideally partly your fault, and show what changed.

> **Tip:** Keep the bank in one document and read it the week before each loop. Add each interview's follow-up questions to it afterwards, because they show what interviewers care about.

::: deeper
**Confidentiality.** Real stories contain real systems. Generalize names, customer data and anything under NDA, but keep scale and mechanism: "a large clickstream pipeline" is fine, the customer's name is not. If the details are sensitive, say so and give the shape: interviewers accept that and move on, and they notice candidates who share too much.

**Team versus individual credit.** For team projects, prepare a sentence that separates your part from the team's. "The team migrated 140 jobs; I designed the validation harness and ran the first twenty" is checkable and honest. If your contribution was small in a story that sounds large, pick a different story.

**Stories from outside your job title.** Open source contributions, internal tooling you built on the side, an on-call rotation you reformed, and a talk you gave all count. They are especially strong for ownership and influence questions, which are the signals senior candidates are hired for.

**Maintaining the bank.** Stories age. A story from five years ago about a Spark 2 job will sound dated at a staff-level loop. Refresh the bank each year so at least half the stories are from the last two years, and add the numbers when they become available (for example the cost saving six months after the change, not only the day after).

> **Interview:** "Tell me about a time you failed." Model answer: "I led a move of 60 batch jobs to a new table format and promised the team a six-week cutover. I had validated row counts but not late-arriving data, and two weeks after cutover a finance report was short by about 0.4% because late events were landing in partitions the new readers had already closed. We detected it through a reconciliation I had not planned to add until later. I rolled the affected tables back, backfilled from the raw topic, and added a daily reconciliation against the source of truth plus a late-data test to our migration checklist. The cutover slipped by three weeks. The lesson I took away is that validation must include time behaviour, not only counts." This works because the failure is real, the candidate owns it, the fix has a mechanism, and the habit changed.
:::

::: check
?? Why does a bank of six to eight stories beat preparing a story per question?
Questions fall into a small number of types, so a few well-known stories can each serve several questions, and you know them deeply enough to survive follow-ups.

?? What should each story's page contain besides the summary and result?
The hardest decisions, the rejected alternatives, what went wrong, what you would change, the people involved and the questions it can serve.

?? Why include a failure story?
Interviewers distrust candidates with only triumphs. A real mistake with a clear fix and a changed habit shows honesty and growth.
:::

::: resources
- Article: [Tech Interview Handbook: behavioural interview](https://www.techinterviewhandbook.org/behavioral-interview/) · question lists by theme to build the grid
- Docs: [System design in this course](#design) · the design trade-offs your design stories can draw on
- Docs: [Data modeling in this course](#modeling) · modeling decisions that become trade-off stories
- Article: [Interview loops](#loops) · how rounds and scores combine
:::

## From Spark and Kafka work to stories

The second group is about material and delivery. The first topic shows how to extract defensible numbers from engineering work. The second gives worked stories of each type. The third covers the questions that follow, how depth changes with level and how to rehearse.

### Turning engineering work into before and after metrics

::: plain
A before-and-after photo is persuasive because the viewer can see the change without trusting you. A metric does the same job for a story. "It got faster" asks the listener to believe you. "From four hours to 38 minutes, measured on the same input" lets them check the claim for themselves.
:::

Engineers often have a good story and a weak result because they never captured the baseline. The fix is to know which numbers exist in Spark and Kafka work and where to find them, ideally before you change anything.

**Metrics that exist in this stack.**

| Theme | Before and after numbers | Where they come from |
|---|---|---|
| Runtime | Job or stage duration, p50 and p95 over many runs | Spark UI, history server, scheduler run history |
| Skew | Max task time or input versus median, in the stage's task summary | Stage page summary metrics (see [Performance method](#method)) |
| Shuffle and spill | Shuffle read and write bytes, spill to disk, GC time | Stage and executor tabs |
| Cost | Core-hours, node-hours, storage bytes, cloud or cluster bill | Resource manager accounting, cluster metrics |
| Freshness | End-to-end latency from event time to table or dashboard | Lag between event timestamp and commit time |
| Streaming health | Consumer group lag, batch duration against trigger interval, input versus processed rate | Streaming query progress, Kafka consumer group tools |
| Reliability | Incident count, mean time to detect and recover, failed runs per month | Pager history, post-mortems |
| Adoption and effort | Teams or jobs on the new path, hours of manual work removed | Catalog and ticket history |

**Capture the baseline first.** Before an optimization, save the Spark UI numbers for a representative run (screenshots or the event log) and write down the input size. Compare like with like: same date range, same data volume, same cluster. After the change, run enough times to rule out luck, and say which statistic you quote. If you only have a before-run from months ago, say so, and note what else changed (data growth, cluster resize). Honest caveats raise credibility.

**Connect technical numbers to business ones.** "Shuffle write dropped from 2.1 TB to 400 GB" is a good technical result. "...so the job finished before the 7 a.m. refresh and removed a daily manual rerun" is the result a manager or product partner will remember. Give both, in that order. A cost figure is the most portable: convert savings to a monthly cost or a number of nodes released, if you can defend it.

**Quantify incidents too.** For an outage, the numbers are time to detect, time to mitigate, time to full recovery, rows or users affected, and how many such incidents followed. "We detected it in 40 minutes because a customer reported it; after the change a lag alert detects the same condition in three minutes" is a strong result without any speed-up. The timeline in [Incident debugging](#incidents) gives you the vocabulary.

**Quantify design and mentoring work.** Influence is harder to count but still countable: number of jobs migrated to a shared template, review turnaround, onboarding time for new engineers, number of incidents a runbook was used in, or count of teams that adopted your library. If a number does not exist, say what you observed and be clear it is an observation.

> **Pitfall:** Reporting the best run as the result. If you quote "38 minutes", be ready for "was that typical?" Know the median and the worst case across a week, and say "typically about 40, worst case 55".

> **Tip:** Keep a work log: one line per week with what you changed and the numbers that moved. After a year you have a bank of defensible metrics without digging through dashboards.

::: deeper
**Attribution.** When several changes shipped together, say which part you can attribute. "The skew split accounts for roughly three quarters of the gain, the partition change for the rest, from running each change on its own" is a stronger claim than a combined figure. If you could not separate them, say that. The measure-first method in [Performance method](#method) and the plan reading in [Query patterns](#querypat) make this easy: a plan before and after shows which operator disappeared.

**Streaming numbers.** For a streaming job, a throughput number needs context: events per second per partition, number of partitions, batch duration against the trigger interval, and state size if it is stateful. A latency number needs a definition: from event time, from Kafka append time or from processing start. Stating the definition shows depth and pre-empts the usual follow-up.

**Cost per unit.** Cost per terabyte processed or per million events is more comparable than a bill, because data grows. If volume doubled while the bill stayed flat, the real saving is large. Interviewers who run platforms appreciate this framing.

**What not to quote.** Avoid vanity percentages with no base ("improved performance by 300%") and numbers you cannot trace to a source. A candid "I estimated this from the bill" beats a precise number you cannot explain.

> **Interview:** "How did you know it was an improvement?" Model answer: "I saved the stage metrics from three baseline runs on the same date range before changing anything: runtime around 4 hours, with the slowest task reading about 380 GB against a median near 1.2 GB. After the change I ran the same range five times: 36 to 41 minutes, and the slowest task read about 2 GB. I also compared output row counts and a checksum of the key columns, so I knew the result was identical. The cost figure comes from core-hours in the resource manager accounting, which fell about 70% for that job." The answer gives the method (baseline, repeat, validation) as well as the result.
:::

::: check
?? Why capture a baseline before optimizing?
Without a before measurement from the same input and cluster, the result cannot be defended, and the story loses its measurable arc.

?? Give two numbers that make an incident story concrete even without a speed-up.
Time to detect and time to recover (or rows affected), with the change in detection time after the fix.

?? Why quote median and worst case, not just the best run?
Interviewers ask whether the result was typical. Knowing the spread shows the number is trustworthy.
:::

::: resources
- Docs: [Spark web UI](https://spark.apache.org/docs/latest/web-ui.html) · the stage, executor and SQL tabs where baseline numbers live
- Docs: [Spark monitoring and instrumentation](https://spark.apache.org/docs/latest/monitoring.html) · history server and event logs for saved baselines
- Docs: [Structured Streaming monitoring](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#monitoring-streaming-queries) · query progress metrics
- Docs: [Kafka monitoring](https://kafka.apache.org/documentation/#monitoring) · consumer lag and broker metrics
- Article: [Performance method in this course](#method) · the measure-first routine
:::

### Worked example stories

::: plain
Reading about STAR is like reading about swimming. You learn it by watching a few complete strokes. Below are short model stories for each core type, each about two minutes spoken. They are illustrative: copy the shape, not the content.
:::

Each example is written as the candidate would say it, then followed by a note on why it works. Numbers are invented for illustration.

**1. Optimization.** "Our nightly sessionization over about 6 TB of clickstream had grown from 50 minutes to over four hours and was delaying the 7 a.m. dashboards. I owned the pipeline and had to get it under an hour without a bigger cluster. The stage page showed one task reading 380 GB while the median read 1.2 GB. A key count showed 31% of events had an empty user id after a new SDK release. Those rows cannot be sessionized, so I routed them to a separate path, raised shuffle partitions from 200 to 4,000 for the rest, and added a check on empty ids that alerts the SDK team. Runtime fell to 38 minutes and cost dropped about 70%. The SDK bug was fixed in a week because the alert made it visible."
*Why it works:* evidence (task time versus median), a root cause, a decision that removed work instead of adding hardware, and a prevention step.

**2. Incident.** "On a Monday morning a downstream team reported that an orders topic was hours behind. I was on call. Consumer lag had started growing at 02:10 after a deploy of a parser change. My first step was to separate cause from symptom: brokers were healthy, but the stream's batches were taking four times longer, and one executor was restarting with out-of-memory errors. The new parser built a large string per event. I rolled back the change, which stopped the growth within minutes, and the lag cleared about 90 minutes later by running above the normal rate. In the post-mortem we added a lag alert at 10 minutes of backlog, a memory regression check in staging, and a rollback runbook. Detection time for the same fault went from nearly five hours to under five minutes." See [Incident debugging](#incidents) for the triage order used here.
*Why it works:* a timeline, a ruled-out set of causes, mitigation before root cause, and prevention measured as detection time.

**3. Design trade-off.** "We needed near real-time order metrics. Exactly-once end to end was the obvious ask. I compared three options: a transactional streaming pipeline, at-least-once with an idempotent sink keyed on order id, and a micro-batch job every five minutes. The first needed transactional producers and a sink we did not have; the third, a micro-batch job every five minutes, could not meet a one-minute freshness target. I chose at-least-once with an idempotent merge. We accepted a small duplicate window in a staging table and a deduplicating view, in exchange for far simpler recovery. Latency came in at about 40 seconds and the on-call load stayed low. I documented the choice and the condition that would make us revisit it: a downstream consumer that could not tolerate a brief duplicate." For the broader reasoning see [System design](#design).
*Why it works:* alternatives named, the rejected ones explained, the accepted cost stated, and a trigger to revisit.

**4. Data correctness bug.** "Finance noticed a daily revenue figure about 1.2% above the source system. I traced it to retried task output that produced duplicate rows when a job was re-run after a partial failure, because the write was append-only. I fixed the write to replace the affected partition atomically, backfilled 40 days after validating each against the source, and added two checks: a row-count reconciliation and a uniqueness test on the order key, both blocking publication. The error has not recurred, and the checks caught a different schema change three months later."
*Why it works:* the story goes beyond the fix to tests that make recurrence loud.

**5. Migration.** "I led our move of about 120 jobs from an old Hive layout to Iceberg tables over two quarters. I grouped jobs by risk, started with read-only reporting jobs, and ran old and new in parallel with an automated comparison of row counts and column checksums per partition. I kept the old path alive for two weeks per wave so rollback was a flag, not a rebuild. We found three jobs where timestamps differed by timezone handling and fixed them before cutover. All waves finished with no customer-visible incident, and storage and small-file counts fell noticeably." The table-format reasoning is in the Data Engineering course on [lakehouse formats](index.html#lakehouse).

**6. Disagreement.** "A product manager wanted per-user metrics refreshed every minute. I measured that this would cost roughly four times the cluster for a dashboard viewed a few times a day. I did not simply say no. I brought the cost estimate and proposed a five-minute refresh for the main view plus an on-demand button for the account page. After a short discussion we agreed. Six months later the usage data showed almost nobody opened the one-minute view." I committed to the decision, and we revisited it when numbers changed.
*Why it works:* disagreement with data, an alternative offered, and commitment after the decision.

**7. Mentoring and influence.** "New engineers took about six weeks to ship a safe first pipeline. I wrote a project template with testing, alerting and a data-quality hook, ran a monthly review session, and paired with each new joiner on their first change. Time to a first production pipeline fell to about three weeks and the number of incidents from first pipelines dropped. Two other teams later adopted the template."

> **Pitfall:** Hero stories where nobody else appears. Real work involves other people. Mention the SDK team, the product manager, the colleague who reviewed the plan. It makes the story more believable and shows collaboration.

::: deeper
**Converting a technical story to a behavioural one.** An optimization story is a behavioural story when you add the people: who noticed, who you needed to convince, what you traded away, and what you taught afterwards. If your draft has no names or roles, it is probably a technical answer.

**Ambiguity and incomplete data.** For "a decision with incomplete data", the incident and design stories both fit. The key sentence is what you did to reduce uncertainty cheaply (a small experiment, a canary, a time-boxed spike) and what would have made you reverse.

**Customer and business impact.** Where possible, end on someone outside engineering: the analyst who no longer reruns the job, the finance report that is correct, the customer who stopped being affected. This is the "so what" interviewers look for at senior level.

> **Interview:** "What would you do differently?" Model answer, for the incident story: "I would have added the lag alert before the deploy instead of after. The signals existed, the consumer lag metric was already exported, but nobody owned a threshold. I would also have run the parser change against a replay of production traffic in staging, since the memory problem only showed with real event sizes." A good answer names a specific earlier action, not generic regret.
:::

::: check
?? What makes the design trade-off story strong?
Alternatives are named, the rejected ones are explained, the accepted cost is stated clearly, and there is a condition for revisiting the choice.

?? In the incident story, why mention what was ruled out?
It shows structured triage: separating cause from symptom and narrowing before acting.

?? How does a disagreement story avoid sounding combative?
Bring data and an alternative, accept the outcome, and show the decision was revisited with evidence later.
:::

::: resources
- Article: [Tech Interview Handbook: behavioural interview](https://www.techinterviewhandbook.org/behavioral-interview/) · more sample questions per theme
- Article: [Incident debugging in this course](#incidents) · triage order and post-mortem prevention
- Docs: [System design in this course](#design) · trade-off reasoning for design stories
- Docs: [Kafka documentation: delivery semantics](https://kafka.apache.org/documentation/#semantics) · background for exactly-once versus idempotent choices
- Docs: [Iceberg documentation](https://iceberg.apache.org/docs/latest/) · table-format background for migration stories
:::

### Follow-ups, levels and rehearsal

::: plain
A story is like a house tour: the guide shows the front, then the visitor opens doors. Follow-up questions are the visitor opening doors. If the rooms behind them are as tidy as the front, the visitor believes the whole house. Rehearsal is checking those rooms before the visit.
:::

**The follow-ups interviewers use.** They test whether a story is real and whether you can think. Most fall into a short list.

| Follow-up | What it tests | How to prepare |
|---|---|---|
| "What was your specific role?" | Ownership versus team credit | One sentence separating your part |
| "How did you measure that?" | Rigor | Baseline, method, repeat count |
| "What alternatives did you consider?" | Judgement | Two rejected options and why |
| "What went wrong?" | Honesty | One real mistake, not a disguised strength |
| "Who disagreed and how did you handle it?" | Collaboration | A named person, their argument, the outcome |
| "What would you do differently?" | Growth | A specific earlier action |
| "What happened next?" | Durability | Whether the fix lasted, a later data point |
| "How would it work at ten times the scale?" | Depth and foresight | The first thing that breaks |

**Handling a follow-up you cannot answer.** Do not bluff. Say what you know, what you would check, and why: "I do not remember the exact partition count, it was in the thousands; I chose it from the shuffle size per task, targeting a few hundred megabytes." Interviewers accept uncertainty far more readily than invented detail, and they usually probe the detail you hesitated on.

**Handling hostile or skeptical follow-ups.** A skeptical "that sounds easy" is a test of composure. Acknowledge the challenge, restate the constraint, and give a specific detail: "It looks simple in hindsight. At the time the hard part was that the key was null for a third of rows and nobody had noticed, so most of the work was proving it."

**Adapting stories by level.**

| Level | What the story should show | Typical scope |
|---|---|---|
| Mid-level | You solved a well-defined problem correctly and learned | A pipeline, a bug, one decision |
| Senior | You found the problem, chose among options, handled failure and cost, and helped others | A system, a quarter, a cross-team dependency |
| Staff and above | You changed direction or standards, influenced without authority, and the effect outlived you | Several systems or teams, a year or more |

The same story can be told at different levels by changing emphasis. For senior roles, put more weight on the options and the failure handling. For staff roles, begin with why the problem mattered to the organisation and end with what persisted after you left. For mid-level roles, depth of technical detail and clear learning matter more than organisational scope. See [Interview loops](#loops) for how bars differ by level.

**Rehearsal.** Say stories aloud, not in your head, because written and spoken versions differ. Time them. Record yourself once and listen for filler, vague words ("stuff", "various") and missing numbers. Practise with a friend who asks the follow-ups from the table. Do not memorise word for word, since recited stories sound false and collapse when interrupted. Memorise the skeleton: the opening line, the three key facts, the result. Two or three runs per story is enough, and one full mock loop is better than ten solo runs.

**The week before.** Re-read the resume and check every number. Re-read the latest Spark and Kafka release notes, since Spark ships on a regular cadence and an interviewer may ask about the current version. Practise drawing your main architecture on a whiteboard in a few minutes, with clear boxes and arrows; a clean diagram early sets up the design round well. Do a mock interview with peers or a paid service, and review the recording.

> **Pitfall:** Overfitting to the question. A recited story that ignores what was asked shows poor listening. Use the first sentence to connect: "The closest example is..." and adapt the emphasis.

> **Tip:** Prepare a ten-second version of each story. It is useful when time is short and as the opening line of the longer one.

::: deeper
**Reading the room.** If the interviewer nods and writes, continue. If they look at the clock or interrupt, shorten. If they ask a technical follow-up, they are interested, so give a detail and offer the whiteboard. Check at natural pauses: "Should I go deeper on the root cause or move on to the result?"

**Company-specific framing.** Some employers score every round against written principles (for example customer obsession, ownership, dive deep, bias for action, disagree and commit). Map each story to two or three, expect more than one story per round, and prepare for repeated probing on the same principle. Others probe ownership (did you go beyond the ticket), impact (did it matter) and collaboration. The principle names differ, and it is natural to reuse the company's own words.

**Remote and panel formats.** On video, keep answers slightly shorter and ask if the interviewer wants more detail, as they cannot read your face. In a panel, address the person who asked and glance at the others. Have the bank open for reference only if the format allows it, and do not read from it.

**After the interview.** Write down the questions and your weak answers the same day. Update the bank. The next loop will be easier, and weak answers often show a missing story.

> **Interview:** "Tell me about a time you disagreed with your manager." Model answer: "My manager wanted a hard deadline for a migration that I thought skipped validation. I did not argue the principle; I showed the previous migration's reconciliation error of about 0.4% and proposed a parallel run for two weeks on the three highest-value tables. We agreed on a shorter plan: one week in parallel, then cutover with a rollback flag. It slipped the date by five days. After cutover the comparison found a timezone difference we fixed before anyone saw it. I committed to the shorter plan even though I would have preferred longer, because the risk was bounded and the rollback was cheap." The answer shows data, a proposal, compromise, commitment and a result.
:::

::: check
?? How should you handle a follow-up you cannot answer exactly?
State what you do know, how you would find out or how you reasoned at the time, and avoid inventing detail.

?? How does the same story change for a staff-level loop?
Open with why it mattered to the organisation, stress influence across teams, and end with what persisted after you.

?? Why not memorise stories word for word?
Recited stories sound false and break when interrupted. Memorise the skeleton and the key numbers instead.
:::

::: resources
- Article: [Tech Interview Handbook: behavioural interview](https://www.techinterviewhandbook.org/behavioral-interview/) · question lists and preparation tips
- Article: [Interview loops in this course](#loops) · levels, scoring and logistics
- Docs: [Apache Spark news](https://spark.apache.org/news/index.html) · latest releases to read before the interview
- Blog: [Apache Kafka blog](https://kafka.apache.org/blog/) · release announcements and project news
- Docs: [Apache Kafka downloads and release notes](https://kafka.apache.org/downloads) · current versions and notable changes
:::

## Wrap-up

### Cheat sheet

| Idea | Rule of thumb |
|---|---|
| STAR | Situation, Task, Action, Result; Action is about half the answer |
| Length | Two minutes first, then let the interviewer dig |
| Numbers | One in the situation, one in the result, both defensible |
| "I" versus "we" | "We" for context, "I" for decisions |
| Story bank | Six to eight stories covering the core types, mapped to questions |
| Core types | Optimization, incident, design trade-off, correctness bug, migration, conflict, failure, mentoring |
| Baseline | Capture before changing; quote median and worst case |
| Business link | Pair the technical number with the outcome someone outside engineering cares about |
| Incident metrics | Time to detect, mitigate and recover; rows or users affected |
| Rejected options | Always know two alternatives you did not pick and why |
| Failure story | Real mistake, owned, with a changed habit |
| Unknown detail | Say what you know and how you reasoned; never bluff |
| Level | Mid: correct; senior: options and failure; staff: direction and legacy |
| Rehearsal | Aloud, timed, with follow-ups; memorise the skeleton |
| Resume | Know every number on it cold |

### Practice

::: try
**1. Write a result line.** Take one real project and write the one-sentence result with a before and after number and a business consequence. Then list where each number comes from.
:::
?? Answer to 1
A good line reads like: "Cut the nightly job from about four hours to under 40 minutes (median of five runs), so the 7 a.m. dashboards refresh on time and the daily manual rerun is gone." Sources would be the scheduler history for the before value, repeated runs for the after, and the ticket history for the rerun.

::: try
**2. Build a map.** List eight stories from your career and mark which of the core types and which questions each can serve. Find two types with no story.
:::
?? Answer to 2
A sensible result is a grid with at least one story per core type and two for optimization and incident. Gaps are usually failure and mentoring; fill them by mining post-mortems, review comments and onboarding documents.

::: try
**3. Production task: lag incident story.** A streaming job fell hours behind after a deploy. Outline a two-minute story using the incident structure, including what you ruled out and two measured results.
:::
?? A solution to 3
Situation: lag growing since 02:10 after a parser deploy. Task: on call, restore freshness. Action: brokers and sources healthy, batch time four times normal, one executor out-of-memory; rolled back, then cleared the backlog. Result: lag cleared in about 90 minutes; added a lag alert at 10 minutes and a memory regression check, cutting detection from nearly five hours to under five minutes. See [Incident debugging](#incidents) for triage order.

::: try
**4. Follow-up drill.** Pick one story and answer aloud, with a timer, five follow-ups: your role, how you measured, alternatives, what went wrong, what next.
:::
?? Answer to 4
Each answer should take under 30 seconds and include one fact. Any answer that needs more than a minute, or has no number or name, marks a gap to fix in the story page.

::: try
**5. Adapt by level.** Retell your best optimization story for a senior loop and for a staff loop. State what changes.
:::
?? Answer to 5
The senior version stresses evidence, rejected options and failure handling. The staff version opens with why it mattered across teams, adds how you influenced others and what standard or tool remained afterwards.

### What comes next

This is the last section of the course. To turn everything into a calendar of practice, return to the start with the [12-week roadmap](#plan), which schedules these sections week by week; rehearse your stories as the final step of each stage.
