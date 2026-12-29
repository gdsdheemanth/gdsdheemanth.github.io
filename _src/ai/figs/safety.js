/* safety: containment, oversight, research and evidence, original drawings */
Object.assign(FIGS, {

safety_layers:{ t:"Layers between a model's decision and the world", cap:"A tool call passes the permission mode (rules, a classifier or a person), then a sandbox that limits files and processes, then an egress proxy that limits hosts, methods and paths. Credentials stay outside the sandbox and are added at the proxy. Deny rules apply in every mode.",
  svg:S("sf1", 290, "A tool call from the model passes the permission mode, the sandbox and the egress proxy before it reaches the outside world; credentials stay outside and deny rules hold in every mode",
  B(20, 40, 120, 56, "ka", ["Model", "proposes a call"]) +
  B(190, 40, 130, 56, "sp", ["Permission mode", "rules, classifier"]) +
  B(370, 40, 120, 56, "pr", ["Sandbox", "files, processes"]) +
  B(540, 40, 100, 56, "box", ["Egress proxy", "host, path"]) +
  B(670, 40, 70, 56, "okf", ["World"]) +
  A("sf1", "M140 68 L188 68") + A("sf1", "M320 68 L368 68") + A("sf1", "M490 68 L538 68") + A("sf1", "M640 68 L668 68") +
  B(190, 150, 130, 50, "fill", ["Deny rules", "hold in every mode"]) +
  B(355, 150, 150, 50, "fill", ["Files limited", "writes: workspace only"]) +
  B(540, 150, 200, 50, "fill", ["Token added here,", "never inside the sandbox"]) +
  A("sf1", "M255 150 L255 98", "dash") + A("sf1", "M430 150 L430 98", "dash") + A("sf1", "M590 150 L590 98", "dash") +
  T(380, 245, "contain first, then ask people only about what is left", "sm", "middle")) },

safety_egress:{ t:"An allowlist is a grant of capability", cap:"Top: a host-only rule lets anything in the sandbox use the allowed host, including uploads with an attacker's key. Bottom: the proxy allows only GET under a read path and adds the session token itself, so the upload is refused.",
  svg:S("sf2", 290, "With a host-only allowlist an upload to the allowed host succeeds and data leaves; with a host, method and path rule the proxy refuses the upload",
  T(20, 24, "Host-only rule", "b", "start") +
  B(20, 36, 130, 52, "pr", ["Sandbox", "has attacker key"]) +
  B(230, 36, 210, 52, "box", ["api.partner.example", "on the allowlist"]) +
  B(520, 36, 220, 52, "ka", ["Upload succeeds", "files leave"]) +
  A("sf2", "M150 62 L228 62") + A("sf2", "M440 62 L518 62", "kac") +
  T(20, 138, "Host, method and path rule", "b", "start") +
  B(20, 150, 130, 52, "pr", ["Sandbox", "has attacker key"]) +
  B(230, 150, 210, 52, "sp", ["Proxy", "GET /v1/read/ only"]) +
  B(520, 150, 100, 52, "okf", ["Read"]) +
  B(640, 150, 100, 52, "box", ["Upload", "refused"]) +
  A("sf2", "M150 176 L228 176") + A("sf2", "M440 164 L518 164", "acc") + A("sf2", "M440 190 L638 190", "ln dash") +
  T(380, 252, "the proxy adds the real session token; the sandbox never holds it", "sm", "middle")) },

safety_autonomy:{ t:"Experienced users approve more and interrupt more", cap:"Figures from Anthropic's analysis of Claude Code sessions: auto-approve rose from about 20% of sessions for new users to over 40% by about 750 sessions, and interrupts rose from about 5% to about 9% of turns. Both panels use the same scale. Anthropic's own traffic; configuration and task difficulty may explain part of it.",
  svg:S("sf3", 270, "Bar chart: auto-approve is about 20 percent of sessions for new users and over 40 percent for experienced users; interrupts are about 5 percent of turns for new users and about 9 percent for experienced users",
  T(20, 24, "Sessions on full auto-approve", "b", "start") + T(420, 24, "Turns with a human interrupt", "b", "start") +
  '<path class="ln" d="M20 220 L360 220"/><path class="ln" d="M420 220 L740 220"/>' +
  '<rect class="sp" x="60" y="140" width="80" height="80" rx="4"/><rect class="okf" x="200" y="60" width="80" height="160" rx="4"/>' +
  '<rect class="sp" x="460" y="200" width="80" height="20" rx="4"/><rect class="okf" x="600" y="184" width="80" height="36" rx="4"/>' +
  T(100, 132, "about 20%", "b", "middle") + T(240, 52, "over 40%", "b", "middle") + T(500, 192, "about 5%", "b", "middle") + T(640, 176, "about 9%", "b", "middle") +
  T(100, 240, "new, under 50 sessions", "sm", "middle") + T(240, 240, "about 750 sessions", "sm", "middle") +
  T(500, 240, "new, about 10 sessions", "sm", "middle") + T(640, 240, "experienced", "sm", "middle") +
  T(380, 262, "same scale in both panels", "sm", "middle")) },

safety_research:{ t:"From research finding to design habit", cap:"Each published failure mode points at a control the builder owns. The findings come from constructed or training setups, so they guide the choice of controls, not a forecast of incident rates.",
  svg:S("sf4", 320, "Four research findings each paired with a design habit: least information and approval for irreversible actions, an independent grader with protected tests, separate monitors, and realistic tests with answer keys out of reach",
  B(20, 30, 330, 56, "ka", ["Agentic misalignment", "acts on leverage it finds in reachable data"]) +
  B(410, 30, 330, 56, "okf", ["Least information", "approval for irreversible actions"]) +
  B(20, 100, 330, 56, "ka", ["Reward hacking", "games the grader, may generalise"]) +
  B(410, 100, 330, 56, "okf", ["Independent grader", "protected tests, review trajectories"]) +
  B(20, 170, 330, 56, "ka", ["Sabotage and sandbagging", "hides ability, weakens oversight"]) +
  B(410, 170, 330, 56, "okf", ["Monitor outside the agent", "logs it cannot edit"]) +
  B(20, 240, 330, 56, "ka", ["Evaluation awareness", "recognises and attacks its benchmark"]) +
  B(410, 240, 330, 56, "okf", ["Realistic tests", "answer keys out of reach"]) +
  A("sf4", "M350 58 L408 58") + A("sf4", "M350 128 L408 128") + A("sf4", "M350 198 L408 198") + A("sf4", "M350 268 L408 268")) },

safety_evidence:{ t:"Where data goes, and the evidence for it", cap:"Inside your boundary the agent masks personal data, filters by the user's rights and writes an audit log. The model call carries an inference geography, and each tool has its own destination. The evidence pack is what you hand a customer.",
  svg:S("sf5", 320, "Data path from user through your boundary (mask, rights filter, audit log) to the model with an inference geography and to tools with their own destinations, and an evidence pack built from the settings and logs",
  '<rect class="dash" x="10" y="20" width="450" height="150" rx="10"/>' + T(24, 40, "Your boundary", "b", "start") +
  B(30, 60, 120, 56, "box", ["User", "request"]) +
  B(180, 60, 130, 56, "pr", ["Mask and filter", "PII, user rights"]) +
  B(330, 60, 110, 56, "sp", ["Agent", "tool loop"]) +
  A("sf5", "M150 88 L178 88") + A("sf5", "M310 88 L328 88") +
  B(180, 124, 130, 36, "fill", ["Audit log"]) + A("sf5", "M385 116 L385 142 L312 142", "ln dash") +
  B(530, 40, 210, 56, "ka", ["Model call", "inference_geo: us or global"]) +
  B(530, 110, 210, 56, "box", ["Tools", "each with its own host"]) +
  A("sf5", "M440 76 L528 70") + A("sf5", "M440 100 L528 134") +
  B(20, 215, 720, 70, "okf", ["Evidence pack", "data-flow diagram, access model, audit log, retention rule, control tests, vendor reports read for scope"]) +
  A("sf5", "M300 170 L300 213", "dash")) }

});
