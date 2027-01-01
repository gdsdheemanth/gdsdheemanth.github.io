Object.assign(FIGS, {
secfund_cia:{ t:"The CIA triad and the three AAA questions", cap:"Every control protects at least one of the three goals on top. Every access request passes through the three questions below, in order, and the answers are recorded.",
  svg:S("secfund1", 250, "Three boxes for confidentiality, integrity and availability above a flow of authentication, authorisation and accounting",
    T(380, 22, "What we want to protect (the CIA triad)", "b", "middle") +
    B(40, 36, 200, 62, "sp", ["Confidentiality", "only the right people read"]) +
    B(280, 36, 200, 62, "okf", ["Integrity", "unchanged and genuine"]) +
    B(520, 36, 200, 62, "ka", ["Availability", "usable when needed"]) +
    T(380, 136, "Who may do what (AAA), for every request", "b", "middle") +
    B(40, 150, 200, 62, "box", ["Authentication", "who are you?"]) +
    B(280, 150, 200, 62, "box", ["Authorisation", "what may you do?"]) +
    B(520, 150, 200, 62, "box", ["Accounting", "what did you do?"]) +
    A("secfund1", "M240 181 L278 181") + A("secfund1", "M480 181 L518 181") +
    T(380, 238, "Authentication never implies authorisation: check both on every request", "sm", "middle")) },

secfund_dfd:{ t:"Data-flow diagram of ShopSphere with trust boundaries", cap:"Browser, web app, orders database and payment provider. The dashed lines are trust boundaries: threats cluster where data crosses them, so each crossing needs validation, authentication and authorisation.",
  svg:S("secfund2", 270, "A data-flow diagram: a browser outside the internet boundary sends requests to a web app, which uses an orders database and calls a payment provider; two dashed lines mark trust boundaries",
    '<path class="dash" d="M190 16 L190 254"/>' + '<path class="dash" d="M470 16 L470 254"/>' +
    T(100, 14, "Internet (untrusted)", "sm", "middle") + T(330, 14, "ShopSphere network", "sm", "middle") + T(610, 14, "Data tier", "sm", "middle") +
    B(20, 100, 140, 60, "box", ["Browser", "external entity"]) +
    B(250, 100, 160, 60, "sp", ["Web app", "process"]) +
    B(520, 70, 180, 60, "okf", ["Orders DB", "data store"]) +
    B(250, 196, 160, 52, "box", ["Payment provider", "external entity"]) +
    A("secfund2", "M160 122 L248 122") + A("secfund2", "M248 140 L160 140") +
    A("secfund2", "M410 112 L518 100") + A("secfund2", "M518 118 L410 128") +
    A("secfund2", "M330 162 L330 194") +
    T(204, 112, "HTTPS", "sm", "middle") +
    T(520, 150, "SQL", "sm", "middle") +
    T(346, 182, "card token", "sm", "start")) },

secfund_layers:{ t:"Defence in depth: independent layers around the data", cap:"An attacker who passes one ring still faces the next. The layers should fail for different reasons, and at least one of them should detect rather than only block.",
  svg:S("secfund3", 300, "Five nested rounded rectangles: people and process, network, host and workload, application, and data at the centre",
    B(20, 10, 720, 280, "box", []) + T(40, 32, "People and process: training, review, runbooks", "sm", "start") +
    B(50, 44, 660, 230, "fill", []) + T(70, 66, "Network: private subnets, firewalls, no public database", "sm", "start") +
    B(80, 78, 600, 180, "box", []) + T(100, 100, "Host and workload: patching, non-root containers", "sm", "start") +
    B(110, 112, 540, 130, "fill", []) + T(130, 134, "Application: validation, authorisation on every request", "sm", "start") +
    B(140, 146, 480, 84, "okf", ["Data", "encryption, masking, backups, audit logs"]) +
    T(380, 252, "Monitoring and alerts watch every ring", "sm", "middle")) },

secfund_chain:{ t:"Kill chain stages and ATT&CK tactics", cap:"The kill chain (top) is a linear story of an intrusion; break any link and the attack fails. ATT&CK tactics (bottom) are the attacker's goals, not strictly ordered, with techniques underneath.",
  svg:S("secfund4", 250, "Seven kill chain stages in a row, each pointing to example ATT&CK tactics below",
    T(380, 18, "Lockheed Martin kill chain", "b", "middle") +
    B(9, 30, 94, 54, "sp", ["Recon", "research"]) + B(117, 30, 94, 54, "sp", ["Weaponise", "build payload"]) +
    B(225, 30, 94, 54, "sp", ["Deliver", "email, link"]) + B(333, 30, 94, 54, "sp", ["Exploit", "use the flaw"]) +
    B(441, 30, 94, 54, "sp", ["Install", "persistence"]) + B(549, 30, 94, 54, "sp", ["C2", "call home"]) +
    B(657, 30, 94, 54, "sp", ["Objectives", "steal, destroy"]) +
    A("secfund4", "M103 57 L115 57") + A("secfund4", "M211 57 L223 57") + A("secfund4", "M319 57 L331 57") +
    A("secfund4", "M427 57 L439 57") + A("secfund4", "M535 57 L547 57") + A("secfund4", "M643 57 L655 57") +
    T(380, 128, "MITRE ATT&CK Enterprise tactics (matrix v20.2, 15 tactics)", "b", "middle") +
    B(9, 140, 118, 44, "box", ["Reconnaissance", "Resource Dev."]) +
    B(137, 140, 118, 44, "box", ["Initial Access", "Execution"]) +
    B(265, 140, 118, 44, "box", ["Persistence", "Privilege Esc."]) +
    B(393, 140, 118, 44, "box", ["Stealth", "Def. Impairment"]) +
    B(521, 140, 118, 44, "box", ["Cred. Access", "Discovery"]) +
    B(649, 140, 102, 44, "box", ["Lateral Mvmt", "Collection"]) +
    B(200, 196, 160, 40, "box", ["Command and Control"]) +
    B(380, 196, 160, 40, "box", ["Exfiltration", "Impact"])) },
});
