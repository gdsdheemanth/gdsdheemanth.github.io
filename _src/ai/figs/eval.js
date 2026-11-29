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
  T(380, 284, "One instrumentation, several backends; content goes only to the access-controlled LLM store", "sm", "middle")) }

});
