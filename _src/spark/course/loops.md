This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Know the format before you prepare

::: plain
Data engineering loops differ by company and change over time, so treat the descriptions here as typical patterns, and **confirm the exact rounds with your recruiter**. Recruiters usually share the round types, the language you may use, and sometimes a preparation guide. Then weight your remaining preparation time by round.
:::



### Typical rounds

| Round | What happens | How to prepare in this guide |
|---|---|---|
| Recruiter screen | Background, motivation, logistics | Your story and numbers |
| Technical screen | 45-60 minutes of SQL and Python data manipulation | Coding drills, SQL lessons |
| SQL | Several progressively harder questions on one schema: joins, windows, edge cases, performance | Joins, aggregations, SQL, coding drills |
| Coding | Python data wrangling, or classic algorithms (more emphasis on algorithms at some companies, such as Google) | Coding drills; a separate DSA plan if algorithms are expected |
| Data modeling | Design tables for a product, then query them | Data modeling lesson |
| System design | Batch or streaming pipeline with sizing and failure handling | Design lesson, pipelines lesson |
| Big data deep dive | Spark and Kafka internals, tuning, incidents (common at companies running large platforms, such as Uber, Netflix, Databricks, Confluent, Apple) | Internals, tuning, failures, Kafka parts |
| Product sense | Metrics definition and diagnosis (prominent in Meta-style loops) | Product sense lesson |
| Behavioural | Past experience; at Amazon, Leadership Principles are assessed in every round | Stories lesson |

### Weighting your preparation

- If the loop has a **deep dive**, internals and failures are where you stand out; rehearse incident drills.
- If it has **product sense and modeling** rounds, practise those as much as SQL: they are often the deciding rounds.
- If it has **algorithm coding**, budget separate time for classic data structures and algorithms (see the Python topic map linked from the home page).
- **Behavioural** preparation is never optional; vague stories sink strong technical performances.

### During the interview

- **Clarify** before solving; state assumptions out loud.
- **Think aloud**: interviewers grade your reasoning, not just the final answer.
- **Check edge cases** without being asked: nulls, duplicates, ties, empty input, late data.
- **Manage time**: a complete simple solution beats an unfinished perfect one; mention the improvements you would make.
- **Ask good questions at the end**: data scale, ownership, on-call, how the team measures data quality. It signals seniority.

### A checklist

- Asked the recruiter for round types, language and any preparation material.
- Three timed mocks per major round type.
- Five stories prepared and rehearsed (see the next lesson).
- Latest Spark and Kafka release notes skimmed in the final week.
- Questions for each interviewer prepared.

### Check yourself

::: check
?? What should you ask the recruiter?
Which rounds the loop contains, what language you may use, and whether there is preparation material.

?? Which rounds often decide offers in Meta-style data engineering loops?
Data modeling and product sense, alongside SQL.

?? What does "think aloud" achieve in a technical round?
It shows your reasoning and lets the interviewer give hints and partial credit.

?? How many mock interviews should you aim for?
About three timed mocks per round type.
:::

## Typical rounds

The essentials of this area, one topic at a time.

### Recruiter screen and a technical phone screen (SQL and Python, sometimes PySpark)

Usually 45 to 60 minutes of SQL and Python data manipulation.

### SQL round: joins, windows, aggregations, edge cases, query performance

Expect several progressively harder questions on one schema.

### Coding round: Python data manipulation or DSA (stronger DSA focus at Google)

Practise both data wrangling in Python and classic algorithm problems.

### Data modeling round: design tables from a product scenario

Then write queries against your own model.

### System design round: batch and streaming pipelines, sizing, failure handling

Drive the conversation with the framework in the design section.

### Big data deep dive: Spark and Kafka internals, tuning and incidents (common at Uber, Netflix, Databricks, Confluent, Apple)

This guide's internals, tuning and failure parts.

### Product sense round (common at Meta)

Metrics definition and diagnosis.

### Behavioural round (Amazon Leadership Principles appear in every Amazon round)

Prepare stories mapped to the principles.

## Preparation checklist

The essentials of this area, one topic at a time.

### Ask the recruiter which rounds you will get and what language you may use

Many companies share a prep guide on request.

### Do at least three timed mock interviews per round type

Timing and talking while thinking are skills of their own.

### Prepare questions to ask each interviewer

Ask about data scale, team ownership and on-call; it signals seniority.
