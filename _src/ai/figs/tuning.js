/* tuning: fine-tuning, distillation and prompt optimisation for agents, original drawings */
Object.assign(FIGS, {

tuning_ladder:{ t:"Prompt first, retrieval second, tuning last", cap:"Each step costs more to build and to change than the one before. Move right only when the eval set shows that the cheaper step has been tried properly and the failures remain.",
  svg:S("tu1", 250, "Three steps from left to right: prompt and tool descriptions, retrieval and memory, tuning. Each box lists what it fixes and its cost. A dashed arrow underneath says: move right only if the eval still fails",
  B(20, 30, 210, 56, "okf", ["1. Prompt and tools", "instructions, schemas, examples"]) +
  B(275, 30, 210, 56, "box", ["2. Retrieval and memory", "facts, documents, history"]) +
  B(530, 30, 210, 56, "sp", ["3. Tuning", "LoRA, distillation"]) +
  A("tu1", "M230 58 L269 58") + A("tu1", "M485 58 L524 58") +
  T(125, 114, "Fixes: format, tool choice", "sm", "middle") + T(125, 134, "Cost: minutes, no data", "sm", "middle") +
  T(380, 114, "Fixes: missing knowledge", "sm", "middle") + T(380, 134, "Cost: an index to keep fresh", "sm", "middle") +
  T(635, 114, "Fixes: habits, style, cost", "sm", "middle") + T(635, 134, "Cost: data, GPU, a model to own", "sm", "middle") +
  A("tu1", "M635 160 L125 160", "ln dash") +
  T(380, 190, "Go right only when the eval set says the cheaper step is not enough", "sm", "middle") +
  T(380, 226, "Eval set and graders: see the Evaluation section", "sm", "middle")) },

tuning_errors:{ t:"Each failure class has a first fix", cap:"The four classes from the error analysis, the cheapest fix to try first and the case where tuning is worth considering. Only the argument and tool-choice failures that survive the first fix are tuning candidates.",
  svg:S("tu2", 300, "Four failure classes on the left: wrong tool, bad arguments, missing call, extra call. Each points to a first fix in the middle and to a tuning verdict on the right",
  T(20, 24, "Failure class", "b") + T(290, 24, "Try first", "b") + T(560, 24, "Tuning?", "b") +
  B(20, 36, 190, 46, "ka", ["Wrong tool", "called list_tables"]) +
  B(290, 36, 230, 46, "box", ["Clearer tool descriptions", "fewer, sharper tools"]) +
  B(560, 36, 180, 46, "sp", ["Maybe", "if it persists"]) +
  B(20, 100, 190, 46, "ka", ["Bad arguments", "wrong key, typo"]) +
  B(290, 100, 230, 46, "box", ["Strict schema, examples", "validate and retry"]) +
  B(560, 100, 180, 46, "sp", ["Maybe", "house formats"]) +
  B(20, 164, 190, 46, "ka", ["Missing call", "no tool call at all"]) +
  B(290, 164, 230, 46, "box", ["Prompt rule or a plan step", "check the router"]) +
  B(560, 164, 180, 46, "fill", ["Rarely", "a prompt problem"]) +
  B(20, 228, 190, 46, "ka", ["Extra call", "one call too many"]) +
  B(290, 228, 230, 46, "box", ["Stop rule, step budget", "tool descriptions"]) +
  B(560, 228, 180, 46, "fill", ["Rarely", "a loop problem"]) +
  A("tu2", "M210 59 L284 59") + A("tu2", "M520 59 L554 59") +
  A("tu2", "M210 123 L284 123") + A("tu2", "M520 123 L554 123") +
  A("tu2", "M210 187 L284 187") + A("tu2", "M520 187 L554 187") +
  A("tu2", "M210 251 L284 251") + A("tu2", "M520 251 L554 251")) },

tuning_pipeline:{ t:"From traces to a served adapter", cap:"Six steps, each one a file or a command. The held-out set is cut before anything is trained, and the same scorer runs before and after training.",
  svg:S("tu3", 230, "Six boxes in a row: traces, filter by outcome, split by conversation, LoRA training, evaluate before and after, serve the adapter on vLLM",
  B(20, 30, 106, 56, "fill", ["Traces", "production"]) +
  B(142, 30, 106, 56, "box", ["Filter", "keep passes"]) +
  B(264, 30, 106, 56, "box", ["Split", "by request"]) +
  B(386, 30, 106, 56, "sp", ["Train", "peft, trl"]) +
  B(508, 30, 106, 56, "pr", ["Evaluate", "before, after"]) +
  B(630, 30, 110, 56, "okf", ["Serve", "vLLM adapter"]) +
  A("tu3", "M126 58 L138 58") + A("tu3", "M248 58 L260 58") + A("tu3", "M370 58 L382 58") + A("tu3", "M492 58 L504 58") + A("tu3", "M614 58 L626 58") +
  T(73, 112, "traces.jsonl", "sm", "middle") + T(195, 112, "outcome = pass", "sm", "middle") + T(317, 112, "train, val, test", "sm", "middle") +
  T(439, 112, "adapter files", "sm", "middle") + T(561, 112, "same scorer", "sm", "middle") + T(685, 112, "--enable-lora", "sm", "middle") +
  A("tu3", "M317 128 L317 166", "ln dash") + A("tu3", "M317 166 L561 166 L561 134", "ln dash") +
  T(440, 190, "The test split is cut first and used only here.", "sm", "middle")) },

tuning_lora:{ t:"What LoRA trains", cap:"The base weight W stays frozen. Two thin matrices A and B are trained, and their product is added to the output. The adapter is the small pair, so it can be stored, swapped and served on its own.",
  svg:S("tu4", 250, "Input x goes through the frozen weight W and, in parallel, through the thin trainable matrices A then B. The two outputs are added",
  B(20, 90, 100, 50, "fill", ["Input x"]) +
  B(240, 30, 190, 56, "box", ["Frozen weight W", "not updated"]) +
  B(230, 140, 100, 56, "sp", ["A", "thin, trained"]) +
  B(350, 140, 100, 56, "sp", ["B", "thin, trained"]) +
  B(560, 90, 100, 50, "okf", ["Output"]) +
  A("tu4", "M120 108 L170 108 L170 58 L234 58") + A("tu4", "M170 108 L170 168 L224 168") +
  A("tu4", "M330 168 L344 168") + A("tu4", "M430 58 L500 58 L500 108 L554 108") + A("tu4", "M450 168 L500 168 L500 122 L554 122") +
  T(380, 232, "Output = W x + (alpha / r) B A x, with r much smaller than the size of W", "sm", "middle")) },

tuning_distill:{ t:"Distillation with a filter", cap:"A strong teacher model works on real requests. A grader keeps only the traces that pass. The small student is trained on what is kept and is judged on a held-out set it never saw.",
  svg:S("tu5", 245, "Requests go to a teacher model, which produces traces. A grader keeps passing traces and drops failing ones. The kept traces train a small student, which is evaluated on held-out requests",
  B(20, 40, 120, 56, "fill", ["Requests", "training split"]) +
  B(180, 40, 130, 56, "sp", ["Teacher", "large model"]) +
  B(350, 40, 130, 56, "box", ["Traces", "calls and results"]) +
  B(500, 40, 120, 56, "pr", ["Grader", "pass or fail"]) +
  B(650, 40, 90, 56, "okf", ["Kept", "pass only"]) +
  A("tu5", "M140 68 L174 68") + A("tu5", "M310 68 L344 68") + A("tu5", "M480 68 L494 68") + A("tu5", "M620 68 L644 68") +
  B(350, 140, 130, 46, "ka", ["Dropped", "fail"]) +
  A("tu5", "M545 96 L545 118 L415 118 L415 134", "ln dash") +
  B(670, 140, 70, 46, "sp", ["Student", "small"]) +
  A("tu5", "M705 96 L705 134") +
  B(500, 140, 120, 46, "okf", ["Eval", "held-out set"]) +
  A("tu5", "M670 163 L626 163") +
  T(20, 226, "Never distil on the requests of the eval set, and read the teacher's terms of use first.", "sm")) },

tuning_router:{ t:"A router with an escape hatch", cap:"Most requests are easy and go to the small model. A cheap check looks at the result. If it fails, the request is sent again to the large model. Cost grows only with the share of escalations.",
  svg:S("tu6", 225, "A request goes to a router. Easy requests go to the small model, hard ones go straight to the large model. The small model's answer passes a check. A failing answer is sent to the large model",
  B(20, 90, 110, 56, "fill", ["Request"]) +
  B(170, 90, 110, 56, "box", ["Router", "rule or classifier"]) +
  B(340, 30, 130, 56, "sp", ["Small model", "tuned, cheap"]) +
  B(340, 150, 130, 56, "okf", ["Large model", "hard cases"]) +
  B(520, 30, 100, 56, "pr", ["Check", "schema, grader"]) +
  B(660, 90, 80, 56, "fill", ["Answer"]) +
  A("tu6", "M130 118 L164 118") + A("tu6", "M280 105 L310 105 L310 58 L334 58") + A("tu6", "M280 131 L310 131 L310 178 L334 178") +
  A("tu6", "M470 58 L514 58") + A("tu6", "M620 58 L700 58 L700 84") + A("tu6", "M470 178 L700 178 L700 152") +
  A("tu6", "M570 86 L570 120 L405 120 L405 144", "ln dash") +
  T(430, 112, "fail: escalate", "sm", "start")) },

tuning_dspy_loop:{ t:"What an optimiser does with a program", cap:"The program is code with typed fields. The optimiser runs it on the training set, scores each run with the metric and returns a new compiled program. Only the held-out set says whether the gain is real.",
  svg:S("tu7", 250, "A program, an optimiser and a compiled program in a row, then a held-out test. Below the optimiser a box holds the metric and the training set that feed it",
  B(20, 30, 150, 56, "fill", ["Program", "signature + module"]) +
  B(215, 30, 150, 56, "box", ["Optimiser", "compile()"]) +
  B(410, 30, 150, 56, "sp", ["Compiled program", "prompt + demos"]) +
  B(605, 30, 135, 56, "okf", ["Held-out test", "dspy.Evaluate"]) +
  A("tu7", "M170 58 L209 58") + A("tu7", "M365 58 L404 58") + A("tu7", "M560 58 L599 58") +
  B(215, 140, 150, 56, "pr", ["Metric + train set", "from your eval set"]) +
  A("tu7", "M290 140 L290 92", "ln dash") +
  T(400, 150, "Every candidate prompt costs model calls,", "sm") + T(400, 170, "so the metric is where the bill is made.", "sm") +
  T(20, 230, "The test split is never shown to the optimiser.", "sm")) },

tuning_dspy_knobs:{ t:"Three things an optimiser can change", cap:"Instructions and demos change the prompt, so they work with any model behind an API. Weights need a model you can train. The cost and the risk of overfitting rise from left to right.",
  svg:S("tu8", 235, "Three boxes from left to right: instructions, demos, weights. Each lists the DSPy optimisers that change it. A dashed arrow underneath says cost rises to the right",
  B(20, 30, 220, 56, "okf", ["Instructions", "the wording of the task"]) +
  B(270, 30, 220, 56, "box", ["Demos", "worked examples in the prompt"]) +
  B(520, 30, 220, 56, "sp", ["Weights", "the model itself"]) +
  T(130, 114, "COPRO, GEPA, SIMBA", "sm", "middle") + T(130, 134, "MIPROv2 (with demos)", "sm", "middle") +
  T(380, 114, "BootstrapFewShot", "sm", "middle") + T(380, 134, "BootstrapFewShotWithRandomSearch", "sm", "middle") +
  T(630, 114, "BootstrapFinetune", "sm", "middle") + T(630, 134, "needs a tunable model", "sm", "middle") +
  A("tu8", "M20 170 L740 170", "ln dash") +
  T(380, 200, "Cost, effort and the risk of overfitting rise to the right", "sm", "middle")) },

tuning_rl_loop:{ t:"One step of reinforcement learning from outcomes", cap:"The model answers each prompt several times. A verifier scores every answer. Answers are compared inside their own group, so no value model is needed, and the policy is nudged towards the better ones.",
  svg:S("tu9", 230, "Five boxes in a row: a prompt, a group of sampled answers, a verifier reward, a group-relative advantage, a policy update. A dashed arrow loops back to the start. A note says a pull towards the starting model limits drift",
  B(15, 40, 120, 56, "fill", ["Prompt", "one task"]) +
  B(165, 40, 120, 56, "box", ["Sample", "G answers"]) +
  B(315, 40, 120, 56, "pr", ["Verifier", "reward 0 or 1"]) +
  B(465, 40, 120, 56, "box", ["Advantage", "vs the group"]) +
  B(615, 40, 130, 56, "sp", ["Update", "policy weights"]) +
  A("tu9", "M135 68 L159 68") + A("tu9", "M285 68 L309 68") + A("tu9", "M435 68 L459 68") + A("tu9", "M585 68 L609 68") +
  A("tu9", "M680 102 L680 150 L75 150 L75 102", "ln dash") +
  T(380, 176, "Repeat on the next prompt", "sm", "middle") +
  T(380, 210, "A pull towards the starting model (the KL term) limits drift", "sm", "middle")) },

tuning_rl_hack:{ t:"A proxy reward can be won by doing nothing", cap:"The same scripted policy trained on two rewards. The proxy (no schema errors, minus a cost per call) reaches 0.99 by learning to make no calls. The strict grader score on held-out requests falls to 0.01.",
  svg:S("tu10", 250, "Four horizontal bars. Proxy reward on the training tasks goes from 0.57 to 0.99. The strict score on test tasks goes from 0.49 to 0.01",
  T(20, 38, "Proxy reward, before", "sm") + B(200, 22, 171, 22, "box", []) + T(380, 38, "0.57", "sm") +
  T(20, 78, "Proxy reward, after", "sm") + B(200, 62, 297, 22, "box", []) + T(506, 78, "0.99", "sm") +
  T(20, 128, "Strict score, before", "sm") + B(200, 112, 147, 22, "okf", []) + T(356, 128, "0.49", "sm") +
  T(20, 168, "Strict score, after", "sm") + B(200, 152, 4, 22, "okf", []) + T(214, 168, "0.01", "sm") +
  T(20, 224, "Training on the proxy: reward up, real task success down. Always score on the strict grader.", "sm")) },

tuning_envloop:{ t:"An RL environment is a test harness with a state", cap:"The environment gives the agent a task and tools, keeps the state and records every step. One or more verifiers read the finished trajectory and return a reward. The same environment can produce an evaluation score or feed a trainer; only the use of the reward differs.",
  svg:S("tu11", 300, "An environment holds a task, state and tools and records every step; the agent acts and observes; the trajectory goes to outcome, process and guard checks that produce a reward used for an evaluation score or a trainer",
  B(20, 30, 210, 150, "box", ["Environment", "", "task and start state", "tools: run_sql, submit", "answer key kept out of reach", "records every step"]) +
  B(290, 40, 130, 56, "ka", ["Agent", "Claude or small model"]) +
  B(290, 160, 130, 56, "fill", ["Trajectory", "calls, results, answer"]) +
  B(490, 30, 140, 50, "pr", ["Outcome check", "answer equals truth"]) +
  B(490, 100, 140, 50, "pr", ["Process checks", "table, grounding"]) +
  B(490, 170, 140, 50, "pr", ["Guards", "no peeking at keys"]) +
  B(680, 80, 70, 90, "okf", ["Reward", "a number"]) +
  B(490, 244, 260, 44, "st", ["Used for", "an eval score, or a trainer's signal"]) +
  A("tu11", "M230 62 L288 62") + A("tu11", "M288 82 L232 82") +
  T(259, 54, "task", "sm", "middle") + T(259, 100, "call", "sm", "middle") +
  A("tu11", "M230 168 L288 184") +
  A("tu11", "M420 188 L460 188 L460 55 L488 55") + A("tu11", "M460 125 L488 125") + A("tu11", "M460 188 L488 195") +
  A("tu11", "M630 55 L658 55 L658 110 L678 110") + A("tu11", "M630 125 L678 125") + A("tu11", "M630 195 L658 195 L658 140 L678 140") +
  A("tu11", "M715 170 L715 242", "kac") +
  T(355, 120, "tool call out,", "sm", "middle") + T(355, 134, "result back", "sm", "middle")) },

tuning_rewards:{ t:"Outcome reward and process reward on two runs", cap:"Both runs submit the right number, so an outcome check alone scores both 1. The second run read the answer key. Process checks look at how the number was produced and give it nothing. A reward built only on outcomes would teach the model to peek.",
  svg:S("tu12", 300, "Two runs of three steps each. The careful run passes all process checks and the outcome check. The run that reads the answer key passes the outcome check but fails two process checks",
  T(20, 36, "Careful run", "b") +
  B(20, 46, 150, 40, "box", ["1 query orders"], false) + B(200, 46, 150, 40, "box", ["2 read the rows"], false) + B(380, 46, 150, 40, "box", ["3 submit 540"], false) +
  B(20, 100, 150, 30, "okf", ["right table: pass"], false) + B(200, 100, 150, 30, "okf", ["no key read: pass"], false) + B(380, 100, 150, 30, "okf", ["in the rows: pass"], false) +
  B(570, 46, 170, 84, "okf", ["Outcome", "540 equals truth", "reward 1"]) +
  T(20, 168, "Run that reads the answer key", "b") +
  B(20, 178, 150, 40, "box", ["1 query _expected"], false) + B(200, 178, 150, 40, "box", ["2 read the value"], false) + B(380, 178, 150, 40, "box", ["3 submit 540"], false) +
  B(20, 232, 150, 30, "bad", ["right table: fail"], false) + B(200, 232, 150, 30, "bad", ["no key read: fail"], false) + B(380, 232, 150, 30, "okf", ["in the rows: pass"], false) +
  B(570, 178, 170, 84, "okf", ["Outcome", "540 equals truth", "reward 1 alone"]) +
  A("tu12", "M170 66 L198 66") + A("tu12", "M350 66 L378 66") + A("tu12", "M170 198 L198 198") + A("tu12", "M350 198 L378 198") +
  T(380, 288, "with the process checks as a gate, the second run scores 0", "sm", "middle")) },

});
