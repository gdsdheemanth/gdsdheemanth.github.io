Object.assign(FIGS, {
websec_flow:{ t:"Where each web attack class lands on the path of a request", cap:"Follow one request from the browser to the data. Attacks against the user's browser (top row) are stopped by output encoding, cookie rules and headers. Attacks against the server's own behaviour (middle) are stopped by authorisation and validation. Attacks on whatever interprets the data (bottom) are stopped by keeping data and commands separate.",
  svg:S("websec1", 330, "Three columns: browser, web application, and back-end interpreters. Attack classes are listed under each with the main defence",
    B(20, 30, 200, 56, "box", ["Browser", "runs the page, holds cookies"]) +
    B(280, 30, 200, 56, "sp", ["Web application", "your code, one trust boundary"]) +
    B(540, 30, 200, 56, "okf", ["Back ends", "database, shell, parser, URLs"]) +
    A("websec1", "M220 58 L278 58") + A("websec1", "M480 58 L538 58") +
    T(120, 112, "Attacks on the user", "b", "middle") + T(380, 112, "Attacks on the logic", "b", "middle") + T(640, 112, "Attacks on the interpreter", "b", "middle") +
    B(20, 124, 200, 46, "box", ["XSS, CSRF, clickjacking"]) +
    B(20, 176, 200, 46, "box", ["Open CORS, missing headers"]) +
    B(280, 124, 200, 46, "box", ["IDOR, broken access control"]) +
    B(280, 176, 200, 46, "box", ["Mass assignment, no rate limit"]) +
    B(540, 124, 200, 46, "box", ["SQL, NoSQL, command"]) +
    B(540, 176, 200, 46, "box", ["SSRF, XXE, deserialization"]) +
    T(120, 250, "Defence: encode output,", "sm", "middle") + T(120, 266, "SameSite, CSP, headers", "sm", "middle") +
    T(380, 250, "Defence: check the owner", "sm", "middle") + T(380, 266, "and allowed fields every time", "sm", "middle") +
    T(640, 250, "Defence: parameters, allow-lists,", "sm", "middle") + T(640, 266, "safe parsers, no shell", "sm", "middle") +
    T(380, 312, "Supply chain and build process sit underneath all three columns", "sm", "middle")) },

websec_sqli:{ t:"Why a parameterised query stops SQL injection", cap:"Left: the input is pasted into the SQL text, so the database cannot tell your code from the attacker's. Right: the SQL text is sent with placeholders and the values travel separately, so a value can never become syntax.",
  svg:S("websec2", 250, "Two panels: string concatenation mixes code and data into one query text; a parameterised query sends the query text and the values separately",
    B(20, 20, 340, 210, "box", []) + T(190, 42, "String building (vulnerable)", "b", "middle") +
    B(40, 56, 300, 40, "box", ["query = \"... name='\" + u + \"'\""]) +
    T(190, 122, "u = admin' or '1'='1", "mono", "middle") +
    A("websec2", "M190 98 L190 140") +
    B(40, 142, 300, 40, "sp", ["... name='admin' or '1'='1'"]) +
    T(190, 206, "one text: the quote ended the string", "sm", "middle") +
    B(400, 20, 340, 210, "box", []) + T(570, 42, "Parameterised (safe)", "b", "middle") +
    B(420, 56, 140, 40, "box", ["... name = ?"]) + B(580, 56, 140, 40, "okf", ["the value", "admin' or '1'='1"]) +
    A("websec2", "M490 98 L490 140") + A("websec2", "M650 98 L570 140") +
    B(420, 142, 300, 40, "okf", ["compare name with this exact text"]) +
    T(570, 206, "two channels: data stays data", "sm", "middle")) },

websec_csrf:{ t:"Cross-site request forgery and the three defences", cap:"The browser attaches the bank's cookie to any request sent to the bank, whichever page triggered it. The bank refuses the forged request because it lacks the secret token, carries a foreign Origin, or the cookie is not sent cross-site (SameSite).",
  svg:S("websec3", 290, "Sequence: the user is logged in to a bank, visits an evil page, the page makes the browser send a request to the bank with the cookie, and the bank checks token, origin and SameSite",
    B(20, 20, 170, 48, "box", ["Evil page", "other origin"]) + B(295, 20, 170, 48, "sp", ["User's browser", "holds the bank cookie"]) + B(570, 20, 170, 48, "okf", ["Bank server", "trusts the cookie"]) +
    '<path class="dash" d="M105 70 L105 270"/><path class="dash" d="M380 70 L380 270"/><path class="dash" d="M655 70 L655 270"/>' +
    A("websec3", "M105 100 L378 100") + T(242, 92, "1. page makes form or image request", "sm", "middle") +
    A("websec3", "M380 140 L653 140", "acc") + T(517, 132, "2. POST /transfer + cookie (automatic)", "sm", "middle") +
    T(655, 166, "3. three checks:", "b", "middle") +
    T(655, 184, "CSRF token present?", "sm", "middle") + T(655, 200, "Origin header is own site?", "sm", "middle") + T(655, 216, "SameSite cookie sent at all?", "sm", "middle") +
    A("websec3", "M653 244 L382 244", "acc") + T(517, 236, "4. 403, nothing changed", "sm", "middle") +
    T(380, 276, "Attacker cannot read the token: the same-origin policy hides the bank's pages", "sm", "middle")) },

websec_pipeline:{ t:"Security checks along a CI/CD pipeline", cap:"Each stage catches a different kind of problem, and earlier checks are cheaper to act on. A check that only reports and never blocks, or that nobody reads, does not count as a control.",
  svg:S("websec4", 250, "Five pipeline stages from commit to run, each with the security checks that belong there",
    B(10, 30, 136, 56, "box", ["Commit", "pre-commit hook"]) + B(158, 30, 136, 56, "box", ["Pull request", "review"]) + B(306, 30, 136, 56, "sp", ["Build", "compile and test"]) + B(454, 30, 136, 56, "ka", ["Staging", "deploy a copy"]) + B(602, 30, 146, 56, "okf", ["Production", "run and watch"]) +
    A("websec4", "M146 58 L156 58") + A("websec4", "M294 58 L304 58") + A("websec4", "M442 58 L452 58") + A("websec4", "M590 58 L600 58") +
    T(78, 118, "secrets scan", "sm", "middle") + T(78, 134, "lint", "sm", "middle") +
    T(226, 118, "code review", "sm", "middle") + T(226, 134, "SAST", "sm", "middle") + T(226, 150, "dependency scan", "sm", "middle") +
    T(374, 118, "SBOM", "sm", "middle") + T(374, 134, "sign artifact", "sm", "middle") + T(374, 150, "provenance", "sm", "middle") + T(374, 166, "pinned base image", "sm", "middle") +
    T(522, 118, "DAST scan", "sm", "middle") + T(522, 134, "authorisation tests", "sm", "middle") + T(522, 150, "config checks", "sm", "middle") +
    T(675, 118, "WAF and alerts", "sm", "middle") + T(675, 134, "log review", "sm", "middle") + T(675, 150, "patch within an SLA", "sm", "middle") +
    T(380, 210, "Shift left: the earlier a flaw is found, the cheaper it is to fix", "sm", "middle") +
    T(380, 232, "but keep the right-hand checks too: no tool finds everything", "sm", "middle")) },
});
