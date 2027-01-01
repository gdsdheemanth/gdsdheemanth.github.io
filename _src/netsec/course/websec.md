This section turns the ideas from the security fundamentals, cryptography and identity sections into the specific ways web applications get broken, and the specific code and configuration that stops each one. It is written for a data engineer who builds or runs web services, dashboards, APIs and pipelines, and who will meet these flaws in code review, in cloud security discussions and in interviews. It assumes the earlier sections: HTTP and cookies (from the application-layer section), TLS and hashing (from cryptography), and sessions, tokens and the difference between authentication and authorisation (from the identity section). It does not assume you have ever attacked anything.

**What you will be able to do afterwards**

- Name the categories of the OWASP Top 10 (2021 and the 2025 edition) and the OWASP API Security Top 10 (2023), and explain how the lists changed and why.
- Explain SQL injection, command injection, cross-site scripting (XSS), cross-site request forgery (CSRF), server-side request forgery (SSRF), path traversal and unsafe file upload, and show the one-line root cause and the right fix for each.
- Find broken access control (IDOR, missing function-level checks, mass assignment) by reasoning and by simple tests, and write the authorisation test that keeps it fixed.
- Configure security headers, CORS and cookies so that each does what you think it does, and avoid the common misconfigurations.
- Explain why deserialising untrusted data and parsing untrusted XML are dangerous, and what the safe defaults are in Python and Java.
- Describe the software supply chain (dependencies, SBOMs, pinning, provenance) and put secrets scanning, SAST, dependency scanning and DAST into a CI/CD pipeline.
- Set up an isolated practice lab with intentionally vulnerable applications, and use an intercepting proxy or `curl` to replay and modify requests.

**The big picture.** Almost every web vulnerability is the same mistake in a different place: **data crossing a trust boundary is treated as something more powerful than data**. In injection, attacker text becomes part of a query or a command. In XSS it becomes part of a page. In CSRF the browser's habit of attaching cookies lets another site speak with the user's authority. In SSRF the server's network position is borrowed. In broken access control the server forgets to ask *whose* data this is. The defences follow the same pattern: keep data and code in separate channels (parameters, encoding), check authority on the server for every request (ownership, role, allowed fields), and reduce what a mistake can reach (least privilege, network isolation, headers, patched and pinned dependencies). Learn the pattern and the list of names becomes easy to remember.

**A note on safety and how the demos work.** Every attack demonstration in this section runs against a tiny, deliberately flawed program that I wrote for this guide, using only the Python standard library. Each one listens only on `127.0.0.1` (your own machine, unreachable from the network), shows the flaw, shows the fix, and is shut down when the script ends. The intentionally vulnerable applications (Juice Shop, DVWA, WebGoat) could not be downloaded where this guide was written, so their setup commands are shown as **not run**. Never send attack-style requests to a system you do not own or do not have written permission to test. The techniques here are for understanding, defending and practising on your own lab.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** Keep a scratch folder and a terminal open while you read. The toy programs are short enough to retype, and changing one line (removing a check, adding a header) and seeing the result teaches far more than reading about it.

## Injection and browser attacks

The first group covers the classic web flaws, where input that should have been plain data is interpreted as something else. Injection happens on the server, where text reaches a database, shell or other interpreter. XSS, CSRF and clickjacking happen in the browser, where the attacker borrows the victim's session or page. SSRF, path traversal and file upload flaws sit between the two: the server is tricked into reaching something it should not (another URL, a file outside the public folder, an executable uploaded as a picture).

The demos in this group share one pattern. Each toy app has a `/vuln/...` route and a `/safe/...` route doing the same job, so you can send the same request to both and compare the result.

[[fig:websec_flow]]

### How web attacks work and the OWASP Top 10

::: plain
Think of a large building with a reception desk. Most break-ins do not pick locks; they exploit a habit: the receptionist believes a confident person in a hi-vis jacket, a delivery driver is waved through, or a badge is checked at the front door but not on the fourth floor. The OWASP Top 10 is a public list, updated every few years, of the most common habits of this kind in web applications. It is not a complete list of everything that can go wrong, but it is the shared vocabulary every security team, auditor and interviewer uses.
:::

**What OWASP is and what the Top 10 is.** The Open Worldwide Application Security Project (OWASP) is a non-profit community that publishes free security material. Its best-known document, the **OWASP Top 10**, is an awareness list of the most critical web application risks, built from vulnerability data contributed by testing firms and from a community survey. It ranks **categories** of weakness (each groups many specific flaws, identified by CWE numbers, the Common Weakness Enumeration), not individual bugs. It is a starting point for training and code review, not a compliance checklist that proves you are safe.

**Which edition.** I checked the OWASP site when writing this. The current edition is **OWASP Top 10:2025**, and the previous one, **2021**, is still widely quoted in interviews, audits and tool reports. Learn both. The categories are:

| # | 2021 | 2025 |
|---|---|---|
| A01 | Broken Access Control | Broken Access Control |
| A02 | Cryptographic Failures | Security Misconfiguration |
| A03 | Injection | Software Supply Chain Failures |
| A04 | Insecure Design | Cryptographic Failures |
| A05 | Security Misconfiguration | Injection |
| A06 | Vulnerable and Outdated Components | Insecure Design |
| A07 | Identification and Authentication Failures | Authentication Failures |
| A08 | Software and Data Integrity Failures | Software or Data Integrity Failures |
| A09 | Security Logging and Monitoring Failures | Security Logging and Alerting Failures |
| A10 | Server-Side Request Forgery (SSRF) | Mishandling of Exceptional Conditions |

The moves worth remembering: broken access control stays at number one in both. Security misconfiguration climbs (cloud and container settings are a common cause). "Vulnerable and Outdated Components" widens into **Software Supply Chain Failures**, covering dependencies, build systems and distribution, not only old libraries. Injection drops from third to fifth but has not gone away. SSRF no longer has its own entry: the 2025 page for A01 lists it among the weaknesses folded into broken access control. A new category, **Mishandling of Exceptional Conditions**, covers what happens when code fails: errors that leak information, checks that are skipped when an exception is thrown, and systems that "fail open".

**The API list.** APIs have their own list, the **OWASP API Security Top 10 (2023)**: API1 Broken Object Level Authorization, API2 Broken Authentication, API3 Broken Object Property Level Authorization, API4 Unrestricted Resource Consumption, API5 Broken Function Level Authorization, API6 Unrestricted Access to Sensitive Business Flows, API7 Server Side Request Forgery, API8 Security Misconfiguration, API9 Improper Inventory Management and API10 Unsafe Consumption of APIs. The API topic later in this section explains them.

**How a web attack is built.** Most attacks follow the same four steps, and knowing them helps you defend:

1. **Find an input.** Anything the client controls: the URL path and query, form fields, headers (including `Cookie` and `Host`), JSON bodies, uploaded file names and contents, even the `Referer`.
2. **Find where it goes.** Into a SQL string? A shell command? An HTML page? A file path? An outgoing URL? A parser?
3. **Break out of the data role.** Add the character or structure that the receiving interpreter treats as syntax: a quote, a semicolon, a `<`, a `../`, a URL pointing inside your network.
4. **Use the extra power.** Read other rows, run a command, run script in another user's browser, reach an internal service, read a file.

Defence mirrors it: **validate** input you expect (length, type, allow-list) as a first filter; **keep data out of the code channel** (parameters, encoding, no shell); **check authority on the server**; and **limit the blast radius** (least privilege, network isolation, good logging).

**Where bugs come from.** Three root causes cover most of the list. First, *mixing code and data* (injection, XSS, deserialisation). Second, *trusting the client* (hidden fields, client-side checks, object ids in URLs, the `Origin` of a request). Third, *unsafe defaults and neglect* (debug mode left on, default passwords, old dependencies, open storage buckets).

> **Pitfall:** Do not treat the Top 10 as a checklist that ends at ten. A team that "fixes the Top 10" but never tests access control on its own APIs, or never patches dependencies, still has the exposures that cause most real incidents.

> **Tip:** When you review any endpoint, ask four questions in order: *Who is calling? Are they allowed to do this to this object? Where does each input go? What does the error look like?* Those four cover a large part of the list.

::: deeper
**Where the list comes from.** The 2021 and 2025 editions both combine measured data (the share of tested applications that had at least one instance of a weakness in each category) with a community survey, so that risks that are hard for scanners to find (such as insecure design) can still make the list. That is why the list reflects both "what tools find" and "what practitioners worry about", and why it changes slowly. Categories are mapped to CWE entries, and each category page lists its CWEs. If a tool report says "CWE-89", that is SQL injection, which you will find under the injection category.

**Vulnerability, weakness, exploit, CVE.** A **weakness** is a kind of flaw (CWE-89). A **vulnerability** is a specific flaw in a specific product. A **CVE** is an identifier for a publicly known vulnerability in a specific product (for example CVE-2021-44228, Log4Shell, covered later). A **CVSS** score estimates severity (0 to 10) from properties such as attack vector and impact; it does not measure how likely you are to be hit. The **EPSS** score estimates the probability of exploitation, and the **KEV** catalogue (CISA's list of known exploited vulnerabilities) tells you what is being used in the wild. Mature teams prioritise patching with all three, not CVSS alone.

**Application layers of defence.** Good teams do not depend on one control. An input check, a parameterised query, a least-privilege database account, a WAF (web application firewall) rule and an alert on the resulting error are five independent layers. The lab topics at the end of this section show how to add several of them.

> **Interview:** "What is the OWASP Top 10 and how would you use it?" It is a community-produced awareness list of the most critical web application security risks, ranked by data on how often they occur and how serious they are. I would use it as shared vocabulary and a training and code review guide: map our findings and tools to its categories, and check our design against each. I would not treat it as a full standard, because it is intentionally short and does not replace a threat model or the Application Security Verification Standard (ASVS), which is the detailed checklist.

> **Interview:** "Which risk is number one and why?" Broken access control, in both the 2021 and 2025 editions. Every application has many places where the server must decide whether *this user* may do *this action* on *this object*, and each place is a chance to forget. Scanners are poor at finding it because they do not know the business rules, so it survives in production.
:::

::: check
?? What is the common root cause behind SQL injection, command injection and XSS?
Attacker-controlled data is placed into a channel that an interpreter (database, shell or browser) reads as code or markup, so data becomes syntax. The fix is to keep the two apart with parameters, argument lists or output encoding.

?? Name three changes between the 2021 and 2025 OWASP Top 10.
Vulnerable and Outdated Components became Software Supply Chain Failures; Security Misconfiguration moved up to second; SSRF lost its own entry (folded into broken access control); and Mishandling of Exceptional Conditions is new. Broken access control stays first.

?? Why is the Top 10 not a compliance checklist?
It lists broad categories chosen for awareness, is deliberately short, and says nothing about your own business logic. The OWASP ASVS is the detailed verification standard, and a threat model finds the risks specific to your system.
:::

::: resources
- Docs: [OWASP Top 10:2025](https://owasp.org/Top10/2025/) · the current list, with a page for each category and its CWEs
- Docs: [OWASP Top 10:2021](https://owasp.org/Top10/2021/) · the previous edition, still quoted everywhere
- Docs: [OWASP API Security Top 10 (2023)](https://owasp.org/API-Security/editions/2023/en/0x11-t10/) · the API-specific list
- Docs: [OWASP Cheat Sheet Series](https://cheatsheetseries.owasp.org/) · short, practical fixes for each weakness
- Course: [PortSwigger Web Security Academy](https://portswigger.net/web-security) · free, structured lessons with hands-on labs
- Video: [OWASP Top 10 2025: your complete guide](https://www.youtube.com/watch?v=Jzr0Jdnq_EI) · Aikido Security walk-through of the new edition
- Video: [OWASP Top 10 Full Course for beginners](https://www.youtube.com/watch?v=k9o7AbjLDTs) · a longer course on every category
:::

### SQL injection and other injection attacks

::: plain
Imagine a restaurant order slip that the waiter reads aloud to the kitchen. If a customer writes "one soup, and also give me the till", and the waiter reads the whole line aloud as an instruction, the kitchen obeys. SQL injection is the same: the application builds a sentence for the database by gluing in the customer's text, and the database cannot tell where the application's instruction ends and the customer's words begin. The cure is to hand the customer's text over separately, clearly marked as "this is just a name".
:::

**What injection is.** **Injection** means attacker-supplied text is sent to an interpreter as part of a command. The interpreter may be a SQL database, a NoSQL query engine, an operating system shell, an LDAP server, a template engine or an XML parser. **SQL injection** (SQLi) is the best-known case, and for a data engineer the most relevant: you write SQL all day, so the danger of building it from strings is easy to see.

**The flaw, run for real.** The toy app below (Python `http.server` plus `sqlite3`, bound to `127.0.0.1`, stopped at the end) has a user table and two versions of each route. This is the vulnerable login code, which builds SQL with `%` string formatting:

```python
sql = "select name, role from users where name='%s' and password='%s'" % (q["u"][0], q["p"][0])
row = db.execute(sql).fetchone()
```

I ran the whole script (`d1_sqli.py`, in a scratch folder). A normal login and a wrong password behave as expected. Then the password `' or '1'='1` is sent for the user `admin`:

```text
== injected login (vulnerable)
HTTP 200
logged in as alice (user)
query was: select name, role from users where name='admin' and password='' or '1'='1'

== injected login (parameterised)
HTTP 200
denied
```

Read the query that reached the database: the quote in the password ended the string, and `or '1'='1'` made the `where` clause true for every row. The database returned the first row it found (alice, not even the admin): the attacker chose "anyone" and the database picked someone. In a real application, that means logging in as an arbitrary user. The same input sent to the parameterised route is just a very odd password, so the login is denied.

**Reading data out of other tables.** A search box that puts your text into a `like` clause can leak other tables with a `union`. The request `q=' union select name, password from users --` returned, from the vulnerable route:

```text
[["admin", "s3cret-admin"], ["alice", "alice-pw"], ["bob", "bob-pw"], ["notebook", 4.0], ["pen", 1.5]]
```

The two columns of the injected `select` lined up with the two columns of the product query, so user names and passwords appeared in the product list. The parameterised route returned `[]`, because it searched for products whose title contains that odd string. Badly broken input also produces errors; `q='` gave `SQL error: unrecognized token: "'"` with HTTP 500. **Error messages that show database text are themselves a leak**: they tell the attacker what database it is and how the query is built. Return a generic error to the user and log the detail on the server.

**The fix: parameterised queries.** A **parameterised query** (also called a prepared statement or bind variables) sends the SQL text with placeholders and the values separately. The database compiles the query first and only then fills in the values, so a value can never become syntax:

```python
row = db.execute("select name, role from users where name=? and password=?", (u, p)).fetchone()
rows = db.execute("select title, price from products where title like ?", ("%" + q + "%",)).fetchall()
```

Note where the `%` wildcards go: they are part of the *value*, not the SQL. The placeholder style differs by driver (`?` in sqlite3, `%s` in psycopg2, `:name` in SQLAlchemy `text()`, `@p` in BigQuery's client), but the idea is the same: never build the string yourself.

[[fig:websec_sqli]]

**What parameters cannot do.** Placeholders work for values, not for identifiers. You cannot bind a table name, a column name or `ORDER BY asc/desc`. When the user chooses a sort column, map the choice to a fixed set in code:

```python
SORTABLE = {"price": "price", "title": "title"}       # allow-list: user input picks a key, not SQL
col = SORTABLE.get(sort_param, "title")
db.execute(f"select title, price from products order by {col}")   # safe: col can only be one of our words
```

This matters in data work: dynamic table names in an ETL tool, a `WHERE` clause built from a dashboard filter, a BigQuery query made with Python f-strings. If any part of the text comes from a user, a file, or another system, treat it as untrusted.

**ORMs and stored procedures.** ORMs (SQLAlchemy, Hibernate, Django) use parameters by default, but every one has an escape hatch for raw SQL (`text()`, `nativeQuery`, `.raw()`), and string formatting inside the escape hatch is injectable again. Stored procedures are safe only if they do not build dynamic SQL from their arguments inside.

**Command injection.** The same flaw with a shell. I wrote a "ping a host" route that uses `subprocess.run("echo checking " + host, shell=True)` (using `echo` instead of `ping` so the demo does nothing harmful). Sending `host=example.com; echo INJECTED-SECOND-COMMAND` printed:

```text
checking example.com
INJECTED-SECOND-COMMAND
```

The `;` started a second command. The safe route does two things: it validates the host against a strict allow-list pattern (`[A-Za-z0-9.\-]{1,253}`, so the request got HTTP 400 `bad host`), and it passes an argument **list** without a shell (`subprocess.run(["echo", "checking", h])`), so no shell parses the text at all. The list form is the real defence; validation is the second layer.

**NoSQL injection.** NoSQL databases are not immune. If a Node.js service passes `req.body.password` straight into a MongoDB filter and the client sends JSON `{"$ne": null}` instead of a string, the filter becomes "password is not null", which matches everyone. I did not run a MongoDB demo here (no MongoDB is installed), so treat this as a concept. The defence is to check types (the value must be a string) before building the query, and to use the driver's typed query builders and schema validation.

> **Pitfall:** Escaping quotes by hand (`replace("'", "''")`) is not a fix. It breaks on character-set tricks, numeric contexts (no quotes involved), and the next developer who forgets. Use parameters.

> **Tip:** Give the application's database account only the privileges it needs (no `DROP`, no access to other schemas, read-only where possible). Injection is then a smaller incident. In BigQuery, give the service account `dataViewer` on one dataset rather than project-wide editor.

::: deeper
**Blind and second-order injection.** If the page shows no query output or error, attackers infer data from behaviour: true or false conditions that change the response (**boolean-based**), or the response time (**time-based**). **Second-order** injection stores the malicious text safely (for example in a profile name, using a parameterised insert) and a *different* query later reads it back and pastes it into SQL unsafely. The rule that covers both: every query, whatever the source of the text, including your own database, uses parameters.

**Why the first row came back.** In the login demo, the injected condition matched all rows and the database returned whichever it found first, which was `alice`. SQL has no order without `order by`. An attacker who wants the admin adds `and role='admin'` or `limit` clauses. The lesson: a successful injection lets the attacker reshape the query, not just bypass a condition.

**Stacked queries, file access and stored procedures.** Some drivers allow multiple statements in one call (`;`), which is why injection can sometimes modify data. Python's `sqlite3.execute` refuses more than one statement, but other drivers do not. Database features such as file read (`COPY ... FROM PROGRAM`, `xp_cmdshell`) make the impact worse; disable what you do not need and limit the account.

**Other interpreters.** LDAP filters, XPath, template engines (server-side template injection) and the `eval` family all have the same structure. Regular expressions built from user input can also be used for denial of service (ReDoS) when they backtrack badly; use fixed patterns and timeouts.

**Detection.** Web application firewalls (WAFs) match known payload patterns and are a useful extra layer, but are bypassable and are never a replacement for parameters. Good detection comes from the database and application logs: a burst of SQL syntax errors from one client, unusual `union` or `information_schema` text in requests, and slow queries. Static analysis (later topic) catches string-built queries: my tiny AST checker flagged `db.execute("..." % name)` on a sample file.

> **Interview:** "How do you prevent SQL injection?" Use parameterised queries or prepared statements everywhere, including in ORM raw-SQL escape hatches, so that values are never part of the SQL text. Allow-list anything that cannot be a parameter (table or column names, sort direction). Run the application with a least-privilege database account, hide detailed database errors from users, and add validation and a WAF as extra layers, not as the primary fix.

> **Interview:** "Why doesn't escaping quotes work?" Escaping depends on knowing every special character for the exact database and context, and one missed case (a numeric field with no quotes, a different encoding, a later change) reintroduces the flaw. Parameters remove the whole class because the value never reaches the SQL parser as text.
:::

::: check
?? A login query is built as `"... where name='" + name + "'"`. What input makes the `where` clause always true?
Any value that closes the quote and adds a true condition, for example `' or '1'='1`. The resulting text is valid SQL and matches every row. The fix is to use a placeholder (`where name = ?`) and pass the name as a parameter.

?? Can you fix an injectable `ORDER BY` clause with a placeholder?
No. Placeholders bind values, not identifiers or keywords. Map the user's choice to an allow-list of column names (and `asc` or `desc`) that live in your code, and put only those words into the SQL.

?? Why is `subprocess.run(["tool", arg])` safer than `subprocess.run("tool " + arg, shell=True)`?
The list form runs the program directly and passes `arg` as one argument, so no shell parses it and characters such as `;` or `&&` have no special meaning. With `shell=True` the shell reads the whole string and runs whatever commands it finds.
:::

::: resources
- Docs: [OWASP SQL Injection Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html) · the defences in order of strength
- Docs: [OWASP OS Command Injection Defense Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/OS_Command_Injection_Defense_Cheat_Sheet.html) · avoid the shell, validate, use argument lists
- Course: [PortSwigger: SQL injection](https://portswigger.net/web-security/sql-injection) · explanation and free labs
- Lab: [PortSwigger: NoSQL injection](https://portswigger.net/web-security/nosql-injection) · the MongoDB-style operator injection, with labs
- Docs: [Python sqlite3: placeholders](https://docs.python.org/3/library/sqlite3.html#sqlite3-placeholders) · how the standard library binds parameters
- Video: [What is SQL injection? (PortSwigger)](https://www.youtube.com/watch?v=wX6tszfgYp4) · a 10-minute introduction from the lab authors
- Video: [Running an SQL Injection Attack (Computerphile)](https://www.youtube.com/watch?v=ciNHn38EyRc) · a university-style walk-through on a practice target
- Article: [Hacksplaining: SQL injection](https://www.hacksplaining.com/lessons/sql-injection) · a short interactive lesson with code fixes
:::

### Cross-site scripting: stored, reflected and DOM-based

::: plain
Picture a public notice board where anyone may pin a card. If the caretaker reads every card aloud to visitors as though it were an official announcement, a prankster can pin a card saying "Everyone hand your wallet to me" and the caretaker will say it in the building's own voice. Cross-site scripting (XSS) is that prank on a website: the attacker's text is shown to other users as part of the page, so the browser runs it with the site's authority. The cure is for the caretaker to put every card in a labelled frame ("this is a visitor's note") so it is read, never obeyed.
:::

**What XSS is.** **Cross-site scripting** means attacker-controlled text ends up in a page as active content (script, an event handler, a `javascript:` link) and runs in the victim's browser **in the origin of the vulnerable site**. An **origin** is the combination of scheme, host and port (`https://shop.example:443`). Browsers apply the **same-origin policy**: a script from one origin may not read another origin's data. XSS defeats that, because the script now *is* from the victim site, so it can read the page, make authenticated requests, read non-`HttpOnly` cookies and local storage, and change what the user sees.

**The three kinds.**

| Kind | Where the bad text comes from | Where it runs |
|---|---|---|
| **Reflected** | The current request (a query parameter), echoed straight into the response | The victim who opens the crafted link |
| **Stored** (persistent) | Saved earlier (comment, profile, support ticket) and shown to others | Everyone who views the stored item, often staff |
| **DOM-based** | Browser-side JavaScript reads the URL or another source and writes it into the page | The victim; the server may never see the payload |

**Reflected and stored, run for real.** My toy app (`d2_xss.py`, `127.0.0.1` only) has a `/vuln/hello?name=...` page that puts `name` into HTML with string formatting, and a `/safe/hello` that uses `html.escape`. I used a harmless test string that does nothing except show that markup passes through: `<img src=x onerror=alert(document.domain)>`. I did not open these pages in a browser; I fetched the HTML and read it, which is enough to see the flaw.

```text
== reflected, vulnerable
<html><body><h1>Hello, <img src=x onerror=alert(document.domain)></h1></body></html>
== reflected, escaped
<html><body><h1>Hello, &lt;img src=x onerror=alert(document.domain)&gt;</h1></body></html>
CSP: default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'
```

In the first version the browser would parse an `img` element, fail to load `x`, and run the `onerror` code. In the second, `<` and `>` became `&lt;` and `&gt;`, so the browser shows the characters as text. The stored case is the same with a POST first: the comment `<img src=x onerror=alert(1)>` was saved, then the vulnerable `/vuln/comments` page returned `<ul><li><img src=x onerror=alert(1)></li></ul>` (active), while `/safe/comments` returned the escaped form (inert).

**The fix: encode output for its context.** The primary defence is **contextual output encoding**: when you insert data into HTML, convert the characters that matter in *that* context.

| Where the data goes | What to do |
|---|---|
| HTML body or quoted attribute | HTML-encode (`<` `>` `&` `"` `'`), always quote attributes |
| JavaScript data | Do not build script by string. Put data in JSON inside a `data-` attribute or a JSON script block and read it with `JSON.parse`, or use the framework's safe binding |
| URL (an `href`) | Validate the scheme (`https:` or `http:` only, never `javascript:`), then URL-encode parts |
| CSS | Avoid user data; if needed, allow-list values |

Modern frameworks (React, Angular, Vue, Jinja2 with autoescape on, Django templates) encode by default. XSS appears when you **turn that off**: `dangerouslySetInnerHTML`, `v-html`, `|safe`, `innerHTML`, `document.write`, `bypassSecurityTrustHtml`. Treat each one as a code review alarm. If you must allow user-supplied HTML (a rich-text editor), pass it through a maintained sanitiser such as DOMPurify (browser) or `nh3` or `bleach` (Python), with an allow-list of tags, never a hand-written regex.

**Defence in depth: Content Security Policy.** A **Content Security Policy** (CSP) is a response header that tells the browser which sources of script, images, frames and so on are allowed. If an injection slips through, CSP can stop the injected script from running. The toy `/safe/hello` sends:

```text
Content-Security-Policy: default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'
```

`script-src 'self'` means only script files from the same origin run, and **inline** script and inline event handlers (such as `onerror=...`) are blocked. `object-src 'none'` blocks plugins and `base-uri 'none'` stops an injected `base` tag from redirecting relative URLs. Real sites often need inline script, and then the recommended approach is a **strict CSP** with a random **nonce** (a fresh unpredictable value per response) on each allowed script: `script-src 'nonce-R4nd0m' 'strict-dynamic'; object-src 'none'; base-uri 'none'`. Only script tags carrying the matching nonce run. You can deploy safely by first sending the policy as `Content-Security-Policy-Report-Only`, which only reports violations to an endpoint you choose.

**Cookies and HttpOnly.** Mark session cookies `HttpOnly` so scripts cannot read them. This does not stop XSS (the script can still make requests as the user) but it prevents the simplest cookie theft.

> **Pitfall:** Encoding at input time ("clean everything before saving") is the wrong layer. The right encoding depends on where the data is *output*, and the same value may go to HTML, JSON, a CSV export and an email. Store raw data, encode on output.

> **Pitfall:** Filtering with a blocklist (`replace("<script>", "")`) fails at once: event handlers, different tags, odd casing and nested tricks all bypass it. Use encoding and a CSP instead.

> **Tip:** Search your codebase for the unsafe sinks by name: `innerHTML`, `outerHTML`, `document.write`, `v-html`, `dangerouslySetInnerHTML`, `|safe`, `mark_safe`. Every hit needs either encoding or a sanitiser.

::: deeper
**DOM-based XSS.** The flow is entirely in the browser: a **source** (such as `location.hash`, `location.search`, `document.referrer`, `postMessage`) reaches a **sink** (`innerHTML`, `eval`, `setTimeout(string)`, `document.write`, `element.src`). Because the payload can sit after the `#` in a URL, it is never sent to the server, so server-side filters and logs do not see it. Fix it at the sink: use `textContent` (text only) instead of `innerHTML`. The browser feature **Trusted Types** (enforced with the CSP directive `require-trusted-types-for 'script'`) makes the dangerous sinks refuse plain strings, so a developer must pass them through a reviewed policy function. It is supported in Chromium-based browsers; check current compatibility before you depend on it.

**Mutation XSS and parser differences.** A sanitiser parses HTML one way and the browser may re-parse the cleaned output differently, so certain nested constructs become active after sanitising ("mutation XSS"). The defence is to use a maintained library that tracks these bugs, keep it updated, and pair it with CSP.

**What XSS can do.** Read the page (including CSRF tokens), make any request the user can make, change the DOM to show a fake login form, log keystrokes, and pivot to an admin who views a stored comment. That last case is why stored XSS in a back-office screen is so serious. A session cookie marked `HttpOnly` stops direct cookie theft but nothing above.

**Detection.** CSP violation reports (`report-to` or `report-uri`) reveal injection attempts and also accidental breakage. Log unusual characters in parameters that should be plain text. Automated scanners (DAST, later) find reflected XSS well and stored XSS less well.

> **Interview:** "What is the difference between stored, reflected and DOM XSS?" Stored XSS is saved on the server and served to every viewer. Reflected XSS bounces from the request into the response, so the victim must open a crafted link. DOM-based XSS happens in client-side script that writes a source such as the URL into a sink such as `innerHTML`, so the server may never see the payload. The core fix is the same: encode for the output context, and add a CSP.

> **Interview:** "How does CSP help and what are its limits?" It restricts which scripts can run, so an injected inline script is blocked. It is a second line of defence: a weak policy (`unsafe-inline`, wildcard hosts, or an allowed host that serves user-controlled scripts) can be bypassed, and it does not fix the injection itself. I would use a nonce-based strict policy, start in report-only mode, and keep output encoding as the primary control.
:::

::: check
?? Why is HTML-encoding `<` and `>` on output better than removing `<script>` on input?
Encoding makes the characters harmless wherever they appear, and is done at the point where the output context is known. Removing strings is a blocklist that attackers bypass with other tags, event handlers and odd casing, and it also damages legitimate data.

?? What does `HttpOnly` on a cookie protect against, and what does it not?
It stops JavaScript from reading the cookie, so a simple script cannot steal the session id. It does not stop XSS itself: the injected script can still make requests with the cookie attached.

?? Where does DOM-based XSS differ from reflected XSS in how you find and fix it?
The payload may never reach the server, so you look in client-side code for a source (URL, postMessage) flowing into a sink (`innerHTML`, `eval`). You fix it in that code, for example by using `textContent`, not by filtering on the server.
:::

::: resources
- Docs: [OWASP XSS Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html) · the encoding rules for each output context
- Docs: [OWASP Content Security Policy Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Content_Security_Policy_Cheat_Sheet.html) · nonces, strict policies and report-only mode
- Docs: [MDN: Content Security Policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CSP) · every directive explained
- Course: [PortSwigger: Cross-site scripting](https://portswigger.net/web-security/cross-site-scripting) · reflected, stored and DOM labs
- Article: [web.dev: Mitigate XSS with a strict CSP](https://web.dev/articles/strict-csp) · Google's step-by-step nonce approach
- Video: [Cross-Site Scripting (XSS) Explained (PwnFunction)](https://www.youtube.com/watch?v=EoaDgUgS6QA) · clear animated explanation of all three kinds
- Video: [XSS and CSP explained (Hussein Nasser)](https://www.youtube.com/watch?v=pD6C1-zSxIM) · XSS prevention with a Content Security Policy
:::

### Cross-site request forgery, SameSite cookies and clickjacking

::: plain
Your bank lets you in with a stamped hand, so you do not show ID at every counter. A stranger cannot stamp your hand, but they can walk you past the counter while you are distracted and have you hand over a slip: the clerk sees the stamp and processes it. Cross-site request forgery (CSRF) is this trick: another website makes your browser send a request to a site where you are logged in, and the browser attaches your login cookie automatically. Clickjacking is a related trick where the real site is hidden in a transparent frame under a decoy button.
:::

**How CSRF works.** Browsers attach a site's cookies to **every** request sent to that site, even when the request was triggered by a different page (an image tag, an auto-submitting form, a script). If the server decides "this is Alice" from the cookie alone, a page on `evil.example` can make Alice's browser send `POST /transfer` to the bank with Alice's cookie. The attacker cannot read the response (the same-origin policy blocks that) but does not need to: the **side effect** (money moved, email changed, password reset) is the prize. CSRF needs three conditions: a state-changing action, authentication by something the browser adds automatically (cookies, HTTP basic auth, client certificates), and request parameters the attacker can predict.

[[fig:websec_csrf]]

**Run for real.** `d3_csrf.py` (`127.0.0.1` only) holds one account with a balance of 100 and a session cookie. A browser would attach the cookie by itself; `curl` and my test client do not, so I send the same `Cookie` header explicitly, which is exactly what the browser does on the victim's behalf. I could not run a real cross-site page in a browser here, so this shows what the server sees.

```text
Set-Cookie: sid=sess-alice-1; HttpOnly; Secure; SameSite=Lax; Path=/
GET transfer with cookie (an <img> tag on any site would do this): balance 90
POST, no token, vulnerable: balance 80
POST, no token, protected: (403, 'bad csrf token')
POST, wrong Origin + no token: (403, 'bad origin')
POST with token from own form: (200, 'balance 70')
final balance: 70
```

Three lessons are visible. First, a state change on `GET` is the worst case: an `<img src="...">` is enough to trigger it, which is why `GET` must be safe (read-only). Second, the vulnerable `POST` route accepted a request with nothing but the cookie. Third, the protected route refused a request with no token, refused one with a foreign `Origin`, and accepted the one sent with the token read from its own form.

**The defences, in the order to apply them.**

1. **`SameSite` cookies.** The `SameSite` attribute tells the browser when to send the cookie on cross-site requests. `Strict`: never cross-site (even when clicking a link to your site from an email, the first page load arrives without the cookie). `Lax`: sent on top-level navigations with safe methods (clicking a link) but not on cross-site `POST`s, images or frames. `None`: always sent, and requires the `Secure` attribute. Chrome and Edge treat a cookie with no `SameSite` attribute as `Lax`, but you should not depend on that default: set it explicitly. **"Site" means the registrable domain** (for example `example.com`), not the origin, so `a.example.com` and `b.example.com` are the same site: a weak subdomain is a risk.
2. **Anti-CSRF tokens.** The server puts an unpredictable token in each form (or page) and requires it back with the request; it is tied to the session and compared in constant time. The attacker cannot read the token because the same-origin policy hides the victim's pages from other sites. Frameworks do this for you (Django `{% csrf_token %}`, Spring Security, Rails); turn it on and do not exempt routes casually. For APIs that use a bearer token in an `Authorization` header, the browser does not add it automatically, so classic CSRF does not apply, but then XSS becomes the bigger risk for where you store the token.
3. **Check `Origin` (and `Sec-Fetch-Site`).** Browsers send an `Origin` header on cross-origin requests and on `POST`. Reject state-changing requests whose `Origin` is not yours (the toy did: `bad origin`). Modern browsers also send `Sec-Fetch-Site` (`same-origin`, `same-site`, `cross-site`, `none`), which is a reliable, unforgeable-by-script signal that is cheap to check.
4. **Re-authentication for dangerous actions.** Ask for the password or a second factor before changing an email, password or payout account. It also protects against stolen sessions.

**Clickjacking.** The attacker's page loads your site in a transparent `iframe` and positions it so the victim's click lands on your "Delete account" button while they think they are clicking something harmless. The defence is to forbid framing by other sites: the modern header is the CSP directive `frame-ancestors`, with `X-Frame-Options` as the older equivalent. The toy `/framed` page returned:

```text
framing headers: frame-ancestors 'none' | DENY
```

`frame-ancestors 'none'` (or `'self'` if you frame your own pages) makes the browser refuse to display the page inside another site's frame. Combined with `SameSite` cookies (which also stop the cookie travelling in a cross-site frame in many cases), this closes the attack.

> **Pitfall:** Protecting only the forms you remember. CSRF protection should be the default for every state-changing route, with explicit, reviewed exceptions, not the other way round.

> **Pitfall:** Using `GET` for actions such as `/delete?id=5` or `/logout`. Prefetching, link previews and image tags then trigger them.

> **Tip:** Set `HttpOnly; Secure; SameSite=Lax` on session cookies as a baseline, and add the `__Host-` prefix to the cookie name (for example `__Host-sid`) where you can: the browser then only accepts it if it is `Secure`, has `Path=/` and has no `Domain` attribute, which stops other subdomains from overwriting it.

::: deeper
**Token patterns.** A **synchroniser token** is stored server-side with the session and compared on each request. The **double-submit cookie** pattern sends the same random value in a cookie and in a request parameter or header and checks they match: it needs no server state but is weaker unless the value is signed or bound to the session, because a related subdomain could set the cookie. Single-page apps often send the token in a custom header (such as `X-CSRF-Token`): cross-site pages cannot add custom headers without a CORS preflight, which your server refuses, so the header itself is a defence.

**`SameSite` details and gaps.** `Lax` still sends the cookie on a cross-site top-level `GET` navigation, so `GET` must be side-effect free. Chrome had a temporary "Lax+POST" allowance for cookies without an explicit `SameSite` that were less than two minutes old; an explicit `Lax` does not get it. `SameSite` does not protect against attacks from a sibling subdomain (same site) or from XSS on your own site. It also does not apply to requests where the attacker's code runs in *your* origin. So it is a strong layer, not a complete one.

**Login CSRF and logout CSRF.** An attacker can also make the victim log in as the *attacker* (so later activity lands in the attacker's account) by forging the login request. The same token rules apply to the login form.

**WebSockets.** The browser sends cookies on the WebSocket handshake to your server, and the same-origin policy does not block the connection. Check the `Origin` header in the handshake (cross-site WebSocket hijacking is the CSRF of WebSockets).

> **Interview:** "How does CSRF work and how do you stop it?" A malicious page makes the victim's browser send a state-changing request to a site where they are logged in; the browser attaches the session cookie automatically, so the server thinks it is the user. I stop it with `SameSite=Lax` or `Strict` cookies, an unpredictable per-session anti-CSRF token on every state-changing request, a check of the `Origin` or `Sec-Fetch-Site` header, and by never changing state on `GET`.

> **Interview:** "Does a JSON API with a bearer token in the `Authorization` header need CSRF protection?" Classic CSRF does not apply, because the browser does not add that header by itself and a cross-site page cannot set it without passing a CORS preflight. If the same API also accepts a session cookie, or if the token is in a cookie, it does. The bigger concern then is where the token is stored and XSS.
:::

::: check
?? Why can an attacker forge a request but not read the response?
The browser sends the victim's cookie with the forged request, so the side effect happens. The same-origin policy stops the attacker's page from reading responses from another origin, which is also why the attacker cannot read the anti-CSRF token.

?? What is the difference between `SameSite=Strict` and `SameSite=Lax`?
`Strict` never sends the cookie on any cross-site request, including a click on a link from another site. `Lax` sends it on top-level navigations that use safe methods (like a link click) but not on cross-site `POST`s, images or frames.

?? Which header replaces `X-Frame-Options` for preventing clickjacking?
The CSP directive `frame-ancestors`, for example `frame-ancestors 'none'` or `'self'`. `X-Frame-Options: DENY` or `SAMEORIGIN` is the older equivalent and is often sent as well.
:::

::: resources
- Docs: [OWASP CSRF Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html) · tokens, SameSite, Origin checks
- Docs: [OWASP Clickjacking Defense Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Clickjacking_Defense_Cheat_Sheet.html) · frame-ancestors and X-Frame-Options
- Article: [web.dev: Understanding "same-site" and "same-origin"](https://web.dev/articles/same-site-same-origin) · the definitions that SameSite depends on
- Docs: [MDN: Set-Cookie header](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie) · SameSite, Secure, HttpOnly and the cookie prefixes
- Course: [PortSwigger: CSRF](https://portswigger.net/web-security/csrf) · explanation, SameSite bypass cases and labs
- Spec: [RFC 6265: HTTP State Management (cookies)](https://www.rfc-editor.org/rfc/rfc6265) · the cookie specification
- Video: [Cross-Site Request Forgery (CSRF) Explained (PwnFunction)](https://www.youtube.com/watch?v=eWEgUcHPle0) · animated walk-through with defences
- Video: [Clickjacking: hacking web application UIs (The Cyber Mentors)](https://www.youtube.com/watch?v=MYSiVEa29m0) · how framing tricks work and how the headers stop them
:::

### Server-side request forgery, path traversal and file upload flaws

::: plain
A hotel concierge will post a letter or fetch a parcel for any guest. Server-side request forgery (SSRF) is a guest who asks the concierge to "fetch whatever is in the manager's private office", and the concierge, who is allowed in, does it. Path traversal is asking the archive clerk for "the file called `../../safe`" and being handed a file from a locked room. An unsafe upload is a guest leaving a parcel at the desk that is really a tool the hotel then installs. In each case the server's own power is used on behalf of someone who should not have it.
:::

**Server-side request forgery.** Many features make the server fetch a URL that a user supplies: link previews, webhooks, "import from URL", image proxies, PDF renderers, data connectors. **SSRF** is abuse of that feature to make the server send requests to places the attacker cannot reach directly: services on `localhost`, other machines in the private network, admin consoles, and above all **cloud metadata services**.

**Why cloud metadata makes SSRF serious.** Cloud virtual machines can ask a special link-local address (`169.254.169.254` on AWS, Azure and Google Cloud) for information about themselves, including short-lived credentials for the role attached to the machine. That address is only reachable from the machine itself, so a public attacker cannot call it, but a vulnerable application running on the machine can be *told* to call it and return the result. The 2019 Capital One breach is the best-known public example of this pattern (an SSRF against a metadata service); see the cloud provider documentation for how each provider responds. AWS added **IMDSv2**, which needs a session token obtained with a `PUT` request and a custom header, so a simple "fetch this URL" flaw (which usually only does `GET` and cannot set headers) no longer works. Google's metadata server requires the header `Metadata-Flavor: Google`. Configure instances for IMDSv2-only, and give each role the smallest permissions, so a stolen credential is worth little.

**Run for real, against a fake.** `d4_ssrf.py` (`127.0.0.1` only) starts a fake "internal service" on a second local port that returns made-up credentials (`AKIA-FAKE-NOT-REAL`), and a `/vuln/fetch?url=...` route that fetches whatever URL it is given:

```text
== SSRF, vulnerable
200 {"fake_access_key":"AKIA-FAKE-NOT-REAL","note":"internal only"}
```

The attacker never talked to the internal service; the web app did it for them. The fix is a validator that runs **before** the request. The toy's `safe_url` function allows only `http` and `https`, resolves the host name to IP addresses, and refuses any address that is not globally routable (`ipaddress.ip_address(...).is_global`). I tested it against a list of inputs:

```text
   http://127.0.0.1:PORT/latest/creds -> refused: blocked address 127.0.0.1
   http://localhost/ -> refused: blocked address ::1
   http://169.254.169.254/latest/meta-data/ -> refused: blocked address 169.254.169.254
   http://10.1.2.3/ -> refused: blocked address 10.1.2.3
   http://2130706433/ -> refused: blocked address 127.0.0.1
   file:///etc/passwd -> refused: scheme not allowed
   http://[::1]/ -> refused: blocked address ::1
   http://example.com/ -> would fetch
```

Notice `http://2130706433/`: that is `127.0.0.1` written as one decimal number. Checking the **resolved address** rather than pattern-matching the text catches these disguises (decimal, octal, IPv6, and host names that point to private addresses). The tool did only a DNS lookup for `example.com` and never connected to any address other than my own local ones (I did not request `169.254.169.254`; the validator rejected it before any connection).

**A complete SSRF defence** has several layers:

- Prefer an **allow-list of destinations** (the few hosts the feature really needs) over a block-list.
- Validate scheme, port, and the resolved IP as above; **connect to the IP you validated** and do not resolve again (otherwise DNS rebinding can change the answer between check and use).
- **Do not follow redirects** blindly (each hop must pass the same check), and do not return raw response bodies or detailed errors to the user.
- Put the fetching component in a network segment with **no route** to internal services, use egress filtering, and enforce IMDSv2 and least-privilege roles.

**Path traversal.** If you build a file path by joining a folder with a user-supplied name, `../` sequences climb out of the folder. In the toy, the vulnerable `/vuln/file?name=../secret.txt` returned the contents of a file outside the public directory (`200 not for the public`). The fix resolves the final absolute path and checks that it is still inside the allowed folder:

```python
target = (PUB / name).resolve()                  # follows .. and symlinks
if not target.is_relative_to(PUB.resolve()):     # Python 3.9+
    return 403
```

The safe route returned `403 outside the public folder` for both `../secret.txt` and the absolute path `/etc/hosts`. Better still, avoid user-supplied paths: store files under generated ids and look the id up in a database.

**File upload flaws.** Uploads are risky for several reasons: the file **name** may contain path tricks; the **type** can be lied about (the `Content-Type` header and the extension are chosen by the client); the **content** may be an executable script that the web server will run if it is stored under a web-served folder, or an HTML or SVG file that runs script in your origin when opened (stored XSS); and the **size** may exhaust disk or memory. The toy's name handling demonstrates the core idea, which is to **never use the client's file name for storage**:

```text
   photo.png -> <random32>.png
   ../../app/run.py -> extension not allowed: '.py'
   shell.php -> extension not allowed: '.php'
   report.pdf.exe -> extension not allowed: '.exe'
```

(`<random32>` stands for a random 32-character hex name that I replaced so the output is stable.) An allow-list of extensions, a random stored name, and a size limit are the minimum.

> **Pitfall:** A block-list of "dangerous" extensions always misses one (`.phtml`, `.jsp`, `.aspx`, double extensions). Allow only the few types you need.

> **Tip:** Serve uploads from a **different origin** (a separate domain or a storage bucket) with `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`, and never from a folder where scripts execute. Then even a malicious file cannot run in your application's origin.

::: deeper
**SSRF flavours.** *Basic* SSRF returns the response to the attacker. *Blind* SSRF returns nothing, but the attacker learns from timing or from out-of-band callbacks whether a request was made, and can still hit internal endpoints that change state. *Second-order* SSRF stores a URL that a background job fetches later. Other components fetch URLs too: HTML-to-PDF renderers, image processors (SVG with external references), XML parsers (XXE, a later topic), and webhooks you deliver to customers. Each needs the same controls.

**URL parsing differences.** The validator and the HTTP client must agree about what a URL means. Mixed parsers have historically disagreed about tricks such as `http://allowed.example@internal/`, backslashes, and unusual ports. The safest pattern is to parse once, validate the parsed parts, then pass those parts (not the original text) to the client.

**DNS rebinding and time of check.** A host name can resolve to a public address during validation and to a private one a moment later (very short TTL). Resolving once and connecting to that address, or using an HTTP client that supports pinned resolution, closes the gap.

**Path traversal extras.** Attackers encode the dots and slashes (`%2e%2e%2f`, double encoding) and use backslashes on Windows. Decode first, then resolve, then compare. Also watch symlinks and archive extraction: a ZIP with entries named `../../x` writes outside the target (commonly called "zip slip"); check every entry's resolved path before writing. Data engineers unpack archives all the time, so this one matters.

**Upload scanning.** Antivirus scanning, image re-encoding (decode and re-save an image to strip embedded content), and content sniffing with a library are useful extra layers, and stored files should be served with the type *you* decided, not what the client claimed.

> **Interview:** "What is SSRF and why is it dangerous in the cloud?" It is making a server send requests on an attacker's behalf, so the attacker can reach things only the server can reach. In the cloud the prize is the instance metadata service, which hands out the machine role's temporary credentials; a single SSRF can then become access to storage or databases. I would defend with an allow-list of destinations, IP validation after resolution, no redirect following, network egress controls, IMDSv2 only, and least-privilege roles.

> **Interview:** "How do you stop path traversal?" Avoid using user input in paths at all (use ids). Otherwise resolve the final canonical path and check that it lies inside the intended directory, reject absolute paths, and run the process with file permissions that would block access outside it anyway.
:::

::: check
?? Why is checking that a URL string does not contain `127.0.0.1` not a valid SSRF defence?
The same address can be written as `localhost`, `2130706433`, `[::1]`, `0x7f.1` or a host name that resolves to a private address, and DNS can change between check and use. Validate the resolved IP address, and connect to that address.

?? A file upload endpoint saves the file under the name the client gave. Name two things that can go wrong.
A name like `../../app/config.py` can overwrite or create files outside the upload folder (path traversal), and a name such as `shell.php` in a folder where scripts run can be executed. Also the client can overwrite other users' files with the same name.

?? Why does IMDSv2 reduce the impact of many SSRF bugs?
It requires a session token fetched with a `PUT` request and sent back in a custom header, which a simple "fetch this URL with GET" flaw cannot do, so the credentials are no longer returned.
:::

::: resources
- Docs: [OWASP SSRF Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html) · application and network layer defences
- Docs: [OWASP File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html) · extension, content, storage and size rules
- Docs: [AWS: configure the instance metadata service](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/configuring-instance-metadata-service.html) · IMDSv2 and how to require it
- Docs: [Google Cloud: about the metadata server](https://cloud.google.com/compute/docs/metadata/overview) · what it returns and the required header
- Course: [PortSwigger: SSRF](https://portswigger.net/web-security/ssrf) · explanation and labs on a practice platform
- Course: [PortSwigger: file path traversal](https://portswigger.net/web-security/file-path-traversal) · encodings and defences
- Course: [PortSwigger: file upload vulnerabilities](https://portswigger.net/web-security/file-upload) · how validation is bypassed and how to do it right
- Video: [What is directory traversal? (PortSwigger)](https://www.youtube.com/watch?v=NQwUDLMOrHo) · short explanation
- Video: [What is SSRF? Server-Side Request Forgery explained (Aikido Security)](https://www.youtube.com/watch?v=-KSOFjNOOMw) · walk-through of an SSRF scenario
:::

## Logic, APIs and the build process

The second group moves from single bugs to design and process. Broken access control and insecure design are about the rules of your application; API security applies them to the interfaces data engineers build and consume most; headers and CORS configure the browser's behaviour; parser flaws and the supply chain are about things you import and feed your own code; and the secure development lifecycle is how you find all of this before an attacker does.

Again the demos are toy programs on `127.0.0.1`. The pattern is a `v1` route with the flaw and a `v2` route with the fix, so the same test can be run against both.

[[fig:websec_pipeline]]

### Broken access control, IDOR and insecure design

::: plain
A hotel gives each guest a key card. The card opens your room, and the corridor doors and the lift, but not other rooms. Broken access control is a hotel whose locks check only that a card is a real hotel card: any card opens any room, because nobody checked whose room it is. Insecure design is worse in a way: the hotel's whole process (say, a "forgot my key" desk that gives a new key to anyone who names a room number) is wrong even if every lock works as built.
:::

**Authentication is not authorisation.** Authentication proves who you are; **authorisation** decides what you may do. Broken access control (OWASP A01 in both 2021 and 2025) means the server authenticates the user but fails to check, on every request, that this user may perform this action on this object. The common forms:

- **IDOR** (Insecure Direct Object Reference), now often called **BOLA** (Broken Object Level Authorization) in API work: the URL or body contains an id (`/orders/2`) and the server returns that object without checking it belongs to the caller.
- **Missing function-level checks** (**BFLA**): a normal user can call an admin endpoint (`/admin/users/delete`) because the menu hides the button but the route is unprotected.
- **Privilege escalation through parameters**: `role=admin` in a request body or cookie that the server trusts.
- **Forced browsing**: pages that exist but are "not linked" (`/backup.zip`, `/internal/report`).
- **Path-based and method-based gaps**: a rule protects `GET /users/5` but not `PUT /users/5`, or `/API/users` in a different case.

**Run for real.** `d5_acl.py` (`127.0.0.1` only) has two users, alice and bob, each with tokens, and two orders. The `v1` route returns any order by id; `v2` checks the owner. Alice (token `tok-alice`) asks for bob's order 2:

```text
alice reads her order 1 (v1)                   200 {"id": 1, "owner": "alice", "item": "pen"}
alice reads bob's order 2 (v1, IDOR)           200 {"id": 2, "owner": "bob", "item": "laptop"}
alice reads bob's order 2 (v2, owner check)    404 {"error":"not found"}
alice reads missing order 99 (v2)              404 {"error":"not found"}
no token (v2)                                  401 {"error":"no token"}
```

Alice changed one number and read bob's data: that is the whole attack, and it needs no tools beyond a browser address bar. The fix is in the data access, not in a hidden id: the handler must check `order.owner == current_user` (or the user's role or tenant allows it). Note the `v2` answers: a request for someone else's order and a request for a non-existent order both return the **same** `404`. That stops the route being used to discover which ids exist. Using random ids (UUIDs) instead of counters makes guessing harder, but it is only *obscurity*: the ownership check is still the control.

**Make the check hard to forget.** A check copied into each handler will be missed one day. Put authorisation in one place: a query helper that always filters by the owner (`select ... where id = ? and owner_id = ?`), a middleware or decorator, a framework policy layer (Spring Security method security, Django permissions, Casbin, OPA), or **row-level security** in the database (PostgreSQL row-level security; BigQuery row-level access policies). **Deny by default**: new routes require an explicit rule.

**Test it.** Authorisation bugs are invisible to scanners because they do not know who should see what, so write the test. The toy includes one:

```python
def test_cannot_read_other_users_order(ver):
    return req(base + "/%s/orders/2" % ver, headers=ALICE)[0] in (403, 404)
# test v1 passes? False | test v2 passes? True
```

A proper suite creates two users (and two tenants if the app is multi-tenant), has user A create data, and asserts user B receives `403` or `404` for every read, update and delete route. Generate the list of routes from the framework so new ones are tested automatically.

**Insecure design.** OWASP A04 (2021) and A06 (2025) is a category for flaws that no amount of careful coding can fix because the design is wrong: a password reset that asks for three guessable questions; a coupon endpoint without a limit per user; a checkout where the client sends the price; a workflow that lets you skip the payment step by calling the final URL directly; an app that lets unlimited free-trial sign-ups. The fix is upstream: **threat modelling** during design (ask "what could go wrong?" for each data flow and trust boundary; the secfund section showed STRIDE), written **abuse cases** next to user stories ("as an attacker I reuse a coupon 1,000 times"), secure design patterns, and limits on business flows (rate limits, quotas, step ordering enforced on the server).

> **Pitfall:** Hiding a button or menu item is not access control. The server must refuse the request even if someone types the URL or replays the request with a tool.

> **Pitfall:** Trusting values the client sends about itself: `userId` in a JSON body, `isAdmin` in a cookie, a price in a hidden field. Derive identity and privileges from the server-side session or verified token.

> **Tip:** Make `401` (not authenticated) and `403` (authenticated but not allowed) distinct, but consider returning `404` for objects the user should not even know exist, as `v2` does.

::: deeper
**Horizontal vs vertical.** *Horizontal* escalation reaches another user's data at the same level (alice reads bob's order). *Vertical* escalation reaches higher privilege (user performs an admin action). Both occur in the same codebase, and tests should cover both.

**Multi-tenant systems.** In software-as-a-service, the tenant id must be part of **every** query and ideally enforced below the application (row-level security, separate schemas or projects). A missing tenant filter on one report query leaks one customer's data to another and is a reportable incident.

**JWT and token claims.** If authorisation depends on claims in a JSON Web Token (role, tenant), the server must verify the signature, expiry and audience, and must never accept an unsigned token (`alg: none`) or let the client pick the algorithm. The identity section covered the mechanics; here the point is that checks must use the *verified* claims.

**Caching and access control.** A shared cache keyed only on the URL can serve one user's private response to another. Mark personalised responses `Cache-Control: private` or `no-store`, and include the identity (or avoid caching) in cache keys.

**Logging.** Log authorisation failures with user, route and object id. A user who triggers twenty `403`s in a minute while walking ids is an enumeration attempt, and an alert on that pattern is cheap.

> **Interview:** "What is IDOR and how do you prevent it?" The app exposes an object reference (an id in a URL or body) and returns or changes the object without checking the caller's right to it, so changing the id reaches someone else's data. I prevent it by enforcing ownership or role checks on the server for every object access, centralised in one layer (query filters, policies, row-level security), denying by default, and adding automated tests with two users. Random ids help but are not the control.

> **Interview:** "Why do scanners miss broken access control?" A scanner sends requests and looks for technical patterns such as error messages or reflected payloads. It does not know that user A should not see user B's order, because that rule exists only in the business logic. Finding it takes a two-account test, code review, or a manual tester.
:::

::: check
?? A user changes `/invoices/101` to `/invoices/102` and sees someone else's invoice. What is the flaw and the fix?
It is an IDOR (broken object-level authorisation): the server checks that the user is logged in but not that the invoice is theirs. The fix is to check ownership (or tenant and role) on every access, preferably in a central query helper or policy layer, and to add a two-user test.

?? Why return the same `404` for "not yours" and "does not exist"?
Different answers (`403` versus `404`) let an attacker discover which ids exist. Identical responses reveal nothing.

?? Give an example of insecure design that is not a coding bug.
A checkout that takes the price from the browser, a password-reset flow based on easily found answers, or a coupon with no per-user limit. Correct code implements the wrong rule, so the fix is a design change found by threat modelling and abuse cases.
:::

::: resources
- Docs: [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) · deny by default, enforce on every request, test
- Docs: [OWASP Insecure Direct Object Reference Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Insecure_Direct_Object_Reference_Prevention_Cheat_Sheet.html) · patterns and fixes
- Course: [PortSwigger: Access control vulnerabilities and privilege escalation](https://portswigger.net/web-security/access-control) · vertical, horizontal, IDOR, with labs
- Docs: [PostgreSQL: row security policies](https://www.postgresql.org/docs/current/ddl-rowsecurity.html) · enforce the owner filter inside the database
- Article: [OWASP Top 10:2025 A01 Broken Access Control](https://owasp.org/Top10/2025/A01_2025-Broken_Access_Control/) · the category page with example attack scenarios
- Video: [Testing for IDORs using Burp Suite (PortSwigger)](https://www.youtube.com/watch?v=7U8pfuqpuBQ) · how testers find them
- Video: [Insecure direct object references, lab walk-through (Rana Khalil)](https://www.youtube.com/watch?v=EaMWR5Cmjkg) · a short worked example on a practice lab
:::

### API security: authentication, rate limits, mass assignment and the OWASP API Top 10

::: plain
An API is a service counter with no shop window: there are no pictures or buttons to guide people, only a list of things you can ask for. A good counter clerk checks who you are, checks you are allowed this particular request, refuses a queue of a thousand requests a second from one person, and only changes the fields the form says you may change. API security is making sure every counter rule is enforced by the clerk, not left to the customer's good manners.
:::

**Why APIs need their own list.** Modern applications are mostly APIs (REST, GraphQL, gRPC) behind web and mobile front ends, and data platforms expose them too (a Spark job server, a Kafka REST proxy, a BI tool's API). APIs expose object ids and properties directly, often have many more endpoints than anyone documented, and are called by scripts, so rate and ownership problems are easier to exploit. The **OWASP API Security Top 10 (2023)**, whose list I checked on the OWASP site, is:

| ID | Name | One-line meaning |
|---|---|---|
| API1 | Broken Object Level Authorization | Ids in requests without an ownership check (IDOR) |
| API2 | Broken Authentication | Weak login, token handling or key management |
| API3 | Broken Object Property Level Authorization | Reading or writing properties the caller should not (mass assignment, excess data exposure) |
| API4 | Unrestricted Resource Consumption | No limits on rate, size, cost |
| API5 | Broken Function Level Authorization | Normal users calling admin functions |
| API6 | Unrestricted Access to Sensitive Business Flows | Automating signup, ticket buying or coupon flows |
| API7 | Server Side Request Forgery | Fetching attacker-given URLs |
| API8 | Security Misconfiguration | Defaults, verbose errors, open CORS, missing headers |
| API9 | Improper Inventory Management | Forgotten old versions and debug endpoints |
| API10 | Unsafe Consumption of APIs | Trusting third-party API data without validation |

**Mass assignment (API3).** Frameworks can bind a JSON body straight onto an object. If the user object has an `role` field and the handler copies every field the client sends, a normal user can send `{"email": "x", "role": "admin"}` and promote themselves. In the toy, the `v1` route does exactly that:

```text
PATCH email+role (v1, mass assignment)         200 {"name": "alice", "role": "admin", "email": "new@example.test"}
PATCH email+role (v2, allow-list)              200 {"name": "alice", "role": "user", "email": "new@example.test"}
```

The fix is an **allow-list of writable fields** (`v2` accepts only `email`), or a separate input model (a DTO or schema: Pydantic model, Marshmallow schema, Jackson `@JsonIgnoreProperties`) that simply does not contain `role`. The mirror problem, **excessive data exposure**, is returning the whole database row (password hash, internal notes) and relying on the front end to hide fields. Return explicit response models too.

**Rate limits and resource consumption (API4).** Without limits, an attacker can guess passwords, scrape everything, or drive up your cloud bill (every request to a paid or expensive backend costs money). The toy's `v3` route allows three calls per minute per caller:

```text
attempt 1 200 
attempt 2 200 
attempt 3 200 
attempt 4 429 60
attempt 5 429 60
```

`429 Too Many Requests` with a `Retry-After` header (here 60 seconds) is the standard response. Real limiters use a shared store (Redis, the API gateway) rather than process memory, key on user, API key and client address, and apply stricter limits to login and password-reset routes. Also cap request sizes, page sizes (`limit` at most 100), query depth and cost, timeouts, and file upload sizes.

**Authentication for APIs.** Choose a scheme appropriate to the client: OAuth 2.0 with short-lived access tokens for user-delegated access, mutual TLS or signed workload identity for service-to-service calls, and API keys only to identify an application (not a user) and never in URLs (URLs end up in logs). Verify tokens fully (signature, issuer, audience, expiry), keep lifetimes short, make revocation possible, and never put secrets in client-side code or mobile apps. On Google Cloud, service accounts with workload identity, or IAM-signed ID tokens for Cloud Run and Cloud Functions, are the usual pattern; the identity section covered the mechanics.

**Securing GraphQL.** GraphQL has one endpoint and a flexible query language, so typical controls move. Enforce authorisation **per field and per object** in resolvers (not only at the endpoint); limit **query depth and complexity** so nested queries cannot blow up the database; disable **introspection** (the schema-describing feature) and field suggestions in production if the schema is private; throttle by query cost, not request count, since one request can contain hundreds of operations ("batching"); and use persisted queries where you can.

> **Pitfall:** Protecting `/v2/` but leaving `/v1/` (or `/internal/`, `/debug/`, `/api-docs`) running. Old versions and forgotten endpoints (API9) keep the old bugs.

> **Pitfall:** Rate limiting only by IP address. Attackers rotate addresses, and many real users share one (office, mobile carrier). Combine the account, token and address, and apply the strictest limit to the sensitive route.

> **Tip:** Keep an API inventory generated from the OpenAPI (Swagger) description or gateway configuration, and have CI fail when a deployed route is not in it. Then "shadow" endpoints show up.

::: deeper
**Schema validation.** Validate every request against a schema (OpenAPI, JSON Schema, Pydantic) at the edge: types, lengths, enums, required fields, no unknown fields. Rejecting unknown fields is a strong guard against mass assignment. Validation does not replace authorisation.

**Business-flow abuse (API6).** Attackers automate legitimate flows: buying all the tickets, creating thousands of accounts for a referral bonus, scraping a price list. Counter with quotas per account, proof of work or a challenge on the flow, device or behavioural signals, and monitoring of the business metric (for example sign-ups per minute), not just technical errors.

**Unsafe consumption (API10).** Your service that calls a partner API should treat the reply as untrusted input: validate against a schema, cap size, time out, and do not follow redirects or URLs in the response blindly. This applies to data pipelines that ingest from external APIs: a malformed field should land in a quarantine table, not break or poison the warehouse.

**Status codes and errors.** Use `401` for missing or bad credentials, `403` for forbidden, `404` for unknown, `429` for throttled, and keep error bodies generic. Stack traces and SQL text in JSON errors are a gift to attackers.

**Versioning and deprecation.** Every supported version is attack surface. Publish a deprecation date, log who still calls old versions, and remove them.

> **Interview:** "What is mass assignment and how do you prevent it?" It is when the server binds request fields directly onto an internal object, so a client can set fields it should not, such as `role` or `price`. Prevent it with an explicit allow-list of writable fields or separate input and output models, and reject unknown fields.

> **Interview:** "How would you protect a public REST API from abuse?" Authenticate callers with short-lived tokens, authorise every object and function, validate requests against a schema, apply rate limits and quotas per identity and per route (stricter on login), cap payload and page sizes, add timeouts, return generic errors, log and alert on patterns such as many `401`s or `403`s, and keep an inventory so old versions are retired.
:::

::: check
?? What is the difference between BOLA and BFLA?
BOLA (API1) is missing checks on *which object*: user A reads user B's record by changing an id. BFLA (API5) is missing checks on *which function*: a normal user calls an admin endpoint. Both need server-side checks on every request.

?? Why is returning `429` with a `Retry-After` header better than silently dropping requests?
Legitimate clients can back off and retry at the right time, while the response tells a tool or person exactly what happened. Dropping requests without a signal causes retries and confusion and is harder to debug.

?? How would you stop an attacker setting `{"isAdmin": true}` in a profile update?
Do not bind the body onto the user object. Use a schema or DTO containing only the fields users may change (such as `email`), reject unknown fields, and keep privileged fields writable only through an admin-only path that is checked separately.
:::

::: resources
- Docs: [OWASP API Security Top 10 (2023)](https://owasp.org/API-Security/editions/2023/en/0x11-t10/) · each risk with examples and prevention
- Docs: [OWASP REST Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html) · authentication, validation, status codes, headers
- Docs: [OWASP Mass Assignment Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Mass_Assignment_Cheat_Sheet.html) · the flaw in several frameworks and the fixes
- Docs: [OWASP GraphQL Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/GraphQL_Cheat_Sheet.html) · depth limits, introspection, authorisation
- Course: [PortSwigger: API testing](https://portswigger.net/web-security/api-testing) · finding endpoints and mass assignment, with labs
- Spec: [RFC 6585: additional HTTP status codes (429)](https://www.rfc-editor.org/rfc/rfc6585) · defines `429 Too Many Requests`
- Video: [OWASP API Security Top 10 course (freeCodeCamp)](https://www.youtube.com/watch?v=YYe0FdfdgDU) · a long walk through each risk
- Video: [Securing your API: the OWASP Top 10 (Rob Allen)](https://www.youtube.com/watch?v=OKSP-akKuYs) · a conference talk for developers
:::

### Security headers, CORS and browser protections

::: plain
A browser is a very trusting guest that follows house rules posted by each website it visits. Security headers are those posted rules: "only load scripts from our own shelf", "never show this page inside someone else's frame", "always come to this door through the locked entrance". CORS is a different rule: by default a page from one site may not read another site's data, and CORS is how the *other* site says "I allow this particular neighbour to read it". Most CORS trouble comes from people treating it as a lock on the server, when it is only a permission slip the browser checks.
:::

**The same-origin policy and CORS.** The **same-origin policy** lets a page freely *send* requests to other origins (that is how images, forms and CSRF work) but blocks its script from *reading* the response, unless the other origin opts in. **CORS** (Cross-Origin Resource Sharing) is that opt-in, expressed in response headers. Three points cause most confusion:

1. **CORS is enforced by the browser, not the server.** `curl`, scripts and attackers' servers ignore it completely. It protects the *user's browser session*, not your API from direct calls. It is never a substitute for authentication.
2. A **simple request** (a `GET`, or a `POST` of a form-style content type, with no custom headers) is sent anyway; CORS only decides whether the page may read the reply. For anything else (methods such as `PUT` and `DELETE`, JSON content type, an `Authorization` header) the browser first sends a **preflight** `OPTIONS` request asking permission, and only sends the real request if the answer allows it.
3. To send or accept **cookies** cross-origin the request must set `credentials: "include"` and the response must have `Access-Control-Allow-Credentials: true` **and** a specific `Access-Control-Allow-Origin` (the wildcard `*` is refused with credentials).

**Run for real.** `d6_cors_srv.py` (`127.0.0.1` only, run for a few seconds and then stopped; I confirmed afterwards that the port refused connections) has a flawed `/reflect` route that copies whatever `Origin` arrives into `Access-Control-Allow-Origin` and allows credentials, and a `/safe` route with an allow-list of one origin (`https://app.example.test`). I called both with `curl -i -H "Origin: ..."`; only the CORS-related response headers are shown:

```text
--- GET /reflect with Origin: https://evil.example
Access-Control-Allow-Origin: https://evil.example
Access-Control-Allow-Credentials: true
--- GET /safe with Origin: https://evil.example
Vary: Origin
--- GET /safe with Origin: https://app.example.test
Access-Control-Allow-Origin: https://app.example.test
Access-Control-Allow-Credentials: true
Vary: Origin
```

The reflected version tells the browser "any site that asks may read this, with the user's cookies": a page at `evil.example` could then read a logged-in user's data. The safe version answers only the listed origin. A preflight to `/safe` (`OPTIONS` with `Access-Control-Request-Method: POST`) returned `204` with `Access-Control-Allow-Methods: GET, POST`, `Access-Control-Allow-Headers: Content-Type` and `Access-Control-Max-Age: 600` (cache the answer for ten minutes). `curl` showed me the headers; I did not run a browser, so what the browser then *does* with them comes from the specification, not from this demo.

**CORS rules of thumb.** Compare the `Origin` against an **exact allow-list** (not a substring or suffix check: `evil-example.com` must not match `example.com`); never reflect it blindly; avoid `null` as an allowed origin; send `Vary: Origin` so caches do not mix responses; use `*` only for genuinely public, cookie-free data.

**Security headers worth setting.** I compared the values with the OWASP HTTP Headers Cheat Sheet (fetched while writing) for `X-XSS-Protection`, `Referrer-Policy` and HSTS; the rest are the common recommendations.

| Header | Purpose | A good starting value |
|---|---|---|
| `Strict-Transport-Security` (HSTS) | Tells the browser to use HTTPS only for this host for a period | `max-age=31536000; includeSubDomains` (add `preload` only after reading the preload rules) |
| `Content-Security-Policy` | Which script, style, image and frame sources are allowed; also `frame-ancestors` | nonce-based strict policy, start in report-only mode |
| `X-Content-Type-Options` | Stops the browser guessing a type, so an upload cannot be run as script | `nosniff` |
| `Referrer-Policy` | How much of the URL is sent in the `Referer` header to other sites | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | Turns off browser features (camera, microphone, geolocation) for your page and frames | `camera=(), microphone=(), geolocation=()` unless needed |
| `Cross-Origin-Opener-Policy` (COOP), `Cross-Origin-Resource-Policy` (CORP) | Isolate your page from other windows and restrict who may embed your resources | `same-origin` on pages with sensitive content |
| `X-Frame-Options` | Older framing control | `DENY`, alongside `frame-ancestors` |

The OWASP sheet says to set `X-XSS-Protection: 0` (or remove it): the old browser filter it controlled is obsolete and caused vulnerabilities of its own. Also set `Cache-Control: no-store` on responses with personal data, and make cookies `Secure; HttpOnly; SameSite`.

**HSTS in practice.** **HTTP Strict Transport Security** (RFC 6797) is honoured only when received over HTTPS. Once a browser has seen `Strict-Transport-Security: max-age=31536000`, it rewrites `http://` links for that host to `https://` for a year, defeating "SSL stripping" (an on-path attacker downgrading the first plain-HTTP request). I looked at a real public site with `curl -sI https://github.com` and saw `strict-transport-security: max-age=31536000; includeSubdomains; preload`, along with `x-frame-options: deny`, `x-content-type-options: nosniff` and a long `content-security-policy`. The risk: if you set a long `max-age` with `includeSubDomains` and one subdomain cannot serve HTTPS, it becomes unreachable. Roll out with a short `max-age` and raise it.

**Checking a site.** `curl -sI https://example.org` shows the headers. Online graders (Mozilla Observatory, securityheaders.com) score them; Google's CSP Evaluator finds weak policies. Use them only on sites you own or that are public to read.

> **Pitfall:** `Access-Control-Allow-Origin: *` together with reading private data. The wildcard cannot be combined with credentials in browsers, so developers "fix" the error by reflecting the request `Origin`, which is the flaw shown above. Fix the design, not the error.

> **Pitfall:** Setting a header on one route only. Set security headers at the edge (reverse proxy, CDN, middleware) so every response, including errors and static files, has them.

> **Tip:** Deploy CSP in report-only mode for a week, read the violation reports, then enforce. It avoids breaking the site and shows what third-party scripts you really load.

::: deeper
**What counts as "simple".** A request is sent without preflight if the method is `GET`, `HEAD` or `POST`, the headers are limited to a short safe list, and the `Content-Type` is `application/x-www-form-urlencoded`, `multipart/form-data` or `text/plain`. JSON (`application/json`) forces a preflight, which is one reason CSRF against JSON-only APIs is harder.

**Local services.** A public page making requests to `localhost` or private addresses (to reach routers or local development servers) is a known class of attack, and DNS rebinding can make a remote page appear same-origin with a local service. Local development servers should check the `Host` and `Origin` headers.

**Subresource Integrity (SRI).** `<script src="https://cdn.example/lib.js" integrity="sha384-...">` makes the browser check the file's hash, so a compromised CDN cannot silently change it. It pairs naturally with the supply-chain topic.

**HSTS preload.** Browsers ship a built-in list of HSTS hosts so even the very first visit is protected. I read the submission rules on hstspreload.org: a valid certificate, HTTP redirected to HTTPS, all subdomains served over HTTPS, and an HSTS header with `max-age` of at least 31536000 seconds, `includeSubDomains` and `preload`. Removal from the list is slow, so submit only when certain.

**Cookie prefixes.** `__Host-` and `__Secure-` name prefixes make browsers enforce cookie attributes (see the CSRF topic).

> **Interview:** "What is CORS and does it protect my API?" CORS is a browser mechanism that relaxes the same-origin policy: a server lists which other origins may read its responses from script. It does not protect the API, since any non-browser client ignores it; the API still needs authentication and authorisation. A misconfiguration, such as reflecting any origin with credentials allowed, lets another site read a logged-in user's data.

> **Interview:** "What headers would you add to a new web app?" HSTS, a CSP (with `frame-ancestors`), `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, and secure cookie attributes; CORS only with an exact allow-list and only where needed; `Cache-Control: no-store` on sensitive pages. I would add them at the proxy so every response is covered and verify with curl.
:::

::: check
?? Why does `Access-Control-Allow-Origin: *` with cookies not work, and what is the wrong fix?
Browsers refuse a wildcard when credentials are included. The wrong fix is copying the request's `Origin` into the response for everyone, which lets any site read authenticated data. The right fix is an exact allow-list of trusted origins.

?? What does HSTS protect against?
It prevents an attacker on the network from downgrading a user's first plain-HTTP request to intercept it (SSL stripping), because the browser already knows to use HTTPS for that host. It works only after the browser has seen the header over HTTPS, or if the host is on the preload list.

?? Why is `X-Content-Type-Options: nosniff` useful for uploads?
It stops the browser from guessing that a file served as `text/plain` or an image is really HTML or script, so a malicious upload cannot run as code just because its content looks like it.
:::

::: resources
- Docs: [MDN: Cross-Origin Resource Sharing](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS) · simple requests, preflights, credentials
- Docs: [OWASP HTTP Headers Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/HTTP_Headers_Cheat_Sheet.html) · each header with recommended values
- Docs: [MDN: Strict-Transport-Security](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Strict-Transport-Security) · directives and the rollout advice
- Spec: [RFC 6797: HTTP Strict Transport Security](https://www.rfc-editor.org/rfc/rfc6797) · the standard
- Course: [PortSwigger: CORS](https://portswigger.net/web-security/cors) · common misconfigurations, with labs
- Article: [HSTS preload list requirements](https://hstspreload.org/) · the submission rules and a checker
- Docs: [Google CSP Evaluator](https://csp-evaluator.withgoogle.com/) · paste a policy and see the weaknesses
- Video: [HSTS and SSL stripping (Practical Networking)](https://www.youtube.com/watch?v=-MWqSD2_37E) · why HSTS exists
- Video: [Cross Origin Resource Sharing, explained by example (Hussein Nasser)](https://www.youtube.com/watch?v=Ka8vG5miErk) · simple requests and preflight
:::

### Deserialization, XXE and other parser-based flaws

::: plain
Suppose you ask a courier to unpack a flat-pack parcel by following the instructions inside it. If the instructions can say "and now phone this number and do whatever they say", unpacking is no longer safe. Deserialisation turns stored bytes back into live objects; in some formats the bytes can name code to run while the object is being rebuilt. XML has a similar feature: a document can say "insert the contents of this file here". Both are flaws of the *parser being too capable*, and the cure is to use formats and settings that cannot do that.
:::

**Insecure deserialisation.** **Serialisation** turns an in-memory object into bytes (for storage or sending), and **deserialisation** rebuilds the object. Some formats can rebuild *any* class and run code during the rebuild, so loading attacker-controlled bytes is equivalent to running attacker-chosen code. The risky ones: Python `pickle` (and `shelve`, `marshal`), Java native serialisation (`ObjectInputStream.readObject`), PHP `unserialize`, .NET `BinaryFormatter`, Ruby `Marshal`, and YAML loaders that construct arbitrary objects. Data engineers meet this in cached model files, workflow state, message queues and "pickled" dataframes.

**Run for real, with a harmless payload.** `d7_parse.py` creates a pickle whose rebuild step calls Python's `print` (nothing dangerous) to show *when* code runs:

```text
expat: expat_2.7.4
== pickle.loads on untrusted bytes
this ran while LOADING the data, before your code looked at it
== restricted unpickler
blocked: forbidden: builtins.print
== json.loads on the same idea: {'name': 'alice', 'roles': ['user']}
```

The message appeared during `pickle.loads`, before the program had a chance to inspect the result. A real attacker would name a function that does harm instead of `print`. The **restricted unpickler** (a subclass that overrides `find_class`) blocked it; that approach needs an allow-list of the few classes you truly need. The Python documentation's warning is blunt: only unpickle data you trust. The real fix is a **data-only format** for anything that crosses a trust boundary: JSON, Avro, Protobuf or Parquet, parsed into plain types and then validated against a schema.

**YAML (not run).** PyYAML is not installed on the machine used to write this guide, so I did **not** run a YAML demo. From general knowledge of the library (not re-checked here): `yaml.load` with an unsafe loader can construct Python objects from tags such as `!!python/object/apply:`, and `yaml.safe_load` builds only plain data, so use the latter for any input you did not write.

**Java (not run).** No Java runtime is installed where this guide was written (the `java` command is only a macOS stub), so this is a description, not a demonstration. Native Java deserialisation is dangerous because classes already on the classpath ("gadgets") can be chained by a crafted byte stream to reach dangerous behaviour. The defences: avoid native serialisation for untrusted input; use JSON with a library whose polymorphic typing is off or allow-listed (Jackson's "default typing" is the risky setting); and install a **deserialisation filter** (JEP 290 in Java 9, JEP 415 for context-specific filters in Java 17) that allow-lists classes and limits depth and size. Keep libraries patched.

**XML External Entities (XXE).** XML can define **entities**: shorthand the parser expands. An **external entity** says "replace this with the contents of this file or URL". If a parser processes attacker-supplied XML with external entities enabled, the attacker can read local files, make the server fetch URLs (SSRF) or cause denial of service. XXE was its own category in the OWASP Top 10 2017; later editions fold it into other categories. My demo writes a small harmless file, then parses XML that references it:

```text
== ElementTree defaults
error: ParseError undefined entity &x;: line 1, column 97
== SAX with external entities switched ON: 'top secret toy file\n'
== SAX with external entities OFF (the default): ''
== small nested entities expand: 1000 characters from a 158 byte document
```

Python's default `ElementTree` refused the external entity, and the SAX parser ignored it by default. Only when I **switched the feature on** (`feature_external_ges`) did the parser read my own local file into the document. The lesson: Python's defaults are safer, but many libraries (especially older Java XML parsers) enable these features by default, and a compatibility option can turn them back on. The last line shows entity expansion: a 158-byte document produced 1,000 characters; stack a few more levels and it becomes the **"billion laughs"** denial of service. The Python `xml` documentation (which I read) says Expat versions lower than 2.7.2 may be vulnerable to it and tells you to check `pyexpat.EXPAT_VERSION`; mine printed `expat_2.7.4`. The third-party `defusedxml` package exists to harden the standard parsers; I did not install or test it.

**Java XXE defence (not run).** The OWASP XXE cheat sheet's central advice is to disable document type declarations (DTDs) entirely where you can, for example with the feature `http://apache.org/xml/features/disallow-doctype-decl` on a `DocumentBuilderFactory`, and otherwise to disable external entities and enable secure processing. The exact feature names differ per parser class, so follow the cheat sheet for the one you use.

> **Pitfall:** "We only load files we wrote ourselves." Model files, caches and queue messages are written by something, and if an attacker can reach that storage (a writable bucket, a shared folder, a compromised producer) loading becomes code execution.

> **Pitfall:** Believing a filter makes `pickle` safe. If you must use it, sign the bytes with a key only your service holds (HMAC) and verify *before* loading; even then prefer a safe format.

> **Tip:** Grep for `pickle.load`, `yaml.load(`, `ObjectInputStream`, `unserialize`, `BinaryFormatter`, `XMLInputFactory` and `DocumentBuilderFactory` during code review. Each hit needs a reason.

::: deeper
**Other parser flaws.** Anything that interprets rich input has the class: **server-side template injection** (user text inside a template string gets evaluated; pass data as template variables, never in the template text), **regular expression denial of service** (nested quantifiers on crafted input take exponential time; use linear-time engines or timeouts), **decompression bombs** (a small archive that expands enormously; limit the decompressed size), **CSV injection** (a cell starting with `=` is run as a formula when opened in a spreadsheet; neutralise risky cells when exporting) and **huge or deeply nested JSON**.

**Why gadget chains exist.** Deserialisation calls methods (constructors, `readObject`, `hashCode`, `toString`) on the classes it rebuilds. An attacker does not add new classes; they pick existing ones whose methods, chained, do something harmful. Patching one library does not close the class: the fix is not deserialising untrusted input.

**Where the risk hides in data platforms.** Workflow tools and model stores often hold pickled objects; some model-loading functions run code from the file. Treat third-party model files like executables, and load them from sources and with settings you have reviewed.

> **Interview:** "Why is `pickle.loads` on user input dangerous?" Unpickling can call arbitrary callables as part of rebuilding an object, so the byte stream effectively contains instructions. A crafted pickle can run commands on the machine that loads it. Use a data-only format (JSON, Parquet, Avro) with schema validation; if pickle is unavoidable, authenticate the bytes with an HMAC before loading.

> **Interview:** "What is XXE and how do you prevent it?" An XML parser that resolves external entities can be made to read local files or fetch URLs for an attacker. I disable DTDs and external entity resolution in the parser (or use a hardened library), keep the parser updated, and prefer JSON where XML is not required.
:::

::: check
?? Why does loading a pickle from an untrusted source count as running untrusted code?
The pickle format can instruct the loader to call any importable function with chosen arguments while rebuilding the object, so the code runs during `loads`, before your program sees the result.

?? What is the safe alternative to an unsafe YAML load on untrusted text?
`yaml.safe_load`, which constructs only plain types (strings, numbers, lists, dicts), instead of loaders that can build arbitrary objects from tags.

?? In the XXE demo, what turned a harmless parse into a file read?
Enabling external general entity processing on the parser, so it resolved `SYSTEM "file:///..."` and inserted the file's contents. With the default (off) setting the same document produced nothing.
:::

::: resources
- Docs: [OWASP Deserialization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Deserialization_Cheat_Sheet.html) · safe patterns for several languages
- Docs: [OWASP XML External Entity Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/XML_External_Entity_Prevention_Cheat_Sheet.html) · per-parser settings for Java, .NET, Python and others
- Docs: [Python: pickle security warning](https://docs.python.org/3/library/pickle.html) · the official warning and the restricted unpickler recipe
- Docs: [Python: xml, XML processing modules](https://docs.python.org/3/library/xml.html) · Expat versions and the attacks the stdlib parsers can suffer
- Spec: [JEP 290: Filter incoming serialization data](https://openjdk.org/jeps/290) · the Java deserialisation filter
- Course: [PortSwigger: insecure deserialization](https://portswigger.net/web-security/deserialization) · explanation and labs
- Course: [PortSwigger: XXE injection](https://portswigger.net/web-security/xxe) · explanation, blind XXE and labs
- Video: [Insecure Deserialization Attack Explained (PwnFunction)](https://www.youtube.com/watch?v=jwzeJU_62IQ) · animated explanation
- Video: [XML External Entities (XXE) Explained (PwnFunction)](https://www.youtube.com/watch?v=gjm6VHZa_8s) · how entities work and how they are abused
:::

### Dependencies and supply-chain security: SBOMs, pinning and provenance

::: plain
When you cook a meal you trust the suppliers of the flour, the eggs and the spices. You probably never visited their farms. The software supply chain is the same: a typical application is mostly other people's code (libraries, base images, build tools), and an attacker who poisons one ingredient reaches everyone who cooks with it. The defences are the same as in a kitchen: know your ingredient list (an SBOM), buy the exact batch you inspected (pinning and hashes), and check the seals on the package (signatures and provenance).
:::

**Why it matters.** Most of a modern project's code is dependencies, and each dependency has its own dependencies. A Python project with ten direct requirements may install fifty packages; a JavaScript one, hundreds. OWASP widened its 2021 category "Vulnerable and Outdated Components" into **Software Supply Chain Failures** in the 2025 list (A03), which covers vulnerable dependencies, and also compromised build systems and distribution.

**Three different problems.**

1. **Known-vulnerable components.** You use a library version with a published flaw. The best-known example is **Log4Shell**, CVE-2021-44228, in the Java logging library Apache Log4j 2. It let a logged string trigger a JNDI lookup that could load remote code. I read the Apache Log4j security page: the flaw affected versions from 2.0-beta9 up to 2.14.1, was fixed in 2.15.0 for Java 8 and later, and a follow-up weakness (CVE-2021-45046) showed the 2.15.0 fix was incomplete in some configurations and was fixed in 2.16.0. The hard part for most organisations was not the patch but *finding* every place the library was hiding: inside other jars, in vendor products and in container images. That is the argument for an inventory. I do not reproduce an exploit here; the defence is inventory, patching and not logging attacker-controlled data through evaluating lookups.
2. **Malicious or hijacked packages.** Attackers publish packages with names close to popular ones (**typosquatting**: `reqeusts`), publish a public package with the same name as your private one and rely on the installer preferring it (**dependency confusion**, shown publicly in 2021), take over a maintainer account, or, as in the 2024 backdoor in the `xz` compression library (CVE-2024-3094), gain a maintainer's trust over time and add the malicious code as a "contributor".
3. **Tampered build or delivery.** The source is fine but the build machine, the artefact registry or the download link is compromised, so what you run is not what was reviewed.

**A tiny lookalike screen, run for real.** Defenders can compare the names they are about to install with names they know. `d8_supply.py` does that with Python's `difflib`:

```text
== lookalike screen
  reqeusts         looks like 'requests': check before installing
  pamdas           looks like 'pandas': check before installing
  b0to3            looks like 'boto3': check before installing
  my-internal-lib  no lookalike
```

This is a toy (the "popular" list has eight names), but it shows the idea behind real tools. The better control is to install only from a **private mirror or proxy repository** that you configure to serve your internal names only from your internal index, so the public index is never asked.

**Pinning and hashes.** A **pin** fixes a version (`requests==2.32.3`), so a new release, good or malicious, is not picked up by surprise. A **hash** pins the exact file contents: with `pip install --require-hashes -r requirements.txt`, pip refuses any file whose SHA-256 does not match (this is pip's documented "hash-checking mode"; I did not run an install because no installs are allowed here). I did run the tooling that produces the hash for a local file:

```text
$ python3 -m pip hash art.txt
art.txt:
--hash=sha256:5891b5b522d5df086d0ff0b110fbd9d21bb4fc7163af34d08286a2e846f6be03
$ shasum -a 256 art.txt
5891b5b522d5df086d0ff0b110fbd9d21bb4fc7163af34d08286a2e846f6be03  art.txt
```

Both gave the same digest. The toy also checks a requirements file for lines that are not pinned or hashed (the hash in the demo is obviously fake zeros):

```text
== pin check
  requests==2.32.3       pinned=True  hashed=True
  numpy>=1.26            pinned=False hashed=False
  pandas==2.2.2          pinned=True  hashed=False
```

Practical pinning: keep a **lock file** (`poetry.lock`, `uv.lock`, `package-lock.json`, `Pipfile.lock`, or a compiled `requirements.txt`) in git and install from it (`npm ci` installs exactly the lock file). Pin container base images by **digest** (`python@sha256:...`) rather than by a moving tag such as `latest`. Pinning is not a reason to stop updating: schedule automated update pull requests (Dependabot or Renovate) so you get reviewed, tested upgrades.

**SBOMs.** A **software bill of materials** is a machine-readable list of the components inside an artefact, with versions, so that when the next Log4Shell appears you can *query* "which of my images contain log4j-core below 2.16.0" in minutes. The two common formats are **CycloneDX** and **SPDX**. Tools such as Syft, Trivy and the language ecosystems' own generators produce them; none is installed here, so I did not run them. To show the shape I built a tiny CycloneDX-style record by hand from Python's package metadata:

```json
{"bomFormat": "CycloneDX", "specVersion": "1.5", "components": [{"type": "library", "name": "pip", "version": "26.3"}]}
```

A real SBOM also carries licences, hashes and package URLs (purls). Generate it in CI for every build, store it with the artefact, and feed it to a vulnerability scanner (for example Grype or Trivy, not run here) and to your asset inventory.

**Provenance and signing.** **Provenance** is a signed statement about *how* an artefact was built: which source commit, which build system, which inputs. **SLSA** (Supply-chain Levels for Software Artifacts, "salsa") is a framework of levels. In version 1.0 of the specification (which I read on slsa.dev) the build track has Build L1 (provenance exists), L2 (a hosted build platform signs the provenance) and L3 (a hardened build platform that prevents runs from influencing each other and protects the signing keys); L0 means no guarantees. **Sigstore** (`cosign`) provides free signing with short-lived certificates tied to an identity and a public transparency log, so consumers can verify "this image was built by this repository's workflow". Enforce verification at deploy time (an admission policy in Kubernetes, Binary Authorization on Google Cloud), or signatures are decoration.

> **Pitfall:** Running `pip install -r requirements.txt` with unpinned `>=` ranges in CI and production. Two builds a day apart can contain different code, and a malicious release ships to you automatically.

> **Pitfall:** Treating "no known CVE" as "safe". Scanners only know published vulnerabilities; a hijacked package has none until it is found.

> **Tip:** Reduce the surface: remove unused dependencies, prefer well-maintained libraries (check recent releases, several maintainers, the OpenSSF Scorecard score), use minimal base images, and do not run installs with install-time scripts enabled where you can avoid it (for npm, `--ignore-scripts` in CI when your build allows).

::: deeper
**Transitive dependencies.** You chose ten packages; you run fifty. Most vulnerabilities arrive through the ones you never chose. Good scanners walk the whole tree, and lock files record it. A vulnerable transitive dependency may not be reachable from your code: reachability analysis (and the VEX document format, "vulnerability exploitability exchange") lets you say "present but not exploitable here" without ignoring the alert silently.

**Dependency confusion in detail.** Package managers that search several indexes may choose the highest version number. An attacker who guesses your internal package name publishes version 99.0.0 to the public index. Defences: reserve your internal names on the public index, scope internal packages (an npm `@yourorg/` scope), configure the client to use one index (or explicit index-per-package), and use hashes so an unexpected file fails.

**Build system hardening.** Pin CI actions to a commit hash, not a tag a maintainer can move; give CI jobs the smallest token permissions; avoid long-lived cloud keys in CI (use workload identity federation); run builds in ephemeral, isolated runners; and require review for changes to pipeline files, since they run with your credentials.

**Data engineering specifics.** Spark jobs pull JARs and Python wheels at submit time (`--packages`, `pip` in a bootstrap script); Airflow and dbt load packages by name; notebooks `pip install` on the fly. Each is an unpinned install in production unless you lock and mirror it. Container images for data jobs should be built once, scanned, signed and referenced by digest.

**Licence and provenance of data and models.** The same thinking applies to datasets and pretrained models you download: record the source and hash, and remember that model files can execute code when loaded (see the previous topic).

> **Interview:** "What is an SBOM and why do you want one?" It is a machine-readable inventory of every component and version inside an artefact, in a format such as CycloneDX or SPDX. When a new vulnerability is announced, I can query the SBOMs to see exactly which services are affected instead of searching by hand, which is what made Log4Shell so painful for many teams.

> **Interview:** "How would you defend a build pipeline against a compromised dependency?" Pin and hash dependencies from a lock file, install from a controlled mirror, scan and review updates before merging, build in ephemeral runners with minimal permissions and no long-lived secrets, generate an SBOM and signed provenance, and verify signatures at deployment. Aim for SLSA Build L2 or L3 on the pipelines that matter most.
:::

::: check
?? What is the difference between pinning a version and pinning a hash?
A version pin (`==2.32.3`) fixes which release is requested, but the file served for that version could still change or be substituted. A hash pin checks the exact bytes, so any difference fails the install.

?? What is dependency confusion?
An attacker publishes a public package with the same name as a company's internal package and a higher version, and a misconfigured installer that checks the public index picks it. Fix it with one controlled index, scoped names and hashes.

?? What does SLSA provenance tell a consumer?
A signed record of which source and build process produced an artefact, so the consumer can verify it came from the expected repository and pipeline and was not built or modified elsewhere.
:::

::: resources
- Docs: [SLSA specification v1.0: levels](https://slsa.dev/spec/v1.0/levels) · the build track levels L0 to L3
- Docs: [Sigstore](https://www.sigstore.dev/) · keyless signing, verification and the transparency log
- Docs: [CycloneDX](https://cyclonedx.org/) · an SBOM standard with guides and tool lists
- Docs: [SPDX](https://spdx.dev/) · the other SBOM standard
- Docs: [pip: secure installs and hash-checking mode](https://pip.pypa.io/en/stable/topics/secure-installs/) · `--require-hashes` explained
- Docs: [Apache Log4j security page](https://logging.apache.org/log4j/2.x/security.html) · the advisories and fixed versions
- Docs: [CISA: software bill of materials](https://www.cisa.gov/sbom) · government guidance on SBOMs
- Docs: [OpenSSF Scorecard](https://scorecard.dev/) · automated health checks for open source projects
- Video: [Log4J and JNDI exploit: why so bad? (Computerphile)](https://www.youtube.com/watch?v=Opqgwn8TdlM) · what the library did and why it spread
- Video: [SLSA, Sigstore, SBOM and software supply chain security (NDC Conferences)](https://www.youtube.com/watch?v=hF95PiItWtM) · a conference talk tying the pieces together
:::

### Secure development lifecycle: code review, SAST, DAST and secrets scanning

::: plain
A building inspector does not wait until the block is finished to look at the wiring. They inspect the plans, the frame, the wiring and the finished rooms, each time looking for different faults. A secure development lifecycle does the same for software: threat modelling at design, review and static checks while code is written, dependency and image scans at build, dynamic tests on a running copy, and monitoring in production. No single check finds everything, and checks nobody acts on are worse than none.
:::

**The lifecycle.** A **secure development lifecycle** (SDL, or secure SDLC) builds security activities into each stage of delivery. Frameworks you can name: Microsoft's SDL, the **OWASP SAMM** maturity model, the **BSIMM** survey, and NIST's **Secure Software Development Framework** (SSDF, SP 800-218). The practical version for a team with CI/CD:

| Stage | Activity | Catches |
|---|---|---|
| Design | Threat model, abuse cases, security requirements | Insecure design, missing controls |
| Commit | Pre-commit secrets scan, linters | Keys and tokens in git, obvious mistakes |
| Pull request | Peer code review with a security checklist, **SAST**, dependency scan (**SCA**) | Injection patterns, unsafe APIs, vulnerable libraries |
| Build | SBOM, image scan, sign artefact | Vulnerable base images, tampering |
| Test | **DAST**, authorisation tests, fuzzing | Runtime flaws, missing headers, access control |
| Release and run | Config checks, WAF, logging and alerting, patch SLAs | Drift and real attacks |

**Code review.** Human review remains the best way to find logic and access control flaws. Give reviewers a short checklist: *who can call this, is the object checked against the caller, where does input go, is any secret or personal data logged, does the error leak detail, what new dependency came in?* Keep changes small, and require a second person for security-sensitive paths (authentication, authorisation, payment, crypto, pipeline files).

**SAST.** **Static application security testing** reads source code (or bytecode) without running it, looking for dangerous patterns and data flows from sources to sinks. Tools include Semgrep, CodeQL, SonarQube, Bandit (Python) and SpotBugs with Find Security Bugs (Java); none is installed here. To show what a SAST rule is, I wrote a tiny checker with Python's `ast` module that flags four patterns (string-built SQL, `shell=True`, `eval`/`exec`, `pickle.loads`). Run against a small sample file with the classic mistakes:

```text
bad_sample.py:3: SQL built by string formatting
bad_sample.py:5: subprocess with shell=True
```

Run against my own toy apps, it flagged `d1_sqli.py:33: subprocess with shell=True` and `d7_parse.py:8: pickle.loads`, but **it did not flag the vulnerable SQL in `d1_sqli.py`**, because there the SQL string is built on one line (`sql = ...`) and executed on another (`db.execute(sql)`), and my checker only looks at the argument expression. That miss is the honest limit of pattern-based SAST: real tools do data-flow (taint) analysis to follow `sql` from source to sink, and even they miss cases and raise false alarms. Tune rules, suppress known false positives with a comment and a reason, and fail the build only on high-confidence findings at first.

**SCA.** **Software composition analysis** scans dependencies against vulnerability databases (`pip-audit`, `npm audit`, Trivy, Grype, OSV-Scanner; none run here, because they need to download advisory data). Use it on every pull request and on a schedule, since new CVEs appear for unchanged code.

**DAST.** **Dynamic application security testing** attacks a *running* copy of your application from the outside (OWASP ZAP is free and can run in a container; Burp Suite is the professional standard). It finds reflected XSS, missing headers, exposed files and some injection, but not business logic. Run it against a staging environment **that you own**, never production without agreement, and never against third-party systems. The tools topic later shows ZAP's baseline scan (not run here).

**Secrets scanning.** Keys, tokens and passwords committed to git are among the most common real-world causes of breaches, and **removing them in a later commit does not help**, because history keeps them and bots scan public repositories within minutes. Layers: a **pre-commit hook** that blocks obvious secrets locally, a **server-side push protection** (GitHub secret scanning, GitLab) and a scheduled scan of history (gitleaks, TruffleHog). I built and ran the simplest possible hook in a scratch repository. It greps the staged changes for the documented AWS example key id (`AKIAIOSFODNN7EXAMPLE` is AWS's own non-working sample) and for private-key headers:

```sh
#!/bin/sh
# .git/hooks/pre-commit
if git diff --cached -U0 | grep -E -q 'AKIA[0-9A-Z]{16}|BEGIN (RSA |EC )?PRIVATE KEY'; then
  echo "pre-commit: possible secret in staged changes, commit blocked" >&2
  exit 1
fi
```

Committing a file containing the sample key printed `pre-commit: possible secret in staged changes, commit blocked` and the exit code was `1`. After I changed the file to read the value from an environment variable, the commit went through with exit code `0`. If a real secret ever reaches a remote: **revoke and rotate it first**, then clean history. Rotation is the fix; history rewriting is tidying.

**Security in CI/CD.** Put the checks in the pipeline as code, run them on every change, and make the result visible (a required status check that blocks merge for high severity findings, a dashboard for the rest). Store pipeline secrets in a secret manager, not in the repository or plain CI variables where you can avoid it.

> **Pitfall:** Turning on a scanner that reports 3,000 findings and then ignoring it. Start with a baseline, block only new high-severity issues, and burn down the backlog by priority.

> **Pitfall:** Believing a clean SAST and DAST report means the application is secure. They do not know your business rules; access control and design flaws need review and targeted tests.

> **Tip:** Measure what matters: time to fix a critical finding, share of services with a threat model, share of repositories with secret scanning and required review. Counts of findings alone reward tools, not safety.

::: deeper
**Shift left, and keep the right.** "Shift left" means finding flaws earlier, where they cost less to fix. It does not mean dropping production controls: runtime monitoring, a WAF, rate limiting and incident response remain, because some flaws only appear in deployment and not all can be found earlier.

**IAST and RASP.** Interactive testing (IAST) instruments the application during tests to watch data flow; runtime application self-protection (RASP) blocks attacks from inside the process. They complement, but do not replace, secure coding.

**Fuzzing.** Feeding large amounts of random or mutated input to a parser or API finds crashes and some security bugs; tools include AFL++, libFuzzer, Atheris (Python) and the fuzzing modes of API testers. It suits the parser-heavy code data pipelines contain.

**Vulnerability management.** Prioritise using severity (CVSS), exploit likelihood (EPSS), known exploitation (CISA KEV), exposure (internet-facing or not) and the value of the data. Set patch deadlines by tier, such as days for known-exploited internet-facing flaws and longer for internal low-risk ones, and track exceptions with owners.

**Security champions and training.** A named developer per team who reviews security-sensitive changes and links to the security team spreads knowledge better than a central gate. Short, practical training using labs like the ones in the next group works better than annual slide decks.

> **Interview:** "SAST versus DAST versus SCA?" SAST analyses source code without running it and finds insecure patterns early, with many false positives. DAST tests a running application from outside, finding runtime and configuration issues but not code-level detail. SCA inventories dependencies and matches them against known vulnerabilities. They cover different gaps, so a pipeline uses all three and adds review and targeted tests.

> **Interview:** "A developer committed an AWS key to a public repository. What do you do?" Revoke or deactivate the key immediately and create a replacement, because it must be assumed stolen; review cloud audit logs for use of that key since the commit; then remove it from history and add a pre-commit hook and push protection. Deleting the file or the commit without rotating is not a fix.
:::

::: check
?? Why is deleting a leaked secret in a later commit not enough?
Git history and any forks, clones and caches still contain it, and automated scanners find exposed keys quickly. The secret must be revoked and rotated; cleaning history is secondary.

?? Why did my simple checker miss the SQL injection in the demo?
It only inspected the expression passed to `execute`, but the query was built into a variable on an earlier line. Real SAST tools follow data flow from source to sink, and they still have false negatives, which is why review and tests remain necessary.

?? At which stage would you catch a missing ownership check on an API route, and with what?
Mostly at code review and in automated authorisation tests (two-user tests in CI), possibly with a manual test. SAST and DAST rarely find it because they do not know which user should see which object.
:::

::: resources
- Docs: [OWASP SAMM](https://owaspsamm.org/) · a maturity model to plan and measure an AppSec programme
- Spec: [NIST SP 800-218: Secure Software Development Framework](https://csrc.nist.gov/pubs/sp/800/218/final) · the government baseline for secure development practices
- Docs: [OWASP Secrets Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html) · storing, rotating and detecting secrets
- Repo: [gitleaks](https://github.com/gitleaks/gitleaks) · secret scanner for git history and pre-commit (not run here)
- Docs: [Semgrep documentation](https://semgrep.dev/docs/) · writing and running static analysis rules (not run here)
- Docs: [OWASP Vulnerable Dependency Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Vulnerable_Dependency_Management_Cheat_Sheet.html) · handling SCA findings
- Article: [OWASP DevSecOps Guideline](https://owasp.org/www-project-devsecops-guideline/) · what to run at each pipeline stage
- Video: [Application Security 101: SAST vs DAST explained (Aikido Security)](https://www.youtube.com/watch?v=91E7i65YT1g) · the differences with examples
:::

## Practice

The last group gets you hands-on safely. A vulnerability course is only useful if you try the attacks on systems built to be attacked, in a place where a mistake cannot hurt anyone. The first topic sets up that place; the second covers the tools that testers use to see and change the traffic between a browser and a server.

### Setting up a safe lab: OWASP Juice Shop, DVWA and WebGoat in containers

::: plain
A flight simulator lets pilots crash as often as they like without hurting anyone. An intentionally vulnerable application is a simulator for security: a real-looking website full of planted flaws, built so that you can attack it legally and learn. The one rule is the simulator must stay in its hangar: run it on your own machine, bound to the loopback address, and never expose it to a network, because it really is insecure.
:::

**The three standard practice applications.**

| App | What it is | Good for |
|---|---|---|
| **OWASP Juice Shop** | A modern single-page shop (Node.js and Angular) with around a hundred challenges, a score board and hints | Realistic web and API flaws, XSS, injection, broken access control |
| **DVWA** (Damn Vulnerable Web Application) | A small PHP and MySQL site with a difficulty setting (low, medium, high, impossible) per flaw | Learning one flaw at a time and comparing the vulnerable and fixed code |
| **WebGoat** | A Java teaching application with guided lessons, plus a companion service "WebWolf" that plays the attacker's server | Step-by-step lessons for Java developers |

**Not run here.** The environment where this guide was written cannot download container images, so **none of the commands below for Juice Shop, DVWA or WebGoat were run**. They come from each project's own README, which I read on GitHub while writing. Check the README again when you run them, since ports and image names change.

```bash
# NOT RUN HERE (no image downloads allowed): Juice Shop, from its README
docker run --rm -p 127.0.0.1:3000:3000 bkimminich/juice-shop
# then browse to http://localhost:3000

# NOT RUN HERE: WebGoat and WebWolf, from its README
docker run -it -p 127.0.0.1:8080:8080 -p 127.0.0.1:9090:9090 webgoat/webgoat
# then browse to http://127.0.0.1:8080/WebGoat and http://127.0.0.1:9090/WebWolf

# NOT RUN HERE: DVWA, from its README (needs the project's compose.yml)
git clone https://github.com/digininja/DVWA.git
cd DVWA
docker compose up -d
# then browse to http://localhost:4280 (the README gives the default login)
```

Look at the part `-p 127.0.0.1:3000:3000`. It publishes the container's port **only on your loopback interface**. Without the `127.0.0.1:` prefix, Docker publishes on all interfaces, and anyone on your Wi-Fi could reach a deliberately vulnerable site running on your laptop. The project READMEs use the loopback form; keep it.

**Isolating the lab network (this part I ran).** For extra isolation, put the practice app on a Docker network marked `--internal`, which has no route out to the internet. I verified what that does using the local `kindest/node` image, which is the only image available offline here, with a container and network whose names I removed afterwards:

```bash
docker network create --internal websec-lab-net
docker network inspect websec-lab-net --format 'internal={{.Internal}} driver={{.Driver}}'
# internal=true driver=bridge
docker run --rm --pull=never --network websec-lab-net --entrypoint sh a1ed56cfb0e7 \
  -c 'curl -s -m 4 -o /dev/null -w "%{http_code}\n" https://example.com; echo "curl exit: $?"; ip -4 route'
docker network rm websec-lab-net
```

The output was:

```text
internal=true driver=bridge
000
curl exit: 6
<lab subnet>/16 dev eth0 proto kernel scope link src <container address>
```

The request to `example.com` failed at once (curl exit code 6 is "could not resolve host"), and the container's routing table has only its own subnet and **no default route**: it cannot reach the internet. (I replaced the container's subnet and address with placeholders; they are throwaway values.) Note a limit: an internal network also cannot be reached through published ports from your browser in the usual way, so a practical lab has two networks: the vulnerable app on an internal network with your *tools* container, and, if you want to use the browser, a loopback-only port publish. The labs section of this course builds the full version.

**Rules of engagement.** Write these down before you start; in a professional test they are a signed document.

1. **Scope.** You may test only systems you own or have written permission to test. The practice apps on your machine qualify. The app's public demo site, your employer's systems and anyone's home router do not, unless permission is explicit.
2. **Isolation.** Bind to loopback, use an internal network, and never put a vulnerable app on a cloud VM with a public address: bots find such hosts in hours and use them.
3. **No real data.** Use only fake accounts and data. Never reuse a real password in a practice app, even a "test" one.
4. **Legal.** Accessing computer systems without authorisation is a crime in most countries (for example the Computer Fraud and Abuse Act in the United States and the Computer Misuse Act in the United Kingdom). Practising on a platform built for it is fine; "just looking" at a real site's weaknesses is not.
5. **Report properly.** If you find a genuine flaw in a real site, use its published disclosure or bug bounty programme (look for `security.txt` or a HackerOne or Bugcrowd page) and do not test further than needed to report.
6. **Clean up.** Stop and remove containers and networks when finished (`docker rm -f`, `docker network rm`).

**A first session that teaches something.** Pick one flaw class at a time: (1) run DVWA at its *low* level for SQL injection, read the vulnerable PHP shown by the "View Source" button, exploit it, then switch to *impossible* and read how the fixed code differs; (2) in Juice Shop, open the score board (finding it is the first challenge) and work through the one-star challenges; (3) in WebGoat, follow the guided lessons on injection and access control. The same toy-app pattern used throughout this section (a vulnerable route, a fixed route, a test) is how you should think about each: what is the root cause, what is the one-line fix, and what test would have caught it?

> **Pitfall:** Running a vulnerable container without the `127.0.0.1:` prefix, or on a shared machine. Treat these containers as hostile software that you have chosen to run.

> **Tip:** Write up each challenge in three lines (flaw, exploit idea, fix). The write-up is the part that turns a CTF-style game into interview-ready knowledge.

::: deeper
**Other practice platforms.** PortSwigger's Web Security Academy hosts its labs online, free, for you to attack legally; TryHackMe and Hack The Box offer guided rooms and machines through a VPN; OWASP's own **Security Shepherd** and the **crAPI** ("completely ridiculous API") project cover mobile and API flaws; **VulnHub** hosts downloadable virtual machines. Each has its own rules; read them.

**Running labs in the cloud.** If you must run a lab on a cloud machine, keep it off the public internet: no public IP, access through an identity-aware tunnel or VPN, and a firewall rule that allows only your address. A public vulnerable host is both a liability and, often, a breach of the provider's terms.

**Resetting state.** Juice Shop holds its state in the container (`--rm` removes it on exit), and DVWA has a "Create / Reset Database" button. Restart when you break something.

**Compose and pinned images.** For a repeatable lab, write a compose file that pins images by digest, binds to loopback and puts the app on an internal network with a tools container beside it. That is the starting point for the labs section.

> **Interview:** "How do you practise security testing legally?" I use intentionally vulnerable applications such as Juice Shop, DVWA and WebGoat running in containers on my own machine, bound to loopback and on isolated networks, plus free legal labs such as PortSwigger's Web Security Academy and CTF platforms. I never test systems without written permission, and I use real vulnerability disclosure channels for anything I find on real sites.

> **Interview:** "Why not run Juice Shop on a public server for a team workshop?" It is deliberately exploitable, including flaws that let visitors run code on the server, so a public instance gets abused and can become a foothold into your network. For workshops, give each person a local or per-user isolated instance behind a VPN or identity-aware proxy.
:::

::: check
?? What does `-p 127.0.0.1:3000:3000` do differently from `-p 3000:3000`?
The first publishes the container port only on the loopback interface, so only your own machine can reach it. The second publishes on all interfaces, so other machines on the network can reach the deliberately vulnerable app.

?? What does a Docker network created with `--internal` prevent?
Containers on it have no route to the outside world (no default gateway), so they cannot reach the internet, which limits damage if something in the lab misbehaves.

?? Name two rules of engagement for practising web attacks.
Test only systems you own or have written permission for, and keep the lab isolated (loopback or internal network, no real data). Also: follow disclosure channels for real findings, and clean up containers afterwards.
:::

::: resources
- Repo: [OWASP Juice Shop](https://github.com/juice-shop/juice-shop) · setup options and the challenge guide
- Docs: [Pwning OWASP Juice Shop (companion guide)](https://pwning.owasp-juice.shop/) · free book of solutions and hints
- Repo: [DVWA](https://github.com/digininja/DVWA) · Damn Vulnerable Web Application, with the Docker instructions
- Repo: [WebGoat](https://github.com/WebGoat/WebGoat) · guided lessons and the Docker command
- Course: [PortSwigger Web Security Academy](https://portswigger.net/web-security) · free online labs that need no local setup
- Lab: [TryHackMe](https://tryhackme.com/) · guided rooms for beginners, including OWASP Top 10 paths
- Docs: [Docker: network drivers and the internal option](https://docs.docker.com/engine/network/drivers/bridge/) · how bridge networks are isolated
- Video: [Juice Shop local setup walkthrough (Sonal)](https://www.youtube.com/watch?v=igYCCo-Yl5E) · installing and opening it locally
- Video: [OWASP Juice Shop walkthrough (Tech with Marco)](https://www.youtube.com/watch?v=RYzbA72sbv8) · solving challenges step by step
:::

### Testing tools: Burp Suite, ZAP, curl and browser developer tools

::: plain
To check a letter for tampering you want to see it before it is posted and after it arrives, and to be able to change a line and post it again to see what happens. An intercepting proxy is that post office window for web traffic: it sits between your browser and the server, shows every request and response, lets you edit one and resend it. Browser developer tools and `curl` are the lighter versions of the same idea.
:::

**The toolset.**

| Tool | What it does | Cost and status here |
|---|---|---|
| **Browser developer tools** | Network tab (every request with headers, timing, payload), Application tab (cookies, storage), Console, "Copy as cURL" | Built in. Not driven here: no browser session was automated for this section |
| **`curl`** | Sends any request from the terminal; scriptable; the basis of replay | Installed; used throughout |
| **Burp Suite** (PortSwigger) | Intercepting proxy, Repeater (resend edited requests), Intruder, Scanner (Pro), Decoder | Community edition is free; **not installed here, not run** |
| **OWASP ZAP** | Free, open-source intercepting proxy and automated scanner; has a Docker image and CI-friendly baseline scan | **Not installed here, not run** |
| **mitmproxy** | Scriptable proxy for terminal and Python use | Not installed here |

**`curl` as a replay tool.** A tester's core loop is: capture a request, change one thing, resend, compare. With `curl`:

```bash
curl -i http://127.0.0.1:PORT/api/items?id=7                     # look at the full response, headers included
curl -s -H "Authorization: Bearer TOKEN" URL                      # send a credential
curl -s -X PATCH -H "Content-Type: application/json" -d '{"email":"x@example.test"}' URL   # change method and body
curl -s -D - -o /dev/null URL                                      # show only the headers
curl -s --cookie "sid=VALUE" URL                                   # send a cookie
```

In Chrome, Edge and Firefox, right-click a request in the Network tab and choose **Copy as cURL** to get exactly what the browser sent, then edit and replay it in the terminal. That is how most of the demos in this section were driven (with `curl` or a short Python client) against the toy apps on `127.0.0.1`.

**What an intercepting proxy does, built and run.** Burp and ZAP could not be run here, so to show the mechanism honestly I wrote a 20-line HTTP proxy in Python that forwards requests to a toy app, both on `127.0.0.1`, and logs what passes. I sent one request through it with `curl -x` (the proxy option), then replayed it with one header and one parameter changed. Port numbers are replaced with `APP`:

```text
== curl through the proxy
{"path": "/api/items?id=7", "user": "anonymous"}
== replay with one header and one parameter changed
{"path": "/api/items?id=8", "user": "alice"}
== what the proxy saw
-> GET http://127.0.0.1:APP/api/items?id=7  headers: ['Accept', 'Host', 'User-Agent']
<- 200 {"path": "/api/items?id=7", "user": "anonymous"}
-> GET http://127.0.0.1:APP/api/items?id=8  headers: ['Accept', 'Host', 'User-Agent', 'X-User']
<- 200 {"path": "/api/items?id=8", "user": "alice"}
```

This is the essence of Burp's **Proxy** (observe) and **Repeater** (edit and resend). A real tool adds a user interface, HTTPS interception and history search. Burp and ZAP are both a **man in the middle** for your own browser: the browser is configured to use the proxy (by default `127.0.0.1:8080` for both Burp and ZAP as I remember them, but check the setup screen), and for HTTPS you install the tool's own **certificate authority** into the browser so it accepts the proxy's certificates. Only ever do that in a separate browser profile used for testing, and remove the certificate afterwards, since anyone holding that CA's key could intercept your traffic.

**A basic testing workflow against your own lab app** (using the approach, not commands I ran):

1. Configure a dedicated browser profile to use the proxy, and browse the whole application normally so the proxy records the **site map**.
2. Read the history: which requests carry ids, tokens, file names, URLs and JSON bodies? These are the inputs to test.
3. Send interesting requests to **Repeater**. Change one thing at a time: the id (broken access control), a quote in a parameter (injection), another user's token (horizontal escalation), an extra JSON field (mass assignment), the method.
4. Compare responses (status, length, content). A different length for the same request with a different id is a signal.
5. Use an automated scan as a supplement, not a replacement. ZAP's Docker image includes a baseline scan for CI use, described in its documentation as `zap-baseline.py -t URL`; **not run here**, so check the current usage on the ZAP Docker page. Point scanners only at your own lab targets.
6. Write up: request, response, impact, fix.

**Legal and safety limits for scanners.** Active scanners send many attack-like requests, which can corrupt data, trigger alerts and lock accounts. Run them only against targets you own or are authorised in writing to test, on a non-production copy where possible, and never against a site because it "looks weak".

> **Pitfall:** Forgetting that the proxy sees your real traffic too. Use a separate browser profile for testing, so your email, banking and work sessions never pass through a tool or leak into saved history.

> **Pitfall:** Running a scanner once and reading "no high findings" as a clean bill. Unauthenticated scans see only the login page; configure authenticated scans, and add manual authorisation tests.

> **Tip:** Save the replayable requests for each fixed bug as regression tests. A bug you fixed once and reintroduced later is a very common finding.

::: deeper
**Proxy details.** For plain HTTP a proxy receives the absolute URL in the request line (as in the log above). For HTTPS the browser sends `CONNECT host:443`, and a tool that intercepts TLS terminates the connection with a certificate it generates on the fly, signed by its own CA, then opens a second TLS connection to the real server. Certificate pinning in mobile apps defeats this on purpose; testers then use instrumentation on their own test device.

**Intruder and fuzzing.** Burp's Intruder (rate-limited in the Community edition) and ZAP's fuzzer substitute lists of values into a position in a request; useful for testing rate limits and enumerations on your own lab. Used against a real login they become credential guessing, which is illegal without permission.

**Reading developer tools well.** The **Network** tab shows `Set-Cookie` headers and attributes, CORS failures (the console explains the blocked read), CSP violations, redirects and request timing. The **Application** tab shows cookies with their `HttpOnly`, `Secure` and `SameSite` flags, plus local and session storage (where tokens should not be). The **Security** or **Issues** panels flag mixed content and certificate problems.

**Automation.** The same flows can be scripted with `curl`, Python `requests`, or a headless browser test tool. Putting a few authorisation and header checks in your normal test suite is often worth more than an occasional scan.

**Certification and careers.** The PortSwigger academy's certification ("Burp Suite Certified Practitioner") and the free learning path are well regarded for web testing roles; the OSCP and similar are broader. Certifications show practice, but a written portfolio of lab write-ups shows it better.

> **Interview:** "Walk me through how you would test an API for IDOR." Log in as two users, capture a request that reads or changes an object belonging to user A, replay it with user B's token, and compare the response. Repeat for each object type and each method (read, update, delete), and for function-level access with a normal user on admin routes. I would automate these as regression tests.

> **Interview:** "What does an intercepting proxy do and why do you install its certificate?" It sits between the browser and the server so you can view, edit and replay requests. For HTTPS it has to decrypt and re-encrypt, so it presents certificates signed by its own CA; installing that CA in a test browser profile lets the browser accept them. I would do it only in a separate profile and remove it afterwards.
:::

::: check
?? What is the difference between Burp's Proxy and Repeater?
The proxy sits in the path and lets you observe and intercept live traffic from the browser. Repeater takes a captured request that you edit and send again as many times as you like, so you can compare responses.

?? How can `curl` reproduce a request you saw in the browser?
Use "Copy as cURL" in the browser's network tab to get the exact method, headers, cookies and body, then edit and run it in a terminal.

?? Why is running an automated scanner against a website you do not own a problem even if you "just want to check"?
Active scanning sends attack-like requests without authorisation, which can be illegal, can disrupt the service, and may be treated as an attack. Only scan systems you own or have written permission to test.
:::

::: resources
- Docs: [Burp Suite documentation](https://portswigger.net/burp/documentation/desktop) · getting started, Proxy, Repeater and the rest
- Docs: [Burp Suite Community edition download](https://portswigger.net/burp/communitydownload) · the free edition
- Docs: [ZAP documentation](https://www.zaproxy.org/docs/) · getting started, desktop and automation
- Docs: [ZAP in Docker](https://www.zaproxy.org/docs/docker/) · the images and baseline scan usage for CI
- Docs: [curl: everything curl](https://everything.curl.dev/) · the free book on every option
- Docs: [Chrome DevTools: network features](https://developer.chrome.com/docs/devtools/network) · capturing and inspecting requests
- Docs: [OWASP Web Security Testing Guide](https://owasp.org/www-project-web-security-testing-guide/) · the methodical test checklist
- Video: [Testing for IDORs using Burp Suite (PortSwigger)](https://www.youtube.com/watch?v=7U8pfuqpuBQ) · Repeater and two accounts in practice
- Video: [OWASP ZAP tutorial for beginners (KodeKloud)](https://www.youtube.com/watch?v=fK2jHKFtWoo) · first scan with a hands-on lab
:::

## Wrap-up

### Cheat sheet

| Risk | Root cause and the fix |
|---|---|
| SQL injection | User text pasted into SQL. Use parameters (`?`, `%s`, `:name`); allow-list table, column and sort names |
| Command injection | Input reaches a shell. Avoid the shell, pass an argument list, validate against an allow-list |
| NoSQL injection | Operators smuggled in as objects (`{"$ne": null}`). Check types, use typed query builders |
| Reflected, stored and DOM XSS | Data becomes markup. Encode output for its context, avoid `innerHTML`, sanitise rich text with a library, add a nonce-based CSP |
| CSRF | Browser sends cookies cross-site. `SameSite` cookies, anti-CSRF tokens, `Origin` or `Sec-Fetch-Site` check, no state change on `GET` |
| Clickjacking | Page framed by another site. `Content-Security-Policy: frame-ancestors 'none'` (plus `X-Frame-Options: DENY`) |
| SSRF | Server fetches attacker URLs. Allow-list, validate the resolved IP (`is_global`), no redirects, IMDSv2, egress filtering |
| Path traversal | `../` in a file name. Resolve the path and check it is inside the base folder, or use ids |
| Unsafe file upload | Client picks name, type, location. Random stored name, extension allow-list, size limit, separate origin, `nosniff` |
| IDOR / BOLA | No ownership check. Check owner or tenant on every access in one central layer, test with two users |
| Mass assignment | Body bound onto the object. Allow-list writable fields or use an input schema, reject unknown fields |
| Missing rate limit | Unlimited requests. `429` with `Retry-After`, limits per identity and route, size and page caps |
| Open CORS | `Origin` reflected with credentials. Exact allow-list, `Vary: Origin`, never `*` with cookies |
| Security headers | HSTS, CSP, `nosniff`, `Referrer-Policy`, `Permissions-Policy`; set at the edge; `X-XSS-Protection: 0` |
| Insecure deserialisation | Loader rebuilds arbitrary classes. Use JSON, Avro or Parquet plus schema; never unpickle untrusted bytes |
| XXE | Parser resolves external entities. Disable DTDs and external entities, or use a hardened parser |
| Supply chain | Unknown, unpinned or tampered components. Lock files, hashes, private mirror, SBOM, signed provenance (SLSA) |
| Leaked secrets | Keys in git. Pre-commit and push protection, history scan, revoke and rotate first |
| Lists to quote | OWASP Top 10 2025 (and 2021) for web, OWASP API Security Top 10 2023 for APIs |

### Practice

::: try
**1. Fix the injectable function (interview classic).** A colleague wrote `orders_for(customer, sort)` that builds `select id, status from orders where customer = '...' order by ...` with an f-string. Rewrite it so the customer is a parameter and the sort column can only be `id` or `status`, then show what happens with the inputs `x' or '1'='1` and `id; drop table orders`.
:::

?? A solution to 1

```python
import sqlite3
db = sqlite3.connect(":memory:")
db.executescript("create table orders(id integer primary key, customer text, status text); insert into orders values (1,'asha','PAID'),(2,'ben','PENDING'),(3,'asha','SHIPPED');")

def orders_for(customer, sort="id"):
    allowed = {"id": "id", "status": "status"}
    col = allowed.get(sort, "id")
    return db.execute(f"select id, status from orders where customer = ? order by {col}", (customer,)).fetchall()

print(orders_for("asha"))
print(orders_for("asha", "status"))
print(orders_for("x' or '1'='1"))
print(orders_for("asha", "id; drop table orders"))
print(db.execute("select count(*) from orders").fetchone())
# Output (I ran this):
# [(1, 'PAID'), (3, 'SHIPPED')]
# [(1, 'PAID'), (3, 'SHIPPED')]
# []
# [(1, 'PAID'), (3, 'SHIPPED')]
# (3,)
```

The customer is a bound value, so the odd string simply matches no customer. The sort key is looked up in a dictionary and unknown values fall back to `id`, so the only words that ever reach the SQL are the ones you wrote. The table still has 3 rows afterwards. In an interview, say why `?` cannot be used for the column, and mention least-privilege database accounts.

::: try
**2. Review this handler.** Find every security problem (there are at least five) and say how to fix each.

```python
@app.route("/api/profile/<user_id>", methods=["GET", "PUT"])
def profile(user_id):
    if not session.get("logged_in"):
        abort(401)
    user = db.query(f"select * from users where id = {user_id}")
    if request.method == "PUT":
        user.update(request.json)
        db.save(user)
    resp = jsonify(user)
    resp.headers["Access-Control-Allow-Origin"] = request.headers.get("Origin")
    resp.headers["Access-Control-Allow-Credentials"] = "true"
    return resp
```
:::

?? Answer to 2
(This is a code-reading exercise; I did not run it.) (1) SQL injection: `user_id` is pasted into the query; use a parameter. (2) IDOR: any logged-in user can read or change any `user_id`; compare it with the session's user (or require an admin role) and return `404` otherwise. (3) Mass assignment: `user.update(request.json)` lets a client set `role`, `is_admin` or `password_hash`; allow-list writable fields or validate with a schema. (4) Excessive data exposure: `jsonify(user)` returns the whole row including the password hash; return an explicit response model. (5) CORS reflects any `Origin` with credentials allowed, so any site can read the response in the victim's browser; use an exact allow-list. (6) The `PUT` changes state with a cookie session and no CSRF token or `Origin` check. (7) `session.get("logged_in")` is authentication only, with no authorisation. Bonus: no rate limit, no audit log of profile changes.

::: try
**3. Write an SSRF-safe URL check.** Write `is_allowed(url, allowed_hosts=None)` that returns `True` only for `http` or `https` URLs whose host resolves only to globally routable addresses, and optionally only for hosts in an allow-list. Test it on `https://example.com/`, `http://127.0.0.1:8000/`, `http://localhost/admin`, `http://169.254.169.254/latest/meta-data/`, `ftp://example.com/`, `http://0x7f.1/` and `https://example.com@127.0.0.1/`. Then explain what it does not protect against.
:::

?? A solution to 3

```python
import ipaddress, socket
from urllib.parse import urlparse

def is_allowed(url, allowed_hosts=None):
    p = urlparse(url)
    if p.scheme not in ("http", "https") or not p.hostname:
        return False
    if allowed_hosts is not None and p.hostname not in allowed_hosts:
        return False
    try:
        infos = socket.getaddrinfo(p.hostname, p.port or 443, type=socket.SOCK_STREAM)
    except socket.gaierror:
        return False
    return all(ipaddress.ip_address(i[4][0]).is_global for i in infos)
# Output (I ran this; the checker only resolves names, it never connects):
# True https://example.com/
# False http://127.0.0.1:8000/
# False http://localhost/admin
# False http://169.254.169.254/latest/meta-data/
# False ftp://example.com/
# False http://0x7f.1/
# False https://example.com@127.0.0.1/
# False    (the allow-list call for example.com with allowed_hosts={"api.partner.test"})
```

The last URL is the "userinfo" trick: the real host is `127.0.0.1`, and `urlparse` reports it correctly, so the address check rejects it. What the function does **not** do: it validates at one moment, so a DNS answer can change before you connect (rebinding; connect to the address you validated), it does not stop redirects (validate each hop or disable redirects), and it says nothing about what the fetched content does. It also needs the network-level controls (egress rules, IMDSv2) as a second layer.

::: try
**4. Read these response headers and say what is wrong.**

```text
HTTP/1.1 200 OK
Set-Cookie: sid=abc123; Path=/
Access-Control-Allow-Origin: *
Access-Control-Allow-Credentials: true
Content-Security-Policy: script-src * 'unsafe-inline'
X-XSS-Protection: 1; mode=block
```
:::

?? Answer to 4
(A reading exercise, not run.) The session cookie lacks `HttpOnly`, `Secure` and `SameSite`, so scripts can read it, it can travel over plain HTTP, and it is sent on cross-site requests (CSRF risk). `Access-Control-Allow-Origin: *` cannot be combined with credentials (browsers reject it), which suggests the server may be "fixed" later by reflecting the origin; use an exact allow-list. The CSP `script-src * 'unsafe-inline'` allows scripts from anywhere and inline script, so it gives no XSS protection; use a nonce-based policy with `object-src 'none'; base-uri 'none'`. `X-XSS-Protection: 1; mode=block` is obsolete, and the OWASP cheat sheet recommends `0`. Missing entirely: HSTS, `X-Content-Type-Options: nosniff`, `frame-ancestors`, `Referrer-Policy`.

### What comes next

You can now explain the main web attack classes and their fixes, review a handler for access control and injection mistakes, set headers, CORS and cookies deliberately, reason about parsers and the supply chain, and build a safe practice lab. The next section, **Network security and defence**, moves below the application: firewalls and their rules, intrusion detection and prevention, VPNs, segmentation and the monitoring that turns logs into alerts. It connects back to this section at several points: a WAF is a network-layer control aimed at the flaws you just studied, egress filtering is what limits SSRF, and the logs from your web application are the raw material for detection.
