/* patterns: Agent design patterns, original drawings */
Object.assign(FIGS, {

patterns_spectrum:{ t:"Who decides the next step", cap:"Eight of the nine patterns, ordered by who decides the next step. The top row are workflows: code fixes the path and the model fills in each step, choosing at most a branch, the subtasks or a quality verdict. The bottom row are agents, where the model writes the plan or picks every next action. The ninth, human-in-the-loop, can be added anywhere a mistake would be costly.", svg:S("pat1", 250, "A horizontal spectrum from code decides to model decides, with the workflow patterns on the left and the agent patterns on the right",
  A("pat1", "M30 60 L730 60", "acc") +
  T(30, 40, "code decides the path", "b") + T(730, 40, "model decides the path", "b", "end") +
  B(20, 85, 128, 56, "fill", ["Chaining", "fixed steps, gates"]) +
  B(158, 85, 128, 56, "fill", ["Routing", "model picks branch"]) +
  B(296, 85, 128, 56, "fill", ["Parallel", "fan-out, vote"]) +
  B(434, 85, 140, 56, "sp", ["Orchestrator", "model picks tasks"]) +
  B(584, 85, 156, 56, "sp", ["Evaluator loop", "model judges quality"]) +
  B(20, 160, 230, 56, "ka", ["Plan-and-execute", "model writes plan, code runs it"]) +
  B(265, 160, 230, 56, "ka", ["Reflection", "agent checks own work"]) +
  B(510, 160, 230, 56, "ka", ["ReAct", "model picks every action"]) +
  T(380, 240, "workflows (top row) are testable and cheap; agents (bottom row) adapt to what they find", "sm", "middle")) },

patterns_orchestrator:{ t:"Orchestrator-workers", cap:"The orchestrator reads the request and decides the subtasks at run time. Code validates and caps the plan before any worker runs. Each worker sees only its own slice, and a synthesis step checks and combines the results.", svg:S("pat2", 280, "A request goes to an orchestrator that emits a plan; code validates it; three workers each handle one file; a synthesizer combines and checks the results",
  B(10, 110, 120, 60, "box", ["Request", "move DAGs off", "old bucket"]) +
  B(160, 110, 130, 60, "ka", ["Orchestrator", "writes the plan"]) +
  B(320, 110, 110, 60, "st", ["Validate", "cap, targets exist"]) +
  B(470, 20, 130, 50, "fill", ["Worker 1", "orders_daily.py"]) +
  B(470, 115, 130, 50, "fill", ["Worker 2", "refunds_daily.py"]) +
  B(470, 210, 130, 50, "fill", ["Worker n", "decided at run time"]) +
  B(630, 110, 120, 60, "okf", ["Synthesize", "check, combine"]) +
  A("pat2", "M130 140 L154 140") + A("pat2", "M290 140 L314 140") +
  A("pat2", "M430 130 L464 48") + A("pat2", "M430 140 L464 140") + A("pat2", "M430 150 L464 232") +
  A("pat2", "M600 45 L624 125") + A("pat2", "M600 140 L624 140") + A("pat2", "M600 235 L624 155")) },

patterns_react_plan:{ t:"ReAct versus plan-and-execute", cap:"ReAct (left) calls the model before every action and decides one step at a time. Plan-and-execute (right) calls the model to write a plan, runs the steps in code or with a cheap model, and calls the model again only to replan when a step fails or surprises it.", svg:S("pat3", 300, "Left: a loop of model, tool and observation. Right: planner to a list of steps run by an executor, with failures going to a replanner that feeds a new plan back",
  T(170, 24, "ReAct", "b", "middle") +
  B(90, 40, 160, 50, "ka", ["Model", "thought + action"]) +
  B(90, 140, 160, 50, "fill", ["Tool", "runs the action"]) +
  B(90, 230, 160, 50, "box", ["Observation", "appended to history"]) +
  A("pat3", "M170 90 L170 134") + A("pat3", "M170 190 L170 224") +
  A("pat3", "M90 255 L50 255 L50 65 L84 65") + T(44, 160, "repeat", "sm", "end") +
  T(540, 24, "Plan-and-execute", "b", "middle") +
  B(330, 40, 130, 50, "ka", ["Planner", "writes all steps"]) +
  B(490, 40, 250, 50, "st", ["Plan: check, load, validate, swap"], false) +
  B(490, 140, 250, 50, "fill", ["Executor", "runs steps in code"]) +
  B(330, 140, 130, 50, "ka", ["Replanner", "on failure only"]) +
  B(490, 230, 250, 50, "okf", ["Done", "results and report"]) +
  A("pat3", "M460 65 L484 65") + A("pat3", "M615 90 L615 134") +
  A("pat3", "M490 165 L466 165", "ln dash") + A("pat3", "M395 140 L395 115 L560 115 L560 96", "ln dash") + T(410, 131, "new plan", "sm") +
  A("pat3", "M615 190 L615 224")) },

patterns_hitl:{ t:"Pause, review, resume", cap:"When the agent requests a gated action, the run saves its state and queues a review item, and the process ends. A reviewer approves, edits or rejects, possibly hours later. The run resumes from the checkpoint: approved or edited actions execute exactly as reviewed, and a rejection returns to the model as an error with the reason.", svg:S("pat4", 270, "The agent loop hits a gated tool, saves a checkpoint, puts an item in the review queue and stops; a reviewer decides; the run resumes from the checkpoint",
  B(20, 40, 150, 60, "ka", ["Agent loop", "requests delete"]) +
  B(210, 40, 150, 60, "st", ["Policy in code", "auto, approve, deny"]) +
  B(400, 40, 150, 60, "box", ["Checkpoint", "messages, call"]) +
  B(590, 40, 150, 60, "pr", ["Review queue", "exact arguments"]) +
  A("pat4", "M170 70 L204 70") + A("pat4", "M360 70 L394 70") + A("pat4", "M550 70 L584 70") +
  T(465, 137, "process ends; nothing waits in memory", "sm", "end") +
  B(590, 170, 150, 60, "sp", ["Reviewer", "approve, edit, reject"]) +
  B(310, 170, 200, 60, "okf", ["Resume", "same run id, idempotent"]) +
  B(20, 170, 200, 60, "ka", ["Agent continues", "result or error + reason"]) +
  A("pat4", "M665 100 L665 164") + A("pat4", "M590 200 L516 200") + A("pat4", "M310 200 L226 200") +
  A("pat4", "M475 100 L475 164", "ln dash")) },

patterns_deepresearch:{ t:"A deep research agent: lead, parallel subagents, citation pass", cap:"The lead agent saves its plan outside its context window, starts subagents that each search with their own clean context, and receives only short findings. A separate citation pass checks every claim against its source before the report goes out.",
  svg:S("pat5", 340, "A question goes to a lead agent that writes its plan to memory, starts three subagents in parallel that search documents, receives findings, and passes a draft to a citation checker before the report",
  B(20, 140, 110, 56, "box", ["Question", "from the user"]) +
  B(175, 130, 150, 76, "ka", ["Lead agent", "plans, delegates,", "writes the draft"]) +
  B(175, 30, 150, 50, "fill", ["Plan memory", "a file outside context"]) +
  B(400, 50, 140, 48, "sp", ["Subagent A", "own context"]) +
  B(400, 144, 140, 48, "sp", ["Subagent B", "own context"]) +
  B(400, 238, 140, 48, "sp", ["Subagent C", "own context"]) +
  B(600, 50, 140, 236, "box", ["Search tools", "and documents", "", "each subagent", "loops: search,", "read, search again"]) +
  B(175, 270, 150, 56, "pr", ["Citation pass", "claim vs source"]) +
  B(20, 270, 110, 56, "okf", ["Report", "claims with ids"]) +
  A("pat5", "M130 168 L173 168") +
  A("pat5", "M250 130 L250 82", "ln dash") + A("pat5", "M280 82 L280 128", "ln dash") +
  A("pat5", "M325 160 L360 160 L360 74 L398 74", "kac") + A("pat5", "M325 168 L398 168", "kac") + A("pat5", "M325 176 L360 176 L360 262 L398 262", "kac") +
  A("pat5", "M540 74 L598 74") + A("pat5", "M540 168 L598 168") + A("pat5", "M540 262 L598 262") +
  A("pat5", "M250 206 L250 268") +
  A("pat5", "M175 298 L132 298", "acc") +
  T(470, 312, "findings return as short text, not full transcripts", "sm", "middle") +
  T(264, 244, "draft", "sm", "start") + T(150, 262, "checked", "sm", "middle")) },

patterns_treesearch:{ t:"Best-of-n against a beam over reasoning steps", cap:"Best-of-n spends its calls on whole independent attempts and lets a verifier pick. A beam spends them step by step: it proposes several next steps, judges each partial state and keeps only the best few. Both need a check that is cheaper or more reliable than the generator.",
  svg:S("pat6", 300, "Left, a question fans out to n independent tries and a verifier picks one. Right, a beam search keeps the best two partial states at each of three steps",
  T(190, 22, "Best-of-n: whole tries, then verify", "b", "middle") + T(570, 22, "Beam: keep the best few at each step", "b", "middle") +
  B(20, 112, 80, 48, "box", ["Question"]) +
  B(150, 44, 90, 34, "fill", ["try 1"], false) + B(150, 96, 90, 34, "fill", ["try 2"], false) + B(150, 148, 90, 34, "okf", ["try 3"], false) + B(150, 200, 90, 34, "fill", ["try n"], false) +
  B(290, 112, 80, 48, "pr", ["Verifier"]) +
  A("pat6", "M100 128 L148 62") + A("pat6", "M100 134 L148 114") + A("pat6", "M100 140 L148 166") + A("pat6", "M100 146 L148 218") +
  A("pat6", "M240 62 L288 128", "ln dash") + A("pat6", "M240 114 L288 134", "ln dash") + A("pat6", "M240 166 L288 140", "kac") + A("pat6", "M240 218 L288 146", "ln dash") +
  T(190, 262, "cost: n calls, no sharing between tries", "sm", "middle") +
  T(440, 44, "step 1", "sm", "middle") + T(570, 44, "step 2", "sm", "middle") + T(700, 44, "step 3", "sm", "middle") +
  B(400, 56, 80, 30, "okf", ["state"], false) + B(400, 112, 80, 30, "okf", ["state"], false) + B(400, 168, 80, 30, "fill", ["pruned"], false) + B(400, 224, 80, 30, "fill", ["pruned"], false) +
  B(530, 56, 80, 30, "fill", ["pruned"], false) + B(530, 112, 80, 30, "okf", ["state"], false) + B(530, 168, 80, 30, "okf", ["state"], false) + B(530, 224, 80, 30, "fill", ["pruned"], false) +
  B(660, 84, 80, 30, "okf", ["state"], false) + B(660, 140, 80, 30, "okf", ["verified"], false) +
  A("pat6", "M480 71 L528 71") + A("pat6", "M480 127 L528 127") + A("pat6", "M480 127 L528 183") +
  A("pat6", "M610 127 L658 99") + A("pat6", "M610 183 L658 155") +
  T(570, 282, "cost: proposals per state, plus a judge call per candidate", "sm", "middle")) },

patterns_skilllib:{ t:"A skill library: retrieve, write, verify, store", cap:"The agent sees the best-matching verified skills, writes a new function, and a test run decides whether it enters the library. A failed run goes back to the model as an error message. Only code that passed its tests is stored, so the library grows without growing its mistakes.",
  svg:S("pat7", 270, "A task retrieves skills from a library, Claude writes a function, tests run, a pass stores the skill in the library and a fail sends the error back to Claude",
  B(20, 60, 120, 52, "box", ["New task", "plain words"]) +
  B(190, 60, 130, 52, "ka", ["Retrieve", "match by description"]) +
  B(370, 60, 130, 52, "sp", ["Claude writes", "one new function"]) +
  B(550, 60, 190, 52, "pr", ["Run tests", "separate process, timeout"]) +
  B(550, 180, 190, 52, "okf", ["Passed: store", "code, description, tests"]) +
  B(190, 180, 130, 60, "fill", ["Skill library", "verified skills only"]) +
  A("pat7", "M140 86 L188 86") + A("pat7", "M320 86 L368 86") + A("pat7", "M500 86 L548 86") +
  A("pat7", "M645 112 L645 178", "kac") + A("pat7", "M550 208 L322 210", "kac") +
  A("pat7", "M255 178 L255 114", "ln dash") +
  A("pat7", "M645 60 L645 34 L435 34 L435 58", "ln dash") +
  T(540, 24, "fail: the error text goes back to Claude", "sm", "middle") +
  T(660, 150, "pass", "sm", "start")) },


});
