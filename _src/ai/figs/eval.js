/* eval: Evaluation and observability, original drawings */
Object.assign(FIGS, {

eval_loop:{ t:"The evaluation and observability loop", cap:"Offline, a harness runs the agent several times on each case of a versioned dataset, graders score outcome, answer and trajectory, and a CI gate compares the result case by case with main. Online, traces from production are sampled and graded, experts confirm the failures, and confirmed failures become new evaluation cases.", svg:S("ev1", 285, "Top row: evaluation dataset to harness to graders to report to CI gate. The gate leads down to production, then traces, online evals and annotation, which feeds back up into the dataset.",
  T(20, 22, "Offline: before a change ships", "sm") +
  B(20, 40, 130, 56, "pr", ["Eval dataset", "versioned JSONL"]) +
  B(175, 40, 130, 56, "box", ["Harness", "n runs per case"]) +
  B(330, 40, 130, 56, "ka", ["Graders", "code, SQL, judge"]) +
  B(485, 40, 120, 56, "box", ["Report", "per case, per tag"]) +
  B(630, 40, 115, 56, "st", ["CI gate", "merge or block"]) +
  A("ev1", "M150 68 L169 68") + A("ev1", "M305 68 L324 68") + A("ev1", "M460 68 L479 68") + A("ev1", "M605 68 L624 68") +
  A("ev1", "M687 96 L687 184") +
  B(630, 190, 115, 56, "okf", ["Production", "real traffic"]) +
  B(485, 190, 120, 56, "box", ["Traces", "OTel spans"]) +
  B(330, 190, 130, 56, "ka", ["Online evals", "sample, judge"]) +
  B(175, 190, 130, 56, "sp", ["Annotation", "expert labels"]) +
  A("ev1", "M630 218 L611 218") + A("ev1", "M485 218 L466 218") + A("ev1", "M330 218 L311 218") +
  A("ev1", "M175 218 L85 218 L85 102", "acc") +
  T(20, 272, "Online: after it ships; confirmed failures become new cases", "sm")) },

eval_judge:{ t:"Calibrating an LLM judge against people", cap:"A sample of outputs, including real failures, is labelled by a domain expert and graded by the judge. Agreement is measured with Cohen's kappa and the true positive and true negative rates. Until agreement is close to what two experts reach, the rubric is improved from the disagreements; then the judge runs at scale in CI and on production samples.", svg:S("ev2", 285, "Outputs go to expert labels and to the LLM judge; both go to a comparison with kappa, TPR and TNR; if close to human level the judge is used at scale, otherwise the rubric is fixed and the judge re-run.",
  B(20, 85, 110, 56, "box", ["Outputs", "incl. failures"]) +
  B(165, 30, 135, 50, "pr", ["Expert labels", "pass or fail"]) +
  B(165, 140, 135, 50, "sp", ["LLM judge", "rubric + evidence"]) +
  B(330, 85, 130, 56, "ka", ["Compare", "kappa, TPR, TNR"]) +
  B(490, 85, 112, 56, "st", ["Close to", "human level?"]) +
  B(640, 85, 105, 56, "okf", ["Use at scale", "CI, online"]) +
  B(420, 200, 150, 50, "box", ["Fix the rubric", "read disagreements"]) +
  A("ev2", "M130 100 L147 100 L147 55 L159 55") + A("ev2", "M130 126 L147 126 L147 165 L159 165") +
  A("ev2", "M300 55 L315 55 L315 100 L324 100") + A("ev2", "M300 165 L315 165 L315 126 L324 126") +
  A("ev2", "M460 113 L484 113") + A("ev2", "M602 113 L634 113") +
  T(618, 104, "yes", "sm", "middle") +
  A("ev2", "M552 141 L552 194", "kac") + T(560, 174, "no", "sm") +
  A("ev2", "M420 225 L232 225 L232 196", "kac") +
  T(380, 272, "Keep the labelled set as the judge's own regression test", "sm", "middle")) },

eval_trace:{ t:"One agent run as a trace", cap:"The trace of the tracing example on a timeline. The invoke_agent span is the root; each model call is a chat span carrying token usage, and each tool call is an execute_tool span. The first SQL call failed, so its span has status ERROR, which a backend can filter on across all traces.", svg:S("ev3", 285, "A waterfall of six spans: invoke_agent analyst spans the whole run; below it chat, execute_tool with an error, chat, execute_tool, chat, in time order on an axis from 0 to 4 seconds.",
  T(20, 45, "invoke_agent analyst", "mono") +
  T(32, 77, "chat local-llama-70b", "mono") +
  T(32, 109, "execute_tool run_sql", "mono") +
  T(32, 141, "chat local-llama-70b", "mono") +
  T(32, 173, "execute_tool run_sql", "mono") +
  T(32, 205, "chat local-llama-70b", "mono") +
  B(200, 30, 520, 22, "sp", ["agent: 4.0 s"], false) +
  B(205, 62, 125, 22, "st", ["812 / 41 tok"], false) +
  '<rect class="ka" x="335" y="94" width="30" height="22" rx="6"/>' + T(374, 109, "ERROR no such column", "sm") +
  B(370, 126, 130, 22, "st", ["960 / 48 tok"], false) +
  '<rect class="ka" x="505" y="158" width="55" height="22" rx="6"/>' + T(568, 173, "OK, 1 row", "sm") +
  B(565, 190, 150, 22, "st", ["1034 / 12 tok"], false) +
  '<path class="ln" d="M200 232 L720 232"/>' +
  T(200, 248, "0 s", "sm", "middle") + T(330, 248, "1 s", "sm", "middle") + T(460, 248, "2 s", "sm", "middle") +
  T(590, 248, "3 s", "sm", "middle") + T(714, 248, "4 s", "sm", "middle") +
  T(380, 274, "Spans export when they end; parent ids rebuild this tree", "sm", "middle")) },

eval_stack:{ t:"An on-premises observability stack for agents", cap:"Agent services, MCP servers and evaluation runs all emit OpenTelemetry. The Collector redacts content, tail-samples and derives span metrics, then fans out: traces to Tempo or Jaeger, metrics to Prometheus, and full LLM traces to self-hosted Langfuse or Phoenix. Grafana shows traces and metrics together; online evaluators read traces from the LLM store and write scores back.", svg:S("ev4", 300, "Agent service, MCP servers and eval runs send OTLP to an OpenTelemetry Collector, which exports to Tempo or Jaeger, Prometheus, and Langfuse or Phoenix. Tempo and Prometheus feed Grafana. Online evals read from Langfuse or Phoenix and write scores back.",
  B(20, 40, 140, 50, "box", ["Agent service", "OTel SDK"]) +
  B(20, 120, 140, 50, "box", ["MCP servers", "tools, sub-agents"]) +
  B(20, 200, 140, 50, "box", ["Eval runs", "CI, env=eval"]) +
  B(215, 100, 150, 90, "ka", ["OTel Collector", "redact, tail-sample", "span metrics"]) +
  B(420, 20, 150, 50, "pr", ["Tempo or Jaeger", "traces"]) +
  B(420, 110, 150, 50, "pr", ["Prometheus", "metrics, alerts"]) +
  B(420, 200, 150, 50, "sp", ["Langfuse or Phoenix", "LLM view, scores"]) +
  B(610, 40, 130, 80, "st", ["Grafana", "dashboards", "alerts"]) +
  B(610, 200, 130, 50, "okf", ["Online evals", "judges, queues"]) +
  A("ev4", "M160 65 L185 65 L185 120 L209 120") + A("ev4", "M160 145 L209 145") + A("ev4", "M160 225 L185 225 L185 170 L209 170") +
  A("ev4", "M365 120 L390 120 L390 45 L414 45") + A("ev4", "M365 135 L414 135") + A("ev4", "M365 170 L390 170 L390 225 L414 225") +
  A("ev4", "M570 50 L604 50") + A("ev4", "M570 115 L604 115") +
  A("ev4", "M570 214 L604 214") + A("ev4", "M610 238 L576 238", "acc dash") +
  T(380, 284, "One instrumentation, several backends; content goes only to the access-controlled LLM store", "sm", "middle")) },

eval_suite_frameworks:{ t:"One suite, four frameworks", cap:"The same 20 cases and the same agent function feed promptfoo, DeepEval, Ragas and Inspect. Each framework applies its own graders to the answer and the tool calls, and all four report the same three failures: c07, c15 and c17.", svg:S("ev11", 250, "A box for cases.jsonl leads to run_agent, which leads to four framework boxes (promptfoo, DeepEval, Ragas, Inspect), which all lead to one result box: 17 of 20 passed.",
  B(20, 95, 110, 56, "pr", ["cases.jsonl", "20 cases"]) +
  B(160, 95, 130, 56, "box", ["run_agent", "answer + tool calls"]) +
  B(345, 14, 150, 46, "ka", ["promptfoo", "YAML + provider"]) +
  B(345, 72, 150, 46, "ka", ["DeepEval", "pytest metrics"]) +
  B(345, 130, 150, 46, "ka", ["Ragas", "message metrics"]) +
  B(345, 188, 150, 46, "ka", ["Inspect", "task + scorers"]) +
  B(570, 85, 170, 76, "okf", ["Same result", "17 of 20 pass", "c07, c15, c17 fail"]) +
  A("ev11", "M130 123 L154 123") +
  A("ev11", "M290 123 L318 123 L318 37 L339 37") + A("ev11", "M318 95 L339 95") + A("ev11", "M318 153 L339 153") + A("ev11", "M318 123 L318 211 L339 211") +
  A("ev11", "M495 37 L532 37 L532 110 L564 110") + A("ev11", "M495 95 L520 95 L520 120 L564 120") + A("ev11", "M495 153 L520 153 L520 130 L564 130") + A("ev11", "M495 211 L532 211 L532 140 L564 140")) },

eval_exit_codes:{ t:"What each framework does when cases fail", cap:"In these runs promptfoo exited with 100 and deepeval test run with 1, so a CI job fails by itself. Inspect exited with 0 even though cases failed, and Ragas has no runner. For those two, and as a rule, a gate step reads the scores and fails below a threshold.", svg:S("ev12", 250, "Four boxes for promptfoo, DeepEval, Ragas and Inspect with their exit behaviour on failures. All lead to a pass-rate gate step that reads the results and exits non-zero below a threshold.",
  B(20, 20, 160, 36, "ka", ["promptfoo"]) + B(205, 20, 160, 36, "ka", ["DeepEval"]) + B(390, 20, 160, 36, "ka", ["Ragas"]) + B(575, 20, 165, 36, "ka", ["Inspect"]) +
  B(20, 82, 160, 50, "okf", ["exit 100", "fails the job"]) + B(205, 82, 160, 50, "okf", ["exit 1", "fails the job"]) +
  B(390, 82, 160, 50, "st", ["no runner", "your script exits"]) + B(575, 82, 165, 50, "st", ["exit 0", "even with failures"]) +
  A("ev12", "M100 56 L100 80") + A("ev12", "M285 56 L285 80") + A("ev12", "M470 56 L470 80") + A("ev12", "M657 56 L657 80") +
  B(20, 178, 720, 50, "sp", ["Pass-rate gate in CI", "read results.json, the log or your scores, compare per tag with main, exit non-zero below the threshold"]) +
  A("ev12", "M470 132 L470 176") + A("ev12", "M657 132 L657 176") + A("ev12", "M100 132 L100 176", "ln dash") + A("ev12", "M285 132 L285 176", "ln dash")) },

eval_platform_layers:{ t:"Framework and platform do different jobs", cap:"A framework runs and scores the suite in CI. A platform keeps what comes out: experiment history, datasets, traces linked to scores and online evaluation of sampled production traffic. Reviewers read failures there, and confirmed failures go back into the dataset.", svg:S("ev13", 270, "A framework run in CI sends results to a platform that holds experiment history, datasets, traces with scores and online evals. Production traffic sends traces into the platform. Reviewers read from it and add failures to datasets.",
  B(20, 40, 150, 56, "ka", ["Framework run", "in CI, per commit"]) +
  B(20, 175, 150, 56, "okf", ["Production", "sampled traces"]) +
  B(225, 14, 515, 232, "fill", [""]) + T(240, 38, "Platform", "b") +
  B(250, 55, 215, 56, "box", ["Experiment history", "compare with baseline"]) +
  B(500, 55, 215, 56, "pr", ["Datasets", "versioned cases"]) +
  B(250, 130, 215, 56, "sp", ["Traces + scores", "open a failing case"]) +
  B(500, 130, 215, 56, "st", ["Online evals", "judge a sample"]) +
  T(482, 222, "Reviewers read failures; confirmed ones become new cases", "sm", "middle") +
  A("ev13", "M170 68 L219 68") + A("ev13", "M170 203 L219 203")) },

eval_read_leaderboard:{ t:"Reading a leaderboard row", cap:"A score belongs to the whole system and to one version of the benchmark. Check the system, the mode, the version and date, who ran it and the noise before you trust a row, use it to shortlist models, and decide on your own cases.", svg:S("ev14", 235, "A leaderboard row is checked on five points: system, mode, version and date, who ran it, and noise. The result shortlists candidates, and the decision is made on your own suite.",
  B(300, 8, 160, 40, "box", ["Leaderboard row"]) +
  B(20, 82, 136, 52, "sp", ["System", "model + scaffold"]) + B(166, 82, 136, 52, "sp", ["Mode", "FC or prompt"]) + B(312, 82, 136, 52, "sp", ["Version", "tasks and date"]) +
  B(458, 82, 136, 52, "sp", ["Who ran it", "vendor or team"]) + B(604, 82, 136, 52, "sp", ["Noise", "interval, trials"]) +
  A("ev14", "M300 38 L88 38 L88 80") + A("ev14", "M340 48 L234 48 L234 80") + A("ev14", "M380 48 L380 80") + A("ev14", "M420 48 L526 48 L526 80") + A("ev14", "M460 38 L672 38 L672 80") +
  B(110, 178, 230, 46, "pr", ["Shortlist candidates"]) + B(420, 178, 230, 46, "okf", ["Decide on your own cases"]) +
  A("ev14", "M380 134 L380 156 L225 156 L225 176") + A("ev14", "M340 201 L414 201")) },

eval_trial_triage:{ t:"From trials to suites", cap:"Each case runs several times. A case that never passes is inspected first, because the task or the grader may be broken. A case that always passes joins the regression suite. A case in between stays in the capability suite. Report pass@k and pass^k together.", svg:S("ev15", 235, "Twenty cases run five trials each. Cases with zero passes go to inspection, cases with all passes go to the regression suite, and cases in between stay in the capability suite. All three feed a report with pass at k and pass hat k.",
  B(20, 82, 150, 56, "pr", ["20 cases", "5 trials each"]) +
  B(280, 14, 240, 50, "st", ["0 of 5 passes", "inspect task and grader"]) +
  B(280, 92, 240, 50, "okf", ["5 of 5 passes", "regression suite"]) +
  B(280, 170, 240, 50, "ka", ["1 to 4 of 5", "capability suite"]) +
  B(590, 82, 150, 56, "box", ["Report", "pass@5 and pass^5"]) +
  A("ev15", "M170 110 L225 110 L225 39 L274 39") + A("ev15", "M225 110 L225 117 L274 117") + A("ev15", "M225 110 L225 195 L274 195") +
  A("ev15", "M520 39 L555 39 L555 100 L584 100") + A("ev15", "M520 117 L584 117") + A("ev15", "M520 195 L555 195 L555 130 L584 130")) },

eval_simloop:{ t:"A simulated user drives the agent, and the end state decides", cap:"A scenario gives the simulator a goal, a persona and a first message. The simulator and the agent talk until the simulator says the stop word or the turn limit is reached. The checker reads what the agent changed in the environment and, if wanted, a rubric over the transcript. Several runs of the same scenario give pass^k.", svg:S("ev20", 250, "A scenario feeds a user simulator that talks back and forth with the agent under test. The agent acts on an environment. A checker reads the environment's end state and gives pass or fail.",
  B(20, 30, 175, 60, "pr", ["Scenario", "goal, persona, start"]) +
  B(250, 30, 175, 60, "ka", ["User simulator", "model, hidden goal"]) +
  B(500, 30, 130, 60, "box", ["Agent", "under test"]) +
  A("ev20", "M195 60 L244 60") +
  A("ev20", "M425 48 L494 48") + A("ev20", "M494 74 L425 74") +
  T(335, 112, "stops on the stop word or max turns", "sm", "middle") +
  B(500, 150, 130, 60, "sp", ["Environment", "real or simulated"]) +
  A("ev20", "M565 90 L565 144") +
  B(250, 150, 175, 60, "st", ["Checker", "end state, rubric"]) +
  A("ev20", "M500 180 L431 180") +
  B(20, 150, 175, 60, "okf", ["Pass or fail", "pass^k over runs"]) +
  A("ev20", "M250 180 L201 180") +
  T(575, 124, "tool calls", "sm") ) },

eval_integrity:{ t:"Three ways a score misleads, and what to do about each", cap:"Leakage and eval awareness let the agent reach the answer without doing the task. Infrastructure noise changes the score without any change to the agent. Each has a cheap counter that belongs in the eval harness.", svg:S("ev21", 260, "Three causes at the top: leakage, eval awareness and infrastructure noise. An arrow from each leads to its counter below: private held-out set, transcript reading and blocking lookups, pinned resources with repeated runs.",
  B(15, 25, 235, 80, "st", ["Leakage", "answers are public, copied", "or mirrored on the web"]) +
  B(262, 25, 235, 80, "st", ["Eval awareness", "agent guesses it is a test", "and looks up the key"]) +
  B(509, 25, 236, 80, "st", ["Infrastructure noise", "memory and time limits", "change the score"]) +
  A("ev21", "M132 105 L132 150") + A("ev21", "M380 105 L380 150") + A("ev21", "M627 105 L627 150") +
  B(15, 150, 235, 70, "okf", ["Private held-out set", "canary strings, fresh tasks"]) +
  B(262, 150, 235, 70, "okf", ["Read transcripts", "block benchmark lookups"]) +
  B(509, 150, 236, 70, "okf", ["Pin resources", "repeat runs, report ranges"]) +
  T(380, 248, "A score without these controls is a measurement of the harness as much as the agent", "sm", "middle")) }

});
