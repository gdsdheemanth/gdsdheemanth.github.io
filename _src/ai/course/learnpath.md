This section is a map. Before the agent course starts, a data engineer who is new to machine learning needs to know what to learn, in what order, and from whom. The best free teaching for most of it is on YouTube, in full university courses from Stanford, MIT, Berkeley, Cornell and others, so this section lists those courses, says what each one is for, and says which parts an agent builder can skip. It then points each course at the section of this course that does the same job with code. The video courses for later parts of the course are listed here too, so [Start here: a learning path and the best video courses](#learnpath) is the one page to open when the question is "what should I watch?".

It links forward to the whole prerequisite run: [Machine learning foundations](#mlbasics), [Neural networks and deep learning](#deeplearning), [Transformers and language models](#transformers) and [Reinforcement learning basics](#rlbasics). It also points at the agent sections ([Agentic AI foundations](#foundations), [Tool use and function calling](#tools), [Model Context Protocol and agent interoperability](#mcp), [Agent design patterns](#patterns), [Context engineering, memory and RAG](#memory), [Multi-agent systems](#multiagent), [Evaluation and observability](#eval), [Production engineering, security and cost](#production) and [Agent safety, containment and oversight](#safety)).

**What you will be able to do afterwards**

- Lay out a staged path from linear algebra to agents, say how much of each stage an agent builder needs, and say which stages to skim or skip.
- Turn lecture counts into a rough time estimate and say how the estimate was made.
- Pick a maths, machine learning or deep learning course for a given amount of time, and pick the language model, transformer and reinforcement learning courses that match this course's sections.
- Name the Stanford and Berkeley agent courses, the vendor and lab talks, and the short courses, and combine them with the agent sections of this course.
- Name the researchers and educators behind these courses and say what each made, using only what has been checked.
- Write a 12-week plan for an interview, with a course and a section for each week.

**How the catalog was made, and what that means.** Every course, playlist, video and person on this page comes from one list of 98 entries. Each link was looked up with YouTube's own lookup endpoint on 2026-12-29, and every one returned a title and an author. Course terms, instructors, item counts and levels are copied from the course pages or from the playlist pages. Where the list marks a fact as not verified, this page says "not verified" and does not fill the gap. Item counts come from the playlist page and may include extra items, so they are guides to size, not exact lecture counts. Playlists can be edited or removed by their owners, and courses are re-run each term, so check the course page for the current edition before you plan around a number.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## The path and the courses

The first topic gives the whole path in one place: the order, the weight of each stage, the time and a method for learning from video. The next three topics go through the catalog by subject, one course at a time, so the reader can pick. The last topic lists the people behind the courses.

### A learning path from zero to agents

::: plain
Learning to build agents is like learning to cook for a restaurant. You do not need to farm the vegetables, but you do need to know what a good tomato looks like. This topic sets out the order to learn things in, and says which parts are the farming and which are the tomatoes.
:::

[[fig:learnpath_road]]

**A plain statement about the sources.** The courses here were chosen from official university and lab channels and course pages; no video was watched while writing this page, so check the first lecture before committing weeks to a course. Nothing on this page says how good a lecture is, how many people watched it or how it is rated. The only signals used are objective ones: the channel is an official university or lab channel, the course has a course page, and the instructors are named on that page.

**Why a path at all.** A data engineer arrives with SQL, Python, Spark and pipelines. The gaps are the maths behind learning from data, how a network learns, how a transformer reads text, and how a model is tuned with rewards. With them filled, an odd model failure has a reason, and interview questions about it can be answered.

**The stages.** The suggested path in the catalog has fourteen steps, from linear algebra to two agent courses. This page keeps that order, folds the build-an-LLM and reinforcement learning steps into stages 9 and 10 with cut lines, and adds the tools, evaluation and safety talks at the end, giving thirteen steps. The steps, in order:

1. Linear algebra: [3Blue1Brown: Essence of linear algebra](https://www.youtube.com/playlist?list=PLZHQObOWTQDPD3MizzM2xVFitgF8hE_ab). Vectors and matrices, drawn.
2. Calculus: [3Blue1Brown: Essence of calculus](https://www.youtube.com/playlist?list=PLZHQObOWTQDMsr9K-rj53DwVRMYO3t5Yr). Slopes and the chain rule, drawn.
3. Probability: [MIT RES.6-012 Introduction to Probability](https://www.youtube.com/playlist?list=PLUl4u3cNGP60hI9ATjSFgLZpbNJ7myAg6).
4. Statistics: [StatQuest: Statistics Fundamentals](https://www.youtube.com/playlist?list=PLblh5JKOoLUK0FLuzwntyYI10UQFUhsY9).
5. Machine learning: [Stanford CS229 (Spring 2026)](https://www.youtube.com/playlist?list=PLaqpC4kq8Gpw), or [Machine Learning Specialization (Andrew Ng)](https://www.youtube.com/playlist?list=PLkDaE6sCZn6FNC6YRfRQc_FbeQrF8BwGI) for a gentler start.
6. Neural network intuition: [3Blue1Brown: Neural networks](https://www.youtube.com/playlist?list=PLZHQObOWTQDNU6R1_67000Dx_ZCJB-3pi).
7. Neural networks from scratch: [Karpathy: Neural Networks: Zero to Hero](https://www.youtube.com/playlist?list=PLAqhIrjkxbuWI23v9cThsA9GvCAUhRvKZ).
8. A deep learning course: [MIT 6.S191](https://www.youtube.com/playlist?list=PLtBw6njQRU-rwp5__7C0oIVt26ZgjG9NI) or [Stanford CS230 (Autumn 2025)](https://www.youtube.com/playlist?list=PLoROMvodv4rNRRGdS0rBbXOUGA0wjdh1X).
9. Transformers and language models: [Stanford CS224N (Spring 2024)](https://www.youtube.com/playlist?list=PLoROMvodv4rOaMFbaqxPDoLWjDaRAdP9D), with [Karpathy: Deep Dive into LLMs like ChatGPT](https://www.youtube.com/watch?v=7xTGNNLPyMI) and [Karpathy: Let's build GPT](https://www.youtube.com/watch?v=kCc8FmEb1nY).
10. Reinforcement learning basics: [DeepMind x UCL: Introduction to RL (2015)](https://www.youtube.com/playlist?list=PLqYmG7hTraZDM-OYHWgPebj2MfCFzFObQ) or [Stanford CS234 (Spring 2024)](https://www.youtube.com/playlist?list=PLoROMvodv4rN4wG6Nk6sNpTEbuOSosZdX), with [StatQuest: RLHF](https://www.youtube.com/watch?v=qPN_XZcJf_s).
11. Agent basics: [Berkeley Agentic AI (Fall 2025)](https://www.youtube.com/playlist?list=PLS01nW3RtgoqGkm4UeqNeZLccW-OGc1fJ) (the catalog's own path uses [Berkeley LLM Agents (Fall 2024)](https://www.youtube.com/playlist?list=PLS01nW3RtgopsNLeM936V4TNSsvvVglLc), the earlier edition).
12. Agent courses: [Stanford CS329Z](https://www.youtube.com/playlist?list=PLPRcF5HR02_U).
13. Tools, evaluation and safety talks: Anthropic and lab talks, [Hamel Husain: AI Eval Concepts in 15 Minutes](https://www.youtube.com/watch?v=3rlYBCDK0K4) and the CS329Z lectures.

**How much of each stage an agent builder needs.** The cut lines below are this course's advice, not a rule from any source. They are meant to save weeks.

*Know well:* probability (conditional probability and expectation, because model outputs are probabilities), machine learning basics (training, test sets, overfitting, evaluation), neural networks from scratch (so that a training loop is not mysterious), transformers and language models (tokens, attention, pretraining, post-training), and everything in steps 11 to 13. These show up directly in interviews and in debugging.

*Know the idea:* linear algebra (dot products and matrix multiplication are enough: embeddings are vectors and a layer is a matrix multiply), calculus (what a gradient is and that the chain rule makes training possible), statistics (distributions, confidence, why samples mislead), and reinforcement learning (reward, policy, and what RLHF does to a model). Watch the visual series, run the matching code in this course, and move on.

*Skim or skip:* proofs, eigendecomposition and matrix factorisation beyond the idea, advanced probability courses, computer vision courses, and deep reinforcement learning from the research track. These are good courses and the catalog lists them, but an agent builder who calls model APIs rarely needs them. One caveat: if the job involves training or tuning models (not only calling them), the skipped parts move up. See [Fine-tuning, distillation and prompt optimisation for agents](#tuning).

**How long it takes: an estimate, and how it was made.** The time figures below are an estimate made from the item counts in the catalog and two assumptions of this page, neither read from a source: a short explainer item takes 0.25 to 0.5 hours to watch, and a university lecture or a long coding video takes 0.75 to 1.5 hours. The "with practice" column doubles the watch time, to allow for pausing, rerunning code and doing the matching topic in this course. Only the item counts come from the catalog, and a playlist can hold extra items, so real totals will differ. The column "Items used" shows the cut lines, which are also this course's advice.

| Step | Catalog course | Items used | Watch hours | With practice (x2) | Worth |
|---|---|---|---|---|---|
| 1 Linear algebra | [3Blue1Brown: Essence of linear algebra](https://www.youtube.com/playlist?list=PLZHQObOWTQDPD3MizzM2xVFitgF8hE_ab) | all 16 | 4 to 8 | 8 to 16 | know the idea |
| 2 Calculus | [3Blue1Brown: Essence of calculus](https://www.youtube.com/playlist?list=PLZHQObOWTQDMsr9K-rj53DwVRMYO3t5Yr) | all 12 | 3 to 6 | 6 to 12 | know the idea |
| 3 Probability | [MIT RES.6-012 Introduction to Probability](https://www.youtube.com/playlist?list=PLUl4u3cNGP60hI9ATjSFgLZpbNJ7myAg6) | first 20 of 266 | 5 to 10 | 10 to 20 | know well |
| 4 Statistics | [StatQuest: Statistics Fundamentals](https://www.youtube.com/playlist?list=PLblh5JKOoLUK0FLuzwntyYI10UQFUhsY9) | about 20 of 62 | 5 to 10 | 10 to 20 | know the idea |
| 5 Machine learning | [Stanford CS229 (Spring 2026)](https://www.youtube.com/playlist?list=PLaqpC4kq8Gpw) | all 17 | 12.8 to 25.5 | 25.5 to 51 | know well |
| 6 Neural nets, idea | [3Blue1Brown: Neural networks](https://www.youtube.com/playlist?list=PLZHQObOWTQDNU6R1_67000Dx_ZCJB-3pi) | all 10 | 2.5 to 5 | 5 to 10 | know well |
| 7 Neural nets from scratch | [Karpathy: Neural Networks: Zero to Hero](https://www.youtube.com/playlist?list=PLAqhIrjkxbuWI23v9cThsA9GvCAUhRvKZ) | all 10 | 7.5 to 15 | 15 to 30 | know well |
| 8 Deep learning course | [Stanford CS230 (Autumn 2025)](https://www.youtube.com/playlist?list=PLoROMvodv4rNRRGdS0rBbXOUGA0wjdh1X) | about 5 of 9 | 3.8 to 7.5 | 7.5 to 15 | skim |
| 9 Transformers and LLMs | [Stanford CS224N (Spring 2024)](https://www.youtube.com/playlist?list=PLoROMvodv4rOaMFbaqxPDoLWjDaRAdP9D); [Karpathy: Deep Dive into LLMs like ChatGPT](https://www.youtube.com/watch?v=7xTGNNLPyMI); [Karpathy: Let's build GPT](https://www.youtube.com/watch?v=kCc8FmEb1nY) | 12 of 23, plus 2 long videos | 10.5 to 21 | 21 to 42 | know well |
| 10 Reinforcement learning | [DeepMind x UCL: Introduction to RL (2015)](https://www.youtube.com/playlist?list=PLqYmG7hTraZDM-OYHWgPebj2MfCFzFObQ); [StatQuest: RLHF](https://www.youtube.com/watch?v=qPN_XZcJf_s) | 6 of 10, plus 1 short | 4.8 to 9.5 | 9.5 to 19 | know the idea |
| 11 Agent basics | [Berkeley Agentic AI (Fall 2025)](https://www.youtube.com/playlist?list=PLS01nW3RtgoqGkm4UeqNeZLccW-OGc1fJ) | all 11 | 8.2 to 16.5 | 16.5 to 33 | know well |
| 12 Agent courses | [Stanford CS329Z](https://www.youtube.com/playlist?list=PLPRcF5HR02_U) | all 18 | 13.5 to 27 | 27 to 54 | know well |
| 13 Tools, evals, safety | [Barry Zhang: How We Build Effective Agents](https://www.youtube.com/watch?v=D7_ipDqhtwk); [Murag: Building Agents with MCP workshop](https://www.youtube.com/watch?v=kQmXtrmQ5Zg); [Anthropic: The Model Context Protocol (MCP)](https://www.youtube.com/watch?v=CQywdSdi5iA); [Hamel Husain: AI Eval Concepts in 15 Minutes](https://www.youtube.com/watch?v=3rlYBCDK0K4) | about 10 talks | 7.5 to 15 | 15 to 30 | know well |
| Total | | | 88 to 176 | 176 to 352 | |

The total, with practice, is about 176 to 352 hours for all thirteen steps. At 10 hours a week that is about 18 to 35 weeks, so the full path is a half-year project, not a weekend. The plans below pick from it.

[[fig:learnpath_effort]]

**How to learn from video.** Four moves. Watch with the course page open. Pause at every derivation or code block and say the next step before the lecturer does. Run the code, or do the matching topic in this course, which has runnable code for each idea. Then write three sentences on what the lecture taught, as if explaining it to a colleague. The last move matters most: a lecture watched but not run is mostly forgotten within days.

**Which topic in this course matches which stage.**

| Stage | Matching section of this course |
|---|---|
| Linear algebra, calculus, probability, statistics | [Machine learning foundations](#mlbasics) |
| Machine learning | [Machine learning foundations](#mlbasics) |
| Neural networks (idea and from scratch) | [Neural networks and deep learning](#deeplearning) |
| Transformers and language models | [Transformers and language models](#transformers) |
| Reinforcement learning basics | [Reinforcement learning basics](#rlbasics) |
| Agent basics | [Agentic AI foundations](#foundations), [Agent design patterns](#patterns) |
| Tools, MCP, memory, multi-agent | [Tool use and function calling](#tools), [Model Context Protocol and agent interoperability](#mcp), [Context engineering, memory and RAG](#memory), [Multi-agent systems](#multiagent) |
| Evaluation, production, safety | [Evaluation and observability](#eval), [Production engineering, security and cost](#production), [Agent safety, containment and oversight](#safety) |

**A sample 12-week plan for a data engineer preparing for interviews.** It assumes 10 to 20 hours a week. The estimate column uses the rule above. The plan skips the optional stages (the deep learning course and deep reinforcement learning), takes parts of the long courses, and leaves room for the course's own topics. The CS229 weeks take 8 of 17 lectures; the term "lectures 4 to 7" means "by playlist order", so check the course page for the syllabus of the edition you open.

| Week | Watch | This course | Hours (estimate) |
|---|---|---|---|
| 1 | [3Blue1Brown: Essence of linear algebra](https://www.youtube.com/playlist?list=PLZHQObOWTQDPD3MizzM2xVFitgF8hE_ab) | [mlbasics](#mlbasics): linear algebra | 8 to 16 |
| 2 | [3Blue1Brown: Essence of calculus](https://www.youtube.com/playlist?list=PLZHQObOWTQDMsr9K-rj53DwVRMYO3t5Yr) (all); [3Blue1Brown: Neural networks](https://www.youtube.com/playlist?list=PLZHQObOWTQDNU6R1_67000Dx_ZCJB-3pi) | [mlbasics](#mlbasics): calculus and gradients; [deeplearning](#deeplearning): neurons | 11 to 22 |
| 3 | [MIT RES.6-012 Introduction to Probability](https://www.youtube.com/playlist?list=PLUl4u3cNGP60hI9ATjSFgLZpbNJ7myAg6) (first 20 items) | [mlbasics](#mlbasics): probability and statistics | 10 to 20 |
| 4 | [StatQuest: Statistics Fundamentals](https://www.youtube.com/playlist?list=PLblh5JKOoLUK0FLuzwntyYI10UQFUhsY9) (about 20 items); [Stanford CS229 (Spring 2026)](https://www.youtube.com/playlist?list=PLaqpC4kq8Gpw) (lectures 1 to 3) | [mlbasics](#mlbasics): what machine learning is | 14.5 to 29 |
| 5 | [Stanford CS229 (Spring 2026)](https://www.youtube.com/playlist?list=PLaqpC4kq8Gpw) (lectures 4 to 7) | [mlbasics](#mlbasics): models and evaluation | 6 to 12 |
| 6 | [Stanford CS229 (Spring 2026)](https://www.youtube.com/playlist?list=PLaqpC4kq8Gpw) (lectures 8 to 11) | [mlbasics](#mlbasics): wrap-up and practice | 6 to 12 |
| 7 | [Karpathy: Neural Networks: Zero to Hero](https://www.youtube.com/playlist?list=PLAqhIrjkxbuWI23v9cThsA9GvCAUhRvKZ) (first 5 videos) | [deeplearning](#deeplearning): training a network | 7.5 to 15 |
| 8 | [Karpathy: Neural Networks: Zero to Hero](https://www.youtube.com/playlist?list=PLAqhIrjkxbuWI23v9cThsA9GvCAUhRvKZ) (last 5 videos) | [deeplearning](#deeplearning): PyTorch | 7.5 to 15 |
| 9 | [Stanford CS224N (Spring 2024)](https://www.youtube.com/playlist?list=PLoROMvodv4rOaMFbaqxPDoLWjDaRAdP9D) (6 lectures); [Karpathy: Deep Dive into LLMs like ChatGPT](https://www.youtube.com/watch?v=7xTGNNLPyMI) | [transformers](#transformers): tokenisation, attention | 10.5 to 21 |
| 10 | [Stanford CS224N (Spring 2024)](https://www.youtube.com/playlist?list=PLoROMvodv4rOaMFbaqxPDoLWjDaRAdP9D) (6 lectures); [Karpathy: Let's build GPT](https://www.youtube.com/watch?v=kCc8FmEb1nY) | [transformers](#transformers): pretraining, post-training | 10.5 to 21 |
| 11 | [Berkeley Agentic AI (Fall 2025)](https://www.youtube.com/playlist?list=PLS01nW3RtgoqGkm4UeqNeZLccW-OGc1fJ) (6 lectures); [Barry Zhang: How We Build Effective Agents](https://www.youtube.com/watch?v=D7_ipDqhtwk); [Anthropic: Building more effective AI agents](https://www.youtube.com/watch?v=uhJJgc-0iTQ); [Anthropic: Tips for building AI agents](https://www.youtube.com/watch?v=LP5OCa20Zpg) | [foundations](#foundations), [patterns](#patterns), [tools](#tools) | 13.5 to 27 |
| 12 | [Stanford CS329Z](https://www.youtube.com/playlist?list=PLPRcF5HR02_U) (lectures 3, 12, 13, 14); [Hamel Husain: AI Eval Concepts in 15 Minutes](https://www.youtube.com/watch?v=3rlYBCDK0K4); [Hamel Husain: How Engineers and PMs should collaborate on Evals](https://www.youtube.com/watch?v=XueTa4qrMpg); [Andrew Ng and Diyi Yang fireside chat (CS329Z)](https://www.youtube.com/watch?v=aDHf1r6ZZRA) | [memory](#memory), [eval](#eval), [production](#production), [safety](#safety) | 10.5 to 21 |
| Total | | | 115.5 to 231 |

The plan totals about 115.5 to 231 hours, which fits 12 weeks at 10 to 20 hours a week. If a week runs over, move the extra lectures to the next week and drop week 12's optional items first.

**A sample 8-week plan.** For a reader who already knows some machine learning and has less time. It trades depth for coverage and leans on the agent courses.

| Week | Watch | This course | Hours (estimate) |
|---|---|---|---|
| 1 | [3Blue1Brown: Essence of linear algebra](https://www.youtube.com/playlist?list=PLZHQObOWTQDPD3MizzM2xVFitgF8hE_ab); [3Blue1Brown: Neural networks](https://www.youtube.com/playlist?list=PLZHQObOWTQDNU6R1_67000Dx_ZCJB-3pi) | [mlbasics](#mlbasics): linear algebra, calculus | 13 to 26 |
| 2 | [StatQuest: Machine Learning](https://www.youtube.com/playlist?list=PLblh5JKOoLUICTaGLRoHQDuF_7q2GfuJF) (about 15 items); [3Blue1Brown: Essence of calculus](https://www.youtube.com/playlist?list=PLZHQObOWTQDMsr9K-rj53DwVRMYO3t5Yr) (6 items) | [mlbasics](#mlbasics): machine learning, evaluation | 10.5 to 21 |
| 3 | [Karpathy: Neural Networks: Zero to Hero](https://www.youtube.com/playlist?list=PLAqhIrjkxbuWI23v9cThsA9GvCAUhRvKZ) (first 5 videos); [Stanford CS229 (Spring 2026)](https://www.youtube.com/playlist?list=PLaqpC4kq8Gpw) (lectures 1 and 2) | [deeplearning](#deeplearning) | 10.5 to 21 |
| 4 | [Karpathy: Neural Networks: Zero to Hero](https://www.youtube.com/playlist?list=PLAqhIrjkxbuWI23v9cThsA9GvCAUhRvKZ) (last 5 videos) | [deeplearning](#deeplearning): PyTorch | 7.5 to 15 |
| 5 | [Karpathy: Deep Dive into LLMs like ChatGPT](https://www.youtube.com/watch?v=7xTGNNLPyMI); [Karpathy: Intro to Large Language Models](https://www.youtube.com/watch?v=zjkBMFhNj_g); [Stanford CS224N (Spring 2024)](https://www.youtube.com/playlist?list=PLoROMvodv4rOaMFbaqxPDoLWjDaRAdP9D) (4 lectures); [StatQuest: RLHF](https://www.youtube.com/watch?v=qPN_XZcJf_s) | [transformers](#transformers); [rlbasics](#rlbasics): RLHF | 9.5 to 19 |
| 6 | [Berkeley Agentic AI (Fall 2025)](https://www.youtube.com/playlist?list=PLS01nW3RtgoqGkm4UeqNeZLccW-OGc1fJ) (6 lectures); [Barry Zhang: How We Build Effective Agents](https://www.youtube.com/watch?v=D7_ipDqhtwk) | [foundations](#foundations), [patterns](#patterns) | 10.5 to 21 |
| 7 | [Stanford CS329Z](https://www.youtube.com/playlist?list=PLPRcF5HR02_U) (lectures 3, 12, 13, 14); [Anthropic: Tips for building AI agents](https://www.youtube.com/watch?v=LP5OCa20Zpg); [Anthropic: Building more effective AI agents](https://www.youtube.com/watch?v=uhJJgc-0iTQ); [Anthropic: The Model Context Protocol (MCP)](https://www.youtube.com/watch?v=CQywdSdi5iA); [Anthropic: Prompting for Agents](https://www.youtube.com/watch?v=XSZP9GhhuAc) | [tools](#tools), [mcp](#mcp), [eval](#eval), [safety](#safety) | 12 to 24 |
| 8 | [Murag: Building Agents with MCP workshop](https://www.youtube.com/watch?v=kQmXtrmQ5Zg); [Hamel Husain: How Engineers and PMs should collaborate on Evals](https://www.youtube.com/watch?v=XueTa4qrMpg); [Hamel Husain: AI Eval Concepts in 15 Minutes](https://www.youtube.com/watch?v=3rlYBCDK0K4) | [projects](#projects) and a mock interview from the interview section | 4.5 to 9 |
| Total | | | 78 to 156 |

The 8-week plan totals about 78 to 156 hours. The first two weeks are the maths and machine learning for the reader who skipped them; a reader who has done a machine learning course can drop weeks 1 and 2 and use the time for the projects section.

::: deeper
> **Interview:** "How do you keep up with a field that changes every month?" Name the layers. The foundations (linear algebra, probability, how a network trains, how a transformer works) change slowly and were learned once, from full courses. The tools and products change monthly and are followed through vendor and lab talks and the official documentation. Say how often you check each layer, and give one thing you learned lately and how you tested it by running code.
:::

::: check
?? Why does this page say the item counts are not hours?
A playlist item can be a short explainer or a full lecture, and a playlist can hold extra items. The estimate multiplies item counts by assumed lengths and says so. Real time depends on the lengths, which were not read from the catalog.

?? Which stages does this page say an agent builder should know well, and which only for the idea?
Know well: probability, machine learning basics, neural networks from scratch, transformers and language models, and the agent steps. Know the idea: linear algebra, calculus, statistics and reinforcement learning. Skim or skip: proofs, advanced probability, computer vision and deep reinforcement learning, unless the job involves training models.

?? What are the four moves for learning from a video course?
Watch with the course page open, pause and predict the next step, run the code or the matching topic in this course, and write three sentences on what was taught.
:::

> **Tip:** Links verified with YouTube's lookup on 2026-12-29; course contents were not watched. The time estimate is made from the playlist item counts and the stated length assumptions, so it is a guide only.

::: resources
- Course: [course page](https://cs229.stanford.edu/) · supervised learning, neural networks and unsupervised learning, per the page
- Course: [course page](https://ocw.mit.edu/courses/res-6-012-introduction-to-probability-spring-2018/) · the OCW page for the probability course, with the list of units
- Course: [course page](https://introtodeeplearning.com/) · the MIT 6.S191 course site, which links the playlist
- Course: [course page](https://rdi.berkeley.edu/agentic-ai/f25) · the Berkeley RDI page for the Agentic AI course
- Course: [course page](https://cs329z.stanford.edu) · the CS329Z page, which links per-lecture videos
- Docs: [course page](https://karpathy.ai) · Andrej Karpathy's site, which names his technical video track
:::

### University courses on YouTube: maths, machine learning and deep learning

::: plain
A good textbook comes with a lecturer. These are the full university courses, recorded and free, for the maths and machine learning under agents. The question is not "which is best" but "which one will you finish", and this topic helps pick.
:::

[[fig:learnpath_pick]]

**Maths: what exists.** The maths playlists split into three kinds. The first is visual and short: [3Blue1Brown: Essence of linear algebra](https://www.youtube.com/playlist?list=PLZHQObOWTQDPD3MizzM2xVFitgF8hE_ab) (16 items, beginner, by Grant Sanderson of 3Blue1Brown) and [3Blue1Brown: Essence of calculus](https://www.youtube.com/playlist?list=PLZHQObOWTQDMsr9K-rj53DwVRMYO3t5Yr) (12 items, beginner). They build the picture of what a vector, a matrix and a derivative are. The second is a full university course: [MIT 18.06 Linear Algebra](https://www.youtube.com/playlist?list=PLE7DDD91010BC51F8) (36 items, intermediate, by Gilbert Strang; the playlist title says Spring 2005 while the OCW page lists Spring 2010) and [MIT 18.065 Matrix Methods](https://www.youtube.com/playlist?list=PLUl4u3cNGP63oMNUHXqIUcrkS2PivhN3k) (36 items, intermediate, Spring 2018, also by Strang; its title names data analysis, signal processing and machine learning). The third is made for machine learning learners: Imperial College London's [Imperial: Mathematics for ML, linear algebra](https://www.youtube.com/playlist?list=PLiiljHvN6z1_o1ztXTKWPrShrMrBLo5P3) (37 items) and [Imperial: Mathematics for ML, multivariate calculus](https://www.youtube.com/playlist?list=PLiiljHvN6z193BBzS0Ln8NnqQmzimTW23) (43 items), both beginner level in the catalog. The catalog does not name the Imperial instructors, so this page does not either.

For probability the catalog has [MIT RES.6-012 Introduction to Probability](https://www.youtube.com/playlist?list=PLUl4u3cNGP60hI9ATjSFgLZpbNJ7myAg6) (Spring 2018, John Tsitsiklis and Patrick Jaillet, beginner, 266 items on the playlist), [MIT 6.041 Probabilistic Systems Analysis](https://www.youtube.com/playlist?list=PLUl4u3cNGP61MdtwGTqZA0MreSaDybji8) (OCW page: Fall 2010, John Tsitsiklis, intermediate, 25 items) and Harvard's [Harvard Statistics 110](https://www.youtube.com/playlist?list=PL2SOU6wwxB0uwwH80KTQ6ht66KWxbzTIo) (35 items; the instructor name was not read from an official page). For statistics there is [MIT 18.650 Statistics for Applications](https://www.youtube.com/playlist?list=PLUl4u3cNGP60uVBMaoNERc6knT_MgPKS0) (Fall 2016, Philippe Rigollet, intermediate, 22 items) and the beginner series [StatQuest: Statistics Fundamentals](https://www.youtube.com/playlist?list=PLblh5JKOoLUK0FLuzwntyYI10UQFUhsY9) (62 items, by Josh Starmer).

| Course | Institution | Instructors | Term | Items | Level |
|---|---|---|---|---|---|
| [3Blue1Brown: Essence of linear algebra](https://www.youtube.com/playlist?list=PLZHQObOWTQDPD3MizzM2xVFitgF8hE_ab) | 3Blue1Brown (independent) | Grant Sanderson | n/a | 16 | beginner |
| [3Blue1Brown: Essence of calculus](https://www.youtube.com/playlist?list=PLZHQObOWTQDMsr9K-rj53DwVRMYO3t5Yr) | 3Blue1Brown (independent) | Grant Sanderson | n/a | 12 | beginner |
| [MIT 18.06 Linear Algebra](https://www.youtube.com/playlist?list=PLE7DDD91010BC51F8) | MIT OpenCourseWare | Gilbert Strang | Spring 2005 (playlist title); OCW page lists Spring 2010 | 36 | intermediate |
| [MIT 18.065 Matrix Methods](https://www.youtube.com/playlist?list=PLUl4u3cNGP63oMNUHXqIUcrkS2PivhN3k) | MIT OpenCourseWare | Gilbert Strang | Spring 2018 | 36 | intermediate |
| [MIT RES.6-012 Introduction to Probability](https://www.youtube.com/playlist?list=PLUl4u3cNGP60hI9ATjSFgLZpbNJ7myAg6) | MIT OpenCourseWare | John Tsitsiklis, Patrick Jaillet | Spring 2018 | 266 | beginner |
| [MIT 6.041 Probabilistic Systems Analysis](https://www.youtube.com/playlist?list=PLUl4u3cNGP61MdtwGTqZA0MreSaDybji8) | MIT OpenCourseWare | John Tsitsiklis | OCW page: Fall 2010 | 25 | intermediate |
| [MIT 18.650 Statistics for Applications](https://www.youtube.com/playlist?list=PLUl4u3cNGP60uVBMaoNERc6knT_MgPKS0) | MIT OpenCourseWare | Philippe Rigollet | Fall 2016 | 22 | intermediate |
| [Harvard Statistics 110](https://www.youtube.com/playlist?list=PL2SOU6wwxB0uwwH80KTQ6ht66KWxbzTIo) | Harvard University | not verified | n/a | 35 | intermediate |
| [StatQuest: Statistics Fundamentals](https://www.youtube.com/playlist?list=PLblh5JKOoLUK0FLuzwntyYI10UQFUhsY9) | StatQuest (independent) | Josh Starmer | n/a | 62 | beginner |
| [Imperial: Mathematics for ML, linear algebra](https://www.youtube.com/playlist?list=PLiiljHvN6z1_o1ztXTKWPrShrMrBLo5P3) | Imperial College London | not verified | n/a | 37 | beginner |
| [Imperial: Mathematics for ML, multivariate calculus](https://www.youtube.com/playlist?list=PLiiljHvN6z193BBzS0Ln8NnqQmzimTW23) | Imperial College London | not verified | n/a | 43 | beginner |

**Machine learning courses.** [Stanford CS229 (Spring 2026)](https://www.youtube.com/playlist?list=PLaqpC4kq8Gpw) is the course the catalog's suggested path uses. The playlist is titled Spring 2026, has 17 items, and is rated intermediate; the course page describes supervised learning, neural networks and unsupervised learning, and now lists Jehangir Amjad and Anand Avati for Summer 2026. An earlier recording, [Stanford CS229 (Summer 2019)](https://www.youtube.com/playlist?list=PLoROMvodv4rNH7qL6-efu_q2_bPuy0adh) (Summer 2019, Anand Avati, 23 items), is also in the catalog. Cornell's [Cornell CS4780](https://www.youtube.com/playlist?list=PLl8OlHZGYOQ7bkVbuRthEsaLr7bONzbXS) (Fall 2018, Kilian Weinberger, 41 items, intermediate) is another full course, and [MIT 6.036 (Broderick)](https://www.youtube.com/playlist?list=PLxC_ffO4q_rW0bqQB80_vcQB09HOA3ClV) (Fall 2020, Tamara Broderick, 14 items, on her own channel) is MIT's.

For readers who want a gentler route, [Machine Learning Specialization (Andrew Ng)](https://www.youtube.com/playlist?list=PLkDaE6sCZn6FNC6YRfRQc_FbeQrF8BwGI) is on the official DeepLearning.AI channel (41 items, beginner), and Josh Starmer's [StatQuest: Machine Learning](https://www.youtube.com/playlist?list=PLblh5JKOoLUICTaGLRoHQDuF_7q2GfuJF) (106 items, beginner) is a long playlist to use as a lookup after a lecture leaves a gap.

| Course | Institution | Instructors | Term | Items | Level |
|---|---|---|---|---|---|
| [Stanford CS229 (Spring 2026)](https://www.youtube.com/playlist?list=PLaqpC4kq8Gpw) | Stanford | Jehangir Amjad and Anand Avati (Summer 2026, course page) | Spring 2026 (playlist title) | 17 | intermediate |
| [Stanford CS229 (Summer 2019)](https://www.youtube.com/playlist?list=PLoROMvodv4rNH7qL6-efu_q2_bPuy0adh) | Stanford | Anand Avati | Summer 2019 | 23 | intermediate |
| [Cornell CS4780](https://www.youtube.com/playlist?list=PLl8OlHZGYOQ7bkVbuRthEsaLr7bONzbXS) | Cornell | Kilian Weinberger | Fall 2018 (course page URL 2018fa) | 41 | intermediate |
| [MIT 6.036 (Broderick)](https://www.youtube.com/playlist?list=PLxC_ffO4q_rW0bqQB80_vcQB09HOA3ClV) | MIT | Tamara Broderick | Fall 2020 | 14 | intermediate |
| [StatQuest: Machine Learning](https://www.youtube.com/playlist?list=PLblh5JKOoLUICTaGLRoHQDuF_7q2GfuJF) | StatQuest (independent) | Josh Starmer | n/a | 106 | beginner |
| [Machine Learning Specialization (Andrew Ng)](https://www.youtube.com/playlist?list=PLkDaE6sCZn6FNC6YRfRQc_FbeQrF8BwGI) | DeepLearning.AI | Andrew Ng (per DeepLearning.AI branding of the playlist title) | n/a | 41 | beginner |

**Deep learning courses.** The catalog lists [3Blue1Brown: Neural networks](https://www.youtube.com/playlist?list=PLZHQObOWTQDNU6R1_67000Dx_ZCJB-3pi) (10 items, beginner) for the picture, and [Karpathy: Neural Networks: Zero to Hero](https://www.youtube.com/playlist?list=PLAqhIrjkxbuWI23v9cThsA9GvCAUhRvKZ) (10 items, intermediate, year not verified), where Andrej Karpathy builds a network in code. For a full course there are [MIT 6.S191](https://www.youtube.com/playlist?list=PLtBw6njQRU-rwp5__7C0oIVt26ZgjG9NI) (lead instructors Alexander Amini and Ava Amini, 90 items on the playlist, beginner, annual bootcamp), [Stanford CS230 (Autumn 2025)](https://www.youtube.com/playlist?list=PLoROMvodv4rNRRGdS0rBbXOUGA0wjdh1X) (Autumn 2025, 9 items; the course page lists Andrew Ng and Kian Katanforoosh), [NYU Deep Learning (Spring 2020)](https://www.youtube.com/playlist?list=PL80I41oVxglKcAHllsU0txr3OuTTaWX2v) (Spring 2020, Yann LeCun and Alfredo Canziani, 32 items, intermediate) and [fast.ai: Practical Deep Learning for Coders](https://www.youtube.com/playlist?list=PLfYUBJiXbdtSvpQjSnJJ_PmDQB_VyT5iU) (Jeremy Howard, 8 items, beginner, with a second part, [fast.ai: Practical Deep Learning Part 2](https://www.youtube.com/playlist?list=PLfYUBJiXbdtRUvTUYpLdfHHp9a58nWVXP), 19 items, advanced). Two courses are about computer vision: [Stanford CS231n (2025)](https://www.youtube.com/playlist?list=PLoROMvodv4rOmsNzYBMe0gJY2XS8AQg16) (the 2025 lectures; the course page lists Fei-Fei Li, Ehsan Adeli, Justin Johnson, Zane Durante and Tiange Xiang) and [Michigan: Deep Learning for Computer Vision](https://www.youtube.com/playlist?list=PL5-TkQAfAZFbzxjBHtzdVCWE0Zbhomg7r) (EECS 498; the instructor was not confirmed from the page). Also in the catalog: course 1 of the Deep Learning Specialization, [Neural Networks and Deep Learning (Deep Learning Specialization course 1)](https://www.youtube.com/playlist?list=PLkDaE6sCZn6Ec-XTbcX1uRg2_u4xOEky0) (43 items, beginner, Andrew Ng per the specialization branding), and the series [StatQuest: Neural Networks](https://www.youtube.com/playlist?list=PLblh5JKOoLUIxGDQs4LFFD--41Vzf-ME1) (33 items).

| Course | Institution | Instructors | Term | Items | Level |
|---|---|---|---|---|---|
| [3Blue1Brown: Neural networks](https://www.youtube.com/playlist?list=PLZHQObOWTQDNU6R1_67000Dx_ZCJB-3pi) | 3Blue1Brown (independent) | Grant Sanderson | n/a | 10 | beginner |
| [Karpathy: Neural Networks: Zero to Hero](https://www.youtube.com/playlist?list=PLAqhIrjkxbuWI23v9cThsA9GvCAUhRvKZ) | independent | Andrej Karpathy | year not verified | 10 | intermediate |
| [MIT 6.S191](https://www.youtube.com/playlist?list=PLtBw6njQRU-rwp5__7C0oIVt26ZgjG9NI) | MIT | Alexander Amini, Ava Amini (course site) | annual bootcamp | 90 | beginner |
| [Stanford CS230 (Autumn 2025)](https://www.youtube.com/playlist?list=PLoROMvodv4rNRRGdS0rBbXOUGA0wjdh1X) | Stanford | Andrew Ng and Kian Katanforoosh (course page) | Autumn 2025 | 9 | intermediate |
| [NYU Deep Learning (Spring 2020)](https://www.youtube.com/playlist?list=PL80I41oVxglKcAHllsU0txr3OuTTaWX2v) | NYU | Yann LeCun, Alfredo Canziani | Spring 2020 | 32 | intermediate |
| [fast.ai: Practical Deep Learning for Coders](https://www.youtube.com/playlist?list=PLfYUBJiXbdtSvpQjSnJJ_PmDQB_VyT5iU) | fast.ai | Jeremy Howard | year not verified | 8 | beginner |
| [fast.ai: Practical Deep Learning Part 2](https://www.youtube.com/playlist?list=PLfYUBJiXbdtRUvTUYpLdfHHp9a58nWVXP) | fast.ai | Jeremy Howard | year not verified | 19 | advanced |
| [Stanford CS231n (2025)](https://www.youtube.com/playlist?list=PLoROMvodv4rOmsNzYBMe0gJY2XS8AQg16) | Stanford | Fei-Fei Li, Ehsan Adeli, Justin Johnson, Zane Durante, Tiange Xiang (course page) | 2025 lectures; page shows Spring 2026 | 18 | intermediate |
| [Michigan: Deep Learning for Computer Vision](https://www.youtube.com/playlist?list=PL5-TkQAfAZFbzxjBHtzdVCWE0Zbhomg7r) | University of Michigan | not verified | EECS 498; year not verified | 22 | intermediate |
| [Neural Networks and Deep Learning (Deep Learning Specialization course 1)](https://www.youtube.com/playlist?list=PLkDaE6sCZn6Ec-XTbcX1uRg2_u4xOEky0) | DeepLearning.AI | Andrew Ng (specialization branding) | n/a | 43 | beginner |
| [StatQuest: Neural Networks](https://www.youtube.com/playlist?list=PLblh5JKOoLUIxGDQs4LFFD--41Vzf-ME1) | StatQuest (independent) | Josh Starmer | n/a | 33 | beginner |

**Which to pick with limited time.** The figure above shows three sets.

*A weekend or two (the short set).* [3Blue1Brown: Essence of linear algebra](https://www.youtube.com/playlist?list=PLZHQObOWTQDPD3MizzM2xVFitgF8hE_ab) and [3Blue1Brown: Essence of calculus](https://www.youtube.com/playlist?list=PLZHQObOWTQDMsr9K-rj53DwVRMYO3t5Yr) for the picture, [3Blue1Brown: Neural networks](https://www.youtube.com/playlist?list=PLZHQObOWTQDNU6R1_67000Dx_ZCJB-3pi), then [Karpathy: Neural Networks: Zero to Hero](https://www.youtube.com/playlist?list=PLAqhIrjkxbuWI23v9cThsA9GvCAUhRvKZ) for the code. These are all beginner or intermediate and total about 48 items. Add a few videos of [StatQuest: Machine Learning](https://www.youtube.com/playlist?list=PLblh5JKOoLUICTaGLRoHQDuF_7q2GfuJF) for any idea that is unclear. This is enough to read the rest of this course and follow most agent discussions.

*A month or two (the standard set).* Add [StatQuest: Statistics Fundamentals](https://www.youtube.com/playlist?list=PLblh5JKOoLUK0FLuzwntyYI10UQFUhsY9) (take the first 20 or so items), and either [Stanford CS229 (Spring 2026)](https://www.youtube.com/playlist?list=PLaqpC4kq8Gpw) or [Machine Learning Specialization (Andrew Ng)](https://www.youtube.com/playlist?list=PLkDaE6sCZn6FNC6YRfRQc_FbeQrF8BwGI). Pick CS229 if comfortable with maths and wanting a university course. Pick the Specialization if wanting a gentler start. Do not do both. Both teach the same ground, and the second time through adds little.

*A full set.* Add [MIT RES.6-012 Introduction to Probability](https://www.youtube.com/playlist?list=PLUl4u3cNGP60hI9ATjSFgLZpbNJ7myAg6) (the first 20 items are plenty to start), and a deep learning course, [MIT 6.S191](https://www.youtube.com/playlist?list=PLtBw6njQRU-rwp5__7C0oIVt26ZgjG9NI) or [Stanford CS230 (Autumn 2025)](https://www.youtube.com/playlist?list=PLoROMvodv4rNRRGdS0rBbXOUGA0wjdh1X), taking about 5 lectures. For anyone rusty in the maths, the Imperial courses ([Imperial: Mathematics for ML, linear algebra](https://www.youtube.com/playlist?list=PLiiljHvN6z1_o1ztXTKWPrShrMrBLo5P3) and [Imperial: Mathematics for ML, multivariate calculus](https://www.youtube.com/playlist?list=PLiiljHvN6z193BBzS0Ln8NnqQmzimTW23)) are made for machine learning learners.

**What an agent builder can skip.** Skip MIT 18.06 and 18.065 unless the maths itself is interesting. Skip the vision courses (CS231n and EECS 498), because an agent builder calling a model API rarely needs convolution. Skip [fast.ai: Practical Deep Learning Part 2](https://www.youtube.com/playlist?list=PLfYUBJiXbdtRUvTUYpLdfHHp9a58nWVXP) unless training models is the job. Skip both a second machine learning course and a second deep learning course. The most common failure here is not a hole in the maths but a plan with too many courses.

**Course by course: who each suits.** [MIT 18.06 Linear Algebra](https://www.youtube.com/playlist?list=PLE7DDD91010BC51F8) and [MIT 18.065 Matrix Methods](https://www.youtube.com/playlist?list=PLUl4u3cNGP63oMNUHXqIUcrkS2PivhN3k) are intermediate university courses by one teacher, Gilbert Strang, and suit a reader with weeks to spare for matrices. [MIT RES.6-012 Introduction to Probability](https://www.youtube.com/playlist?list=PLUl4u3cNGP60hI9ATjSFgLZpbNJ7myAg6) is rated beginner and has 266 items, so it is a reference to dip into, not a course to finish; the OCW page lists the units. [MIT 18.650 Statistics for Applications](https://www.youtube.com/playlist?list=PLUl4u3cNGP60uVBMaoNERc6knT_MgPKS0) suits a reader who will meet statistics in papers. [Cornell CS4780](https://www.youtube.com/playlist?list=PLl8OlHZGYOQ7bkVbuRthEsaLr7bONzbXS) and [MIT 6.036 (Broderick)](https://www.youtube.com/playlist?list=PLxC_ffO4q_rW0bqQB80_vcQB09HOA3ClV) give a different voice from Stanford's for the same ground as CS229. [NYU Deep Learning (Spring 2020)](https://www.youtube.com/playlist?list=PL80I41oVxglKcAHllsU0txr3OuTTaWX2v) is a full course by Yann LeCun and Alfredo Canziani with a course site. [fast.ai: Practical Deep Learning for Coders](https://www.youtube.com/playlist?list=PLfYUBJiXbdtSvpQjSnJJ_PmDQB_VyT5iU) is rated beginner and linked from course.fast.ai, and [fast.ai: Practical Deep Learning Part 2](https://www.youtube.com/playlist?list=PLfYUBJiXbdtRUvTUYpLdfHHp9a58nWVXP) (advanced) can be left until training models is the job.

**A mistake to avoid.** Mixing courses by lecture: the notation and pace differ and the gaps compound. Pick one course per subject and finish the cut you chose. Do not treat item counts as hours.

**Where these courses meet this course.** The maths playlists support [Machine learning foundations](#mlbasics), whose topics do linear algebra, probability, calculus and gradient descent in code. The machine learning courses support the later topics of the same section. The deep learning courses support [Neural networks and deep learning](#deeplearning). In each case the video gives the lecture and this course gives the code that was run; do both.

::: deeper
**Why not only one famous course?** The catalog lists more than one machine learning course for a reason: courses are re-run, instructors change, and recordings come and go. The playlist for CS229 carries a Spring 2026 title while the course page lists a different instructor pair for Summer 2026, and the 2019 recording is also on the channel. A learner who finds one playlist gone can switch to another without losing the path. When a link fails, search the course page of the same course for the current playlist.

**Levels are the catalog's own.** The words beginner, intermediate and advanced come from the entries. They are a rough sort, not a measurement. Where a course page states prerequisites, read them before starting.

> **Interview:** "What maths do you need for working with language models?" Name the three pieces and what each is for. Vectors and matrices, because embeddings are vectors and layers are matrix multiplications. Probability, because a model outputs a distribution over next tokens and evaluation is statistics. Derivatives, because training moves the weights along the slope of the loss. Say which course you learned each from, and give one thing you computed by hand.
:::

::: check
?? Which two courses does this page say not to do together, and why?
CS229 and the Machine Learning Specialization. They teach the same ground, so the second adds little. Pick CS229 for a university course and more maths, or the Specialization for a gentler start.

?? What does this page say an agent builder can skip from this subject?
MIT 18.06 and 18.065 unless the maths is the interest, the computer vision courses, second parts and second courses on the same subject. The exception is a job that involves training models.

?? Why does the catalog list more than one CS229 playlist?
Courses are re-run each term and recordings are kept from earlier terms. The Spring 2026 playlist and the Summer 2019 recording both exist, and the course page now lists different instructors for a later term, so a learner should check the course page for the current edition.
:::

> **Tip:** Links verified with YouTube's lookup on 2026-12-29; course contents were not watched. Terms, instructors, item counts and levels are copied from the catalog, which took them from the course pages and playlist pages.

::: resources
- Course: [Stanford CS229](https://cs229.stanford.edu/) · the current syllabus and instructors
- Course: [MIT OpenCourseWare 18.06 Linear Algebra](https://ocw.mit.edu/courses/18-06-linear-algebra-spring-2010/) · the OCW page lists Spring 2010
- Course: [MIT OpenCourseWare 18.065](https://ocw.mit.edu/courses/18-065-matrix-methods-in-data-analysis-signal-processing-and-machine-learning-spring-2018/) · matrix methods, Spring 2018
- Course: [MIT OpenCourseWare 18.650 Statistics for Applications](https://ocw.mit.edu/courses/18-650-statistics-for-applications-fall-2016/) · Fall 2016
- Course: [Cornell CS4780](https://www.cs.cornell.edu/courses/cs4780/2018fa/) · the Fall 2018 course page linking the playlist
- Course: [Stanford CS231n](https://cs231n.stanford.edu/) · the course page for the vision course
- Course: [Stanford CS230](https://cs230.stanford.edu/) · the deep learning course page
- Course: [NYU Deep Learning SP20 site](https://atcold.github.io/NYU-DLSP20/) · the site listing LeCun and Canziani
- Course: [fast.ai course site](https://course.fast.ai/) · Practical Deep Learning for Coders
:::

### Courses on language models, transformers and reinforcement learning

::: plain
A language model is a program that guesses the next piece of text, and an agent is a loop wrapped around it. To build the loop well, it helps to know how the guesser is made and how it is taught to behave. The courses here teach that, and reinforcement learning is the part about teaching by reward.
:::

[[fig:learnpath_llmmap]]

**The Stanford language model courses.** Four Stanford courses are in the catalog. [Stanford CS224N (Spring 2024)](https://www.youtube.com/playlist?list=PLoROMvodv4rOaMFbaqxPDoLWjDaRAdP9D) is the 2024 recording of Natural Language Processing with Deep Learning (23 items, intermediate; the playlist title names Christopher Manning, and the course page now lists Diyi Yang and Yejin Choi for Winter 2026). [Stanford CS25: Transformers United](https://www.youtube.com/playlist?list=PLoROMvodv4rNiJRchCzutFw5ItR_Z27CM) (50 items, intermediate) is a seminar series whose course page is the V6 edition and lists organisers including Steven Feng and Karan Singh. [Stanford CME295 (Autumn 2025)](https://www.youtube.com/playlist?list=PLoROMvodv4rOCXd21gf0CF4xr35yINeOy) is Transformers and Large Language Models by Afshine Amidi and Shervine Amidi (Autumn 2025, 9 items, intermediate), and the Autumn 2026 playlist, [Stanford CME295 (Autumn 2026)](https://www.youtube.com/playlist?list=PLakGfbKCei80), includes a lecture titled AI Agents. [Stanford CS336 (Spring 2026)](https://www.youtube.com/playlist?list=PLoROMvodv4rMqXOcazWaTUHhq-yembLCV) (Spring 2026, Tatsunori Hashimoto and Percy Liang, 18 items, advanced) builds a language model from scratch.

**Andrej Karpathy's videos.** The catalog lists six videos on his site's technical and general tracks. [Karpathy: Intro to Large Language Models](https://www.youtube.com/watch?v=zjkBMFhNj_g) is a one-hour introduction, rated beginner. [Karpathy: Deep Dive into LLMs like ChatGPT](https://www.youtube.com/watch?v=7xTGNNLPyMI) is the long general-audience video, and [Karpathy: How I use LLMs](https://www.youtube.com/watch?v=EWvNQjAaOHw) is about using models in practice. For code there are [Karpathy: Let's build GPT](https://www.youtube.com/watch?v=kCc8FmEb1nY), [Karpathy: Let's build the GPT Tokenizer](https://www.youtube.com/watch?v=zduSFxRajkE) and [Karpathy: Let's reproduce GPT-2 (124M)](https://www.youtube.com/watch?v=l8pRSuU81PU), which are rated intermediate or advanced. Together with [Karpathy: Neural Networks: Zero to Hero](https://www.youtube.com/playlist?list=PLAqhIrjkxbuWI23v9cThsA9GvCAUhRvKZ) (the neural network series, covered in the previous topic) they form a path from a tiny network to a GPT-2 sized model, entirely in code.

**Other courses and series.** [CMU Advanced NLP (Spring 2024)](https://www.youtube.com/playlist?list=PL8PYTP1V4I8DZprnWryM4nR8IZl1ZXDjg) (Graham Neubig, Spring 2024, 21 items, advanced) and [CMU Neural Nets for NLP (2021)](https://www.youtube.com/playlist?list=PL8PYTP1V4I8AkaHEJ7lOOrlex-pcxS-XV) (the 2021 edition, 23 items) are CMU courses on Neubig's channel. [Hugging Face Course](https://www.youtube.com/playlist?list=PLo2EIpI_JMQvWfQndUesu0nPBAtZ9gP1o) (80 items, beginner) is the video side of the Hugging Face LLM course, whose page is linked. [Raschka: Build a Large Language Model (From Scratch)](https://www.youtube.com/playlist?list=PLTKMiZHVd_2IIEsoJrWACkIxLRdfMlw11) is a 7-item advanced playlist on Sebastian Raschka's channel. For one-off explanations: [Umar Jamil: Attention is all you need](https://www.youtube.com/watch?v=bCz4OMemCcA) and [Umar Jamil: Coding a Transformer from scratch](https://www.youtube.com/watch?v=ISNdQcPhsts) by Umar Jamil, [Jay Alammar: How Transformer LLMs Work](https://www.youtube.com/watch?v=k1ILy23t89E) by Jay Alammar, and [StatQuest: Transformer Neural Networks](https://www.youtube.com/watch?v=zxQyTK8quyY) by Josh Starmer.

| Course | Institution | Instructors | Term | Items | Level |
|---|---|---|---|---|---|
| [Stanford CS224N (Spring 2024)](https://www.youtube.com/playlist?list=PLoROMvodv4rOaMFbaqxPDoLWjDaRAdP9D) | Stanford | Christopher Manning (playlist title); Diyi Yang, Yejin Choi (Winter 2026 page) | Spring 2024 | 23 | intermediate |
| [Stanford CS25: Transformers United](https://www.youtube.com/playlist?list=PLoROMvodv4rNiJRchCzutFw5ItR_Z27CM) | Stanford | organisers include Steven Feng and Karan Singh | V6 page | 50 | intermediate |
| [Stanford CS336 (Spring 2026)](https://www.youtube.com/playlist?list=PLoROMvodv4rMqXOcazWaTUHhq-yembLCV) | Stanford | Tatsunori Hashimoto, Percy Liang | Spring 2026 | 18 | advanced |
| [Stanford CME295 (Autumn 2025)](https://www.youtube.com/playlist?list=PLoROMvodv4rOCXd21gf0CF4xr35yINeOy) | Stanford | Afshine Amidi, Shervine Amidi | Autumn 2025 | 9 | intermediate |
| [Stanford CME295 (Autumn 2026)](https://www.youtube.com/playlist?list=PLakGfbKCei80) | Stanford | Afshine Amidi, Shervine Amidi | Autumn 2026 | 9 | intermediate |
| [Karpathy: Deep Dive into LLMs like ChatGPT](https://www.youtube.com/watch?v=7xTGNNLPyMI) | independent | Andrej Karpathy | year not verified | single video | intermediate |
| [Karpathy: Intro to Large Language Models](https://www.youtube.com/watch?v=zjkBMFhNj_g) | independent | Andrej Karpathy | year not verified | single video | beginner |
| [Karpathy: How I use LLMs](https://www.youtube.com/watch?v=EWvNQjAaOHw) | independent | Andrej Karpathy | year not verified | single video | beginner |
| [Karpathy: Let's build GPT](https://www.youtube.com/watch?v=kCc8FmEb1nY) | independent | Andrej Karpathy | year not verified | single video | intermediate |
| [Karpathy: Let's build the GPT Tokenizer](https://www.youtube.com/watch?v=zduSFxRajkE) | independent | Andrej Karpathy | year not verified | single video | intermediate |
| [Karpathy: Let's reproduce GPT-2 (124M)](https://www.youtube.com/watch?v=l8pRSuU81PU) | independent | Andrej Karpathy | year not verified | single video | advanced |
| [CMU Advanced NLP (Spring 2024)](https://www.youtube.com/playlist?list=PL8PYTP1V4I8DZprnWryM4nR8IZl1ZXDjg) | CMU | Graham Neubig | Spring 2024 | 21 | advanced |
| [CMU Neural Nets for NLP (2021)](https://www.youtube.com/playlist?list=PL8PYTP1V4I8AkaHEJ7lOOrlex-pcxS-XV) | CMU | Graham Neubig | year not verified | 23 | intermediate |
| [Hugging Face Course](https://www.youtube.com/playlist?list=PLo2EIpI_JMQvWfQndUesu0nPBAtZ9gP1o) | Hugging Face | not verified | n/a | 80 | beginner |
| [Raschka: Build a Large Language Model (From Scratch)](https://www.youtube.com/playlist?list=PLTKMiZHVd_2IIEsoJrWACkIxLRdfMlw11) | independent | Sebastian Raschka | n/a | 7 | advanced |
| [Umar Jamil: Attention is all you need](https://www.youtube.com/watch?v=bCz4OMemCcA) | independent | Umar Jamil | year not verified | single video | intermediate |
| [Umar Jamil: Coding a Transformer from scratch](https://www.youtube.com/watch?v=ISNdQcPhsts) | independent | Umar Jamil | year not verified | single video | intermediate |
| [Jay Alammar: How Transformer LLMs Work](https://www.youtube.com/watch?v=k1ILy23t89E) | independent | Jay Alammar | year not verified | single video | beginner |
| [StatQuest: Transformer Neural Networks](https://www.youtube.com/watch?v=zxQyTK8quyY) | StatQuest (independent) | Josh Starmer | year not verified | single video | beginner |

**Reinforcement learning courses.** Reinforcement learning (RL) is learning by reward: the learner acts, gets a score and adjusts. It is how chat models are tuned to follow instructions, and it is the mechanism behind agents that improve from feedback. The catalog has [DeepMind x UCL: Introduction to RL (2015)](https://www.youtube.com/playlist?list=PLqYmG7hTraZDM-OYHWgPebj2MfCFzFObQ) and [DeepMind x UCL: RL Course (2018)](https://www.youtube.com/playlist?list=PLqYmG7hTraZBKeNJ-JE_eyJHZ7XgBoAyb) (DeepMind x UCL, 10 items each, intermediate; the instructor is not named on a page that was read, and the year in each title is the only date), [Stanford CS234 (Spring 2024)](https://www.youtube.com/playlist?list=PLoROMvodv4rN4wG6Nk6sNpTEbuOSosZdX) (Spring 2024, Emma Brunskill, 16 items, intermediate), [Berkeley CS 185/285 (Spring 2026)](https://www.youtube.com/playlist?list=PLKq1TCpsv3Y4) and [Berkeley CS 285 (2023)](https://www.youtube.com/playlist?list=PL_iWQOsE6TfVYGEGiAOMaOzzv41Jfm_Ps) (Sergey Levine, advanced, 27 and 99 items), [Stanford CS224R](https://www.youtube.com/playlist?list=PLoROMvodv4rPwxE0ONYRa_itZFdaKCylL) (Chelsea Finn, advanced, 19 items, Spring 2026 per the course page) and [Abbeel: Foundations of Deep RL](https://www.youtube.com/playlist?list=PLwRJQ4m4UJjNymuBM9RdmB3Z9N5-0IlY0) (Pieter Abbeel, 6 lectures, advanced). For gentler starts there are [Hugging Face Deep RL Course](https://www.youtube.com/playlist?list=PLo2EIpI_JMQtycKADxAmr47KL_uOPKmz3) (beginner) and the single videos [StatQuest: RL Essential Concepts](https://www.youtube.com/watch?v=Z-T0iJEXiwM) and [StatQuest: RLHF](https://www.youtube.com/watch?v=qPN_XZcJf_s).

| Course | Institution | Instructors | Term | Items | Level |
|---|---|---|---|---|---|
| [DeepMind x UCL: Introduction to RL (2015)](https://www.youtube.com/playlist?list=PLqYmG7hTraZDM-OYHWgPebj2MfCFzFObQ) | DeepMind x UCL | not verified | year not verified | 10 | intermediate |
| [DeepMind x UCL: RL Course (2018)](https://www.youtube.com/playlist?list=PLqYmG7hTraZBKeNJ-JE_eyJHZ7XgBoAyb) | DeepMind x UCL | not verified | year not verified | 10 | intermediate |
| [Stanford CS234 (Spring 2024)](https://www.youtube.com/playlist?list=PLoROMvodv4rN4wG6Nk6sNpTEbuOSosZdX) | Stanford | Emma Brunskill | Spring 2024 | 16 | intermediate |
| [Berkeley CS 185/285 (Spring 2026)](https://www.youtube.com/playlist?list=PLKq1TCpsv3Y4) | UC Berkeley | Sergey Levine | Spring 2026 | 27 | advanced |
| [Berkeley CS 285 (2023)](https://www.youtube.com/playlist?list=PL_iWQOsE6TfVYGEGiAOMaOzzv41Jfm_Ps) | UC Berkeley | Sergey Levine | year not verified | 99 | advanced |
| [Stanford CS224R](https://www.youtube.com/playlist?list=PLoROMvodv4rPwxE0ONYRa_itZFdaKCylL) | Stanford | Chelsea Finn | Spring 2026 per course page | 19 | advanced |
| [Hugging Face Deep RL Course](https://www.youtube.com/playlist?list=PLo2EIpI_JMQtycKADxAmr47KL_uOPKmz3) | Hugging Face | not verified | n/a | not counted | beginner |
| [Abbeel: Foundations of Deep RL](https://www.youtube.com/playlist?list=PLwRJQ4m4UJjNymuBM9RdmB3Z9N5-0IlY0) | UC Berkeley (per Abbeel's channel) | Pieter Abbeel | n/a | 6 | advanced |
| [StatQuest: RL Essential Concepts](https://www.youtube.com/watch?v=Z-T0iJEXiwM) | StatQuest (independent) | Josh Starmer | year not verified | single video | beginner |
| [StatQuest: RLHF](https://www.youtube.com/watch?v=qPN_XZcJf_s) | StatQuest (independent) | Josh Starmer | year not verified | single video | beginner |

**Which to pick with limited time.** Language models first.

*One evening:* [Karpathy: Intro to Large Language Models](https://www.youtube.com/watch?v=zjkBMFhNj_g). By its title it is a one-hour introduction to large language models. *One week:* [Karpathy: Deep Dive into LLMs like ChatGPT](https://www.youtube.com/watch?v=7xTGNNLPyMI), then [StatQuest: Transformer Neural Networks](https://www.youtube.com/watch?v=zxQyTK8quyY) for the architecture. *Three to four weeks:* [Stanford CS224N (Spring 2024)](https://www.youtube.com/playlist?list=PLoROMvodv4rOaMFbaqxPDoLWjDaRAdP9D), taking about 12 of its 23 lectures as the plan in the first topic does, or [Stanford CME295 (Autumn 2025)](https://www.youtube.com/playlist?list=PLoROMvodv4rOCXd21gf0CF4xr35yINeOy) (9 items) if short is the priority. Then [Karpathy: Let's build GPT](https://www.youtube.com/watch?v=kCc8FmEb1nY) and [Karpathy: Let's build the GPT Tokenizer](https://www.youtube.com/watch?v=zduSFxRajkE) for the code. *Only when training models is the job:* [Stanford CS336 (Spring 2026)](https://www.youtube.com/playlist?list=PLoROMvodv4rMqXOcazWaTUHhq-yembLCV) or [Raschka: Build a Large Language Model (From Scratch)](https://www.youtube.com/playlist?list=PLTKMiZHVd_2IIEsoJrWACkIxLRdfMlw11), and [Karpathy: Let's reproduce GPT-2 (124M)](https://www.youtube.com/watch?v=l8pRSuU81PU). These are advanced; they teach how a model is built, which an agent builder who calls APIs rarely needs.

Reinforcement learning second. Start with [StatQuest: RLHF](https://www.youtube.com/watch?v=qPN_XZcJf_s) (to see why RL is in the language model story) and [StatQuest: RL Essential Concepts](https://www.youtube.com/watch?v=Z-T0iJEXiwM). Then take about 6 lectures of [DeepMind x UCL: Introduction to RL (2015)](https://www.youtube.com/playlist?list=PLqYmG7hTraZDM-OYHWgPebj2MfCFzFObQ) or [Stanford CS234 (Spring 2024)](https://www.youtube.com/playlist?list=PLoROMvodv4rN4wG6Nk6sNpTEbuOSosZdX), enough to read the words reward, policy, value and Markov decision process without flinching. Stop there. The deeper courses ([Berkeley CS 185/285 (Spring 2026)](https://www.youtube.com/playlist?list=PLKq1TCpsv3Y4), [Stanford CS224R](https://www.youtube.com/playlist?list=PLoROMvodv4rPwxE0ONYRa_itZFdaKCylL), [Abbeel: Foundations of Deep RL](https://www.youtube.com/playlist?list=PLwRJQ4m4UJjNymuBM9RdmB3Z9N5-0IlY0)) are for people who will train policies; the code in [Reinforcement learning basics](#rlbasics) is enough for an agent builder.

**How they match this course.** The language model videos support [Transformers and language models](#transformers), whose topics cover tokenisation, attention, pretraining and post-training. The two Karpathy code videos ([Karpathy: Let's build GPT](https://www.youtube.com/watch?v=kCc8FmEb1nY) and [Karpathy: Let's build the GPT Tokenizer](https://www.youtube.com/watch?v=zduSFxRajkE)) match the first two topics most closely. The RL videos support [Reinforcement learning basics](#rlbasics), including the topic on RL for language models. Watch the lecture, then run the topic's code.

**What an agent builder can skip.** The research track. CS336 and the Raschka playlist build models from scratch; the CMU advanced course is rated advanced too, and Berkeley's CS 285 has 99 items. If a hiring manager asks "do you understand how this works?", an evening with the introduction and a week with the transformer topics answers it.

**Common mistakes.** Starting with the paper. Reading "Attention Is All You Need" before seeing a picture of attention is a slow way to learn it; watch first, read after. Skipping the tokenizer: tokenisation is the first topic of [Transformers and language models](#transformers), and [Karpathy: Let's build the GPT Tokenizer](https://www.youtube.com/watch?v=zduSFxRajkE) is the matching video. Treating RLHF as magic: [StatQuest: RLHF](https://www.youtube.com/watch?v=qPN_XZcJf_s) is the catalog's explainer on it, and the topic on post-training in [Transformers and language models](#transformers) works through the loop with code.

**A sample week.** Day one: [Karpathy: Intro to Large Language Models](https://www.youtube.com/watch?v=zjkBMFhNj_g) and notes. Day two: [StatQuest: Transformer Neural Networks](https://www.youtube.com/watch?v=zxQyTK8quyY), then the topic on attention in [Transformers and language models](#transformers). Day three: [Karpathy: Let's build GPT](https://www.youtube.com/watch?v=kCc8FmEb1nY), with the code open. Day four: [Karpathy: Let's build the GPT Tokenizer](https://www.youtube.com/watch?v=zduSFxRajkE). Day five: [StatQuest: RLHF](https://www.youtube.com/watch?v=qPN_XZcJf_s), then the topic on post-training. The estimate for the week is the sum of the items at the lengths assumed in the first topic, and it varies with the real lengths of the videos, which were not read.

**Check the edition.** CS224N is listed here as the 2024 recording although its course page now lists a different instructor pair for Winter 2026. CS25 is on its V6 page. CME295 has two playlists. Open the course page, find the term, and match the playlist to it, or use the older recording knowing the syllabus may differ.

::: deeper
**How the pieces connect.** A language model is trained in two big steps. Pretraining teaches it to predict text. Post-training, which includes reinforcement learning from human feedback, shapes it to follow instructions. The courses reflect this split: CS224N, CS25 and CME295 are mostly about the first, and the RL courses and [StatQuest: RLHF](https://www.youtube.com/watch?v=qPN_XZcJf_s) are about the second. Agent builders need both halves in outline, because tool-use behaviour comes from post-training and the quality of the base model comes from pretraining.

**A note on scope.** The catalog's entries are chosen by subject and by channel; their contents were not watched. Titles such as "Transformers and Large Language Models" tell the subject but not the order of lectures. Open the course page for the syllabus.

> **Interview:** "Explain RLHF in two minutes." A good answer has a loop in it: the model writes answers, people (or a reward model trained on people's choices) score them, and the model is updated to make higher scored answers more likely. Say what can go wrong: the model learns to please the scorer, which is called reward hacking. Mention where you learned the idea and which code you ran. A strong answer ends with how this affects an agent: a model tuned this way follows tool instructions, and still needs evaluation.
:::

::: check
?? Which course would you pick for a first look at language models if only one evening is free?
Andrej Karpathy's one-hour Intro to Large Language Models. It is rated beginner in the catalog and gives the overall picture.

?? Why does this page say to skip CS336 for most agent builders?
It builds a language model from scratch and is rated advanced. That is for people who train models; agent builders who call model APIs rarely need it.

?? What do the RL videos support in this course?
The section Reinforcement learning basics, including the topic on RL for language models. StatQuest's RLHF video and RL essentials are the gentle starts.
:::

> **Tip:** Links verified with YouTube's lookup on 2026-12-29; course contents were not watched. Terms, instructors, item counts and levels are copied from the catalog.

::: resources
- Course: [Stanford CS224N](https://web.stanford.edu/class/cs224n/) · the course page for the NLP with deep learning course
- Course: [Stanford CS25 Transformers United](https://web.stanford.edu/class/cs25/) · the V6 page
- Course: [Stanford CS336](https://cs336.stanford.edu/) · Language Modeling from Scratch
- Course: [Stanford CME295](https://cme295.stanford.edu/) · the Amidis' course on transformers and large language models
- Course: [Hugging Face LLM course](https://huggingface.co/learn/llm-course/chapter1/1) · the written course that the video playlist follows
- Course: [Stanford CS234](https://web.stanford.edu/class/cs234/) · reinforcement learning, Emma Brunskill
- Course: [Stanford CS224R](https://cs224r.stanford.edu/) · deep reinforcement learning, Chelsea Finn
- Course: [Berkeley deep RL course](https://rail.eecs.berkeley.edu/deeprlcourse/) · Sergey Levine's course page
- Course: [Hugging Face Deep RL course](https://huggingface.co/learn/deep-rl-course/unit0/introduction) · the written course for the video playlist
:::

### Courses and lectures on LLM agents and agentic AI

::: plain
Agents are new enough that the teaching is mostly from the last two years, and much of it is from the people building them. This topic lists the university courses first, then the talks from vendors and labs, then the short courses, and says how to use them next to the agent sections of this course.
:::

[[fig:learnpath_agentmap]]

**The Stanford agent courses, as the catalog states them.** As of the catalog date (2026-12-29), no Stanford course in the catalog is named "Agentic Engineering"; the phrase appears in the title of an interview with Andrej Karpathy ([Karpathy: From Vibe Coding to Agentic Engineering](https://www.youtube.com/watch?v=96jN2OCOfLs)), not in a course. The closest by subject is CS329Z. The three Stanford agent courses in the catalog are:

- [Stanford CS329Z](https://www.youtube.com/playlist?list=PLPRcF5HR02_U): Autumn 2026, taught by Diyi Yang, Michael Ryan and John Yang per the course page, intermediate, 18 items. The course page links per-lecture videos.
- [Stanford CS329A](https://www.youtube.com/playlist?list=PLangBM27OtEA): Autumn 2025, Aakanksha Chowdhery and Azalia Mirhoseini per the course page, advanced, 9 items. The course page has no video links, so the playlist is the only recording the catalog found.
- [Stanford CS193T](https://www.youtube.com/playlist?list=PLDrJO3v_iAZY): Autumn 2026, beginner, 9 items. Cynthia Bailey is named in the title of lecture 1; the syllabus has lectures titled AI Taking Action and Control Your AI.

Several single CS329Z lectures are also in the catalog: [CS329Z lecture 3: RAG Explained](https://www.youtube.com/watch?v=psLc-46GqY0), [CS329Z lecture 12: Benchmark Design](https://www.youtube.com/watch?v=_iVIugwpiUI), [CS329Z lecture 13: LLM-as-a-Judge](https://www.youtube.com/watch?v=J61-q-mk9y0), [CS329Z lecture 14: Prompt Injection and Guardrails](https://www.youtube.com/watch?v=svGRZtwuUs4), and the fireside chat [Andrew Ng and Diyi Yang fireside chat (CS329Z)](https://www.youtube.com/watch?v=aDHf1r6ZZRA) with Andrew Ng and Diyi Yang. Stanford's [Stanford CME295 (Autumn 2026)](https://www.youtube.com/playlist?list=PLakGfbKCei80) includes a lecture titled AI Agents.

**The Berkeley RDI agent courses.** Berkeley RDI has three agent online courses in the catalog; the course page for the first links its recordings. [Berkeley LLM Agents (Fall 2024)](https://www.youtube.com/playlist?list=PLS01nW3RtgopsNLeM936V4TNSsvvVglLc) (Dawn Song and Xinyun Chen, intermediate, 14 items) is the first edition. [Berkeley Advanced LLM Agents (Spring 2025)](https://www.youtube.com/playlist?list=PLS01nW3RtgorL3AW8REU9nGkzhvtn6Egn) (Dawn Song, Xinyun Chen and Kaiyu Yang, advanced, 12 items) is the second. [Berkeley Agentic AI (Fall 2025)](https://www.youtube.com/playlist?list=PLS01nW3RtgoqGkm4UeqNeZLccW-OGc1fJ) (Dawn Song, intermediate, 11 items) is the third. Their course numbers are CS294/194-196, CS294/194-280 and CS294/194-196 respectively. Dawn Song also gave a keynote, [Dawn Song: Towards Building Safe and Secure Agentic AI](https://www.youtube.com/watch?v=sfZkHOoZ07k).

| Course | Institution | Instructors | Term | Items | Level |
|---|---|---|---|---|---|
| [Stanford CS329Z](https://www.youtube.com/playlist?list=PLPRcF5HR02_U) | Stanford | Diyi Yang, Michael Ryan, John Yang (course page) | Autumn 2026 | 18 | intermediate |
| [Stanford CS329A](https://www.youtube.com/playlist?list=PLangBM27OtEA) | Stanford | Aakanksha Chowdhery, Azalia Mirhoseini (course page) | Autumn 2025 | 9 | advanced |
| [Stanford CS193T](https://www.youtube.com/playlist?list=PLDrJO3v_iAZY) | Stanford | Cynthia Bailey (lecture 1 title) | Autumn 2026 | 9 | beginner |
| [Berkeley LLM Agents (Fall 2024)](https://www.youtube.com/playlist?list=PLS01nW3RtgopsNLeM936V4TNSsvvVglLc) | UC Berkeley RDI | Dawn Song, Xinyun Chen | Fall 2024 | 14 | intermediate |
| [Berkeley Advanced LLM Agents (Spring 2025)](https://www.youtube.com/playlist?list=PLS01nW3RtgorL3AW8REU9nGkzhvtn6Egn) | UC Berkeley RDI | Dawn Song, Xinyun Chen, Kaiyu Yang | Spring 2025 | 12 | advanced |
| [Berkeley Agentic AI (Fall 2025)](https://www.youtube.com/playlist?list=PLS01nW3RtgoqGkm4UeqNeZLccW-OGc1fJ) | UC Berkeley RDI | Dawn Song | Fall 2025 | 11 | intermediate |
| [Hugging Face: The Agents Course](https://www.youtube.com/playlist?list=PLo2EIpI_JMQvNwIEfFWkqFrKdFr-ikRUP) | Hugging Face | not verified | n/a | not counted | beginner |
| [Hugging Face: MCP Course](https://www.youtube.com/playlist?list=PLo2EIpI_JMQsPJATwtcwi0Kw0io7Izloi) | Hugging Face | not verified | n/a | 4 | beginner |
| [LangChain: Deep Agents Quickstarts](https://www.youtube.com/playlist?list=PLfaIDFEXuae2wxMwj_UOgjml3OCfIfsrl) | LangChain | not verified | n/a | 3 | intermediate |
| [LangChain Academy: Introduction to LangGraph](https://www.youtube.com/watch?v=29XE10U6ooc) | LangChain | not verified | n/a | single video | intermediate |
| [LlamaIndex: LlamaAgents](https://www.youtube.com/playlist?list=PLTZkGHtR085b1xUOPO3jcZut94PWj9muH) | LlamaIndex | not verified | n/a | 9 | intermediate |
| [Google: Getting started with Agent Developer Kit (ADK)](https://www.youtube.com/playlist?list=PLOU2XLYxmsIIAPgM8FmtEcFTXLLzmh4DK) | Google | not verified | n/a | 18 | intermediate |

**Vendor and lab talks.** The catalog lists these by source. From Anthropic: [Anthropic: Tips for building AI agents](https://www.youtube.com/watch?v=LP5OCa20Zpg), [Anthropic: Building more effective AI agents](https://www.youtube.com/watch?v=uhJJgc-0iTQ), [Anthropic: The Model Context Protocol (MCP)](https://www.youtube.com/watch?v=CQywdSdi5iA), [Anthropic: Prompting 101](https://www.youtube.com/watch?v=ysPbXH0LpIE), [Anthropic: Prompting for Agents](https://www.youtube.com/watch?v=XSZP9GhhuAc), [Anthropic: AI prompt engineering, a deep dive](https://www.youtube.com/watch?v=T9aRN5JkmL8) and [Anthropic: Claude Code best practices](https://www.youtube.com/watch?v=gv0WHhKelSE). From the AI Engineer channel: [Barry Zhang: How We Build Effective Agents](https://www.youtube.com/watch?v=D7_ipDqhtwk) (Barry Zhang), [Zhang and Murag: Don't Build Agents, Build Skills Instead](https://www.youtube.com/watch?v=CEvIs9y1uog) (Barry Zhang and Mahesh Murag) and [Murag: Building Agents with MCP workshop](https://www.youtube.com/watch?v=kQmXtrmQ5Zg), a workshop of 1 hour 44 minutes by Mahesh Murag. On the technical side: [Shunyu Yao: Language Agents (PhD defense)](https://www.youtube.com/watch?v=zwfE6J2BIR4) is Shunyu Yao's PhD defense on language agents (advanced). Andrew Ng appears in [Andrew Ng: What's next for AI agentic workflows](https://www.youtube.com/watch?v=sal78ACtGTc), [Andrew Ng: Agentic AI course trailer](https://www.youtube.com/watch?v=w7vqXL4PWEE) (the trailer for the DeepLearning.AI Agentic AI course) and [Andrew Ng and Diyi Yang fireside chat (CS329Z)](https://www.youtube.com/watch?v=aDHf1r6ZZRA). Andrej Karpathy appears in [Karpathy: From Vibe Coding to Agentic Engineering](https://www.youtube.com/watch?v=96jN2OCOfLs) and [Karpathy: Software Is Changing (Again)](https://www.youtube.com/watch?v=LCEmiRjPEtQ). On evaluation: [Hamel Husain: How Engineers and PMs should collaborate on Evals](https://www.youtube.com/watch?v=XueTa4qrMpg), [Hamel Husain: AI Eval Concepts in 15 Minutes](https://www.youtube.com/watch?v=3rlYBCDK0K4), [Lenny's Podcast: Why AI evals are the hottest new skill](https://www.youtube.com/watch?v=BsWxPI9UM4c) and LangChain's [LangChain: The Judge](https://www.youtube.com/playlist?list=PLfaIDFEXuae0F271yEwenB79fvSHmOEVU). On serving: [vLLM Office Hours: Distributed Inference](https://www.youtube.com/watch?v=LH2QZehVJoc) and [vLLM: Easy, Fast, and Cheap LLM Serving](https://www.youtube.com/watch?v=9ih0EmcXRHE). An interview with Chip Huyen: [Chip Huyen: AI Engineering (Pragmatic Engineer)](https://www.youtube.com/watch?v=98o_L3jlixw).

**Short courses and vendor playlists.** The Hugging Face channel has [Hugging Face: The Agents Course](https://www.youtube.com/playlist?list=PLo2EIpI_JMQvNwIEfFWkqFrKdFr-ikRUP) and [Hugging Face: MCP Course](https://www.youtube.com/playlist?list=PLo2EIpI_JMQsPJATwtcwi0Kw0io7Izloi) (4 items), each tied to a written course whose page is linked. LangChain has [LangChain: Deep Agents Quickstarts](https://www.youtube.com/playlist?list=PLfaIDFEXuae2wxMwj_UOgjml3OCfIfsrl) (3 items) and [LangChain Academy: Introduction to LangGraph](https://www.youtube.com/watch?v=29XE10U6ooc). LlamaIndex has [LlamaIndex: LlamaAgents](https://www.youtube.com/playlist?list=PLTZkGHtR085b1xUOPO3jcZut94PWj9muH) (9 items). Google has [Google: Getting started with Agent Developer Kit (ADK)](https://www.youtube.com/playlist?list=PLOU2XLYxmsIIAPgM8FmtEcFTXLLzmh4DK) (18 items) and [Google Cloud Tech: Introduction to A2A](https://www.youtube.com/watch?v=Fbr_Solax1w). The DeepLearning.AI Agentic AI course page (not a YouTube course) lists Andrew Ng as instructor and a length of 9 hours 55 minutes, according to the catalog notes. These are vendor materials, so they follow the vendor's own tools; compare with [Agent frameworks](#frameworks) in this course for the alternatives.

**How the courses compare.** The university courses are built to be taken in order, with a syllabus, so they suit a learner who wants a structure. CS329Z is rated intermediate and is the catalog's pick for engineering. CS329A is rated advanced, and its title says self-improving agents, so read the course page before starting. CS193T is the only one of the three rated beginner. The three Berkeley editions were run in different terms and list different instructors, so they give different pictures; start with the Fall 2025 one for the newest. The vendor and lab talks are single sessions; they suit someone who already has the structure and wants to see how a team presents its approach.

**How to combine them with this course.** The agent sections of this course teach by topic with runnable code. The videos give the talks and the lectures behind the ideas. A working pairing:

- [Agentic AI foundations](#foundations) with [Berkeley Agentic AI (Fall 2025)](https://www.youtube.com/playlist?list=PLS01nW3RtgoqGkm4UeqNeZLccW-OGc1fJ) or the opening lectures of [Stanford CS329Z](https://www.youtube.com/playlist?list=PLPRcF5HR02_U), and [Anthropic: Prompting for Agents](https://www.youtube.com/watch?v=XSZP9GhhuAc) for prompting.
- [Agent design patterns](#patterns) with [Barry Zhang: How We Build Effective Agents](https://www.youtube.com/watch?v=D7_ipDqhtwk) and [Anthropic: Building more effective AI agents](https://www.youtube.com/watch?v=uhJJgc-0iTQ).
- [Tool use and function calling](#tools) with [Anthropic: Tips for building AI agents](https://www.youtube.com/watch?v=LP5OCa20Zpg).
- [Model Context Protocol and agent interoperability](#mcp) with [Anthropic: The Model Context Protocol (MCP)](https://www.youtube.com/watch?v=CQywdSdi5iA), [Murag: Building Agents with MCP workshop](https://www.youtube.com/watch?v=kQmXtrmQ5Zg) and [Hugging Face: MCP Course](https://www.youtube.com/playlist?list=PLo2EIpI_JMQsPJATwtcwi0Kw0io7Izloi).
- [Context engineering, memory and RAG](#memory) with [CS329Z lecture 3: RAG Explained](https://www.youtube.com/watch?v=psLc-46GqY0).
- [Evaluation and observability](#eval) with [CS329Z lecture 12: Benchmark Design](https://www.youtube.com/watch?v=_iVIugwpiUI), [CS329Z lecture 13: LLM-as-a-Judge](https://www.youtube.com/watch?v=J61-q-mk9y0), [Hamel Husain: AI Eval Concepts in 15 Minutes](https://www.youtube.com/watch?v=3rlYBCDK0K4) and [Hamel Husain: How Engineers and PMs should collaborate on Evals](https://www.youtube.com/watch?v=XueTa4qrMpg).
- [Production engineering, security and cost](#production) and [Agent safety, containment and oversight](#safety) with [CS329Z lecture 14: Prompt Injection and Guardrails](https://www.youtube.com/watch?v=svGRZtwuUs4) and [Dawn Song: Towards Building Safe and Secure Agentic AI](https://www.youtube.com/watch?v=sfZkHOoZ07k).
- [Agent frameworks](#frameworks) with [LangChain Academy: Introduction to LangGraph](https://www.youtube.com/watch?v=29XE10U6ooc), [Google: Getting started with Agent Developer Kit (ADK)](https://www.youtube.com/playlist?list=PLOU2XLYxmsIIAPgM8FmtEcFTXLLzmh4DK) and [LlamaIndex: LlamaAgents](https://www.youtube.com/playlist?list=PLTZkGHtR085b1xUOPO3jcZut94PWj9muH), and [Multi-agent systems](#multiagent) with [Google Cloud Tech: Introduction to A2A](https://www.youtube.com/watch?v=Fbr_Solax1w).
- [Deploying and serving agents: on-prem and cloud](#platforms) with [vLLM Office Hours: Distributed Inference](https://www.youtube.com/watch?v=LH2QZehVJoc) and [vLLM: Easy, Fast, and Cheap LLM Serving](https://www.youtube.com/watch?v=9ih0EmcXRHE).
- [Coding, browser and computer-use agents](#codingagents) with [Anthropic: Claude Code best practices](https://www.youtube.com/watch?v=gv0WHhKelSE).

The mapping uses the titles of the videos. It is not a claim about their contents, which were not watched; read the description on the video page.

**Common mistakes.** Watching talks without building: talk titles such as "Tips for building AI agents" are quick to watch and leave little behind unless an agent gets built afterwards. Taking only vendor material and missing the structure of a course. Taking CS329A or the Spring 2025 Berkeley course before the basics: both are rated advanced. Copying a framework choice from a vendor talk. Fix: pick one structured course (CS329Z or [Berkeley Agentic AI (Fall 2025)](https://www.youtube.com/playlist?list=PLS01nW3RtgoqGkm4UeqNeZLccW-OGc1fJ)), use this course for code, and use talks for the gaps.

**A sample 4-week agent block.** Week 1: [Berkeley Agentic AI (Fall 2025)](https://www.youtube.com/playlist?list=PLS01nW3RtgoqGkm4UeqNeZLccW-OGc1fJ) (first 6 lectures) with [Agentic AI foundations](#foundations). Week 2: [Barry Zhang: How We Build Effective Agents](https://www.youtube.com/watch?v=D7_ipDqhtwk), [Anthropic: Building more effective AI agents](https://www.youtube.com/watch?v=uhJJgc-0iTQ) and [Anthropic: Tips for building AI agents](https://www.youtube.com/watch?v=LP5OCa20Zpg) with [Agent design patterns](#patterns) and [Tool use and function calling](#tools). Week 3: [Anthropic: The Model Context Protocol (MCP)](https://www.youtube.com/watch?v=CQywdSdi5iA) and [Murag: Building Agents with MCP workshop](https://www.youtube.com/watch?v=kQmXtrmQ5Zg) with the MCP section. Week 4: the CS329Z lectures on benchmarks, judges and safety ([CS329Z lecture 12: Benchmark Design](https://www.youtube.com/watch?v=_iVIugwpiUI), [CS329Z lecture 13: LLM-as-a-Judge](https://www.youtube.com/watch?v=J61-q-mk9y0), [CS329Z lecture 14: Prompt Injection and Guardrails](https://www.youtube.com/watch?v=svGRZtwuUs4)), with the evaluation and safety sections. This is the agent half of the 8 and 12-week plans in the first topic.

::: deeper
**Agent courses age fast.** All three Stanford agent courses and the Berkeley recordings are dated by term; the CS329Z playlist is Autumn 2026. Models, protocols and frameworks named in a recording may have changed since. When a lecture and this course disagree on a current detail, such as a model name or a tool setting, trust the current documentation and the dated notes in this course, and use the lecture for the ideas.

**Reading a syllabus before committing.** Open the course page and look for four things: the term, the instructors, whether recordings are linked, and whether there are assignments you can do without enrolling. The CS329A page, for example, has no video links, and the catalog found a playlist on the Stanford Online channel anyway. A playlist can disappear; a page with notes outlives it.

> **Interview:** "How do you keep up with agent engineering?" Describe a system. One structured course for the base (a university course, with a date for finishing it). A short list of talks from teams that run agents in production, watched with a purpose. The official documentation of the tools you use, checked when you build. And a project that exercises it, with an evaluation. Give a recent example: a talk you watched, what you changed in code after it, and how you measured the change.
:::

::: check
?? Is there a Stanford course named "Agentic Engineering" in the catalog?
No. As of the catalog date no Stanford course in the catalog has that name. The closest by subject is CS329Z Engineering AI Agents. The phrase appears in the title of a Karpathy interview.

?? Which Berkeley RDI course is the newest in the catalog, and who teaches it?
Agentic AI, Fall 2025, with Dawn Song as the instructor named on the course page.

?? Why does this page map videos to sections by title only?
The videos were not watched. Titles say the subject; the course pages and video descriptions say more, and should be read before relying on a mapping.
:::

> **Tip:** Links verified with YouTube's lookup on 2026-12-29; course contents were not watched. Terms, instructors, item counts and levels are copied from the catalog.

::: resources
- Course: [Stanford CS329Z Engineering AI Agents](https://cs329z.stanford.edu) · links per-lecture videos
- Course: [Stanford CS329A Self-Improving AI Agents](https://cs329a.stanford.edu/) · no video links on the page
- Course: [Stanford CS193T Thinking with AI](https://web.stanford.edu/class/archive/cs/cs193t/cs193t.1272/) · the syllabus archive page
- Course: [Berkeley RDI LLM Agents, Fall 2024](https://rdi.berkeley.edu/llm-agents/f24) · lists Dawn Song and Xinyun Chen
- Course: [Berkeley RDI Advanced LLM Agents, Spring 2025](https://rdi.berkeley.edu/adv-llm-agents/sp25) · lists Kaiyu Yang as well
- Course: [Berkeley RDI Agentic AI, Fall 2025](https://rdi.berkeley.edu/agentic-ai/f25) · lists Dawn Song
- Course: [DeepLearning.AI Agentic AI course](https://www.deeplearning.ai/courses/agentic-ai/) · Andrew Ng's course page
- Course: [Hugging Face Agents Course](https://huggingface.co/learn/agents-course/unit0/introduction) · the written course
- Course: [Hugging Face MCP Course](https://huggingface.co/learn/mcp-course/unit0/introduction) · the written course
:::

### Researchers and educators to follow

::: plain
Behind every good course there is a person who decided to explain something carefully. Knowing the names helps in two ways: a lecturer's other work is often as good as the lecture, and following a few of them is a cheap way to keep up. This topic lists who made what, using only what has been checked.
:::

[[fig:learnpath_people]]

**How the list was made.** The list has 29 people from the catalog's people file. For each person the file records a role read from their own site or a course page, what they made, and a page or channel that returned a working response on 2026-12-29. Where a role could not be read, the table says "role not verified" and gives only what is known, for example that the person created a channel. No titles are filled in from memory, and nothing here says how influential or how good anyone is.

| Person | What the catalog verified | Made or appears in |
|---|---|---|
| Grant Sanderson (3Blue1Brown) | Creator of the 3Blue1Brown channel, which its site describes as focused on explaining math visually. Role not verified. | [3Blue1Brown: Essence of linear algebra](https://www.youtube.com/playlist?list=PLZHQObOWTQDPD3MizzM2xVFitgF8hE_ab), [3Blue1Brown: Essence of calculus](https://www.youtube.com/playlist?list=PLZHQObOWTQDMsr9K-rj53DwVRMYO3t5Yr), [3Blue1Brown: Neural networks](https://www.youtube.com/playlist?list=PLZHQObOWTQDNU6R1_67000Dx_ZCJB-3pi) |
| Josh Starmer | Creator of StatQuest. Role not verified. | [StatQuest: Statistics Fundamentals](https://www.youtube.com/playlist?list=PLblh5JKOoLUK0FLuzwntyYI10UQFUhsY9), [StatQuest: Machine Learning](https://www.youtube.com/playlist?list=PLblh5JKOoLUICTaGLRoHQDuF_7q2GfuJF), [StatQuest: Neural Networks](https://www.youtube.com/playlist?list=PLblh5JKOoLUIxGDQs4LFFD--41Vzf-ME1), [StatQuest: Transformer Neural Networks](https://www.youtube.com/watch?v=zxQyTK8quyY), [StatQuest: RL Essential Concepts](https://www.youtube.com/watch?v=Z-T0iJEXiwM), [StatQuest: RLHF](https://www.youtube.com/watch?v=qPN_XZcJf_s) |
| Andrew Ng | Founder of DeepLearning.AI, Managing General Partner at AI Fund, Chairman and Co-Founder of Coursera, Adjunct Professor at Stanford (his site). | [Machine Learning Specialization (Andrew Ng)](https://www.youtube.com/playlist?list=PLkDaE6sCZn6FNC6YRfRQc_FbeQrF8BwGI), [Neural Networks and Deep Learning (Deep Learning Specialization course 1)](https://www.youtube.com/playlist?list=PLkDaE6sCZn6Ec-XTbcX1uRg2_u4xOEky0), [Andrew Ng: Agentic AI course trailer](https://www.youtube.com/watch?v=w7vqXL4PWEE), [Andrew Ng: What's next for AI agentic workflows](https://www.youtube.com/watch?v=sal78ACtGTc), [Andrew Ng and Diyi Yang fireside chat (CS329Z)](https://www.youtube.com/watch?v=aDHf1r6ZZRA); the CS230 page lists him |
| Alexander Amini | Lead instructor and organizer of MIT 6.S191 (course site). Other role not verified. | [MIT 6.S191](https://www.youtube.com/playlist?list=PLtBw6njQRU-rwp5__7C0oIVt26ZgjG9NI) |
| Ava Amini | Principal Researcher at Microsoft Research; lead instructor of MIT 6.S191 (her site). | [MIT 6.S191](https://www.youtube.com/playlist?list=PLtBw6njQRU-rwp5__7C0oIVt26ZgjG9NI) |
| Andrej Karpathy | Creates educational AI videos on his YouTube channel; previously Director of AI at Tesla 2017 to 2022 and at OpenAI (his site). | [Karpathy: Neural Networks: Zero to Hero](https://www.youtube.com/playlist?list=PLAqhIrjkxbuWI23v9cThsA9GvCAUhRvKZ), [Karpathy: Deep Dive into LLMs like ChatGPT](https://www.youtube.com/watch?v=7xTGNNLPyMI), [Karpathy: Intro to Large Language Models](https://www.youtube.com/watch?v=zjkBMFhNj_g), [Karpathy: How I use LLMs](https://www.youtube.com/watch?v=EWvNQjAaOHw), [Karpathy: Let's build GPT](https://www.youtube.com/watch?v=kCc8FmEb1nY), [Karpathy: From Vibe Coding to Agentic Engineering](https://www.youtube.com/watch?v=96jN2OCOfLs), [Karpathy: Software Is Changing (Again)](https://www.youtube.com/watch?v=LCEmiRjPEtQ) |
| Jeremy Howard | Founding researcher at fast.ai; honorary professor at University of Queensland (his site). | [fast.ai: Practical Deep Learning for Coders](https://www.youtube.com/playlist?list=PLfYUBJiXbdtSvpQjSnJJ_PmDQB_VyT5iU), [fast.ai: Practical Deep Learning Part 2](https://www.youtube.com/playlist?list=PLfYUBJiXbdtRUvTUYpLdfHHp9a58nWVXP) |
| Yann LeCun | Executive Chairman, AMI Labs; Jacob T. Schwartz Professor at NYU (his page). | [NYU Deep Learning (Spring 2020)](https://www.youtube.com/playlist?list=PL80I41oVxglKcAHllsU0txr3OuTTaWX2v), with Alfredo Canziani |
| Christopher Manning | Named as Professor in the Stanford Online playlist title; no further title verified. | [Stanford CS224N (Spring 2024)](https://www.youtube.com/playlist?list=PLoROMvodv4rOaMFbaqxPDoLWjDaRAdP9D) |
| Percy Liang | Professor of Computer Science (courtesy in Statistics), Stanford. | [Stanford CS336 (Spring 2026)](https://www.youtube.com/playlist?list=PLoROMvodv4rMqXOcazWaTUHhq-yembLCV), co-instructor |
| Tatsunori Hashimoto | Assistant Professor, Computer Science, Stanford. | [Stanford CS336 (Spring 2026)](https://www.youtube.com/playlist?list=PLoROMvodv4rMqXOcazWaTUHhq-yembLCV), co-instructor |
| Jay Alammar | Role not stated on the pages read. His blog tagline is Visualizing machine learning one concept at a time; co-author of Hands-On Large Language Models. | The Illustrated Transformer blog; [Jay Alammar: How Transformer LLMs Work](https://www.youtube.com/watch?v=k1ILy23t89E) |
| Sebastian Raschka | LLM Research Engineer (his Ahead of AI about page). | [Raschka: Build a Large Language Model (From Scratch)](https://www.youtube.com/playlist?list=PLTKMiZHVd_2IIEsoJrWACkIxLRdfMlw11) |
| Umar Jamil | Role not stated on his site. | [Umar Jamil: Attention is all you need](https://www.youtube.com/watch?v=bCz4OMemCcA), [Umar Jamil: Coding a Transformer from scratch](https://www.youtube.com/watch?v=ISNdQcPhsts) |
| Graham Neubig | Role not verified; his channel has the CMU course playlists. | [CMU Advanced NLP (Spring 2024)](https://www.youtube.com/playlist?list=PL8PYTP1V4I8DZprnWryM4nR8IZl1ZXDjg), [CMU Neural Nets for NLP (2021)](https://www.youtube.com/playlist?list=PL8PYTP1V4I8AkaHEJ7lOOrlex-pcxS-XV) |
| David Silver | CEO of Ineffable Intelligence; professor at UCL; until recently led the RL team at DeepMind (his site). The catalog does not confirm he teaches the playlists below. | [DeepMind x UCL: Introduction to RL (2015)](https://www.youtube.com/playlist?list=PLqYmG7hTraZDM-OYHWgPebj2MfCFzFObQ), [DeepMind x UCL: RL Course (2018)](https://www.youtube.com/playlist?list=PLqYmG7hTraZBKeNJ-JE_eyJHZ7XgBoAyb) (instructor not named on a page that was read) |
| Chelsea Finn | Assistant Professor in CS and EE at Stanford; co-founder of Physical Intelligence. | [Stanford CS224R](https://www.youtube.com/playlist?list=PLoROMvodv4rPwxE0ONYRa_itZFdaKCylL) |
| Sergey Levine | Associate Professor, UC Berkeley EECS. | [Berkeley CS 185/285 (Spring 2026)](https://www.youtube.com/playlist?list=PLKq1TCpsv3Y4), [Berkeley CS 285 (2023)](https://www.youtube.com/playlist?list=PL_iWQOsE6TfVYGEGiAOMaOzzv41Jfm_Ps) |
| Dawn Song | Professor, Computer Science Division, UC Berkeley (her page); Berkeley RDI runs the agent MOOCs. | [Berkeley LLM Agents (Fall 2024)](https://www.youtube.com/playlist?list=PLS01nW3RtgopsNLeM936V4TNSsvvVglLc), [Berkeley Advanced LLM Agents (Spring 2025)](https://www.youtube.com/playlist?list=PLS01nW3RtgorL3AW8REU9nGkzhvtn6Egn), [Berkeley Agentic AI (Fall 2025)](https://www.youtube.com/playlist?list=PLS01nW3RtgoqGkm4UeqNeZLccW-OGc1fJ), [Dawn Song: Towards Building Safe and Secure Agentic AI](https://www.youtube.com/watch?v=sfZkHOoZ07k) |
| Xinyun Chen | Research Scientist, Google DeepMind (as listed on the Berkeley Fall 2024 course page). | co-instructor of [Berkeley LLM Agents (Fall 2024)](https://www.youtube.com/playlist?list=PLS01nW3RtgopsNLeM936V4TNSsvvVglLc) and [Berkeley Advanced LLM Agents (Spring 2025)](https://www.youtube.com/playlist?list=PLS01nW3RtgorL3AW8REU9nGkzhvtn6Egn) |
| Diyi Yang | Assistant professor, Computer Science, Stanford (her page); lead instructor of CS329Z. | [Stanford CS329Z](https://www.youtube.com/playlist?list=PLPRcF5HR02_U), [CS329Z lecture 3: RAG Explained](https://www.youtube.com/watch?v=psLc-46GqY0), [Andrew Ng and Diyi Yang fireside chat (CS329Z)](https://www.youtube.com/watch?v=aDHf1r6ZZRA) |
| Aakanksha Chowdhery and Azalia Mirhoseini | Listed as instructors on the CS329A course page; titles not given there. | [Stanford CS329A](https://www.youtube.com/playlist?list=PLangBM27OtEA) |
| Shunyu Yao | Researcher at OpenAI studying agents (his site). | ReAct and tau-bench (his site); [Shunyu Yao: Language Agents (PhD defense)](https://www.youtube.com/watch?v=zwfE6J2BIR4) |
| Chip Huyen | Writer and computer scientist; previously NVIDIA, Snorkel AI, Netflix (her site). | The book AI Engineering; [Chip Huyen: AI Engineering (Pragmatic Engineer)](https://www.youtube.com/watch?v=98o_L3jlixw) |
| Hamel Husain | Works on Applied Evals at OpenAI; previously Airbnb and GitHub (his blog); runs an AI Evals course cohort with Shreya Shankar. | [Hamel Husain: How Engineers and PMs should collaborate on Evals](https://www.youtube.com/watch?v=XueTa4qrMpg), [Hamel Husain: AI Eval Concepts in 15 Minutes](https://www.youtube.com/watch?v=3rlYBCDK0K4), [Lenny's Podcast: Why AI evals are the hottest new skill](https://www.youtube.com/watch?v=BsWxPI9UM4c) |
| Lilian Weng | Role not read. Her blog is Lil'Log, learning notes since 2017; no video channel verified. | Blog posts on agents and LLMs |
| Jerry Liu | The talk title names LlamaIndex; no title verified from his personal page. | [LlamaIndex channel](https://www.youtube.com/@LlamaIndex/playlists); talk: [Building the Document Context Layer for AI Agents](https://www.youtube.com/watch?v=RQi7x-navxU) |
| Harrison Chase | Talk titles name LangChain; no About page read. | [When to Build Your Own Agent Harness](https://www.youtube.com/watch?v=HI2q3ci3Iuc) |
| Barry Zhang and Mahesh Murag | Talk titles name Anthropic; no About page read. | [Barry Zhang: How We Build Effective Agents](https://www.youtube.com/watch?v=D7_ipDqhtwk), [Zhang and Murag: Don't Build Agents, Build Skills Instead](https://www.youtube.com/watch?v=CEvIs9y1uog), [Murag: Building Agents with MCP workshop](https://www.youtube.com/watch?v=kQmXtrmQ5Zg) |

**Teachers of maths and machine learning.** Grant Sanderson created the 3Blue1Brown channel, which his site describes as focused on explaining math visually; the catalog has his linear algebra, calculus and neural network series. Josh Starmer created StatQuest, and the catalog has his statistics, machine learning, neural network and transformer videos. Andrew Ng's site lists him as founder of DeepLearning.AI and Adjunct Professor at Stanford, and the DeepLearning.AI course page lists him as instructor of the Agentic AI course. Alexander Amini and Ava Amini are the lead instructors of MIT 6.S191 according to its course site. Ava Amini's own site lists her as Principal Researcher at Microsoft Research.

**Teachers of deep learning and language models.** Andrej Karpathy publishes his technical and general videos on his own channel; his site names the tracks the catalog uses. Jeremy Howard is the instructor of Practical Deep Learning for Coders, linked from course.fast.ai. Yann LeCun's page lists the NYU Deep Learning course taught with Alfredo Canziani. At Stanford, Christopher Manning is named in the CS224N playlist title, and Percy Liang and Tatsunori Hashimoto are the CS336 instructors. Jay Alammar writes the Illustrated Transformer blog and co-wrote Hands-On Large Language Models. Sebastian Raschka made the Build a Large Language Model playlist. Umar Jamil made two transformer videos, and Graham Neubig's channel carries the CMU playlists.

**Teachers of reinforcement learning.** Chelsea Finn is the instructor of CS224R at Stanford according to the course page. Sergey Levine's course CS 185/285 has recordings on the RAIL channel. David Silver's site says he is a professor at UCL who until recently led the RL team at DeepMind; the DeepMind x UCL playlists do not name an instructor on a page that was read, so this page does not say he teaches them.

**Teachers of agents.** Dawn Song's page lists her as a professor at Berkeley, and Berkeley RDI runs the three agent online courses; Xinyun Chen is a co-instructor of the first two. Diyi Yang is lead instructor of CS329Z. Aakanksha Chowdhery and Azalia Mirhoseini are named on the CS329A page as instructors. Shunyu Yao's site says he is a researcher at OpenAI studying agents and lists ReAct and tau-bench as his work; his PhD defense on language agents is in the catalog.

**Engineering practice.** Chip Huyen wrote the book AI Engineering. Hamel Husain's blog says he works on Applied Evals at OpenAI, and he runs an evaluation course with Shreya Shankar. Lilian Weng's blog, Lil'Log, holds learning notes since 2017. Jerry Liu, Harrison Chase, Barry Zhang and Mahesh Murag appear in talks whose titles name LlamaIndex, LangChain and Anthropic; no further role was verified.

**How to follow without drowning.** Pick one person per area and follow only that person's own channel or site. A sensible starter set for a data engineer heading for agents: one maths teacher (Grant Sanderson or Josh Starmer), Andrej Karpathy for neural networks and language models, one agent source (a course page from Dawn Song's or Diyi Yang's courses), and one evaluation source (Hamel Husain). Four sources are enough. More sources produce more watching and less building.

**Why read the person, not only the course.** A lecturer's own site often lists newer courses, notes and papers than a recording shows. A course page may be updated each term; a personal site tends to point to the current edition. For instance the CS229 course page now lists different instructors for Summer 2026 than the playlist title does. Following a teacher's site is one way to notice a new edition.

**Common mistakes.** Treating a famous name as a guarantee of a good lecture: the catalog only checks that the channel and pages exist. Quoting a person's job from memory: roles change, and the table shows only what the pages said on the check date. Following people for opinions rather than for teaching: the point of this list is courses and series, not commentary. Collecting follows and watching nothing.

**A sample habit.** On the first Monday of each month, open the four sources, note one new item from each, and pick one to act on: a notebook to run, a lecture to watch with the matching section, or a talk to turn into a test of your agent. Write down what changed. After three months the notes are a record of what the field did and what you tried.

::: deeper
**What was not verified.** For these people the people file could not confirm a role: Grant Sanderson and Josh Starmer (creators of their channels; roles not read), Jay Alammar, Lilian Weng, Graham Neubig and Umar Jamil (roles not stated or not read), Aakanksha Chowdhery and Azalia Mirhoseini (titles not given on the course page), Harrison Chase, Jerry Liu, Barry Zhang and Mahesh Murag (known only from talk titles), and Christopher Manning beyond the playlist title. The site of David Silver returned a rate-limit response on the check date though his channel worked; the facts used here come from the pages that were read.

**Pages change.** A site returned a working response on 2026-12-29; people change roles and sites change. Open the personal site before quoting a title.

> **Interview:** "Who do you follow, and what did you learn from them recently?" Name two or three people and one concrete item each, for example a course lecture you worked through and a change you made to code. Interviewers use this question to see whether learning leads to building. Avoid a list of famous names; give the one lesson you applied and how you checked that it worked.
:::

::: check
?? Why does the table say "role not verified" for some people?
The people file could only record what the pages read said. For some people no role was stated, or the personal page returned no text, so only facts such as "created the StatQuest channel" are given.

?? Which person does the catalog connect to the three Berkeley RDI agent courses?
Dawn Song, listed as an instructor of LLM Agents (Fall 2024), Advanced LLM Agents (Spring 2025) and Agentic AI (Fall 2025). Xinyun Chen is a co-instructor of the first two.

?? How many sources does this page suggest following, and why?
About four: one maths teacher, Karpathy, one agent source and one evaluation source. More leads to watching without building.
:::

> **Tip:** Links verified with YouTube's lookup on 2026-12-29; course contents were not watched. Roles are what the pages said on that date, and several are marked not verified.

::: resources
- Docs: [Andrej Karpathy](https://karpathy.ai) · his site and the technical video track
- Docs: [Andrew Ng](https://www.andrewng.org) · roles and courses
- Docs: [Jay Alammar](https://jalammar.github.io/about/) · the Illustrated Transformer blog
- Docs: [Lilian Weng, Lil'Log](https://lilianweng.github.io/) · learning notes since 2017
- Docs: [Chip Huyen](https://huyenchip.com/) · writing and the book AI Engineering
- Docs: [Hamel Husain](https://hamel.dev/) · evaluation talks and course
- Docs: [Shunyu Yao](https://ysymyth.github.io) · research on agents
- Docs: [Dawn Song](https://dawnsong.io) · research and the Berkeley agent courses
:::

## Wrap-up

### Cheat sheet

| Need | Pick from the catalog | Link |
|---|---|---|
| See linear algebra | 3Blue1Brown, beginner, 16 items | [3Blue1Brown: Essence of linear algebra](https://www.youtube.com/playlist?list=PLZHQObOWTQDPD3MizzM2xVFitgF8hE_ab) |
| See calculus | 3Blue1Brown, beginner, 12 items | [3Blue1Brown: Essence of calculus](https://www.youtube.com/playlist?list=PLZHQObOWTQDMsr9K-rj53DwVRMYO3t5Yr) |
| Probability | MIT RES.6-012, beginner (first 20 items) | [MIT RES.6-012 Introduction to Probability](https://www.youtube.com/playlist?list=PLUl4u3cNGP60hI9ATjSFgLZpbNJ7myAg6) |
| Statistics intuition | StatQuest, beginner | [StatQuest: Statistics Fundamentals](https://www.youtube.com/playlist?list=PLblh5JKOoLUK0FLuzwntyYI10UQFUhsY9) |
| A machine learning course | Stanford CS229, intermediate | [Stanford CS229 (Spring 2026)](https://www.youtube.com/playlist?list=PLaqpC4kq8Gpw) |
| A gentler machine learning start | Andrew Ng's specialization, beginner | [Machine Learning Specialization (Andrew Ng)](https://www.youtube.com/playlist?list=PLkDaE6sCZn6FNC6YRfRQc_FbeQrF8BwGI) |
| See neural networks | 3Blue1Brown, beginner | [3Blue1Brown: Neural networks](https://www.youtube.com/playlist?list=PLZHQObOWTQDNU6R1_67000Dx_ZCJB-3pi) |
| Neural networks in code | Karpathy, Zero to Hero | [Karpathy: Neural Networks: Zero to Hero](https://www.youtube.com/playlist?list=PLAqhIrjkxbuWI23v9cThsA9GvCAUhRvKZ) |
| A deep learning course (optional) | MIT 6.S191, beginner | [MIT 6.S191](https://www.youtube.com/playlist?list=PLtBw6njQRU-rwp5__7C0oIVt26ZgjG9NI) |
| Language models in one evening | Karpathy, Intro to Large Language Models | [Karpathy: Intro to Large Language Models](https://www.youtube.com/watch?v=zjkBMFhNj_g) |
| Transformers and NLP course | Stanford CS224N, intermediate | [Stanford CS224N (Spring 2024)](https://www.youtube.com/playlist?list=PLoROMvodv4rOaMFbaqxPDoLWjDaRAdP9D) |
| Reinforcement learning | Stanford CS234, intermediate | [Stanford CS234 (Spring 2024)](https://www.youtube.com/playlist?list=PLoROMvodv4rN4wG6Nk6sNpTEbuOSosZdX) |
| RLHF explained | StatQuest | [StatQuest: RLHF](https://www.youtube.com/watch?v=qPN_XZcJf_s) |
| Agents, a university course | Stanford CS329Z, intermediate | [Stanford CS329Z](https://www.youtube.com/playlist?list=PLPRcF5HR02_U) |
| Agents, another university course | Berkeley Agentic AI, Fall 2025 | [Berkeley Agentic AI (Fall 2025)](https://www.youtube.com/playlist?list=PLS01nW3RtgoqGkm4UeqNeZLccW-OGc1fJ) |
| MCP in depth | Murag's MCP workshop | [Murag: Building Agents with MCP workshop](https://www.youtube.com/watch?v=kQmXtrmQ5Zg) |

### Practice

::: try
**1. Build your own 12-week plan.** Copy the 12-week table in the first topic and change it to fit your week. Keep the columns Week, Watch, This course and Hours. Replace at least three courses with others from the catalog, drop one stage on purpose, and add one build task from [Agent project blueprints across domains](#projects) in week 11 or 12. Total the hours with the rule in the first topic (item count times the assumed length, doubled for practice) and check that it fits the hours you really have.
:::

?? Answer to 1
A good plan has one course per subject, a section of this course beside every video, a build task in the last weeks, and a total that matches the real hours. If the total is too high, cut watch items first (take fewer lectures of a long course), not the practice, because running code is what makes the lecture stick. State the cut and why, for example "skipped MIT 18.06 because the visual series was enough".

::: try
**2. Pick under a limit.** You have three weekends before an interview that asks about transformers and agents. Pick from the catalog and say what you skip.
:::

?? Answer to 2
Weekend 1: Karpathy's Intro to Large Language Models and StatQuest's transformer video, then the transformers section of this course. Weekend 2: Anthropic's talks on building effective agents with the patterns and tools sections. Weekend 3: the CS329Z lectures on benchmarks, judges and safety with the evaluation section. Skipped: the maths courses, CS224N beyond a few lectures, and deep RL. The answer names what is left out, which is the point.

::: try
**3. Check a playlist before you commit.** A playlist link in this section no longer works, or a course page shows a new term. List three steps.
:::

?? Answer to 3
Open the course page named in the table and read the current term and instructors. Look for a playlist or recordings linked from that page. Compare the syllabus with the sections of this course you plan to pair it with, and use the new edition only if the topics match; otherwise use the older recording and note its term.

::: try
**4. Map a lecture to a section.** Take any three lectures or talks from the agents topic and say which section of this course each supports, and what you would run after watching.
:::

?? Answer to 4
For example: the CS329Z lecture on benchmark design supports the evaluation section, and the matching step is building a small evaluation set and scoring an agent on it; the MCP workshop supports the MCP section, and the step is writing a small server; the CS329Z safety lecture supports the safety and production sections, and the step is testing an agent against an injection prompt. The titles give the subject only, so confirm on the video page.
### What comes next

You now have a path, a short list of courses for each stage and the people behind them. The next section, [Machine learning foundations](#mlbasics), starts the prerequisites with code: vectors and matrices, probability, gradients and the first models. Watch the matching 3Blue1Brown series, then work through its topics, and come back to this page when a stage needs a different course.