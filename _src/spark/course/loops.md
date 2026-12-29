This section is for engineers who can already do the work of a data engineer and now have to get through a hiring loop: a sequence of conversations, each scored by a different person, that together decide an offer. It assumes the technical interview sections it points to and does not re-teach them: [Spark conceptual question bank](#qspark), [Streaming and Kafka question bank](#qstream), [Coding drills](#coding), [System design](#design), [Data modeling](#modeling) and [Product sense](#product). Behavioural preparation lives in [Experience stories and behavioural prep](#stories), and the calendar-style study schedule in [Study plan](#plan). This section is the map that tells you which of those to spend time on, and when.

**What you will be able to do afterwards**

- Describe the common loop formats (phone screen, onsite or virtual onsite, take-home, team match) and the round types inside them, and ask the recruiter the questions that remove guesswork.
- Say what each round evaluates, how the interviewer records a score, and how the scores are combined into a hire or no-hire decision.
- Explain what changes between mid-level, senior and staff expectations, and calibrate your answers and your stories to the level you are being considered for.
- Pick a preparation plan for the time you actually have (one week, four weeks, three months) and weight it by the rounds in your loop.
- Handle the logistics of the day, the follow-up message and the first negotiation conversation without damaging an otherwise good result.

**The mental model.** A loop is a sampling plan. The company cannot observe a year of your work, so it samples you in five to seven slices and asks each interviewer to fill in the same few lines: can this person do the job, can they grow, and would the team want to work with them. No single round is the interview. Strong candidates lose offers by leaving one slice weak (usually behavioural or modeling) and by treating the loop as a test of trivia rather than a test of judgement. Your job is to know the slices in advance, make sure no slice is empty, and show the same habits (clarify, reason aloud, check edge cases, name trade-offs) in every one of them.

[[fig:loops_loop]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more. Loop formats differ by company and change over time, so everything here describes common patterns, not any one company's process. **Confirm the exact rounds with your recruiter** and weight your time from their answer.

## The shape of a loop

The first group covers what you will meet and how it is judged. The first topic lists the stages from first contact to decision and the round types inside them. The second looks at the scoring side: what a round is looking for, how the notes turn into a number and how disagreement between interviewers is resolved.

### Loop formats and round types

::: plain
A hiring loop is like a driving licence process: a form and a short chat first, then a theory test, then a practical test on the road, then a conversation with the examiner about how it went. Each stage checks something different, and passing the easy ones early does not excuse the hard ones later. Knowing the stages in advance is simply knowing the route of the test.
:::

Most data engineering hiring at product companies and large enterprises follows one skeleton, with the details changing by company, team and year.

| Stage | Typical length | Who runs it | What it checks |
|---|---|---|---|
| Recruiter screen | 20 to 30 minutes | Recruiter or sourcer | Background, motivation, level, location, compensation range, notice period, visa |
| Technical screen | 45 to 60 minutes | One engineer | Basic SQL and Python (sometimes PySpark) under time pressure |
| Take-home or online assessment | 1 to 4 hours, sometimes timed | Automated or reviewed later | Working code, tests, clarity of a small pipeline or query set |
| Onsite or virtual onsite | 3 to 6 rounds of 45 to 60 minutes, one day or split | Several engineers, a manager | The round types below |
| Hiring manager conversation | 30 to 60 minutes | Manager of the hiring team | Scope, ownership, fit with the team and the problems it has |
| Team match or debrief | Days to weeks | Committee, recruiters | Decision and which team |

Inside the onsite, the round types repeat across companies even though the names vary.

- **SQL round.** Several questions of rising difficulty on one schema: joins, window functions, aggregations, null and duplicate handling, then query performance. See [Coding drills](#coding).
- **Coding round.** Python data manipulation (parse, group, merge, deduplicate) or, at some companies, classic data structures and algorithms. Ask which one; the preparation differs completely.
- **Data modeling round.** A product scenario ("model a ride-hailing or streaming service") turned into fact and dimension tables, keys, grain and history handling, followed by queries against your own model. See [Data modeling](#modeling).
- **System design round.** A batch or streaming pipeline with requirements, sizing, failure handling and cost. See [System design](#design).
- **Big data deep dive.** Spark and Kafka internals, tuning and incidents, common where the team runs large platforms. See [Spark conceptual question bank](#qspark) and [Streaming and Kafka question bank](#qstream).
- **Product sense round.** Defining metrics and diagnosing a metric movement; prominent in some loops that sit close to analytics. See [Product sense](#product).
- **Behavioural round.** Past experience told as specific stories. Some employers publish a values framework and assess it in every round; Amazon, for example, publishes its [Leadership Principles](https://www.amazon.jobs/content/en/our-workplace/leadership-principles) and says they guide its hiring, so stories for that employer should map to them. See [Experience stories and behavioural prep](#stories).

> **Tip:** Ask the recruiter five things in the first call: how many rounds and of which types, which language you may use, whether there is a take-home, whether the design round is whiteboard, shared document or a drawing tool, and who you will meet. Recruiters usually answer, and many will share a preparation guide on request.

> **Pitfall:** Assuming the loop matches a friend's or an old blog post. The same company changes its loop between teams and between years, and the same round name (for example "system design") can mean a data pipeline on one team and a service architecture on another.

**The same skeleton across company types.**

- *Large product company.* More rounds, a written rubric, a separate hiring committee, and often a team match after the offer decision.
- *Mid-size or late-stage startup.* Fewer rounds, a take-home or a pairing session on real code, and a decision made by the interviewers together within days.
- *Enterprise or services firm.* Often a longer technical screen heavy on tools and certifications, an architecture conversation, and a manager round focused on delivery and stakeholder handling.
- *Data platform vendor.* More internals depth: expect the deep dive to be the longest round.

::: deeper
**Why loops have a fixed shape.** Companies standardise rounds so scores are comparable across candidates and interviewers. Each round has a question bank, a rubric and a trained interviewer. That is why interviewers sometimes seem to follow a script: they are checking the same dimensions for everyone, and a rigid follow-up ("what if the input does not fit in memory?") is a rubric line, not a trap.

**Take-home versus live.** A take-home measures craft: structure, tests, readable code, a short README that states assumptions. It does not measure how you react to hints, so companies often follow it with a live review in which you extend your own solution. Treat the review as the real interview. Keep the take-home to the time limit even if it invites more; reviewers compare against what a candidate does in that time, and over-engineering reads as poor prioritisation.

**Pairing on real code.** Some teams replace the algorithm round with a session in which you and an engineer debug or extend a small pipeline repository. The skills scored are reading unfamiliar code, forming a hypothesis from a failing test, and communicating while typing. Practise by opening an unfamiliar open source job and explaining it aloud.

**Remote loops.** Virtual onsites add a shared editor or notebook, no execution in some cases (so you reason about output by hand), and the risk of a poor connection. Test the tool beforehand and have a second way to reach the recruiter.

> **Interview:** "How do you prepare when you do not know the loop?" Model answer: "I ask the recruiter for the round list and tools in the first call, then split my preparation by round type. If they will not share it, I assume SQL, a coding round, one design round, one deep dive on the stack in the job description and a behavioural round, and I weight the deep dive by what the posting emphasises. The job description is the best predictor of the deep dive: a posting that lists Kafka and Spark Structured Streaming will get questions on delivery guarantees and state."
:::

::: check
?? Name the five things worth asking the recruiter in the first call.
Which rounds and how many, which language you may use, whether a take-home exists, the format of the design round (whiteboard, document or drawing tool), and who you will meet.

?? Why should you not assume your loop matches a friend's?
Companies change loops by team and over time, and the same round name can mean different content, so the recruiter's description is the only reliable source.

?? What is the real interview in a take-home process?
The live review that follows, where you explain and extend your own solution and react to hints.
:::

::: resources
- Article: [Amazon Leadership Principles](https://www.amazon.jobs/content/en/our-workplace/leadership-principles) · official principles one employer publishes and assesses in its rounds
- Article: [Tech Interview Handbook](https://www.techinterviewhandbook.org/) · free, general guide to interview formats, preparation and negotiation
- Article: [Tech Interview Handbook: coding interview preparation](https://www.techinterviewhandbook.org/coding-interview-prep/) · structure of timed technical rounds
- Article: [Tech Interview Handbook: behavioural interview](https://www.techinterviewhandbook.org/behavioral-interview/) · how behavioural rounds are framed and scored
:::

### How each round is scored

::: plain
Think of a diving competition. Each judge scores the same dive on a few agreed criteria, writes a short justification, and the scores are combined. Nobody scores "the person". In a loop, each interviewer scores their own slice against a written rubric, and the decision is the combination of slices plus any red flags.
:::

After each round the interviewer writes feedback, usually within a day, before reading anyone else's. Typical forms have two parts: a **rating** on a small scale (strong no, no, lean no, lean yes, yes, strong yes, or a numeric equivalent) and **evidence notes** that say what the candidate did. The rating without evidence is weak; the notes are what a committee reads. Because interviewers write down specific moments, your job in every round is to produce moments worth writing down.

| Round | Main rubric lines | What produces a strong note |
|---|---|---|
| Recruiter screen | Motivation, level fit, communication | A clear two-minute story, realistic expectations, specific reasons for the team |
| Technical screen | Correctness, fluency, edge cases | A working answer on the first or second try, nulls and duplicates handled unprompted |
| SQL | Correct logic, window and join fluency, performance awareness | Stating grain first, handling ties and nulls, then explaining the plan or index you would want |
| Coding | Correctness, complexity, readable code, tests | Clarify, brute force first, then improve, then test with a tiny input aloud |
| Modeling | Grain, keys, history handling, query fit | Declared grain, slowly changing dimension choice, a query that proves the model works |
| System design | Requirements, components, scale, failure, cost | Numbers on the board, explicit trade-offs, a failure and replay story |
| Deep dive | Mechanism, precision, evidence | Defaults, failure modes and a real incident with a measurement |
| Product sense | Metric definition, diagnosis method | A tree of causes, a check for each, a decision rule |
| Behavioural | Ownership, conflict, judgement, results | A specific story, your own role, a measured outcome, a lesson |
| Hiring manager | Scope, motivation, team fit | Questions about the team's real problems and a credible first ninety days |

**How scores combine.** Two patterns dominate. In a *consensus debrief*, interviewers and the hiring manager meet, share ratings and discuss; one strong no with evidence can sink a loop, while a single weak round with an otherwise strong set is often forgiven if the weak round is not the core skill for the job. In a *committee model*, the written feedback goes to people who did not interview you, who look for consistent evidence and a level recommendation. Either way, consistency across rounds is worth more than one brilliant round, and a clear red flag (dishonesty, disrespect, an unsafe approach to production data) outweighs technical strength.

**Signals that help in every round.**

- Clarify the problem and restate it before solving.
- Give a simple correct answer first, then improve it.
- Think aloud so the interviewer can credit partial reasoning and give hints.
- Check edge cases unprompted: nulls, duplicates, ties, empty input, late data, a key that changes.
- Manage time: a complete simple solution beats an unfinished elegant one; list the improvements you would make.
- Take a hint gracefully. Interviewers record how hints were used; using one well is neutral or positive, ignoring one is negative.

> **Pitfall:** Treating a hint as a failure and going silent. A hint usually means you are on the right path and the interviewer wants you to continue. Say what you now understand and keep going.

::: deeper
**Hire, no hire and the bar.** Many companies calibrate against a "bar": the level of the median person already doing the job at that level. Interviewers are trained to ask whether you would raise it. That explains why "good" is not enough in feedback; they look for the specific behaviour that clears it.

**False negatives are accepted.** A loop is designed to avoid hiring a wrong person, not to find every right one, so strong candidates are sometimes rejected on a bad slice. The practical response is to reduce variance: prepare the round types you are weakest at and rehearse on timed mocks rather than hoping the strong rounds compensate.

**Written feedback is read months later.** Notes such as "needed hints on window frames" or "did not check duplicates" are concrete. Notes such as "seemed good" are not. Concrete positive evidence is the product of narrating your checks aloud.

**Rubric drift between interviewers.** Two interviewers can score the same answer differently. A debrief reduces this by asking for evidence, which is another reason to say your reasoning aloud instead of only writing the answer.

> **Interview:** "A round goes badly midway. What do you do?" Model answer: "I name it calmly, pause, and restate the problem from the top. Most bad rounds come from a wrong assumption early, so I check the assumption with the interviewer, fix the approach and finish a simpler version. A recovered round is scored on the recovery; an abandoned one is scored on the failure. I also do not carry it into the next round: each interviewer scores only their slice."
:::

::: check
?? What two parts does a typical interview feedback form have?
A rating on a small scale and evidence notes describing what the candidate did; the notes carry the weight in a debrief.

?? Why does consistency across rounds matter more than one brilliant round?
Debriefs and committees look for repeated evidence of the same strengths, and a clear no with evidence in one round can outweigh a strong round elsewhere.

?? How should you treat a hint?
As a sign you are close: say what it tells you and continue, because interviewers record how hints were used.
:::

::: resources
- Article: [Tech Interview Handbook](https://www.techinterviewhandbook.org/) · general guidance on how interviews are evaluated
- Article: [Tech Interview Handbook: behavioural interview](https://www.techinterviewhandbook.org/behavioral-interview/) · evidence-based answering and rubric lines
- Book: [Designing Data-Intensive Applications](https://dataintensive.net/) · standard reference behind many design and deep dive rubrics
- Article: [Tech Interview Handbook: coding interview preparation](https://www.techinterviewhandbook.org/coding-interview-prep/) · how timed technical answers are judged
:::

## Level and preparation

The second group turns the map into a plan. Levelling decides which version of every question you get and which bar your answer is compared with. Preparation plans then convert the rounds and the level into hours, because the right plan depends far more on the calendar than on the topic list.

### Levelling: mid, senior and staff

::: plain
Imagine three people hired to look after a garden. One waters and weeds the beds they are shown. One plans the whole season, picks what to plant and teaches the first one. The third decides how the neighbourhood's gardens share water and tools. All three know gardening; what differs is the size of the area they are trusted to decide for. Levels in data engineering work the same way: the knowledge overlaps, the scope of ownership does not.
:::

Companies name levels differently, but three bands are common: **mid-level** (often "engineer II" or similar), **senior** and **staff** (and above). The loop is similar across bands; the *bar* and the *question depth* change. The interviewer's final feedback usually includes a level recommendation, so a strong candidate can be placed below the level they applied for, or above it.

[[fig:loops_levels]]

| Dimension | Mid-level | Senior | Staff |
|---|---|---|---|
| Scope | A well-defined task or a pipeline | A system or a product area across a quarter or more | Several systems or teams, multi-quarter direction |
| Autonomy | Needs clear requirements, asks for review | Clarifies ambiguity, drives delivery alone | Finds the problem worth solving, defines success |
| SQL and coding | Correct and clean on the first or second attempt | Correct, handles edge cases and performance unprompted | Quick and correct, then discusses data contracts and reuse |
| Design | Reasonable components for stated requirements | Requirements, sizing, failure modes, cost, trade-offs | Multi-team constraints, migration path, build versus buy, org cost |
| Internals | Knows how the tools behave | Explains why, with defaults and failure modes | Predicts system behaviour at scale and ties it to cost and operations |
| Behavioural | Delivers well within a team | Leads a project, resolves conflict, mentors | Influences without authority, sets standards, grows other leaders |
| Failure handling | Fixes with help | Owns incidents, writes the post-incident review | Prevents classes of incident, designs for operability |

**What changes round by round.**

- *SQL and coding.* At every level the correct answer is table stakes. Senior candidates are expected to raise duplicates, nulls, ties and performance without being asked. Staff candidates finish quickly and spend the remaining time on how the query would run on a large table.
- *System design.* The same prompt ("design a clickstream pipeline") gets different bars. A mid-level answer lays out sensible components. A senior answer starts with requirements, estimates volume and latency, and says what breaks and how the pipeline recovers. A staff answer adds how teams consume the data, how schemas evolve, what it costs, and how the migration from the current system proceeds.
- *Deep dive.* Mid-level: correct description of a mechanism. Senior: the mechanism plus defaults, trade-offs and a debugging method. Staff: the system-level consequences, such as storage sizing, cost and tenant isolation.
- *Behavioural.* Questions may be identical; the expected scope of your story is not. A mid-level story about fixing a failing job is fine. A senior story shows you chose among options and led others. A staff story shows direction changing because of your work.

> **Tip:** Pick stories and examples for the level you target, then add one level of scope. If you have only small stories, find the largest decision inside them (why this tool, why this partitioning, why this retry policy) and tell that.

> **Pitfall:** Answering a senior question with a mid-level answer delivered confidently. Interviewers listen for what the candidate leaves out. A design answer without failure handling or numbers reads as mid-level even if the diagram is excellent.

**Down-levelling and up-levelling.** If the recruiter says the loop is for one level and the feedback suggests another, you may receive an offer at the lower level, a conversation about the level, or a second round. Ask early which level the role is for and which expectations the company publishes. Level affects pay, scope and the next promotion cycle more than a small difference in salary does, so a lower level with a higher number is usually a worse trade.

::: deeper
**Signals of scope in an answer.** Interviewers look for specific phrases of ownership: "I decided", "I measured", "we chose X over Y because", "I would not build this". Vague "we" language without a personal decision makes it hard to score you above the minimum. Use "we" for the team result and "I" for your choices, and be ready to say what you did if the interviewer asks.

**Breadth versus depth by level.** Mid-level loops are broad and shallow across SQL, coding and one design. Senior loops go deeper in one or two areas, often the stack in the job description. Staff loops add a round on influence, technical strategy or an architecture review; some include a presentation of a past project to engineers from other teams. Prepare a ten minute talk with problem, options considered, decision, result and what you would change.

**Staff scope is often about ambiguity.** A staff-level design prompt may be deliberately underspecified ("the analytics data is untrustworthy; fix it"). The candidate is scored on how they structure the problem: who the consumers are, what trust means (freshness, completeness, correctness), where it breaks and which small step proves the direction. Delivering a full architecture before agreeing on the problem is a typical failure.

**Managers.** Engineering manager loops for data teams share the behavioural and design rounds but add people management, hiring, planning and cross-team negotiation. They are out of scope here, but the same skeleton applies.

> **Interview:** "What distinguishes a senior from a staff data engineer?" Model answer: "A senior engineer owns a system and delivers it reliably: they clarify requirements, make trade-offs and handle incidents. A staff engineer owns a problem that spans systems or teams: they decide which problem is worth solving, align the teams that must change and create standards that outlast their own projects. In practice a senior answers 'how should this pipeline be built', a staff answers 'should we have this pipeline, who consumes it, and what do we stop doing so it succeeds'."
:::

::: check
?? Which two things typically change between levels in the same loop?
The bar for each answer (scope, autonomy, unprompted edge cases and trade-offs) and the depth of the follow-ups; the round types are mostly the same.

?? What makes a design answer read as mid-level even with a good diagram?
Missing requirements, numbers, failure handling and cost.

?? Why can an offer at a lower level with higher pay be a bad trade?
Level sets scope, future pay bands and the promotion path, which compound more than a small salary difference.
:::

::: resources
- Article: [Tech Interview Handbook](https://www.techinterviewhandbook.org/) · includes guidance on levels and what is expected at each
- Article: [Tech Interview Handbook: behavioural interview](https://www.techinterviewhandbook.org/behavioral-interview/) · scope and ownership in stories
- Book: [Staff Engineer: Leadership beyond the management track](https://staffeng.com/book) · what staff-level scope means in practice
- Article: [StaffEng guides](https://staffeng.com/guides/what-do-staff-engineers-actually-do) · the archetypes of staff-level work
:::

### Preparation plans by time available

::: plain
Preparing for a loop is like training for a race you may have to run next week or next season. With a week you tune and rest, not build new fitness. With three months you can build base, then speed, then rehearse the race. The common mistake is training the same way whatever the calendar says.
:::

The plan depends on three inputs: the **days you have**, the **rounds in your loop**, and your **weakest slice**. Everything else is detail.

| Time available | Goal | Allocation |
|---|---|---|
| 1 week | Remove weak spots, rehearse | Day 1 map the loop; days 2 to 5 timed drills on the two weakest rounds; day 6 two mocks; day 7 rest and review notes |
| 4 weeks | Cover every round once, then rehearse | Week 1 SQL and coding; week 2 modeling and design; week 3 internals and stories; week 4 mocks and review |
| 3 months | Build depth and a story bank | Month 1 fundamentals and gaps; month 2 depth, one project per round type; month 3 weekly mocks and applications in parallel |

**A weekly rhythm that works.** Four to six hours of focused work usually beats a longer unfocused session. Split a week into drills (timed, small), study (reading and notes) and mocks (full length, with a partner or recorded). Every second weekend, review your error log, which is a list of what you got wrong and why, and rewrite the answers.

**Weight by round.**

- If the loop has a **deep dive**, internals and failure stories are where you stand out; rehearse incident drills from [Spark conceptual question bank](#qspark) and [Streaming and Kafka question bank](#qstream).
- If it has **modeling and product sense** rounds, practise them as much as SQL; they are often the deciding rounds because fewer candidates prepare them.
- If it has **algorithm coding**, budget separate time for data structures and algorithms; see [Coding drills](#coding). Data engineers who prepare only SQL often struggle here.
- **Behavioural** preparation is never optional: five to seven stories, each with situation, task, action, result and lesson, mapped to the common themes and to any published values framework. See [Experience stories and behavioural prep](#stories).

**Mocks.** Do at least three timed mock interviews per round type. Timing and talking while thinking are skills of their own and only improve by practice with an audience. Ask the partner to score you on the rubric lines from the previous topic and to interrupt with follow-ups. Record a mock and listen to it once; most candidates discover filler words, long silences and answers that start with context instead of the claim.

**Questions to ask each interviewer.** Prepare them in advance; they show seniority and give you information. Good ones: how big the data is and how it is consumed, who owns data quality, how the on-call rotation works, how the team measures reliability, what the last major incident was and what changed afterwards, and what the first ninety days look like. Avoid questions you could answer from the careers page.

**The final week.** Stop learning new material two days before. Skim the latest Spark and Kafka release notes so a version question does not surprise you, reread your error log and stories, and do one light mock. Sleep matters more than another practice problem.

> **Tip:** Keep a one-page sheet per round type: the frame to follow, the three mistakes you personally make, and two or three numbers you want to quote. Reread it before each round.

> **Pitfall:** Spending the whole plan on the strongest topic because it feels productive. Score the weak rounds first. A candidate at 80 percent in every round usually beats one at 100 and 40.

::: deeper
**Spaced practice.** Re-attempt problems you missed after one day, one week and one month. A missed SQL window question you can now solve in two minutes is evidence of progress; one you still miss goes back into the list. This is more efficient than doing new problems at the same pace.

**Parallel loops.** Running several processes in parallel gives practice, comparison for negotiation and some insurance. Schedule the most important company last among the first batch, after the warm-up interviews have fixed your rough edges. Do not interview at a company you would not join just for practice if it blocks you from a later application there, since many companies enforce a cool-down period after a rejection.

**Working while preparing.** Reserve fixed blocks (early morning or one weekday evening) and protect them; irregular, long cramming sessions near the interview decay faster. If you must choose, cut study before mocks.

**When the loop is a day away.** Re-solve two easy problems for fluency, read your stories once, check the logistics (below) and stop. Anxiety makes new material stick poorly, and confidence comes from recent successes.

> **Interview:** "You have two weeks and a loop with SQL, design, a Spark deep dive and a behavioural round. How do you plan?" Model answer: "I would spend three days on SQL drills with timing because it is the screen that ends loops early, four days on the Spark deep dive by writing out the incident and tuning stories with measurements, three days on one design problem practised aloud twice, and two days on behavioural stories. The remaining days are for mocks and rest. I would weight the deep dive by the job description and skip anything the loop does not include."
:::

::: check
?? Which three inputs determine your plan?
Days available, the rounds in your loop and your weakest slice.

?? How many timed mocks per round type, and why?
At least three, because timing and thinking aloud are skills that improve only with practice and feedback.

?? What should the final two days contain?
Light review, stories and logistics, with no new material and enough sleep.
:::

::: resources
- Article: [Tech Interview Handbook](https://www.techinterviewhandbook.org/) · study plans by time available
- Article: [Tech Interview Handbook: coding interview preparation](https://www.techinterviewhandbook.org/coding-interview-prep/) · study plan templates and drilling advice
- Docs: [Apache Spark release notes](https://spark.apache.org/releases/) · skim the latest in the final week
- Docs: [Apache Kafka documentation](https://kafka.apache.org/documentation/) · release and upgrade notes for version questions
:::

## The day and the aftermath

The last group covers what happens around the interviews: the practical side of the day itself, then the follow-up, the offer and the first negotiation conversation.

### On-site day logistics

::: plain
An interview day is like a long exam day. The syllabus is learnt already; what separates a good day from a bad one is whether you slept, ate, found the room and had a pen. Removing small surprises leaves all your attention for the questions.
:::

**Before the day.**

- Confirm the schedule, the interviewers' names and roles, the tools (shared editor, notebook, drawing tool) and the dial-in or address. Ask whether code is executed, whether you may search documentation and which language is allowed.
- For a virtual loop, test the camera, microphone, network and the shared editor on the same laptop, and have a phone hotspot ready. Close notifications. Use a plain background and keep water within reach.
- For an in-person loop, plan the route with margin, bring identification if the site requires it, a charged laptop if you may use one, and a notebook and pens for the design rounds.
- Prepare a short introduction (about 60 to 90 seconds): your current role, the work most relevant to this team, and why this team. You will give it several times.
- Print or save your own notes: stories, one-page sheets, questions for each interviewer. Check whether you are allowed to look at them; if not, memorise the first line of each story.

**During the day.**

- Arrive or join early, and treat everyone you meet, including coordinators, as part of the evaluation.
- Between rounds there is a short break. Drink water, write two lines about what just happened, and reset. Do not replay a weak round in the next one.
- Start each round by confirming the format: "Should I write runnable code, or pseudocode first?" and, in design rounds, "May I clarify the requirements?"
- Use a consistent structure: clarify, state assumptions, give a simple solution, improve, test with a small example, summarise.
- If the interviewer is silent, narrate. If you are stuck, say what you have tried and ask a focused question.
- Keep track of time. In a 45 minute round, aim for five minutes of clarifying, twenty of the main answer, ten of follow-ups and five of your questions.
- Lunch with an engineer is usually not scored by a rubric but is still observed. Be curious and polite and avoid overlong stories.

**At the end of each round.** Ask one question you prepared and listen to the answer; do not use it as a request for feedback on the interview itself, which most interviewers are not allowed to give. Thank the person briefly.

> **Tip:** The first five minutes of each round set tone. A one-sentence restatement of the question and one clarifying question show structure before any content.

> **Pitfall:** Using the break to look up what you got wrong in the previous round. It rarely changes the outcome and costs focus for the next round.

::: deeper
**Whiteboard, shared document or tool.** For design rounds, prepare a repeatable drawing order: sources on the left, storage and processing in the middle, consumers on the right, then annotations for volumes, latency and failure points. With a shared document, practise writing a numbered outline and a tiny diagram in text. With a tool such as a collaborative whiteboard, learn its shortcuts before the day.

**Coding without running.** Some rounds do not execute code. Practise tracing small inputs by hand and stating the output. Talk through edge cases first so the interviewer sees them even if you run out of time.

**Accommodations.** If you need extra time, a quiet space or a specific format, ask the recruiter in advance. Companies handle such requests routinely and a request made early costs nothing.

**Energy.** A five round day is long. Eat protein at lunch, avoid a heavy meal, and take a few minutes outside if the schedule allows. Plan the evening after the interviews for rest; writing a thank-you message is for the next morning.

**Interviewers' constraints.** Interviewers are usually running their own work alongside interviews and have a fixed time for feedback. A calm candidate who keeps to time makes the interviewer's job easy, and this is rarely invisible in the notes.

> **Interview:** "Your laptop fails five minutes into a virtual round. What do you do?" Model answer: "I tell the interviewer immediately, switch to my phone for audio, and give the recruiter's number or email so they can reschedule if needed. I propose continuing verbally or restarting the shared editor from the phone. Staying calm and communicating is part of what is scored, and most interviewers respond by extending the round or rescheduling."
:::

::: check
?? Name three things to confirm before an interview day.
The tools and format (editor, drawing tool, whether code runs), the language you may use, and the schedule with the interviewers' roles.

?? How should you spend a break between rounds?
Rest, drink water, note two lines about the last round and reset; do not replay or look up answers.

?? How should you structure the 45 minutes of a typical round?
About five minutes of clarifying, twenty on the main answer, ten on follow-ups and five for your questions.
:::

::: resources
- Article: [Tech Interview Handbook](https://www.techinterviewhandbook.org/) · interview day preparation and mindset
- Article: [Tech Interview Handbook: behavioural interview](https://www.techinterviewhandbook.org/behavioral-interview/) · the opening introduction and story delivery
- Article: [Tech Interview Handbook: coding interview preparation](https://www.techinterviewhandbook.org/coding-interview-prep/) · running a timed round
- Article: [Tech Interview Handbook: negotiation](https://www.techinterviewhandbook.org/negotiation/) · what to settle in writing after the day
:::

### Follow-ups, offers and negotiation basics

::: plain
Negotiating is like buying a house after the inspection has passed: both sides want the deal, and the open questions are price and terms. A calm, informed, polite conversation usually gets a better result than either accepting immediately or making demands.
:::

**After the loop.**

- Send a short thank-you message to the recruiter within a day, and, if you wish, to the interviewers. Mention one specific thing you enjoyed learning. Keep it short; it is courtesy and never changes a score.
- Ask the recruiter when to expect a decision. A typical gap is a few days to two weeks; longer usually means a committee or team match.
- If you are waiting and have other processes, tell the recruiters honestly where you are and when your deadlines fall. This speeds responses without pressure tactics.
- If rejected, ask politely whether any feedback can be shared. Many companies cannot give detail, but a recruiter sometimes gives the broad category (for example design depth). Then record your own notes from memory within a day and update the error log.

**The offer.** A typical offer is a package: base salary, a bonus target, equity (with a vesting schedule and cliff), a sign-on payment, benefits and a start date. Ask for the written offer with all components, the level, and the expiry date. Compare offers on **total annual value** (base plus bonus plus the equity that vests in a year, discounted if the equity is illiquid) and on non-cash items: scope, team, on-call load, learning, location and growth.

| Component | Question to ask | Common lever |
|---|---|---|
| Base salary | What is the range for this level? | Competing offers, scope, market data |
| Bonus | Is the target typical or guaranteed? | Rarely changes, ask for the history |
| Equity | Vesting schedule, cliff, refresh grants, liquidity | Size of the initial grant |
| Sign-on | Is it one-time or clawed back? | Often used to bridge forfeited pay |
| Level | Which level, and what is the promotion path? | Evidence from the loop, scope of the role |
| Start date, location, remote policy | Is it written into the offer? | Flexible, ask early |

**Negotiation basics.**

1. Express enthusiasm first. Say you would like to join and want to resolve a few details.
2. Do not state a number first if you can avoid it; ask for the range for the level. If the question is unavoidable, give a researched range anchored on your target, not your current pay. In some regions employers must disclose ranges or may not ask for salary history; check local rules.
3. Negotiate the whole package, not only the base. Equity, sign-on and level often move more than base.
4. Use evidence: market data for the level and location, a competing offer in writing, and the scope you will own.
5. Ask for time. A few days to decide is normal; be clear about your other deadlines.
6. Get the final terms in writing before you resign or turn down other processes.
7. Stay courteous: the recruiter is usually on your side of the table and will argue for you internally if you give them reasons.

> **Pitfall:** Accepting verbally on the call and negotiating afterwards. Once you have said yes, the leverage is gone. Say "thank you, I would like to review it in writing" and take time.

> **Tip:** Bring one number to the conversation that is your real target total and one that is your walk-away. Never reveal the second.

::: deeper
**Competing offers.** A competing offer helps most when it is for a comparable level and in writing. Do not invent offers; recruiters verify and the damage to trust is hard to repair. If you have no offer, an active process in a final stage is still useful context.

**Equity details.** Ask what the grant is denominated in (shares or dollar value), the valuation or current price, the vesting schedule, the refresh policy, the exercise window for options in a private company, and what happens on departure. Equity in a private company is illiquid; weigh it accordingly.

**Level and compensation bands.** Companies keep bands per level, with a midpoint. Moving up a level, if the loop supports it, shifts the whole band. If the loop suggests a lower level than you wanted, ask what evidence would support the higher one and whether a review after a set time is possible, in writing if agreed.

**Notice periods and restrictions.** Notice periods, garden leave, non-compete clauses and intellectual property assignments differ by country and contract. Read yours before accepting, and plan the start date around them.

**Declining well.** If you decline, do so promptly and kindly, and thank the people involved. The data engineering community is small, and recruiters and managers move between companies.

> **Interview:** "The recruiter asks for your current salary and expectations. What do you say?" Model answer: "I would say I am focused on the role and the scope, and that I would like to understand the range for this level before giving a number. If pressed, I give a range based on market data for the level and location with my target near the middle, and say I am flexible on the mix of base, bonus and equity. I do not anchor on my current pay, which reflects a different employer and level."
:::

::: check
?? What should you do when an offer is made on the phone?
Express enthusiasm, ask for the full package in writing with level, components and expiry, and take time to review before answering.

?? Why negotiate more than base salary?
Equity, sign-on and level often have more room and more long-run value than base alone.

?? How do you compare two offers?
By total annual value (base, bonus, vesting equity discounted for liquidity) and non-cash factors such as scope, team, on-call, growth and location.
:::

::: resources
- Article: [Tech Interview Handbook](https://www.techinterviewhandbook.org/) · includes salary negotiation guidance
- Article: [Tech Interview Handbook: negotiation](https://www.techinterviewhandbook.org/negotiation/) · scripts and principles for the offer conversation
- Article: [Amazon Leadership Principles](https://www.amazon.jobs/content/en/our-workplace/leadership-principles) · an example of a published values framework to map follow-up and stories to
- Book: [Staff Engineer: Leadership beyond the management track](https://staffeng.com/book) · level and scope framing for the level conversation
:::

## Wrap-up

### Cheat sheet

| Question | Answer |
|---|---|
| First thing to do | Ask the recruiter for rounds, language, tools and any take-home |
| Typical stages | Recruiter screen, technical screen, onsite rounds, hiring manager, debrief |
| Common rounds | SQL, coding, modeling, system design, deep dive, product sense, behavioural |
| Who scores | Each interviewer on a rubric; ratings plus evidence notes |
| What decides | Consistent evidence across rounds, no clear red flag, level fit |
| Signals in every round | Clarify, simple first, think aloud, edge cases, time, use hints |
| Mid-level bar | Correct and clean work on a well-defined task |
| Senior bar | Owns a system, raises edge cases, trade-offs and failures unprompted |
| Staff bar | Chooses the problem, aligns teams, sets standards, ties internals to cost |
| One-week plan | Map, drill weak rounds, two mocks, rest |
| Four-week plan | SQL and coding, modeling and design, internals and stories, mocks |
| Three-month plan | Fundamentals, depth by round, weekly mocks and applications |
| Mocks | At least three timed per round type, recorded once |
| Day logistics | Confirm tools, test setup, sleep, introduction, time per round |
| After the loop | Thank-you within a day, ask for timeline, log notes |
| Negotiation | Enthusiasm, range for the level, whole package, evidence, written terms |

### Practice

::: try
**1. Map a loop.** A recruiter says only: "You will have a phone screen, then five rounds on one day." Write the questions you ask in the next message and the default plan you assume if the answers do not come.
:::

?? Answer to 1
Ask: which round types and lengths; whether one is a Spark or Kafka deep dive and one a system design; the language allowed for coding and SQL; whether a take-home exists; the design round format; who the interviewers are; the level. Default assumption: SQL and Python screen, then SQL, coding, one data modeling or product round, one pipeline design, one behavioural and a hiring manager conversation. Weight the Spark or Kafka deep dive by the job description.

::: try
**2. Plan four weeks.** You work full time, have eight hours a week and a loop with SQL, design, deep dive and behavioural rounds. Your weakest round is design. Write the weekly plan.
:::

?? A solution to 2
Week 1: SQL timed drills (three hours), one design problem outlined (three hours), stories list started (two hours). Week 2: two full design problems aloud with a mock partner (four hours), deep dive notes on the engine in the posting (four hours). Week 3: incident and tuning stories with measurements (three hours), behavioural stories drafted and rehearsed (two hours), one more design (three hours). Week 4: three mocks (design, SQL, deep dive) and review of the error log, light reading of release notes, rest the last two days.

::: try
**3. Level the answer.** A candidate describes a pipeline they built: Kafka to Spark to a table, with retries. Rewrite the answer so it reads as senior, then as staff.
:::

?? A solution to 3
Senior: state the requirements (latency, volume, delivery guarantee), the failure modes (duplicate delivery, late data, a poisoned message), how they were handled (idempotent writes, a dead letter topic, a watermark), and the measurement after launch. Staff: add who consumes the table and how schema changes are communicated, what the pipeline cost and how it was reduced, how it was migrated from the previous system and which standard or template other teams reused.

::: try
**4. Respond to an offer.** The recruiter calls with an offer: base and equity, level lower than you wanted, decision requested in three days. Write what you say on the call and in the next email.
:::

?? A solution to 4
On the call: thank them, say you are excited, ask for the offer in writing including level, bonus, equity vesting and sign-on, and say you will respond by the date after reviewing. In the email: ask what evidence would support the higher level and whether a review after six months is possible, share market data for the level, ask whether base, equity or sign-on can move, and mention your other deadline honestly. Do not accept or decline before the written terms are in hand.

### What comes next

Behavioural rounds appear in every loop and are the round most candidates under-prepare, so the next section, [Experience stories and behavioural prep](#stories), shows how to build a bank of specific stories, map them to common themes and any published values framework, and tell them in about two minutes each. Use the level table from this section to decide how much scope each story needs to show.
