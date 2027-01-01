This section is for a data engineer who has just finished learning how networks work and is about to learn how they are attacked and defended. It assumes the earlier sections: you know what a packet, a port, DNS and HTTP are, and you can observe traffic with tools such as `curl` and `dig`. It assumes no security background at all. Before any cryptography or any web attack, you need the vocabulary and the habits of thought that security people share, because every later section uses them: "threat", "risk", "attack surface", "least privilege", "CVE". By the end you will be able to take part in a design review or an interview discussion without nodding along to words you cannot define.

**What you will be able to do afterwards**

- Explain confidentiality, integrity and availability (the CIA triad), authentication, authorisation and accounting (AAA) and non-repudiation, and say which one a given control protects.
- Separate a threat, a vulnerability, an exploit and a risk, and score a risk in both a qualitative and a numeric way.
- Threat-model a small web application: draw a data-flow diagram, mark trust boundaries, apply STRIDE and sketch an attack tree.
- Apply the classic design principles (defence in depth, least privilege, fail-safe defaults, minimal attack surface) and spot when a design breaks them.
- Read a MITRE ATT&CK entry and a kill-chain description, and read a CVE advisory with its CWE, CVSS and EPSS data to decide what to patch first.
- Say what NIST CSF, ISO 27001, CIS Controls and SOC 2 are for, describe the main security roles and careers honestly, and practise safely and legally.

**The big picture.** Security is not a list of tools; it is a way of reasoning about **who wants what from your system, how they could get it, what it would cost you, and what you are willing to spend to stop them**. Start with **assets** (the things worth protecting: customer data, a model, uptime). Ask which **threats** (people or events that could harm them) exist. Look for **vulnerabilities** (weaknesses) those threats could use. Multiply the chance by the damage to get **risk**. Then choose **controls** (preventive, detective and corrective) in layers, so that no single failure is fatal. Finally, measure and repeat, because assets, attackers and software all change. Every topic in this section is one piece of that loop.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** Practise the vocabulary on a system you know. Take a pipeline you have built (for example Kafka into Spark into BigQuery) and keep asking "what is the asset, who could harm it, and what stops them?" as you read. The ideas stick far better when they are attached to something real.

## Concepts

The first group builds the language. You start with the three goals security tries to achieve and the three questions every access decision answers. Then you separate four words that beginners use interchangeably (threat, vulnerability, exploit, risk) and learn the simplest way to compare risks. The group ends with **threat modelling**, the practical habit of finding problems on a whiteboard before an attacker finds them in production.

[[fig:secfund_cia]]

### The CIA triad, AAA and the language of security

::: plain
Think of a bank vault. **Confidentiality** means only the right people can see what is inside. **Integrity** means nobody can quietly swap or alter the contents without it being noticed. **Availability** means the vault opens when an authorised customer turns up during opening hours. Every security control protects at least one of these three, and security is the art of balancing them. A second set of words covers who is at the door: **authentication** is showing ID, **authorisation** is the list of what that person may touch, and **accounting** is the logbook of who did what.
:::

**The triad.** The CIA triad is the oldest and most used model for what "secure" means. It has nothing to do with the intelligence agency.

| Goal | Question it asks | Typical threats | Typical controls |
|---|---|---|---|
| **Confidentiality** | Can only the intended people read this? | Leaked bucket, stolen laptop, sniffed traffic, over-broad access | Encryption, access control, data classification, masking |
| **Integrity** | Can I trust that this is unchanged and genuine? | Tampered file, SQL injection that edits rows, man-in-the-middle edit, corrupted backup | Hashes and signatures, checksums, input validation, immutable logs, change control |
| **Availability** | Can authorised users use it when they need it? | DDoS, ransomware, disk failure, misconfigured firewall, expired certificate | Redundancy, backups, rate limiting, capacity planning, monitoring |

The goals pull against each other. Encrypting everything with a key that only one person holds is very confidential and very unavailable the day that person is ill. A data engineer meets this constantly: a replicated Kafka topic is highly available but has more copies to protect; an immutable audit table protects integrity but complicates the "right to erasure" request. Security work is choosing the balance that fits the asset.

You can see integrity in a few lines. A hash is a fixed-size fingerprint of some data; change one byte and the fingerprint changes completely (the next section explains hashes properly).

```python
import hashlib
invoice = b"PAY 100.00 TO ACC-1001\n"
tampered = b"PAY 900.00 TO ACC-1001\n"
for label, data in (("original", invoice), ("tampered", tampered)):
    print(label, hashlib.sha256(data).hexdigest()[:16])
# Output:
# original 4b44381288c6ef6e
# tampered ac029946a072f7d2
```

One changed digit gives an unrelated fingerprint. Note the limit: a hash alone detects accidental change, but an attacker who can edit the invoice can also recompute the hash. Stopping deliberate tampering needs a **keyed** hash or a **signature** (covered in the cryptography section).

**AAA.** Three separate questions decide whether a request is allowed and recorded.

1. **Authentication (authn):** who are you? Proved by something you know (password), have (security key, phone) or are (fingerprint). Using two or more kinds is **multi-factor authentication** (MFA).
2. **Authorisation (authz):** what are you allowed to do? This is a policy decision made *after* identity is known: read this table, but not delete it.
3. **Accounting (or auditing):** what did you do? Logs that record who did what, when and from where, so misuse can be detected and investigated.

> **Pitfall:** Authentication is not authorisation. "The user logged in" says nothing about whether they may open *this* record. Most serious web bugs (the "broken access control" class you will meet later) are missing authorisation checks on a request from a perfectly authenticated user.

**Non-repudiation** means someone cannot credibly deny an action they took. A digital signature made with a private key that only the signer holds gives it: the signature proves who produced the message, and the signer cannot claim someone else did (unless they lose control of the key). A plain log line does not give it, because a log can be edited.

**More vocabulary you will hear every day.**

- **Asset:** anything of value: data, a system, a reputation.
- **Attack surface:** the sum of places an attacker could interact with the system (open ports, APIs, forms, employees who can be phished). Smaller is safer.
- **Control (or countermeasure):** anything that reduces risk. By *type*: **preventive** (blocks the event, such as a firewall), **detective** (notices it, such as an alert) and **corrective** (repairs after it, such as a restore). By *nature*: technical, administrative (policy, training) and physical (locks, cameras).
- **Authenticity** and **privacy** are related but distinct: authenticity means data is genuine and from who it claims; privacy concerns the proper handling of *personal* data, which is a legal as well as a technical matter.

> **Tip:** When a control is proposed, ask "which of C, I or A does this protect, and against which threat?" If nobody can answer, the control may be theatre.

::: deeper
**The Parkerian hexad and other extensions.** Donn Parker added three more attributes to the CIA triad: **possession or control** (you can lose control of a backup tape without anyone having read it), **authenticity** and **utility** (data that is encrypted with a lost key is intact but useless). Modern frameworks also treat **safety** (for industrial and medical systems) and **resilience** as first-class goals. You do not need to memorise the hexad, but knowing the triad is a *simplification* is a good sign in an interview.

**Authentication strength and the "factor" count.** Two passwords are not two factors; they are the same factor twice. Factors are categories. Not all factors are equal either: SMS codes can be intercepted by SIM-swap attacks, whereas hardware keys that use the FIDO2/WebAuthn standard are bound to the website's origin and resist phishing. The identity section covers this in depth.

**Accounting and audit logs.** Good accounting needs logs that are complete (every access decision), time-synchronised, tamper-resistant (shipped off the machine at once, ideally to write-once storage) and free of secrets (never log passwords or tokens). Many compliance regimes require retention for a defined period.

**Where AAA comes from.** AAA is also the name of a network protocol family: RADIUS and TACACS+ are "AAA servers" that network devices ask to authenticate admins and record their commands. In a general security conversation "AAA" just means the three questions above.

> **Interview:** "Explain the CIA triad with an example." Use one system: "In a payments API, confidentiality is card data encrypted and visible only to the services that need it; integrity is making sure the amount cannot be altered in transit or in the database, using TLS and signed requests; availability is keeping the API up during a traffic spike or a DDoS, through redundancy and rate limits. Improving one can cost another, so I decide per asset which matters most."

> **Interview:** "What is the difference between authentication and authorisation?" "Authentication establishes who the caller is; authorisation decides what that identity may do. Authorisation must be checked on every request, on the server, for the specific resource. Passing authentication never implies permission."
:::

::: check
?? Which CIA goal does a daily backup mainly protect, and which does it threaten?
It mainly protects availability (and integrity, if you can restore a clean copy after tampering or ransomware). It threatens confidentiality, because every extra copy is another place data can leak, so backups need the same access control and encryption as the original.

?? A user logs in successfully and then changes the `id` in a URL to read another customer's order, and it works. Which of AAA failed?
Authorisation. Authentication succeeded (the user is who they claim to be), but the server did not check that this user may read that order.

?? Why is a log file on the same server an attacker compromised weak evidence?
Because the attacker can edit or delete it, so it does not give integrity or non-repudiation. Logs should be shipped at once to a separate, append-only store.
:::

::: resources
- Video: [The CIA Triad (Security+ SY0-701)](https://www.youtube.com/watch?v=SBcDGb9l6yo) · Professor Messer, short and exam-accurate
- Video: [What is the CIA Triad](https://www.youtube.com/watch?v=kPPFNrlN3zo) · IBM Technology, a five-minute whiteboard version
- Article: [NIST glossary: confidentiality, integrity, availability](https://csrc.nist.gov/glossary/term/confidentiality) · the official definitions, with links to each
- Article: [CISA: cybersecurity best practices](https://www.cisa.gov/topics/cybersecurity-best-practices) · government guidance on the basics, in plain language
- Docs: [NIST SP 800-12: An introduction to information security](https://csrc.nist.gov/pubs/sp/800/12/r1/final) · free, authoritative glossary-style reference
- Book: [Security Engineering, 3rd edition by Ross Anderson](https://www.cl.cam.ac.uk/~rja14/book.html) · free to read online; chapters 1 and 2 cover these ideas
:::

### Threats, vulnerabilities, exploits and risk

::: plain
Imagine a house. A **threat** is a burglar who might come. A **vulnerability** is the back door with a weak lock. An **exploit** is the act, or the tool, that uses that weak lock to get in. **Risk** is how worried you should be: how likely a burglar is to try that door, multiplied by how much you would lose. You can have a weak lock and little risk (an empty shed in a quiet village) or a strong lock and high risk (a jeweller's on a busy street). Security is mostly about judging risk, not about removing every weakness.
:::

**The four words, carefully.** These are constantly confused, even in job interviews.

| Term | Meaning | Example |
|---|---|---|
| **Asset** | Something of value | The customer database |
| **Threat** | A potential cause of harm: an actor, event or circumstance | A ransomware gang; a careless contractor; a flood |
| **Vulnerability** | A weakness that a threat could use | An unpatched library; a public storage bucket; a default password |
| **Exploit** | Code, data or a technique that uses a vulnerability | A crafted request that triggers the library bug |
| **Risk** | The chance of a bad outcome times its impact, given the above | "High: internet-facing, exploit public, holds PII" |

A **threat actor** has a motive and a capability. Common types: opportunistic criminals (money), organised crime (ransomware), **insiders** (careless or malicious staff), hacktivists (a cause), and state-sponsored groups (espionage, disruption). Knowing who is likely to attack you shapes what you defend: a small online shop worries about criminals scanning for known bugs, not about a state spy agency.

A **zero-day** is a vulnerability that the vendor does not know about, so no patch exists. An **n-day** is a vulnerability that is already public and usually patched. Most real breaches use n-days and misconfigurations, because many organisations are slow to patch. A **misconfiguration** (a world-readable cloud bucket, an admin console on the internet) is a vulnerability created by the operator, not the vendor.

**Risk as likelihood times impact.** The simplest model scores each on a small scale and multiplies. Here is a qualitative risk register in a few lines of Python (the values are invented for the example):

```python
risks = [
    ("Customer export bucket is public",      4, 5),
    ("Laptop lost, disk encrypted",           3, 2),
    ("Unpatched internal wiki",               3, 3),
    ("DDoS on marketing site",                2, 2),
]
def band(score):
    return "HIGH" if score >= 15 else "MEDIUM" if score >= 8 else "LOW"
for name, l, i in sorted(risks, key=lambda r: -r[1]*r[2]):
    s = l * i
    print(f"{s:>2} {band(s):<6} L={l} I={i}  {name}")
# Output:
# 20 HIGH   L=4 I=5  Customer export bucket is public
#  9 MEDIUM L=3 I=3  Unpatched internal wiki
#  6 LOW    L=3 I=2  Laptop lost, disk encrypted
#  4 LOW    L=2 I=2  DDoS on marketing site
```

The ranking tells the team what to fix first. Notice that the encrypted laptop scores low *because* a control (disk encryption) cut the impact, even though the likelihood of losing a laptop is not small. That is what controls do: they lower likelihood, impact or both.

**Quantitative risk** puts money on it. The **single loss expectancy** (SLE) is the cost of one incident; the **annualised rate of occurrence** (ARO) is how many times a year it is expected. Their product is the **annualised loss expectancy** (ALE). With an SLE of 200,000 and an incident once in ten years (ARO 0.1), the ALE is 20,000 per year (the Python check printed `ALE = 20000.0`). A control that costs 5,000 a year and removes most of that loss is worth buying; one that costs 50,000 is not. The weakness is that likelihood numbers are mostly guesses, so treat the outputs as a way to compare options, not as facts.

**Ways to respond to a risk.** There are four classic answers:

1. **Mitigate:** add controls to reduce it (patch, add MFA).
2. **Transfer:** shift the loss to someone else (cyber insurance, a managed service under contract).
3. **Avoid:** stop the risky activity (do not store card numbers at all).
4. **Accept:** consciously live with it, with a named owner and a review date.

> **Pitfall:** "Accept" does not mean "ignore". An unowned, undocumented risk is neglect. A written acceptance signed by the person who owns the business impact is a legitimate decision.

**Residual risk** is what remains after controls. Security is never zero risk; the aim is a level the business has chosen to accept.

> **Tip:** When you hear "this is a critical vulnerability", ask two questions: "Is it reachable in our environment?" and "What does the attacker gain?" A critical bug in a library that sits on an isolated batch job is a very different risk from the same bug on an internet-facing API.

A worked example: the Log4Shell bug (CVE-2021-44228, published 10 December 2021) in a widely used Java logging library let a remote attacker make a vulnerable server run code by getting it to log a specially crafted string. The *vulnerability* was in the library; the *threat* was every opportunistic scanner on the internet; the *exploit* was public within hours; the *risk* for any internet-facing Java service that logged user input was severe. For an internal tool that never logged user input and was not reachable from outside, the same vulnerability meant far less risk. The bug was the same; the risk differed with exposure and impact.

::: deeper
**Risk is a judgement under uncertainty.** Frameworks such as NIST SP 800-30 (risk assessment), ISO 27005 and FAIR (Factor Analysis of Information Risk) differ in method. FAIR breaks risk into frequency and magnitude with ranges and simulation instead of single numbers. Qualitative matrices are quick but hide the fact that "medium times medium" is not a number with meaning; they also let a large number of "medium" risks look less urgent than one "high", which may be wrong in aggregate.

**Risk appetite, tolerance and capacity.** The **appetite** is how much risk an organisation is willing to pursue for its goals; **tolerance** is the acceptable deviation for a given risk; **capacity** is the maximum it could absorb before failing. A risk register should link each entry to these so that "accept" decisions are made at the right level of the business.

**Attack surface versus attack vector.** The surface is the set of exposed entry points; a **vector** is the path an attack takes (a phishing email, an exposed port, a poisoned dependency). **Supply-chain** risk is a vulnerability arriving through a component you trust, which is why dependency scanning and software bills of materials (SBOMs) matter.

**Threat intelligence** is information about actors, their tools and their targets. *Tactical* intelligence lists indicators (IP addresses, file hashes) that expire quickly; *strategic* intelligence describes who attacks your sector and why, which is far more useful for planning.

> **Interview:** "Threat, vulnerability and risk: what is the difference?" "A vulnerability is a weakness, a threat is something that could exploit it, and risk is the likelihood of that happening multiplied by the impact. Remove the threat, the vulnerability or the impact and the risk falls. For example, an unpatched server is a vulnerability; an attacker scanning for it is the threat; the risk depends on whether it is reachable and what it holds."

> **Interview:** "How would you prioritise 500 findings from a scanner?" "By risk, not by raw severity. I would combine severity with whether the asset is internet-facing, whether an exploit exists or is being used (EPSS, the CISA KEV list), how valuable the data is, and what compensating controls exist. Then I would fix the few that are reachable and exploited first."
:::

::: check
?? A bucket is public, but it holds only already-public marketing images. Is there a vulnerability? Is the risk high?
It is a misconfiguration, but the impact is near zero, so the risk is low. Risk depends on impact, not only on the weakness. It would still be worth checking that the bucket cannot be written to, which would be an integrity risk.

?? What is the difference between mitigating and transferring a risk?
Mitigating reduces the likelihood or impact with controls. Transferring moves the financial consequence to another party, for example through insurance or a contract with a provider. The underlying event can still happen.

?? An ALE is 20,000 a year. A control costs 35,000 a year and removes all of that risk. Is it worth buying on money alone?
No. It costs more than the loss it prevents. There may still be non-financial reasons (legal duty, reputation), but the cost-benefit case fails.
:::

::: resources
- Video: [Risk Analysis (Security+ SY0-701)](https://www.youtube.com/watch?v=Ykx7t54y-oo) · Professor Messer on qualitative and quantitative risk
- Video: [Threat Actors (Security+ SY0-701)](https://www.youtube.com/watch?v=6xUH0t6ugIM) · Professor Messer on who attacks and why
- Article: [OWASP Risk Rating Methodology](https://owasp.org/www-community/OWASP_Risk_Rating_Methodology) · likelihood and impact scoring worked through factor by factor
- Docs: [NIST SP 800-30 Rev. 1: Guide for conducting risk assessments](https://csrc.nist.gov/pubs/sp/800/30/r1/final) · the standard reference method
- Docs: [CISA Known Exploited Vulnerabilities catalogue](https://www.cisa.gov/known-exploited-vulnerabilities-catalog) · what attackers are actually using
- Blog: [Krebs on Security](https://krebsonsecurity.com/) · real breaches explained, good for seeing risk in practice
:::

### Threat modelling: STRIDE, attack trees and data-flow diagrams

::: plain
Before building a house you would look at the plans and ask "where could someone get in, and what would they do once inside?" Threat modelling is doing that for software, before or while you build it. You draw the system as boxes and arrows, mark where trust changes (the front door, the fence), and for each piece ask a fixed list of "what could go wrong?" questions. It is cheap, needs only a whiteboard, and finds design flaws that no scanner will ever find.
:::

**Adam Shostack's four questions** are the whole method in one line each:

1. **What are we working on?** Draw the system.
2. **What can go wrong?** Use a checklist such as STRIDE.
3. **What are we going to do about it?** Choose controls, or decide to accept.
4. **Did we do a good enough job?** Review, test, revisit.

**Step 1: a data-flow diagram (DFD).** A DFD has four element types: **external entities** (people and systems outside your control), **processes** (code that does work), **data stores** (databases, files, queues) and **data flows** (arrows carrying data). Add **trust boundaries**: dashed lines where the level of trust changes, such as the internet and your network, or your app and the database. Threats cluster at boundary crossings because that is where data from a less trusted side enters a more trusted one.

Our running example is a small shop, ShopSphere: a browser talks over HTTPS to a web app; the web app reads and writes an orders database, and calls a payment provider.

[[fig:secfund_dfd]]

**Step 2: STRIDE.** Microsoft's mnemonic gives six categories of threat, each the violation of a security property:

| Letter | Threat | Property violated | Example in ShopSphere | Typical control |
|---|---|---|---|---|
| **S** | Spoofing | Authentication | Someone logs in with stolen credentials | MFA, strong session handling |
| **T** | Tampering | Integrity | Changing the price field in a request | Server-side validation, signed data |
| **R** | Repudiation | Non-repudiation | A refund is issued and nobody can tell who did it | Audit logs, signatures |
| **I** | Information disclosure | Confidentiality | An error page leaks SQL and table names | Encryption, safe error handling, least data |
| **D** | Denial of service | Availability | A flood of requests to the search endpoint | Rate limiting, autoscaling, caching |
| **E** | Elevation of privilege | Authorisation | A normal user calls the admin API | Authorisation checks on every request |

Not every category applies to every element. The classic "STRIDE-per-element" rule of thumb says which to try first. Here it is as data, with the output:

```python
APPLIES = {
    "external entity": "SR",
    "process":         "STRIDE",
    "data store":      "TRID",
    "data flow":       "TID",
}
NAMES = dict(S="Spoofing", T="Tampering", R="Repudiation", I="Information disclosure", D="Denial of service", E="Elevation of privilege")
elements = [("Browser", "external entity"), ("Web app", "process"), ("Orders DB", "data store"), ("Browser->Web app", "data flow")]
for name, kind in elements:
    print(f"{name:<18} {kind:<16}", ", ".join(NAMES[c] for c in APPLIES[kind]))
# Output:
# Browser            external entity  Spoofing, Repudiation
# Web app            process          Spoofing, Tampering, Repudiation, Information disclosure, Denial of service, Elevation of privilege
# Orders DB          data store       Tampering, Repudiation, Information disclosure, Denial of service
# Browser->Web app   data flow        Tampering, Information disclosure, Denial of service
```

A process faces all six; a data flow cannot be "spoofed" (the endpoints can), so it gets T, I and D. (A data store suffers repudiation mainly when it is a log store.) Walking every element with this table turns a vague worry into a finite checklist.

**A worked pass over ShopSphere.** Take the flow "browser to web app" crossing the internet boundary. *Spoofing:* anyone can claim to be a customer, so we need login and sessions. *Tampering:* every field in a request is attacker-controlled, so the server must re-validate price and quantity and never trust a hidden form field. *Information disclosure:* the flow must use TLS. *Denial of service:* the search endpoint is expensive, so add rate limits. Then the web app to database flow: *tampering* becomes **injection** if queries are built from strings, so use parameterised queries; *elevation of privilege* is limited if the app's database account can only touch the tables it needs. You now have a prioritised list of design decisions, produced before a line of code was written.

**Step 3: attack trees.** An attack tree puts the attacker's goal at the root and lists ways to achieve it as children. An **OR** node is satisfied by any child; an **AND** node needs all children. Give each leaf a cost (money, time or skill) and you can compute the cheapest path, which shows where to spend defensive effort. Bruce Schneier popularised the method.

```python
def OR(*c):  return min(c)
def AND(*c): return sum(c)
phish     = AND(50, 100)      # craft lure + buy look-alike domain
weak_pw   = 20                # guess a weak password, no MFA
steal_tok = AND(300, 200)     # find a leaked token + use it
admin_panel = OR(phish, weak_pw, steal_tok)
print("cheapest way in, no MFA:", admin_panel)
weak_pw = 10_000              # with MFA and lockout the password route is very costly
phish   = AND(50, 100, 800)   # now needs a real-time MFA relay too
admin_panel = OR(phish, weak_pw, steal_tok)
print("cheapest way in, with MFA:", admin_panel)
# Output:
# cheapest way in, no MFA: 20
# cheapest way in, with MFA: 500
```

The costs are invented, but the logic is the point: adding MFA raised the attacker's cheapest route from 20 to 500 units, and now the *next* weakest route (the leaked token) is where to work. The numbers in a real tree come from your judgement, so the value of the tree is the structured discussion it forces.

> **Pitfall:** A threat model that is written once and filed is worthless. Update it when the architecture changes (a new API, a new third party), and keep the output as tickets in the same backlog as other work.

> **Tip:** Do not try to be exhaustive. Model one feature or one data flow for an hour with developers in the room. Ten real findings beat a hundred-page document nobody reads.

::: deeper
**Other methods.** **PASTA** (Process for Attack Simulation and Threat Analysis) is a seven-stage, risk-centric method. **LINDDUN** focuses on privacy threats (linkability, identifiability, non-repudiation, detectability, disclosure, unawareness, non-compliance). **DREAD** was a scoring scheme for ranking threats (Damage, Reproducibility, Exploitability, Affected users, Discoverability); Microsoft stopped using it because its ratings were subjective and inconsistent, so do not present it as current best practice. Tools include OWASP Threat Dragon (free, draws DFDs and lists threats), the Microsoft Threat Modeling Tool (Windows), and "threat modelling as code" formats such as pytm.

**Trust boundaries in cloud and data platforms.** For a data engineer the boundaries are often invisible: between an ingestion service and a raw bucket; between an analyst notebook and production tables; between a Kafka consumer group and the topics it can read; between your VPC and a SaaS vendor. Draw them. Many data leaks are a missing boundary check, not a clever attack.

**Assumptions and abuse cases.** Write down what you assume (the internal network is trusted, the admin is honest). Each assumption is a future finding. Also write *abuse cases* next to use cases: "a user uploads a CSV" becomes "a user uploads a 10 GB CSV, or one with a formula cell starting with `=`."

**Elevation of Privilege.** The card game "Elevation of Privilege" (Shostack) turns STRIDE into a game that teams find fun, which is a real way to get non-security engineers to join in.

> **Interview:** "How would you threat-model a new REST API?" "I would draw a data-flow diagram with the client, gateway, service and data stores, mark the trust boundaries, and go through each element and flow with STRIDE. For example: spoofing at the gateway, so authenticate every call; tampering in request bodies, so validate server-side; information disclosure in errors and logs; denial of service through rate limits; and elevation of privilege through per-object authorisation checks. Then I rank by risk, turn the findings into tickets and revisit the model when the design changes."

> **Interview:** "What is the difference between STRIDE and an attack tree?" "STRIDE is a checklist that finds *categories* of threat for each element of a design (defender's view of the system). An attack tree starts from one attacker goal and breaks down the *ways* to reach it, with costs, so you can see the cheapest path. They complement each other."
:::

::: check
?? Why do threats concentrate where data crosses a trust boundary?
Because data from a less trusted side (the internet, a user, a third party) enters a more trusted component there. Anything the component assumes about that data may be false, so every crossing needs validation, authentication and authorisation.

?? Which STRIDE categories apply to a data flow, and why not spoofing?
Tampering, information disclosure and denial of service. A flow itself is not an identity that can be impersonated; spoofing applies to the processes and external entities at its ends.

?? In an attack tree, what is the difference between an AND node and an OR node, and how do you compute cost for each?
An OR node succeeds with any one child, so its cost is the cheapest child. An AND node needs every child, so its cost is the sum of the children.
:::

::: resources
- Video: [Welcome to the World's Shortest Threat Modeling Course](https://www.youtube.com/watch?v=2pvprvsr1lo) · Adam Shostack on the four-question method
- Video: [STRIDE Threat Modeling for Beginners in 20 Minutes](https://www.youtube.com/watch?v=rEnJYNkUde0) · a worked STRIDE pass
- Article: [OWASP Threat Modeling Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Threat_Modeling_Cheat_Sheet.html) · a practical process for teams
- Docs: [Threat Modeling Manifesto](https://www.threatmodelingmanifesto.org/) · values and principles written by practitioners
- Article: [Bruce Schneier: Attack trees](https://www.schneier.com/academic/archives/1999/12/attack_trees.html) · the original article
- Repo: [Elevation of Privilege card game](https://github.com/adamshostack/eop) · Shostack's STRIDE card game, free to print
- Docs: [OWASP Threat Dragon](https://owasp.org/www-project-threat-dragon/) · a free open-source tool for drawing DFDs and recording threats
:::

### Defence in depth, least privilege and secure design principles

::: plain
A medieval castle did not rely on one wall. It had a moat, an outer wall, an inner wall, a locked keep and guards who knew each other by sight. An attacker who beat one layer still faced the next, and the defenders had time to notice. Good security design works the same way: assume any single protection can fail, stack several independent ones, and give every person and program only the keys it really needs. If something does break, it should break into the locked state rather than the open one.
:::

**Defence in depth** means using multiple, *independent* layers of controls so that one failure does not mean a breach. The word "independent" matters: three layers that all depend on the same password are one layer. For a data platform the layers might be:

[[fig:secfund_layers]]

| Layer | Example controls | What it stops |
|---|---|---|
| **People and process** | Training, code review, on-call runbooks | Phishing success, risky changes |
| **Identity** | MFA, short-lived credentials, SSO | Stolen passwords |
| **Network** | Private subnets, firewalls, no public IPs on databases | Direct access from the internet |
| **Host and workload** | Patching, hardened images, non-root containers | Escalation after a foothold |
| **Application** | Input validation, authorisation checks, safe error handling | Injection, broken access control |
| **Data** | Encryption at rest and in transit, column masking, backups | Theft and loss even after all else fails |
| **Monitoring** | Logs, alerts, audit trails | Attacks that go unnoticed |

Layers are of three kinds, and a good design mixes them: **preventive** (block), **detective** (notice) and **corrective** (recover). A perimeter with no detection only tells you about a breach when the customer does.

**Least privilege.** Every user, service and process should have the minimum access needed for its job, for the minimum time. A nightly Spark job that reads one table should not be able to drop it. The benefit is **blast radius**: when that job's credential leaks, the damage is limited to what the job could do. Related practices: **separation of duties** (the person who writes a payment rule is not the one who approves it), **need to know**, and **just-in-time access** (elevated rights granted for an hour, then removed).

You can see least privilege in a container. The first command runs with Docker's defaults (root, with a default set of Linux capabilities, a writable filesystem). The second drops everything it does not need. (The commands run on the local `kindest/node` image with `--pull=never`; `CapEff` is the set of privileges the process actually holds, shown as a bit mask.)

```bash
# Default container
docker run --rm --pull=never --entrypoint sh IMAGE -c 'id -u; grep CapEff /proc/self/status; touch /x; echo "exit=$?"'
# Output:
# 0
# CapEff:	00000000a80425fb
# exit=0

# Least-privilege container: non-root, no capabilities, read-only root, no privilege gain
docker run --rm --pull=never --user 1000:1000 --cap-drop ALL --read-only \
  --security-opt no-new-privileges --entrypoint sh IMAGE \
  -c 'id -u; grep CapEff /proc/self/status; touch /x; echo "exit=$?"'
# Output:
# 1000
# CapEff:	0000000000000000
# touch: cannot touch '/x': Read-only file system
# exit=1
```

In the hardened run the process is not root, holds no capabilities, and cannot write to its filesystem. A bug in the application now has far less to work with. In the first block the `0` is the id of root, and the write to `/x` succeeded. The same idea applies to file permissions: on macOS or Linux `chmod 600 key.txt` makes a file readable and writable only by its owner, and `stat -f '%Sp' key.txt` (macOS; on Linux `stat -c '%A'`) shows `-rw-------` afterwards, where a world-readable file shows `-rw-r--r--`.

**Fail-safe (secure) defaults and failing closed.** When a control cannot decide, for example because the policy service is down, the system must choose. **Fail open** lets the request through (availability wins); **fail closed** denies it (security wins). Here is the difference in code, with an attacker calling while the policy service is unavailable:

```python
def policy_lookup(user, online):
    if not online:
        raise TimeoutError("policy service down")
    return user == "alice"

def check_open(user, online):
    try:
        return policy_lookup(user, online)
    except TimeoutError:
        return True        # fail open: availability over safety

def check_closed(user, online):
    try:
        return policy_lookup(user, online)
    except TimeoutError:
        return False       # fail closed: safety over availability

for online in (True, False):
    print(f"policy online={online!s:<5} open={check_open('mallory', online)!s:<5} closed={check_closed('mallory', online)}")
# Output:
# policy online=True  open=False closed=False
# policy online=False open=True  closed=False
```

While the service is healthy both versions deny `mallory`. When it is down, the fail-open version lets `mallory` in. An attacker who can knock the policy service over (a denial of service) now bypasses authorisation. Failing closed is the default for access control; for safety systems such as fire doors the right choice can be the opposite (fail open so people can leave), which is why the decision is always per system.

> **Pitfall:** Exception handlers that "just keep going" are where fail-open bugs hide. A `catch` that returns `true`, or a firewall rule that defaults to allow, is a vulnerability in waiting.

**The Saltzer and Schroeder principles.** In their 1975 paper "The Protection of Information in Computer Systems", Jerome Saltzer and Michael Schroeder listed eight design principles that are still the base of the field:

| Principle | Meaning in one line |
|---|---|
| **Economy of mechanism** | Keep the design small and simple; complex code hides bugs |
| **Fail-safe defaults** | Deny by default; base access on permission, not exclusion |
| **Complete mediation** | Check every access to every object, every time (no cached "yes") |
| **Open design** | Security must not depend on the design being secret (only keys are secret) |
| **Separation of privilege** | Require more than one condition or person for sensitive actions |
| **Least privilege** | Each part gets only the privileges it needs |
| **Least common mechanism** | Minimise shared components, which become shared paths for attack |
| **Psychological acceptability** | If security is hard to use, people will bypass it |

Later guidance adds **minimise attack surface** (turn off unused services, remove unused endpoints and dependencies), **secure by default** (the out-of-the-box setting is the safe one), **zero trust** (never trust a request because of where it comes from on the network; verify identity and authorisation on every request) and **assume breach** (design so that detection and recovery work after an intruder is already inside).

> **Tip:** When reviewing a design, take each principle as a question. "Where do we cache an authorisation decision?" (complete mediation). "What happens if the auth service is down?" (fail-safe). "Who can do this alone?" (separation of privilege). Five minutes of these questions finds real problems.

::: deeper
**Defence in depth is not "more tools".** Layers that share a failure mode are not independent. If all your services trust the same internal network, and an attacker lands on one, all layers fall together. Layers should fail differently: network controls, identity controls and data encryption rely on different secrets and different mechanisms.

**The confused deputy.** A program with legitimate privilege is tricked into using it for someone who lacks it (for example, a service that fetches any URL a user gives it, including the cloud metadata address). Least privilege on the deputy and checking the *caller's* rights, not only the deputy's, is the fix. This is a recurring cloud pattern, and the web-security section returns to it.

**Permission creep and privilege review.** Least privilege decays: people change roles and keep access. Regular access reviews, automatic expiry and role-based or attribute-based access control keep it honest. In cloud IAM, tools that compare granted permissions with permissions actually used help trim roles.

**Security versus usability.** Psychological acceptability is not a luxury. Forced monthly password changes produced predictable passwords; modern NIST guidance (SP 800-63B) advises against forced periodic rotation and composition rules, and favours length, screening against known-breached passwords and MFA. The principle: design controls that the user will not work around.

**Complete mediation in practice.** A common violation: the UI hides the "delete" button from normal users but the API behind it does not check the role. Every request must be authorised server-side, whatever the UI shows.

> **Interview:** "What is defence in depth?" "Layering several independent controls (preventive, detective and corrective) so that no single failure causes a breach. For a database: private network placement, strong identity, least-privilege roles, encryption at rest, auditing and backups. I would check the layers are truly independent and that at least one is detective."

> **Interview:** "Fail open or fail closed?" "Default to fail closed for access control, so an outage or error cannot be used to bypass a check. Where safety of people matters, such as an emergency exit, fail open is correct. It is a deliberate per-system decision, and I would document it and alert on the failure."

> **Interview:** "What is least privilege and how would you apply it to a Spark job in the cloud?" "Give the job's service account only the permissions it needs: read on the input dataset, write on one output location, nothing else, and use short-lived credentials. Then a leaked token or a bug in the job is limited to that data."
:::

::: check
?? Why are three layers that all depend on the same admin password not defence in depth?
They share a single failure mode. One stolen password defeats all three, so they behave as one layer. Independent layers use different mechanisms and secrets.

?? A web page hides the "Delete user" button from non-admins, but the `DELETE /users/42` API works for anyone logged in. Which principle is broken?
Complete mediation (and fail-safe defaults). Every request must be authorised on the server, whatever the UI shows.

?? What did the hardened container in the example remove that the default container had?
It removed root (user id 1000), all Linux capabilities (`CapEff` of zero), the ability to write to the root filesystem (read-only) and the ability to gain privileges through setuid programs (`no-new-privileges`).
:::

::: resources
- Video: [10 Principles for Secure by Design](https://www.youtube.com/watch?v=3l8GwLv2f3E) · IBM Technology, the modern principles in plain language
- Video: [Defense in Depth in Information Security](https://www.youtube.com/watch?v=1-o30HHSH4c) · Prabh Nair, layers explained with examples
- Article: [Saltzer and Schroeder: The Protection of Information in Computer Systems](https://www.cs.virginia.edu/~evans/cs551/saltzer/) · the 1975 paper, with the eight principles
- Docs: [CISA: Secure by Design](https://www.cisa.gov/securebydesign) · current government guidance on secure defaults and shifting burden to vendors
- Article: [OWASP Secure Product Design Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Secure_Product_Design_Cheat_Sheet.html) · least privilege, defence in depth and fail securely, with examples
- Book: [Building Secure and Reliable Systems](https://sre.google/books/building-secure-reliable-systems/) · Google, free online; chapters on least privilege and design for resilience
:::

### The attack lifecycle: kill chain and MITRE ATT&CK

::: plain
A burglary is not one event. The thief studies the street, picks a night, gets through a window, moves through the rooms, opens the safe and leaves. If you can spot or block any one of those steps, the burglary fails. The **kill chain** and **MITRE ATT&CK** are ways of writing down those steps for cyber attacks, so defenders can ask at each one: "Would we have noticed? Could we have stopped it here?" They turn a scary blur into a checklist of places to look.
:::

**The Lockheed Martin Cyber Kill Chain** (2011) describes an intrusion in seven stages. The idea is that the attacker must complete *every* stage, so the defender needs to break only *one*.

| Stage | What the attacker does | Example | Defender's angle |
|---|---|---|---|
| 1. Reconnaissance | Researches the target | Scrapes staff names, scans for exposed services | Limit public information, watch for scans |
| 2. Weaponisation | Builds the attack payload | Makes a booby-trapped document | Hard to see; threat intelligence |
| 3. Delivery | Sends it | Phishing email, malicious link | Email filtering, user training |
| 4. Exploitation | Triggers a weakness | Document bug or a stolen password is used | Patching, MFA |
| 5. Installation | Establishes persistence | Adds a scheduled task or a backdoor account | Endpoint detection, allow-listing |
| 6. Command and control | Talks back to the attacker | Outbound connection to a server they run | Egress filtering, DNS monitoring |
| 7. Actions on objectives | Gets what they came for | Copies data, encrypts files | Data controls, alerts on bulk reads |

[[fig:secfund_chain]]

The model was designed for perimeter intrusions and its weakness is that it is linear and focused on getting in. Modern attacks on cloud and identity systems often skip stages (no malware, just a stolen token), and insiders never do the early ones. It remains a good teaching frame and a good way to explain incidents to non-specialists.

**MITRE ATT&CK** (Adversarial Tactics, Techniques, and Common Knowledge) is a free, public knowledge base of how real attackers behave, built from observed incidents. It is organised in three levels:

- **Tactics:** the attacker's *goal* at a step ("why"), such as Initial Access or Persistence. They are the columns of the matrix.
- **Techniques:** *how* they reach that goal, such as Phishing (T1566). Many have **sub-techniques** (T1566.001, spearphishing attachment). They are the cells in the matrix.
- **Procedures:** the specific way a named group or piece of malware did it, with references.

Unlike the kill chain, the tactics are not strictly ordered and an attack can loop through them. There are separate matrices for **Enterprise** (Windows, macOS, Linux, cloud, containers, network), **Mobile** and **ICS** (industrial control systems).

At the time of writing, the site's current version is ATT&CK v20.2 (October 2026), and its Enterprise matrix lists these 15 tactics, which I read from the tactics page: Reconnaissance, Resource Development, Initial Access, Execution, Persistence, Privilege Escalation, Stealth, Defense Impairment, Credential Access, Discovery, Lateral Movement, Collection, Command and Control, Exfiltration and Impact. Older articles, courses and tools show 14 tactics and call one of them "Defense Evasion"; the recent versions show Stealth under the same tactic ID (TA0005) and add a separate Defense Impairment tactic. Tactic and technique names change between versions, so always cite the version you used and check the site.

> **Pitfall:** Do not memorise ATT&CK as a flat list. Its value is in *using* it: mapping what you saw to techniques, and mapping what you can detect to techniques, so you can see the gaps.

**Reading a matrix: a worked example.** Suppose an incident report says: a staff member received an email with a link; they entered their password on a fake page; the attacker then used those credentials on the VPN; created a scheduled job to keep access; dumped credentials from a server; and uploaded a large archive to a file-sharing site. Map each step:

| What happened | Tactic | Technique (ID checked on the site) |
|---|---|---|
| Email with a link to a fake login page | Initial Access | Phishing, T1566 (spearphishing link is a sub-technique) |
| Attacker signs in with the stolen password | Initial Access, Persistence, Privilege Escalation | Valid Accounts, T1078 |
| A scheduled job keeps running | Persistence (also Execution) | Scheduled Task/Job, T1053 |
| Commands run on the server | Execution | Command and Scripting Interpreter, T1059 |
| Credentials taken from memory or files | Credential Access | OS Credential Dumping, T1003 |
| Archive uploaded to an outside service | Exfiltration | Exfiltration Over Web Service, T1567 |

Now turn it around into defence: for each row, ask "do we have a log or an alert that would have shown this?" Where the answer is no, you have found a **detection gap**. Teams use the free **ATT&CK Navigator** to colour a matrix by coverage, and use frameworks such as Atomic Red Team (small, safe tests mapped to techniques) to check that their detections fire.

> **Tip:** Use ATT&CK as a shared language. "We saw T1078 from a new country at 03:00" is clearer in a ticket or a threat report than a paragraph of prose.

::: deeper
**The Diamond Model and the Unified Kill Chain.** The Diamond Model relates four features of an intrusion: adversary, infrastructure, capability and victim. The **Unified Kill Chain** (Paul Pols, 2017) extends the Lockheed model to 18 phases grouped into initial foothold, network propagation and actions on objectives, covering lateral movement that the original lacks. They are alternatives for different audiences, not competitors.

**The "Pyramid of Pain".** David Bianco's model ranks indicators by how much it hurts the attacker when you block them: file hashes (trivial for them to change), IP addresses, domain names, network and host artefacts, tools, and at the top, **tactics, techniques and procedures** (TTPs). Detecting behaviours mapped to ATT&CK techniques is harder to evade than blocking a hash, which is why detection engineering targets techniques.

**Cloud and data-platform techniques.** The Enterprise matrix includes cloud platforms: for example, abuse of valid cloud accounts, creating new access keys for persistence, and exfiltration by copying data to an attacker-controlled storage account. For a data engineer the practical relevance is in the audit logs (cloud audit logs, object-access logs, query logs) that reveal those behaviours. Enable them before you need them.

**Limits of ATT&CK.** It describes *observed* behaviour, so new methods lag; coverage of a technique on a heat map does not mean the detection is good; and it says nothing about how likely an attacker is to use a technique against *you*. Combine it with threat intelligence on who targets your sector.

> **Interview:** "What is the difference between the kill chain and ATT&CK?" "The kill chain is a seven-stage, linear model of an intrusion, good for explaining and for the idea that breaking any link stops the attack. ATT&CK is a detailed, evidence-based catalogue of tactics, techniques and procedures with IDs, not strictly ordered, used for detection engineering, threat-intelligence mapping and red-team planning."

> **Interview:** "How would you use ATT&CK in a SOC?" "Map each detection rule to the techniques it covers, visualise that in Navigator to find gaps, prioritise gaps by the techniques used by actors who target us, then test the detections with small simulations such as Atomic Red Team and record the results."
:::

::: check
?? Why does the kill chain say defenders need to break only one stage?
Because the attacker must complete every stage in order to reach the objective. Stopping any one (delivery, exploitation, command and control) ends the attack, and stopping earlier costs less.

?? What is the difference between a tactic and a technique in ATT&CK?
A tactic is the attacker's goal at that step, the "why" (for example Persistence). A technique is the specific way of reaching it, the "how" (for example Scheduled Task/Job, T1053).

?? A report says an attacker logged in with a stolen password. Which technique would you record, and what detection gap would you check?
Valid Accounts (T1078). Check whether you would notice a legitimate account logging in from an unusual place, time or device, and whether MFA would have stopped it.
:::

::: resources
- Video: [MITRE ATT&CK Framework](https://www.youtube.com/watch?v=Yxv1suJYMI8) · from MITRE itself, what it is and how to use it
- Video: [Introduction to the MITRE ATT&CK Framework](https://www.youtube.com/watch?v=LCec9K0aAkM) · HackerSploit, a walk through the matrix
- Video: [How to Actually Use MITRE ATT&CK as a Beginner](https://www.youtube.com/watch?v=8Q6fts0KJ4o) · MyDFIR, practical use rather than memorising
- Docs: [MITRE ATT&CK](https://attack.mitre.org/) · the matrices, techniques and group profiles, free
- Docs: [ATT&CK Navigator](https://mitre-attack.github.io/attack-navigator/) · colour a matrix to show detection coverage
- Article: [Lockheed Martin Cyber Kill Chain](https://www.lockheedmartin.com/en-us/capabilities/cyber/cyber-kill-chain.html) · the original seven-stage model
- Repo: [Atomic Red Team](https://github.com/redcanaryco/atomic-red-team) · small tests mapped to ATT&CK, for checking your detections on your own systems
:::

## Practice and governance

The first group gave you the vocabulary and the models. This group is about how security work is organised in real teams. You will learn to read the public catalogues of weaknesses and vulnerabilities (CVE, CWE, CVSS, EPSS), because that is where patching decisions start. Then you will see the frameworks and audits that companies use to show they are doing security properly, the roles people hold, how a normal engineering team builds security into its day, and the ethical and legal rules that keep a learner out of trouble.

### Vulnerabilities and scoring: CVE, CWE, CVSS and EPSS

::: plain
When a doctor finds a new disease, it is given a catalogue number so that everyone talks about the same thing. **CVE** is that number for a specific software flaw. **CWE** is the name of the *type* of mistake behind it (like "a sharp edge left on a tool"). **CVSS** is a severity score, like a triage nurse's first rating of how bad the wound looks in general. **EPSS** is a forecast of whether anyone is likely to exploit it soon, like knowing which wounds are actually going around. You use all four together to decide what to patch this week and what can wait.
:::

**CVE: naming one vulnerability.** A **CVE ID** such as `CVE-2021-44228` (format `CVE-year-number`, where the year is when the ID was reserved or published and the number is just a sequence) is a unique name for one publicly disclosed vulnerability. IDs are assigned by **CVE Numbering Authorities** (CNAs): software vendors, research groups and coordinators authorised by the CVE Program. The ID carries no severity; it is only a label, so that a scanner, an advisory and a vendor patch note all refer to the same flaw.

**NVD: the database.** The US **National Vulnerability Database** (NVD), run by NIST, enriches CVE records with scores, affected-product lists and weakness types. Its public API returns JSON. This is a real query I ran for Log4Shell (I kept the fields that matter):

```bash
curl -s "https://services.nvd.nist.gov/rest/json/cves/2.0?cveId=CVE-2021-44228" | python3 -c "
import json,sys
c=json.load(sys.stdin)['vulnerabilities'][0]['cve']
print(c['id'], c['published'][:10])
for m in c['metrics']['cvssMetricV31']:
    if m['type']=='Primary': print(m['cvssData']['baseScore'], m['cvssData']['vectorString'])
print([w['description'][0]['value'] for w in c['weaknesses']])
print(c['cisaExploitAdd'], c['cisaActionDue'])"
# Output:
# CVE-2021-44228 2021-12-10
# 10.0 CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H
# ['CWE-20', 'CWE-917']
# 2021-12-10 2021-12-24
```

The four lines say: the ID and publication date; the CVSS base score and its **vector**; the weakness types (CWE-20 improper input validation and CWE-917 expression-language injection); and the date it was added to the CISA catalogue of known exploited vulnerabilities, with the date by which US federal agencies had to fix it. (The NVD may rate public records differently over time; the live response is the source of truth, and the API has rate limits.)

**CWE: the class of mistake.** The **Common Weakness Enumeration** is a community catalogue of software and hardware weakness *types*: CWE-79 (cross-site scripting), CWE-89 (SQL injection), CWE-22 (path traversal), CWE-287 (improper authentication). Many CVEs share one CWE. Grouping by CWE shows what mistake your teams keep making; the yearly **CWE Top 25** ranks the most dangerous weaknesses seen in real CVEs. Train developers on the weakness, not only the individual bug.

**CVSS: a severity score.** The **Common Vulnerability Scoring System**, maintained by FIRST, turns the technical properties of a flaw into a number from 0.0 to 10.0. The **base score** comes from a **vector**, a compact string. In CVSS v3.1:

| Metric | Values | Meaning |
|---|---|---|
| **AV** attack vector | Network, Adjacent, Local, Physical | How close must the attacker be? |
| **AC** attack complexity | Low, High | Does success need special conditions? |
| **PR** privileges required | None, Low, High | Must the attacker already have an account? |
| **UI** user interaction | None, Required | Does a victim need to click something? |
| **S** scope | Unchanged, Changed | Does it break out of the vulnerable component? |
| **C, I, A** impact | High, Low, None | Loss of confidentiality, integrity, availability |

The score bands are: 0.0 none, 0.1 to 3.9 low, 4.0 to 6.9 medium, 7.0 to 8.9 high, 9.0 to 10.0 critical. You can compute a score yourself from the FIRST v3.1 specification formulas. This short calculator reproduces the published numbers:

```python
import math
def roundup(x):
    i = round(x * 100000)
    return i / 100000.0 if i % 10000 == 0 else (math.floor(i / 10000) + 1) / 10.0
W = dict(AV=dict(N=.85,A=.62,L=.55,P=.2), AC=dict(L=.77,H=.44),
         UI=dict(N=.85,R=.62), CIA=dict(H=.56,L=.22,N=0))
def score(vec):
    m = dict(p.split(":") for p in vec.split("/")[1:])
    changed = m["S"] == "C"
    pr = {"N":.85, "L":.68 if changed else .62, "H":.5 if changed else .27}[m["PR"]]
    iss = 1 - (1-W["CIA"][m["C"]])*(1-W["CIA"][m["I"]])*(1-W["CIA"][m["A"]])
    imp = 7.52*(iss-0.029) - 3.25*(iss-0.02)**15 if changed else 6.42*iss
    expl = 8.22*W["AV"][m["AV"]]*W["AC"][m["AC"]]*pr*W["UI"][m["UI"]]
    if imp <= 0: return 0.0
    return roundup(min(1.08*(imp+expl), 10)) if changed else roundup(min(imp+expl, 10))
for v in ["CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H",
          "CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N",
          "CVSS:3.1/AV:L/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:H",
          "CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:U/C:L/I:L/A:N"]:
    print(score(v), v)
# Output:
# 10.0 CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H
# 6.5 CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N
# 7.8 CVSS:3.1/AV:L/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:H
# 5.4 CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:U/C:L/I:L/A:N
```

The first vector is Log4Shell and matches the NVD's 10.0 above. The second is a network bug that lets a logged-in user read data (6.5); the third is a local privilege escalation (7.8); the fourth is a typical stored cross-site scripting flaw that needs a victim to click (5.4). Reading a vector fluently is a real interview skill: "network, low complexity, no privileges, no interaction" means anyone on the internet can trigger it with no help.

> **Pitfall:** CVSS measures **severity** in the abstract, not **risk** to you. A 9.8 in a component you do not run, or that is unreachable, is low risk. A 6.5 on your internet-facing login page with a public exploit can be worse. Never sort a backlog by CVSS alone.

**CVSS versions.** Version 3.1 is still what most databases show. FIRST published **CVSS v4.0** in late 2023. It adds finer metrics and a naming rule: a score must say which metrics fed it, as **CVSS-B** (base only), **CVSS-BT** (base and threat), **CVSS-BE** (base and environmental) or **CVSS-BTE** (all three). The point is to stop people treating the base number as the whole picture. You will see v2, v3.x and v4.0 scores in different tools, so note which one you are reading.

**EPSS: the chance of exploitation.** The **Exploit Prediction Scoring System**, also run by FIRST, is a data-driven model that gives each CVE a probability (0 to 1) that exploitation will be seen in the wild in the next 30 days, plus a **percentile** against all other CVEs. It is free, updated daily, and has a public API. I queried it along with the CISA catalogue for two famous bugs, Log4Shell and Heartbleed (CVE-2014-0160):

```python
import json, urllib.request
def get(u):
    return json.load(urllib.request.urlopen(u, timeout=30))
cves = ["CVE-2021-44228", "CVE-2014-0160"]
epss = get("https://api.first.org/data/v1/epss?cve=" + ",".join(cves))["data"]
kev = {v["cveID"]: v for v in get("https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json")["vulnerabilities"]}
for e in epss:
    k = kev.get(e["cve"])
    print(e["cve"], "EPSS", e["epss"][:6], "pct", e["percentile"][:5], "KEV", bool(k), k["dateAdded"] if k else "")
# Output:
# CVE-2021-44228 EPSS 0.9999 pct 1.000 KEV True 2021-12-10
# CVE-2014-0160 EPSS 0.9999 pct 0.999 KEV True 2022-05-04
```

Both score near 1 and both are on the CISA **Known Exploited Vulnerabilities (KEV)** catalogue, which lists CVEs that are confirmed to be exploited. (EPSS values change daily; the catalogue at the time had 1,883 entries.) KEV is the strongest single signal: if it is on the list, attackers are using it now.

**A practical triage recipe.** For each finding: (1) Is the vulnerable component *present and reachable* in our environment? (2) Is it on KEV, or is the EPSS high? (3) What is the asset's impact (CVSS base, our data, our exposure)? (4) Is there a mitigation if we cannot patch now (disable a feature, block at the edge, a WAF rule)? Fix the reachable and exploited ones first; schedule the rest by a policy (for example critical in days, high in weeks).

> **Tip:** Subscribe your stack, not the world. Track advisories for the products you run (your language ecosystem, container base image, cloud services) through vendor feeds, GitHub Dependabot alerts or OSV, rather than reading every CVE.

::: deeper
**CVSS metric groups.** **Base** metrics are intrinsic and constant; **Temporal** (v3.x) or **Threat** (v4.0) metrics change over time (exploit maturity, patch availability); **Environmental** metrics let *you* rescale the score for your deployment (for example, if the asset is highly critical, or mitigated). Vendors publish only the base score, so the environmental step is your job, and most organisations skip it, which is why raw base scores mislead.

**Known weaknesses of CVSS.** Base scores are assigned by people reading a description, so different scorers give different numbers; the formula maps ordinal judgements to false-precision decimals; and the bands cluster, so a very large share of CVEs are "high". Research such as FIRST's own EPSS work shows that only a small fraction of all CVEs is ever exploited, which is why CVSS-only prioritisation wastes effort.

**SSVC.** CISA and CERT/CC's **Stakeholder-Specific Vulnerability Categorization** uses a decision tree (exploitation status, technical impact, mission impact and others) to output an action such as Track, Attend or Act. It is an alternative to numeric scoring and is used in CISA's own triage.

**Other identifiers and feeds.** **GHSA** IDs come from GitHub Security Advisories; **OSV** (osv.dev) is an open, ecosystem-aware database (PyPI, npm, Maven, Go, and more) that scanners use; vendors have their own (Red Hat RHSA, Ubuntu USN). A CVE may have several. **CPE** strings name affected products; matching them is error-prone, which is a cause of scanner false positives.

**The process behind a CVE.** Reporters disclose to a vendor or coordinator; a CNA assigns an ID; the vendor fixes; an advisory is published; the record appears in the CVE list and the NVD. **Coordinated vulnerability disclosure** (CVD) keeps details private until a fix is ready, typically for a fixed window. NVD enrichment has at times lagged behind the flow of new CVEs, so do not wait for it: vendor advisories and scanners often have the data first.

**SBOMs.** A software bill of materials lists the components inside a build. With one, "are we affected by this CVE?" becomes a search instead of a week of investigation, which is exactly what Log4Shell made painful.

> **Interview:** "A scanner reports 1,000 high and critical CVEs. What do you do?" "I do not sort by CVSS alone. I first remove what is not present or not reachable, then prioritise by exploitation evidence (KEV, EPSS), exposure (internet-facing) and asset value. I patch or mitigate the top group immediately, set SLAs for the rest, and fix the root cause, such as a base image that is out of date."

> **Interview:** "What is the difference between CVE, CWE and CVSS?" "CVE names one specific vulnerability instance, CWE names the general class of weakness behind it, and CVSS scores its technical severity. Together with EPSS (likelihood of exploitation) they give identity, type, severity and likelihood."
:::

::: check
?? Can you tell how dangerous a vulnerability is from its CVE number?
No. A CVE ID is only a label. Severity comes from a score such as CVSS, likelihood from EPSS or the KEV list, and risk from your own exposure and asset value.

?? Read the vector `AV:N/AC:L/PR:N/UI:N`. In plain words, what does it say?
The attacker can exploit it over the network, with no special conditions, without any account and without anyone clicking anything. That is the most exposed combination.

?? A CVE has a CVSS base of 9.8 but EPSS of 0.001 and is not on KEV. Another has 6.5, EPSS 0.9 and is on KEV. Which do you fix first if both are reachable?
The 6.5 one. It is confirmed exploited and very likely to be attacked, whereas the 9.8 has no sign of exploitation. You would still schedule the 9.8 soon.
:::

::: resources
- Video: [CVE and CVSS explained](https://www.youtube.com/watch?v=oSyEGkX6sX0) · Red Hat Security Detail, short and clear
- Video: [An Introduction to EPSS](https://www.youtube.com/watch?v=vw1RlZCSRcQ) · from FIRST, the team that maintains it
- Docs: [CVSS specification and user guide (v3.1)](https://www.first.org/cvss/v3.1/specification-document) · the formulas used in the calculator above
- Docs: [CVSS v4.0 specification](https://www.first.org/cvss/v4.0/specification-document) · including the CVSS-B, BT, BE and BTE naming
- Docs: [NVD vulnerability search](https://nvd.nist.gov/vuln/search) · look up any CVE with scores and weakness types
- Docs: [CWE Top 25 most dangerous software weaknesses](https://cwe.mitre.org/top25/) · the class of mistakes to train against
- Docs: [FIRST EPSS](https://www.first.org/epss/) · the model, the data and the API
:::

### Security frameworks and standards: NIST CSF, ISO 27001, CIS Controls and SOC 2

::: plain
Running a kitchen, you could invent your own hygiene rules, or you could follow a well-known food-safety standard and have an inspector confirm it. Security frameworks are the recognised rulebooks: they list what a sensible security programme should cover, so you do not forget anything and so customers can trust you. Some are guidance you follow for your own benefit (a fitness plan), others are standards you are audited against to get a certificate customers ask to see (an inspection badge on the door).
:::

**Why frameworks exist.** Security has no natural finish line. A framework gives a shared checklist, a common vocabulary for engineers, managers, auditors and customers, and a way to show progress. Customers' security questionnaires, cyber insurance forms and procurement rules increasingly ask "which framework are you aligned to?". There are four you must be able to place.

| Framework | What it is | Certificate or audit? | Best for |
|---|---|---|---|
| **NIST CSF 2.0** | A voluntary, outcome-based framework from the US National Institute of Standards and Technology, organised in six functions | No certification; self-assessment | Structuring and communicating a programme, any size |
| **ISO/IEC 27001** | An international standard for an **information security management system** (ISMS), with a control set in Annex A | Yes: certification by an accredited external auditor, renewed in cycles | Proving a managed, continually improved programme, common outside the US |
| **CIS Controls** | A prioritised list of 18 practical safeguards from the Center for Internet Security, with implementation groups for small to large organisations | No; free guidance | Knowing *what to do first* in concrete terms |
| **SOC 2** | An attestation report by an independent CPA firm about a service provider's controls, against the AICPA Trust Services Criteria | Yes: a report, not a certificate; Type I or Type II | SaaS and data vendors selling to US customers |

**NIST Cybersecurity Framework (CSF) 2.0.** Released in February 2024, the CSF 2.0 organises outcomes into six **functions**: **Govern** (new in 2.0: strategy, roles, policy, risk management), **Identify** (know your assets and risks), **Protect** (safeguards), **Detect** (find events), **Respond** (act on an incident) and **Recover** (restore and learn). Under each function are categories and subcategories (for example, a category about asset management and another about identity management). It also has **Profiles** (your current and target state) and **Tiers** (how mature your risk management is). It does not tell you *which* product to buy; it tells you which outcomes to have and lets you map to other sources such as ISO or CIS.

**ISO/IEC 27001.** The heart of the standard is the management system: define the scope, assess risks, choose controls, operate them, audit internally, review with management and improve (a plan-do-check-act loop). The **2022** edition's Annex A lists 93 controls, grouped into four themes: organisational, people, physical and technological. You are not required to implement all 93: you produce a **Statement of Applicability** saying which apply and why, based on your risk assessment. A certification body audits you in two stages (documentation and implementation), issues a certificate, then performs annual surveillance audits and a recertification every three years.

**CIS Controls.** Version 8 (with a revision, v8.1, in 2024) has 18 controls, such as inventory of assets, data protection, secure configuration, access control management, continuous vulnerability management, audit log management and incident response. Its **implementation groups** (IG1 to IG3) say which safeguards a small organisation with limited expertise should do first (IG1 is "essential cyber hygiene") and which a large, targeted organisation adds. The separate **CIS Benchmarks** are detailed, free configuration guides for operating systems, cloud platforms and databases; you can harden a Linux host or a cloud account against them, often with automated scanners.

**SOC 2.** A SOC 2 report is written by an independent auditor after testing a company's controls against five **Trust Services Criteria**: security (required, also called the common criteria), availability, processing integrity, confidentiality and privacy. A **Type I** report says the controls were *designed* appropriately at one point in time; a **Type II** report says they also *operated effectively over a period* (commonly six to twelve months), which buyers value more. The company chooses which criteria are in scope, and the report is shared with customers under NDA. SOC 2 is an attestation, so it has no pass or fail stamp: an auditor can give a qualified opinion and describe exceptions.

**How an audit works.** Whatever the framework, the pattern is similar: (1) define the **scope** (systems, people, locations); (2) do a **gap assessment** against the requirements; (3) fix gaps and write policies and procedures; (4) **collect evidence** (screenshots, exports, tickets, logs showing the control ran); (5) an auditor **samples** evidence and interviews staff; (6) findings are remediated and the report or certificate is issued; (7) repeat. Tools that pull evidence automatically from your cloud accounts reduce the effort, but the controls must exist in reality.

> **Pitfall:** Compliance is not security. A company can hold a certificate and still be breached, because an audit samples controls at a point in time against a scope. Treat frameworks as a floor and a shared language, and keep doing risk-based work beyond them.

> **Tip:** As an engineer you will meet frameworks as requests for evidence ("show that production access needs approval"). Build the evidence into the system (access through a ticketed, logged process) rather than assembling screenshots the week before an audit.

**Other names worth knowing.** **PCI DSS** applies when you handle payment-card data. **HIPAA** governs US health information and **GDPR** governs personal data of people in the EU; these are legal regimes, not optional frameworks. **NIST SP 800-53** is the large US control catalogue behind government systems; **FedRAMP** applies it to cloud services sold to US agencies. **CSA CCM** (Cloud Controls Matrix) suits cloud providers.

::: deeper
**Mapping between frameworks.** Many controls overlap (access reviews appear in all four). Organisations do the work once and map it to several frameworks, often with a **unified control set**. NIST publishes informative references mapping CSF subcategories to other standards. This is why a mature programme can add a second certification far faster than the first.

**Risk-based versus control-based.** ISO 27001 is risk-based: you choose controls from your risk assessment. CIS Controls are prescriptive and prioritised by observed attacks. NIST CSF is outcome-based and deliberately flexible. Knowing this explains why ISO documents are heavy on process, CIS is easy for engineers to turn into tickets, and CSF is popular for board reporting.

**Continuous controls monitoring.** Audits that sample a point in time are giving way to continuous checks: infrastructure-as-code policy tests, configuration scanning and automated evidence. For data teams this appears as controls such as "every table with personal data has a classification tag" tested by a scheduled job.

**SOC 1, SOC 2 and SOC 3.** SOC 1 concerns controls relevant to a customer's *financial reporting*. SOC 2 concerns security-related criteria. SOC 3 is a shorter, public-facing summary of a SOC 2. Do not confuse "SOC" (System and Organization Controls, an audit report) with a **security operations centre**, the team that watches alerts.

**Version notes.** ISO/IEC 27001 is revised infrequently; the current edition is 2022, and organisations certified to the 2013 edition had a defined transition period. CSF 2.0 replaced the 2018 CSF 1.1. Check the official page for the current edition before quoting control counts.

> **Interview:** "What is the difference between ISO 27001 and SOC 2?" "ISO 27001 certifies that an organisation runs an information security management system, assessed by an accredited certification body against a fixed standard. SOC 2 is an auditor's report on whether specific controls met chosen Trust Services Criteria, either at a point in time (Type I) or over a period (Type II). ISO is more common globally and is a certificate; SOC 2 is common with US customers and is a report."

> **Interview:** "Where would you start if a small company had no security programme?" "With an asset inventory and the CIS Controls IG1 safeguards, because they are concrete and prioritised. Then organise and report progress using NIST CSF functions, and choose ISO 27001 or SOC 2 only when a customer or the market asks for external assurance."
:::

::: check
?? What new function did NIST CSF 2.0 add, and what does it cover?
Govern. It covers the organisation's cybersecurity strategy, roles and responsibilities, policy and risk management oversight, which sit above the day-to-day functions.

?? What does a SOC 2 Type II report say that a Type I does not?
That the controls operated effectively over a period of time (for example six to twelve months), not just that they were designed suitably on one date.

?? Your company passes its ISO 27001 audit. Does that prove it cannot be breached?
No. The audit samples evidence against a defined scope at a point in time. It shows a management system exists and works, not that every system is free of vulnerabilities.
:::

::: resources
- Video: [Overview: NIST Cybersecurity Framework 2.0](https://www.youtube.com/watch?v=f-6J7-WqcGE) · Optic Cyber, the six functions explained
- Video: [CIS Controls v8.1 full course](https://www.youtube.com/watch?v=fPtF3TlgcvY) · all 18 controls, long but complete; dip into the parts you need
- Video: [SOC 2 for Startups: quick guide](https://www.youtube.com/watch?v=FRJyr2uVHFQ) · what a first SOC 2 involves
- Docs: [NIST Cybersecurity Framework](https://www.nist.gov/cyberframework) · the official CSF 2.0 document, quick-start guides and reference tool
- Docs: [CIS Critical Security Controls](https://www.cisecurity.org/controls) · the 18 controls and implementation groups, free
- Docs: [ISO/IEC 27001 overview](https://www.iso.org/standard/27001) · the standard's official page (the text itself is paid)
- Article: [AICPA: SOC 2 overview](https://www.aicpa-cima.com/topic/audit-assurance/audit-and-assurance-greater-than-soc-2) · the Trust Services Criteria from the body that publishes them
:::

### Security roles and career paths: blue, red and purple teams, GRC and engineering

::: plain
A hospital has surgeons, nurses, inspectors and emergency crews, and nobody thinks one person does all of it. Security works the same way. Some people defend and watch (the **blue team**), some play the attacker to test the defences (the **red team**), some work with both to make each other better (**purple**), some build security into products and platforms (**security engineering**), and some write policy, run audits and manage risk (**GRC**: governance, risk and compliance). As a data engineer you are close to several of these already.
:::

**The colours.** The terms come from military war games.

| Team | Goal | Typical work | Mindset |
|---|---|---|---|
| **Blue** | Defend: prevent, detect, respond | Monitoring alerts, tuning detections, incident response, hardening | "How would we notice this, and how fast can we contain it?" |
| **Red** | Emulate real attackers to test the organisation | Authorised attack simulations with a defined scope, often unannounced to the defenders | "What is the quietest route to the goal?" |
| **Purple** | Make red and blue work together | Run an attack technique, check whether it was detected, fix the gap, repeat | "Did the detection fire? If not, fix it now." |
| **White** | Referee and coordinator of an exercise | Sets the rules of engagement, oversees safety | "Keep it safe and useful." |

A **penetration test** is a narrower, time-boxed, authorised attempt to find and demonstrate vulnerabilities in a defined scope, usually ending in a report. A **red team exercise** is broader and goal-based ("reach the customer database without being caught") and tests detection and response as well as technology. A **bug bounty** invites outside researchers to report flaws under published rules for rewards.

**The main job families.**

- **SOC analyst (security operations):** triages alerts in a SIEM, investigates, escalates. Common first job; shift work is frequent. Skills: logs, networking, Windows and Linux internals, ATT&CK.
- **Incident responder and digital forensics:** contain and investigate breaches, collect evidence, write timelines. Skills: memory and disk forensics, scripting, calm under pressure.
- **Detection engineer and threat hunter:** write and test detection rules, hunt proactively for attackers. Skills: data analysis, query languages, ATT&CK. Data engineers often move naturally here.
- **Security engineer / platform security:** build guard rails: IAM, secrets management, network design, secure pipelines, scanning. Skills: cloud, infrastructure as code, programming.
- **Application security (AppSec) engineer:** threat modelling, code review, testing, helping developers fix bugs. Skills: web vulnerabilities, a programming language, CI/CD.
- **Cloud security engineer:** secure accounts, networks, identities and data services in a provider. Skills: one major cloud in depth, IAM, logging.
- **Penetration tester / red teamer:** offensive work, with strong technical depth and report writing.
- **GRC analyst:** policy, risk registers, audits, vendor assessments, compliance evidence. Strong writing and communication; less hands-on technical depth, but the role is the most accessible entry for some people.
- **Security architect and CISO path:** design across systems, then lead the whole programme. Needs breadth and the ability to speak to executives.
- **Privacy and data-protection roles:** legal and technical work on personal data regulations.

**Where a data engineer fits.** Your skills are in demand: pipelines, large-scale log processing, SQL and Python. Security data engineering (building the log and telemetry pipelines that feed a SIEM or a data lake of security events), detection engineering, and data security and governance (classification, masking, access control on lakes and warehouses) are three natural bridges. Knowing how data actually flows makes you better at all three.

**Certifications, honestly compared.** Certificates open doors with recruiters and are sometimes required by government or contract rules, but they do not replace demonstrated skill. Prices and exam formats change, so check each provider's page.

| Certificate | What it signals | Honest note |
|---|---|---|
| **CompTIA Security+** | Broad entry-level knowledge of security concepts | Widely recognised, common HR filter and a baseline for some US government roles; multiple choice plus a few performance-based questions, so it proves vocabulary more than skill |
| **CISSP** (ISC2) | Broad management-level knowledge; requires years of paid experience to be fully certified | Respected for senior and managerial roles; not a technical test; a poor first certificate |
| **CISM / CISA** (ISACA) | Security management / information systems audit | Good for GRC, audit and leadership paths |
| **OSCP** (OffSec) | Practical penetration testing, proved in a hands-on exam | Hard and well respected for offensive work; little relevance to GRC roles |
| **GIAC** (SANS) certificates | Deep, course-linked skills (GCIH for incident handling and so on) | High quality but expensive, often employer-paid |
| **Cloud security certificates** (Google Professional Cloud Security Engineer, AWS Security Specialty, Microsoft SC-series) | Security on a specific cloud | Directly useful for a cloud data engineer; pair with hands-on work |

A sensible order for this reader is: build real things (a home lab, a few CTFs, documented projects), consider Security+ if a job filter needs it, and take a cloud security certificate for the platform you use daily. Go for OSCP only if you want offensive work. Be wary of any course that promises a job.

> **Pitfall:** Confusing "red team" with "anyone who hacks". Red teaming is an *authorised*, scoped, documented activity with rules of engagement. The same actions without authorisation are a crime (see the last topic in this section).

> **Tip:** Try before you commit. A week of CTF challenges, a week of reading alerts in a free SIEM lab, and a week of writing a risk register give you a feel for offensive, defensive and GRC work at almost no cost.

::: deeper
**The NICE Framework.** The US NIST **NICE** (National Initiative for Cybersecurity Education) framework catalogues work roles, tasks, knowledge and skills, and is useful for building a learning plan or a job description. The UK's CyBOK (Cyber Security Body of Knowledge) is the academic equivalent.

**Three lines of defence.** Large organisations often describe security governance in three lines: operational teams own and manage risk; a risk and compliance function oversees; internal audit provides independent assurance. Knowing this helps you understand who asks you for evidence and why.

**DevSecOps and shifting left.** Security engineers increasingly work inside delivery teams: automated scanning in pipelines (dependencies, secrets, infrastructure as code, containers), security champions, and paved roads (secure templates). The aim is to make the secure path the easy one.

**Purple teaming in practice.** A purple exercise picks a set of ATT&CK techniques, runs a safe simulation of each (for example Atomic Red Team tests in a lab or a scoped test environment), and records whether a log was produced, whether an alert fired and whether analysts responded. The output is a table of detection coverage and a backlog. It is the cheapest way for a small team to improve defence measurably.

**Pay and demand.** Salaries vary widely by country and specialisation; verify with current surveys rather than headlines. Demand is strong in cloud security, detection engineering and AppSec, and weaker at the very junior end of generic roles, where competition is heavy.

> **Interview:** "Blue, red and purple team: explain." "Blue defends and detects, red emulates attackers with authorisation to test the whole defence, purple is the practice of running both together on specific techniques so each detection gap is found and fixed in the same session. I would add that a red team needs rules of engagement and a white team or sponsor for safety."

> **Interview:** "Why do you want to move from data engineering to security?" "Because I already build and operate the systems that hold the data. I want to apply that to detecting misuse and controlling access: security data pipelines, detection engineering or data governance. I can point to what I have built and practised in a home lab." (Say what is true for you; interviewers test for specifics.)
:::

::: check
?? What is the difference between a penetration test and a red team exercise?
A penetration test is a time-boxed, scoped attempt to find vulnerabilities and report them. A red team exercise is goal-based and tests people and detection as well as technology, usually over longer and with less warning to the defenders.

?? Name two security roles that suit a data engineer and say why.
Detection engineering (building and tuning detections over large event data with SQL and Python) and security data engineering or data governance (building log pipelines and enforcing classification and access control on lakes and warehouses). Both use existing pipeline and query skills.

?? A recruiter says OSCP is mandatory for every security job. Is that right?
No. OSCP proves hands-on penetration-testing skill, which matters for offensive roles. Defensive, GRC, cloud and engineering roles value other skills and certificates more.
:::

::: resources
- Video: [Red vs Blue vs Purple Team Explained for Beginners](https://www.youtube.com/watch?v=qFp1h9Etldo) · LabCyber, the team colours and what each does day to day
- Video: [GRC vs SOC Analyst](https://www.youtube.com/watch?v=SWANR7EE0dk) · UnixGuy, an honest comparison of two entry paths
- Video: [Professor Messer: security controls](https://www.youtube.com/watch?v=STM3EUvL7wg) · the vocabulary used in job descriptions and Security+
- Docs: [NICE Framework resource center](https://www.nist.gov/itl/applied-cybersecurity/nice/nice-framework-resource-center) · work roles and the skills each needs
- Docs: [CompTIA Security+](https://www.comptia.org/certifications/security) · the official exam objectives, free to download
- Article: [SANS: cybersecurity career roadmap and resources](https://www.sans.org/cybersecurity-careers/) · career guidance from a training body (note it also sells courses)
- Lab: [TryHackMe](https://tryhackme.com/) · guided, browser-based rooms to try offensive and defensive work before committing
:::

### Security culture for engineers: secure defaults, reviews and shared responsibility

::: plain
A safe workplace is not made by one safety officer; it is made by everyone wearing the helmet, because the equipment is set up so that the safe way is the easy way. Security culture in an engineering team is the same: the templates are safe by default, code reviews look for security issues as routinely as they look for bugs, secrets never sit in the repository, and when something goes wrong people report it quickly instead of hiding it. You do not need to be a security expert for this; you need a few habits and the right defaults.
:::

**Secure by default.** Most engineers take whatever a template, module or framework gives them. If the default is insecure, most people will ship insecure systems. So make the safe choice the default: a base Terraform module that creates storage buckets that are private and encrypted, a service template with authentication enabled and a non-root container, a data-platform role that has read-only access unless elevated. Asking teams to "remember to" configure security does not scale; paved roads do.

**A habit that costs nothing: never commit secrets.** Passwords, tokens and keys in code are found by attackers who scan public and private repositories, and they stay in version history even after deletion. The fix is automation. Here is a minimal scanner of the kind a pre-commit hook runs. The key in the test file is the fake example key from the AWS documentation, and the password is made up:

```python
import re, sys
PATTERNS = {
    "AWS access key id": re.compile(r"\bAKIA[0-9A-Z]{16}\b"),
    "private key block": re.compile(r"-----BEGIN (?:RSA |EC )?PRIVATE KEY-----"),
    "hard-coded password": re.compile(r"(?i)password\s*=\s*['\"][^'\"]{4,}['\"]"),
}
hits = 0
for path in sys.argv[1:]:
    for n, line in enumerate(open(path), 1):
        for name, rx in PATTERNS.items():
            if rx.search(line):
                hits += 1
                print(f"{path}:{n}: {name}")
sys.exit(1 if hits else 0)
```

Run against a test file `settings.py` that contains `password = "hunter2hunter2"` on line 2 and the documentation example key on line 3:

```text
settings.py:2: hard-coded password
settings.py:3: AWS access key id
exit=1
```

The non-zero exit status is what makes a hook or a CI job fail the commit. Real tools (gitleaks, trufflehog, GitHub secret scanning) add entropy checks and hundreds of provider patterns. If a real secret is ever committed, **rotate it at once**; removing it from history is not enough because it may already have been copied.

**Security in code review.** Add a few standing questions to every review: Does new input get validated? Does each new endpoint check authorisation? Are queries parameterised? Are secrets read from a secret manager, not from code? Is anything sensitive written to logs? Does this change add a new dependency, and who maintains it? A short checklist in the pull-request template gets more done than a long policy.

**Automated checks in the pipeline.** A typical set, each catching a different thing: static analysis (SAST) for risky code patterns, software composition analysis (SCA) for vulnerable dependencies, secret scanning, infrastructure-as-code scanning for open buckets and wide-open firewall rules, container image scanning, and dynamic testing of a running test instance (DAST). Tune them: a scanner that produces 500 false alarms gets muted. Fail the build on a small set of high-confidence rules first.

**Shared responsibility.** When you use a cloud provider, security duties are split. The provider secures the underlying facilities, hardware and the core service software ("security *of* the cloud"). You secure what you put in it and how you configure it ("security *in* the cloud"): identities and permissions, data, network rules, and (for infrastructure services) the operating systems and applications you run.

| Layer | Your VM (IaaS) | Managed database or warehouse (PaaS) | SaaS application |
|---|---|---|---|
| Physical data centre and hardware | Provider | Provider | Provider |
| Hypervisor and service platform | Provider | Provider | Provider |
| Operating system patching | **You** | Provider | Provider |
| Database engine patching | **You** | Provider | Provider |
| Network rules and exposure | **You** | **You** (which networks can connect) | Provider (mostly) |
| Identities, roles and access | **You** | **You** | **You** |
| Your data and its classification | **You** | **You** | **You** |

Note the bottom two rows never move: **identity and data are always yours**. Most real cloud breaches come from the customer side of the line: a public bucket, an over-privileged role, a leaked key. Google uses the phrase "shared fate" for its approach: the provider also offers secure blueprints and guidance rather than drawing a line and walking away, but your responsibilities do not disappear.

**Blameless culture and reporting.** People hide mistakes when they expect punishment. A team that treats a clicked phishing link or an accidental public bucket as a chance to fix the system, with a short blameless write-up, learns quickly; a team that punishes it learns only to hide. Make reporting easy (a known channel, a fast response) and thank the reporter.

**Security champions.** Embedding one interested engineer per team as a champion, with a little training and a direct line to the security team, spreads knowledge without a central bottleneck. It works when champions get time and recognition, not just extra work.

> **Pitfall:** "Security will catch it later." Late review turns security into a blocker that teams route around. Involve security when designing, automate the boring checks, and keep human review for high-risk changes.

> **Tip:** Measure a few things that matter: time to patch critical findings, percentage of services behind single sign-on, secrets found in repositories per month, time to rotate a leaked key. Small numbers tracked over time change behaviour more than posters do.

::: deeper
**Guard rails, not gates.** Policy as code (for example Open Policy Agent rules or cloud organisation policies) prevents classes of mistakes everywhere: deny any bucket with public access, deny instances with public IPs in certain networks, require encryption. Guard rails run on every deployment and remove the need to rely on memory.

**Supply-chain hygiene.** Pin dependency versions, use lock files, prefer well-maintained packages, and generate an SBOM. Build provenance frameworks such as SLSA describe how to prove an artefact came from the intended source and build. You will meet this again in the host and cloud security sections.

**Threat of the insider and of mistakes.** Most incidents begin with a normal person doing a normal thing wrongly (a misdirected email, a wrong permission). Controls that assume competent but fallible people (confirmation steps for destructive actions, peer review of permission changes, alerts on unusual bulk exports) are more effective than ones that assume malice.

**Data-team specifics.** Classify data (public, internal, confidential, restricted) and attach rules to each class; mask or tokenise personal data in non-production copies; give analysts access through views or governed layers, not raw tables; log who queries sensitive tables; and keep production data out of notebooks on laptops. These controls mean a compromised analyst account does not equal a bulk export.

**Measuring maturity.** OWASP SAMM (Software Assurance Maturity Model) and BSIMM describe how organisations mature their secure development practices, and give a way to pick the next improvement rather than doing everything at once.

> **Interview:** "Explain the shared responsibility model." "The cloud provider is responsible for the security of the cloud: facilities, hardware, hypervisor and the managed service platform. The customer is responsible for security in the cloud: identity and access, data, configuration and, for infrastructure services, the operating system and applications. The split moves with the service type, but identity and data are always the customer's."

> **Interview:** "A developer accidentally pushed an access key to a public repository. What do you do?" "Revoke and rotate the key immediately, because the history cannot be trusted once pushed. Check the provider's audit logs for any use of the key since it was exposed, then remove it from the repository and add secret scanning and a pre-commit hook so it cannot recur. Write a blameless note of what happened and what changed."
:::

::: check
?? Why is "make developers remember to configure it securely" a weak control?
It depends on every person remembering every time, and people under deadline forget. A safe default (a template or guard rail) works without anyone remembering.

?? In the shared responsibility model, which two items are the customer's under every service type?
Identity and access management, and the customer's own data (including its classification and protection).

?? A secret was committed and deleted in the next commit. Is it safe?
No. It remains in the repository history and may already have been copied or scanned. It must be rotated and the old value revoked.
:::

::: resources
- Video: [How to Find Security Champions in Your Organization](https://www.youtube.com/watch?v=rwFNwq_0Gog) · CISO Tradecraft on building a champions network
- Video: [AWS Compliance: the Shared Responsibility Model](https://www.youtube.com/watch?v=U632-ND7dKQ) · Amazon Web Services, the model explained by the provider
- Docs: [Google Cloud: shared responsibility and shared fate](https://cloud.google.com/architecture/framework/security/shared-responsibility-shared-fate) · the model in the cloud you use
- Docs: [AWS shared responsibility model](https://aws.amazon.com/compliance/shared-responsibility-model/) · the original diagram for comparison
- Docs: [OWASP SAMM](https://owaspsamm.org/) · a free model for improving secure development step by step
- Article: [OWASP Secrets Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html) · practical rules for storing and rotating secrets
- Repo: [gitleaks](https://github.com/gitleaks/gitleaks) · an open-source secret scanner to run on your own repositories
:::

### Ethics, law and safe practice for learners

::: plain
Learning to pick locks is a fine hobby, as long as you practise on your own locks, or on a practice lock a friend gave you, and never on a neighbour's door "just to see". Security is the same. The skills to find a weakness are the skills to abuse it, so the only thing that separates a professional from a criminal is **permission**. Get written permission, stay inside it, practise on systems you own or that are built to be attacked, and report what you find in a responsible way.
:::

**The golden rule: authorisation.** Accessing or testing a computer system you do not own, without permission from the owner, is illegal in most countries even if you cause no harm and even if your intentions are good. "I was only looking" is not a defence. This includes port scans of other people's hosts in many situations, guessing passwords, testing a web application you found on the internet, and poking at a company's public API beyond its intended use.

**The law, in outline (this is general information, not legal advice).** In the United States the main statute is the **Computer Fraud and Abuse Act** (CFAA), which criminalises accessing a computer "without authorization" or exceeding authorised access. The US Department of Justice announced a policy in 2022 that it would not prosecute good-faith security research, but that is a prosecution policy, not a legal right, and it does not stop civil suits. In the United Kingdom the **Computer Misuse Act 1990** makes unauthorised access, and access with intent to commit further offences, offences; there is no general research exemption. The EU and most other countries have comparable laws, and data-protection laws (such as GDPR) apply if you touch personal data. Rules differ by country, so if you are unsure, do not test.

**Scope and rules of engagement.** Professionals work under a written agreement. It states *what is in scope* (which hosts, applications, time windows), *what is out of scope*, *what techniques are allowed* (for example, no denial of service, no social engineering of staff), who to contact in an emergency, how to handle data you see, and how and when to report. Going outside the scope turns an authorised test into unauthorised access. Get it in writing and keep it.

**Where you can practise legally.**

1. **Your own machine and your own network.** Run everything on `127.0.0.1` or on private networks you control.
2. **Containers and virtual machines you create.** A user-defined Docker network is a safe sandbox that you can delete afterwards.
3. **Intentionally vulnerable applications.** OWASP Juice Shop, DVWA (Damn Vulnerable Web Application), WebGoat and similar projects are built to be attacked. Run them locally and keep them off the public internet.
4. **Practice platforms.** TryHackMe, Hack The Box, OverTheWire, PortSwigger Web Security Academy and picoCTF are designed for learners, with their own rules.
5. **Capture-the-flag (CTF) competitions.** Organised contests with published scope.
6. **Bug bounty and vulnerability-disclosure programmes.** These give written permission *within their published scope*. Read the policy: it says which assets, which methods and which reports are accepted.

**A safe home lab.** The goal is isolation: a lab must not expose a vulnerable application to the internet or to your home network. Practical rules:

- Bind vulnerable services to the loopback address only. With Docker, publish a port as `127.0.0.1:3000:3000`, not `3000:3000`, which listens on every interface.
- Use a separate Docker network, or a virtual machine with a host-only network, for anything you attack.
- Never run a scanner against your router's public address, your neighbours, your employer or any cloud IP range you do not own. Cloud providers publish rules for what customers may test against their own resources, and some ban unrequested testing of shared infrastructure.
- Do not reuse real passwords, real keys or real personal data in a lab.
- Snapshot or delete and rebuild labs; do not leave forgotten vulnerable containers running.
- Do not run untrusted malware samples on your daily machine; use an isolated, disposable virtual machine with no shared folders, or skip malware work until you know how.

Here is the pattern for starting Juice Shop locally, shown as a command only (it needs the image from Docker Hub, which this guide's author did not pull for this section, so the command was **not run** here):

```bash
# Not run for this section: shows the safe binding pattern only
docker run --rm -d --name juice -p 127.0.0.1:3000:3000 bkimminich/juice-shop
# then open http://127.0.0.1:3000 in your browser; stop it with: docker stop juice
```

After it starts, `docker ps` should show the port mapping beginning with `127.0.0.1:`. If it shows `0.0.0.0:`, the application is exposed to your network and you should stop it and fix the command.

**Responsible (coordinated) disclosure.** If you find a vulnerability in someone else's system (for example by accident, as a user), the safe path is: stop testing; do not access, copy or change data beyond what is needed to confirm the issue; look for the organisation's disclosure policy; report privately and clearly; allow reasonable time to fix (90 days is a widely used norm, and some programmes use other windows); and do not publish details or demand payment. **`security.txt`** (RFC 9116) is a standard file at `/.well-known/security.txt` where an organisation lists its security contact and policy. Here is a real one, fetched with `curl` (only the first lines are shown; it is public and belongs to a large web-infrastructure company):

```bash
curl -s https://www.cloudflare.com/.well-known/security.txt | head -4
# Output:
# Contact: https://hackerone.com/cloudflare
# # All abuse reports should be submitted to our Trust & Safety team through
# # our dedicated page.
# Contact: https://www.cloudflare.com/abuse/
```

The RFC requires the `Contact:` and `Expires:` fields; optional ones include `Policy:`, `Expires:`, `Preferred-Languages:` and `Hiring:`. If an organisation has no security.txt, look for a disclosure or bug bounty page, or use a coordinator such as your national CERT or CERT/CC. A **safe harbour** statement in a policy (as promoted by the disclose.io project) says the organisation will not pursue legal action against good-faith research that follows its rules.

**Ethics beyond the law.** Professional codes (ISC2, ACM) share a few ideas: protect society and the public, act honestly, provide competent service, and respect privacy. In practice: collect the minimum data, keep what you find confidential, do not use access you gained for curiosity, and never leave a system worse than you found it. Also be careful with what you publish: explaining how an attack class works is education; posting a working exploit for an unpatched real product is harm.

> **Pitfall:** "It is just a quick scan of my school, my employer or my neighbour's Wi-Fi." Each of those is someone else's network. Many learners have been suspended or prosecuted over a curious scan. If you want to learn, use a lab you own.

> **Tip:** Keep a lab notebook: what you tested, on what, with what permission, and what you found. It is good practice, protects you if anyone asks, and becomes portfolio material (without client or personal details).

::: deeper
**Authorisation details.** "Exceeds authorised access" was narrowed in the US by the Supreme Court in *Van Buren v. United States* (2021), which held that the CFAA's "exceeds authorized access" covers accessing parts of a system that are off-limits to you, not misusing access you legitimately have. The decision did not legalise unauthorised testing. Laws and interpretations change, so rely on current legal advice for anything beyond your own lab.

**Penetration-test paperwork.** Typical documents are a master services agreement, a statement of work with scope, a signed **authorisation letter** (sometimes called a "get out of jail free" letter, which should name testers, targets and dates and let the client's staff verify it), rules of engagement, a data-handling clause and a reporting template. Testing a system hosted by a third party (a cloud provider, a SaaS vendor) needs *their* permission as well as the client's.

**Disclosure timelines.** Google Project Zero uses a 90-day deadline, with a grace period if a fix ships; CERT/CC uses 45 days by default. The trade-off is pressure to fix quickly versus risk to users while the bug is open. Coordinated disclosure through a coordinator helps when the vendor is unresponsive or the issue crosses vendors.

**Dual-use tools.** Scanners, password crackers and packet capture tools are legitimate defensive tools and are also used by attackers. Owning or using them is not a crime; using them on systems you are not authorised to test is. Treat the tool's documentation and your authorisation as a pair.

**Privacy in research.** If a test exposes personal data, stop, minimise what you keep, do not copy it to personal storage, and report the exposure. Regulations such as GDPR impose duties on the data owner, and a researcher who holds the data can complicate them.

> **Interview:** "You find a vulnerability in a company's website while using it as a customer. What do you do?" "I stop testing, make no further access, and look for their security.txt or disclosure programme. I report privately with clear steps to reproduce, the impact and my contact details, give reasonable time to fix, and do not publish or ask for payment. I keep my notes, and I do not access other users' data."

> **Interview:** "What makes a penetration test legal?" "Written authorisation from the asset owner that defines scope, timing and allowed techniques, plus permission from any third party that hosts the systems. The same actions without that authorisation are unauthorised access, whatever the intention."
:::

::: check
?? A friend says their website is "fine to test, just go ahead". Is that enough?
Only if they own it and host it themselves. If it is on a shared host or cloud, the provider's rules also apply. Get their permission in writing and agree the scope, so both sides are clear.

?? Why bind a Docker port as `127.0.0.1:3000:3000` rather than `3000:3000` for a vulnerable lab app?
The first listens only on your own machine's loopback interface. The second listens on all interfaces, so anyone on your network could reach a deliberately vulnerable application.

?? What should a researcher do first after accidentally discovering a flaw in a live service?
Stop testing and avoid further access. Then find the organisation's disclosure policy or security.txt and report privately with enough detail to reproduce, and allow reasonable time to fix.
:::

::: resources
- Video: [Why you NEED a Home Lab](https://www.youtube.com/watch?v=sBsZV21niEA) · MyDFIR on building a safe, low-cost lab
- Video: [Ethical Hacking Legal Boundaries and Rules of Engagement](https://www.youtube.com/watch?v=rwuQfIOBU5E) · iTCA, authorisation and scope in plain language
- Docs: [RFC 9116: security.txt](https://www.rfc-editor.org/rfc/rfc9116) · the standard for publishing a security contact
- Docs: [CERT Guide to Coordinated Vulnerability Disclosure](https://certcc.github.io/CERT-Guide-to-CVD/) · the process for reporters and vendors
- Docs: [disclose.io](https://disclose.io/) · safe-harbour language and a list of disclosure programmes
- Docs: [OWASP Juice Shop](https://owasp.org/www-project-juice-shop/) · a legal, deliberately insecure app to practise on at home
- Article: [Computer Misuse Act 1990 (Wikipedia)](https://en.wikipedia.org/wiki/Computer_Misuse_Act_1990) · the UK offences and their history; the statute text is on legislation.gov.uk
:::

## Wrap-up

### Cheat sheet

| Term or question | Short answer |
|---|---|
| CIA triad | Confidentiality (only the right people read it), integrity (unchanged and genuine), availability (usable when needed) |
| AAA | Authentication (who), authorisation (what they may do), accounting (what they did) |
| Non-repudiation | Cannot credibly deny an action; needs signatures, not plain logs |
| Threat, vulnerability, exploit | Who or what could harm; the weakness; the code or technique that uses it |
| Risk | Likelihood times impact (qualitative score, or ALE = SLE x ARO) |
| Four risk responses | Mitigate, transfer, avoid, accept (with an owner) |
| Threat modelling questions | What are we building? What can go wrong? What will we do? Did we do enough? |
| STRIDE | Spoofing, Tampering, Repudiation, Information disclosure, Denial of service, Elevation of privilege |
| Trust boundary | Where data crosses between different levels of trust; threats cluster here |
| Attack tree | Goal at the root; OR = cheapest child, AND = sum of children |
| Defence in depth | Several independent preventive, detective and corrective layers |
| Least privilege | Minimum access, for the minimum time; limits the blast radius |
| Fail closed | When a check cannot decide, deny; default for access control |
| Saltzer and Schroeder | Economy of mechanism, fail-safe defaults, complete mediation, open design, separation of privilege, least privilege, least common mechanism, psychological acceptability |
| Kill chain | Recon, weaponisation, delivery, exploitation, installation, command and control, actions on objectives |
| ATT&CK | Tactics (why), techniques (how, with IDs such as T1078), procedures (who did it); check the version |
| CVE, CWE, CVSS, EPSS | Name of one flaw; class of mistake; severity 0 to 10; probability of exploitation in 30 days |
| Patch priority | Reachable and on CISA KEV first, then high EPSS and exposure, then CVSS |
| NIST CSF 2.0 functions | Govern, Identify, Protect, Detect, Respond, Recover |
| ISO 27001 vs SOC 2 | A certificate for a management system vs an auditor's report on controls (Type I at a date, Type II over a period) |
| Shared responsibility | Provider secures the cloud; you secure what is in it; identity and data are always yours |
| Before testing anything | Own it or have written, scoped authorisation; bind labs to `127.0.0.1` |

### Practice

::: try
**1. Interview task: triage a backlog.** A scanner produced the five findings below. Write a short Python script that sorts them into a fix order and explain your rule in two sentences. Use: known exploited (KEV) first, then internet-exposed, then EPSS, then CVSS.

```python
findings = [
    {"id": "F1", "cvss": 9.8, "epss": 0.002, "kev": False, "exposed": False},
    {"id": "F2", "cvss": 6.5, "epss": 0.91,  "kev": True,  "exposed": True},
    {"id": "F3", "cvss": 7.5, "epss": 0.03,  "kev": False, "exposed": True},
    {"id": "F4", "cvss": 5.4, "epss": 0.01,  "kev": False, "exposed": True},
    {"id": "F5", "cvss": 8.8, "epss": 0.60,  "kev": False, "exposed": False},
]
```
:::

?? A solution to 1

```python
def key(f):
    return (f["kev"], f["exposed"], f["epss"], f["cvss"])
for f in sorted(findings, key=key, reverse=True):
    print(f["id"], f["cvss"], f["epss"], "KEV" if f["kev"] else "-", "exposed" if f["exposed"] else "internal")
# Output:
# F2 6.5 0.91 KEV exposed
# F3 7.5 0.03 - exposed
# F4 5.4 0.01 - exposed
# F5 8.8 0.6 - internal
# F1 9.8 0.002 - internal
```

Python sorts tuples element by element, and `False < True`, so `reverse=True` puts known-exploited and exposed findings first. The 9.8 (F1) comes last because it is internal and shows no sign of exploitation, while the 6.5 (F2) comes first because it is confirmed exploited and reachable. Say that this is a policy choice: F5 (internal, EPSS 0.6) might deserve to move above F4 if it sits on a sensitive system, so the weights belong to a written policy that the business agrees. In the interview, also mention checking that each component is actually present and reachable before ranking.

::: try
**2. Threat-model a CSV upload.** ShopSphere lets merchants upload a CSV of products (up to 10 MB) through the browser; a worker parses it and writes rows to the products table. Draw the elements (external entity, processes, data store, flows and trust boundaries) in words and list at least one STRIDE threat and one control for each of the six categories.
:::

?? A solution to 2

Elements: the merchant's browser (external entity); the web app (process) and the parsing worker (process); an object store for the raw file and the products database (data stores); flows browser to web app, web app to object store, worker to object store, worker to database. Trust boundaries: internet to web app, and web app to the data stores.

| STRIDE | Threat | Control |
|---|---|---|
| Spoofing | A stranger uploads as a merchant | Authentication with MFA; bind the upload to the logged-in merchant |
| Tampering | A crafted CSV overwrites another merchant's products, or a cell starting with `=` becomes a spreadsheet formula when exported | Check ownership of every row; validate types; escape or prefix formula characters on export |
| Repudiation | A merchant denies deleting products | Audit log with user, time and file hash, shipped to separate storage |
| Information disclosure | A parse error returns a stack trace, or the raw file is public | Generic errors; private, encrypted bucket; short-lived links |
| Denial of service | A huge file, or a "zip bomb" style compression, exhausts the worker | File size and row limits, timeouts, queue with rate limits per merchant |
| Elevation of privilege | The worker's database role can drop tables | Least-privilege role: insert and update on one table only |

Note how the boundary web app to data stores drove most controls: the worker must never trust fields from the file.

::: try
**3. Map an incident to ATT&CK.** A post-incident note says: (a) an engineer received an email and typed their password into a look-alike page; (b) the attacker used that password to sign in to the company's cloud console; (c) they created a scheduled job that ran a script every hour; (d) they copied a customer export to an external file-sharing service. Give the tactic and technique for each step (IDs checked on the ATT&CK site), one detection for each, and the one control that would have stopped the chain earliest.
:::

?? A solution to 3

| Step | Tactic | Technique | Detection idea |
|---|---|---|---|
| (a) look-alike page | Initial Access | Phishing, T1566 | Mail filtering for look-alike domains; report-phish button |
| (b) sign-in with the stolen password | Initial Access (also Persistence, Privilege Escalation) | Valid Accounts, T1078 | Alert on sign-in from a new country or device, or impossible travel |
| (c) hourly script | Persistence and Execution | Scheduled Task/Job, T1053 | Alert on new scheduled jobs or functions created by a user outside the deployment pipeline |
| (d) copy to file-sharing site | Exfiltration | Exfiltration Over Web Service, T1567 | Alert on bulk reads of the export bucket; egress filtering of file-sharing domains |

The earliest strong control is phishing-resistant MFA (hardware security keys or passkeys): the stolen password alone would not have let the attacker sign in at step (b). Mention that a detective control at step (d) is the last line, not the first.

::: try
**4. Fix the fail-open design.** A Spark job's service account can read and write every bucket in the project, and its code wraps the permission check for a sensitive dataset in `try: ... except Exception: return True`. List what you would change to apply least privilege and fail-safe defaults.
:::

?? A solution to 4

1. Give the job's identity read access only to its input dataset and write access only to its output location, using short-lived credentials (for example workload identity rather than a long-lived key file), and remove project-wide storage roles.
2. Change the handler to fail closed: catch only the specific expected exceptions, log them with enough context, and return `False` (deny) so that an outage cannot grant access. Alert when the fallback path runs so the outage is noticed.
3. Add an audit trail of reads of the sensitive dataset and an alert on unusual volume.
4. Add a test that simulates the policy service being down and asserts that access is denied. This is the unit test the fail-open bug would have failed.
5. Review access quarterly to catch permission creep.

### What comes next

You now have the language of security: the CIA triad and AAA, the difference between threats, vulnerabilities and risk, threat modelling with STRIDE and attack trees, defence in depth and least privilege, the kill chain and ATT&CK, how to read CVE, CWE, CVSS and EPSS data, what the main frameworks are for, where careers lead, and how to practise legally. The next section, **Cryptography that engineers use**, begins the technical toolbox that most of these controls rely on. It explains hashing, symmetric and public-key encryption, signatures, certificates and TLS, which is where the integrity, confidentiality and non-repudiation goals from this section become real mechanisms.
