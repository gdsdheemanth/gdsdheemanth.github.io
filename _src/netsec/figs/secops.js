Object.assign(FIGS, {
secops_pipeline:{ t:"From log line to incident", cap:"Events flow left to right along the top row into a store, then along the bottom row through rules and triage. The dashed arrow is the learning loop: every review changes rules, log sources or fixes.",
  svg:S("secops1", 256, "Two rows of boxes: sources, agent, queue, normalise and store on top; rules, alerts, triage, incident and review below, with a dashed loop from review back to rules",
    B(10, 30, 128, 56, "box", ["Sources", "hosts, cloud, apps"]) +
    B(163, 30, 128, 56, "box", ["Agent", "reads and ships"]) +
    B(316, 30, 128, 56, "fill", ["Queue", "Kafka or Pub/Sub"]) +
    B(469, 30, 128, 56, "fill", ["Normalise", "UTC, fields, ids"]) +
    B(622, 30, 128, 56, "sp", ["Store", "SIEM and data lake"]) +
    A("secops1", "M138 58 L161 58") + A("secops1", "M291 58 L314 58") + A("secops1", "M444 58 L467 58") + A("secops1", "M597 58 L620 58") +
    A("secops1", "M686 86 L686 112 L74 112 L74 138") +
    B(10, 140, 128, 56, "ka", ["Rules", "match, threshold"]) +
    B(163, 140, 128, 56, "ka", ["Alerts", "deduplicated"]) +
    B(316, 140, 128, 56, "box", ["Triage", "true or false?"]) +
    B(469, 140, 128, 56, "st", ["Incident", "contain, recover"]) +
    B(622, 140, 128, 56, "okf", ["Review", "new rules, fixes"]) +
    A("secops1", "M138 168 L161 168") + A("secops1", "M291 168 L314 168") + A("secops1", "M444 168 L467 168") + A("secops1", "M597 168 L620 168") +
    A("secops1", "M686 196 L686 232 L74 232 L74 200", "dash") +
    T(380, 224, "learn: tune rules, add log sources, patch", "sm", "middle")) },

secops_ir:{ t:"The incident response cycle", cap:"The four phases of NIST SP 800-61 Revision 2 form a loop: what you learn after an incident improves preparation. Revision 3 (April 2025) maps the same work onto the functions of the Cybersecurity Framework 2.0.",
  svg:S("secops2", 250, "Four phases in a row with a dashed loop from the last back to the first, and below them the matching CSF 2.0 functions",
    B(5, 30, 150, 60, "sp", ["1 Preparation", "plans, logs, drills"]) +
    B(205, 30, 150, 60, "ka", ["2 Detect, analyse", "triage and scope"]) +
    B(405, 30, 150, 60, "st", ["3 Contain, remove", "then recover"]) +
    B(605, 30, 150, 60, "okf", ["4 Learn", "blameless review"]) +
    A("secops2", "M155 60 L203 60") + A("secops2", "M355 60 L403 60") + A("secops2", "M555 60 L603 60") +
    A("secops2", "M680 90 L680 122 L80 122 L80 94", "dash") +
    T(380, 116, "lessons feed preparation", "sm", "middle") +
    T(380, 158, "NIST SP 800-61 Rev 3 (2025) maps the same work onto CSF 2.0 functions", "sm", "middle") +
    B(5, 172, 150, 56, "box", ["Govern, Identify,", "Protect"]) +
    B(205, 172, 150, 56, "box", ["Detect"]) +
    B(405, 172, 150, 56, "box", ["Respond, Recover"]) +
    B(605, 172, 150, 56, "box", ["Improves all", "functions"])) },

secops_prio:{ t:"Vulnerability prioritisation, a simple policy", cap:"A finding falls through four questions from the top. The first yes decides its priority and deadline. The thresholds and deadlines are an example policy, not a standard.",
  svg:S("secops3", 290, "Four questions in a column, each with a yes arrow to a priority and deadline on the right and a no arrow to the next question",
    B(20, 20, 310, 44, "box", ["On the KEV list and internet-facing?"]) +
    B(20, 90, 310, 44, "box", ["KEV, or EPSS 0.2 or more and internet-facing?"]) +
    B(20, 160, 310, 44, "box", ["CVSS 9+, or 7+ on a critical asset?"]) +
    B(20, 230, 310, 44, "fill", ["Everything else"]) +
    A("secops3", "M175 64 L175 88") + T(190, 80, "no", "sm") +
    A("secops3", "M175 134 L175 158") + T(190, 150, "no", "sm") +
    A("secops3", "M175 204 L175 228") + T(190, 220, "no", "sm") +
    A("secops3", "M330 42 L428 42") + T(372, 36, "yes", "sm", "middle") +
    A("secops3", "M330 112 L428 112") + T(372, 106, "yes", "sm", "middle") +
    A("secops3", "M330 182 L428 182") + T(372, 176, "yes", "sm", "middle") +
    A("secops3", "M330 252 L428 252") +
    B(430, 20, 300, 44, "st", ["P0: fix within 48 hours"]) +
    B(430, 90, 300, 44, "ka", ["P1: fix within 7 days"]) +
    B(430, 160, 300, 44, "sp", ["P2: fix within 30 days"]) +
    B(430, 230, 300, 44, "okf", ["P3: fix within 90 days"])) },

secops_purple:{ t:"The purple team loop", cap:"Each pass picks one ATT&CK technique, emulates it safely, checks the log and the alert, and fixes what is missing. The dashed arrow replays the step to prove the new rule works.",
  svg:S("secops4", 250, "Five boxes in a row: pick a technique, emulate, was it logged, did a rule fire, tune or add a rule, with a dashed arrow from the last back to emulate",
    B(10, 30, 128, 60, "box", ["1 Pick technique", "from ATT&CK"]) +
    B(163, 30, 128, 60, "st", ["2 Emulate", "harmless, owned"]) +
    B(316, 30, 128, 60, "sp", ["3 Logged?", "is there evidence"]) +
    B(469, 30, 128, 60, "sp", ["4 Alert fired?", "how fast"]) +
    B(622, 30, 128, 60, "okf", ["5 Tune or add", "rule, with a test"]) +
    A("secops4", "M138 60 L161 60") + A("secops4", "M291 60 L314 60") + A("secops4", "M444 60 L467 60") + A("secops4", "M597 60 L620 60") +
    A("secops4", "M686 90 L686 130 L227 130 L227 94", "dash") +
    T(456, 124, "replay: the rule must fire now", "sm", "middle") +
    T(380, 176, "coverage = techniques detected / techniques tested", "b", "middle") +
    T(380, 204, "in the demo run the score went from 4 of 7 to 6 of 7", "sm", "middle")) },
});
