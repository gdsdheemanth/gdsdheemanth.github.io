/* mcp: Model Context Protocol and agent interoperability, original drawings */
Object.assign(FIGS, {

mcp_arch:{ t:"Hosts, clients and servers", cap:"The host is the AI application the user works in. It creates one MCP client per server it uses, and each client talks to exactly one server. Local servers run as subprocesses over stdio; remote servers are reached over Streamable HTTP. The host alone decides what reaches the model and what needs the user's approval.", svg:S("mcp1", 300, "A host containing the model loop, a permission layer and three MCP clients; each client connects to one server, two local over stdio and one remote over HTTP",
  B(20, 20, 330, 260, "box", [""]) + T(40, 44, "Host: IDE, chat app or your agent", "b") +
  B(40, 60, 140, 60, "ka", ["Model loop", "tools in prompt"]) +
  B(200, 60, 130, 60, "st", ["Permissions", "consent, audit"]) +
  B(40, 140, 290, 36, "sp", ["MCP client 1"], false) +
  B(40, 186, 290, 36, "sp", ["MCP client 2"], false) +
  B(40, 232, 290, 36, "sp", ["MCP client 3"], false) +
  B(470, 130, 270, 56, "fill", ["Warehouse server", "local subprocess"]) +
  B(470, 40, 270, 56, "fill", ["Git server", "local subprocess"]) +
  B(470, 220, 270, 56, "pr", ["Trino server", "remote, OAuth"]) +
  A("mcp1", "M330 158 L464 72") + T(385, 100, "stdio", "sm", "end") +
  A("mcp1", "M330 204 L464 160") + T(400, 167, "stdio", "sm", "middle") +
  A("mcp1", "M330 250 L464 248", "acc") + T(400, 242, "Streamable HTTP", "sm", "middle") +
  T(605, 18, "one client per server, JSON-RPC 2.0", "sm", "middle")) },

mcp_mrtr:{ t:"Asking the user mid-call: multi round-trip requests", cap:"Since the 2026-07-28 revision a server never sends a request to the client. When it needs input it answers the tool call with an input_required result and an opaque, integrity-protected requestState. The client asks the user, then retries the same call with a new id, the answers and the echoed state. Any server replica can finish the call.", svg:S("mcp2", 320, "Sequence: client calls a tool, server returns input_required with an elicitation request, the client asks the user, then retries with input responses and the server completes",
  B(20, 20, 140, 40, "ka", ["User"], true) + B(310, 20, 140, 40, "sp", ["MCP client"], true) + B(600, 20, 140, 40, "fill", ["MCP server"], true) +
  '<path class="ln dash" d="M90 60 L90 306 M380 60 L380 306 M670 60 L670 306"/>' +
  A("mcp2", "M380 90 L664 90") + T(525, 84, "1. tools/call id 1", "sm", "middle") +
  A("mcp2", "M670 130 L386 130", "kac") + T(525, 124, "2. input_required + requestState", "sm", "middle") +
  A("mcp2", "M380 170 L96 170") + T(235, 164, "3. show form", "sm", "middle") +
  A("mcp2", "M90 205 L374 205", "kac") + T(235, 199, "4. accept, values", "sm", "middle") +
  A("mcp2", "M380 245 L664 245") + T(525, 239, "5. tools/call id 2 + answers + state", "sm", "middle") +
  A("mcp2", "M670 285 L386 285", "acc") + T(525, 279, "6. complete result", "sm", "middle")) },

mcp_auth:{ t:"Authorization for a remote MCP server", cap:"The MCP server is an OAuth resource server. A first request without a token gets a 401 that points to its protected resource metadata, which names the authorization server. The client runs an authorization code flow with PKCE and a resource parameter, so the token is bound to this server. The server checks the audience and never forwards the token downstream; it uses its own credentials there.", svg:S("mcp3", 320, "Client gets 401 from MCP server, reads resource metadata, gets a token from the authorization server with PKCE and resource, then calls the server, which uses its own database role for PostgreSQL",
  B(15, 20, 150, 50, "st", ["Authorization", "server (IdP)"]) +
  B(205, 20, 150, 50, "sp", ["MCP client", "in the host"]) +
  B(395, 20, 170, 50, "fill", ["MCP server", "checks audience"]) +
  B(595, 20, 150, 50, "pr", ["PostgreSQL", "own role, Vault secret"]) +
  '<path class="ln dash" d="M90 70 L90 300 M280 70 L280 300 M480 70 L480 300 M670 70 L670 300"/>' +
  A("mcp3", "M280 100 L474 100") + T(380, 93, "1. call, no token", "sm", "middle") +
  A("mcp3", "M480 135 L286 135", "kac") + T(380, 128, "2. 401 + metadata URL", "sm", "middle") +
  A("mcp3", "M280 170 L96 170") + T(185, 163, "3. code + PKCE + resource", "sm", "middle") +
  A("mcp3", "M90 205 L274 205", "kac") + T(185, 198, "4. token for this server", "sm", "middle") +
  A("mcp3", "M280 240 L474 240", "acc") + T(380, 233, "5. Bearer, aud = this server", "sm", "middle") +
  A("mcp3", "M480 275 L664 275") + T(575, 268, "6. own credentials", "sm", "middle") +
  T(575, 300, "user's token never passed on", "sm", "middle")) },

mcp_a2a:{ t:"MCP and A2A side by side", cap:"MCP connects one agent to tools and data: the server is a capability the agent controls. A2A connects agents to other agents: the remote agent is an opaque peer with its own model, tools and policies, reached through its Agent Card. Most real systems use both.", svg:S("mcp4", 290, "An orchestrator agent uses MCP to reach a database server and a files server, and A2A to reach a remote billing agent, which itself uses MCP for its own tools",
  B(40, 110, 200, 70, "ka", ["Data platform agent", "your orchestrator"]) +
  B(40, 230, 200, 46, "fill", ["Warehouse MCP server"], false) +
  B(40, 10, 200, 46, "fill", ["Lineage MCP server"], false) +
  A("mcp4", "M140 180 L140 224") + T(150, 206, "MCP: tools/call", "sm") +
  A("mcp4", "M140 110 L140 62") + T(150, 90, "MCP: resources/read", "sm") +
  B(500, 110, 220, 70, "st", ["Billing agent", "other team, other stack"]) +
  A("mcp4", "M240 145 L494 145", "acc") + T(367, 136, "A2A: SendMessage", "sm", "middle") + T(367, 166, "task, artifacts", "sm", "middle") +
  B(500, 10, 220, 46, "sp", ["Agent Card", "/.well-known/agent-card.json"]) +
  A("mcp4", "M610 110 L610 62", "ln dash") + T(620, 90, "discovered first", "sm") +
  B(500, 230, 220, 46, "fill", ["its own MCP servers"], false) +
  A("mcp4", "M610 180 L610 224") + T(620, 206, "hidden from caller", "sm")) },

mcp_agui:{ t:"AG-UI: one event stream between agent and front end", cap:"The front end posts the run input (messages, state, tools). The backend answers with a stream of typed events: lifecycle, text messages, tool calls and state. The front end folds each event into what the user sees, so text, tool cards and state panels update while the agent works.", svg:S("mcp5", 290, "Front end posts run input to the agent backend, which streams back lifecycle, text message, tool call and state events",
  B(20, 20, 170, 250, "sp", ["Front end", "folds events into", "UI state"], true) +
  B(570, 20, 170, 250, "fill", ["Agent backend", "model + MCP tools"], true) +
  A("mcp5", "M196 52 L564 52") + T(380, 44, "POST run input: messages, state, tools", "sm", "middle") +
  A("mcp5", "M564 100 L196 100", "acc") + T(380, 92, "RUN_STARTED ... RUN_FINISHED", "mono", "middle") +
  A("mcp5", "M564 140 L196 140", "acc") + T(380, 132, "STATE_SNAPSHOT, STATE_DELTA", "mono", "middle") +
  A("mcp5", "M564 180 L196 180", "acc") + T(380, 172, "TOOL_CALL_START, ARGS, END, RESULT", "mono", "middle") +
  A("mcp5", "M564 220 L196 220", "acc") + T(380, 212, "TEXT_MESSAGE_START, CONTENT, END", "mono", "middle") +
  T(380, 258, "events arrive as server-sent events, one JSON object each", "sm", "middle")) },

mcp_ap2:{ t:"AP2 in one picture: open mandate, closed mandate, checks", cap:"The user approves an open mandate that sets limits. The agent later closes it for one concrete cart and signs that with its own key. The credential provider and the merchant each check the signatures and the limits before any money moves. The sketch follows the human-not-present flow described in the AP2 documentation.", svg:S("mcp6", 212, "Five steps from the user approving an open mandate to the merchant verifying the closed mandate and sending receipts",
  B(10, 20, 130, 72, "ka", ["1. User approves", "open mandate"], true) + A("mcp6", "M142 56 L158 56") +
  B(160, 20, 130, 72, "fill", ["2. Agent shops", "builds a cart"], true) + A("mcp6", "M292 56 L308 56") +
  B(310, 20, 130, 72, "sp", ["3. Agent closes", "one cart"], true) + A("mcp6", "M442 56 L458 56") +
  B(460, 20, 130, 72, "st", ["4. Provider", "checks, token"], true) + A("mcp6", "M592 56 L608 56") +
  B(610, 20, 130, 72, "okf", ["5. Merchant", "checks, charges"], true) +
  T(75, 112, "user key signs", "sm", "middle") + T(225, 112, "merchant signs cart", "sm", "middle") + T(375, 112, "agent key signs", "sm", "middle") +
  T(525, 112, "payment mandate", "sm", "middle") + T(675, 112, "checkout mandate", "sm", "middle") +
  B(10, 140, 280, 54, "box", ["Open mandate", "limits, agent key, expiry"], true) +
  B(310, 140, 280, 54, "box", ["Closed mandate", "payee, amount, bound to the open one"], true) +
  B(610, 140, 130, 54, "okf", ["Receipts", "back to the agent"], true)) },

mcp_discovery:{ t:"How agents find tools, docs and other agents", cap:"Each format answers a different question. The registry lists MCP servers, llms.txt gives models a short map of a documentation site, OpenAPI describes REST operations that can become tools, and an A2A Agent Card describes a remote agent. ACP is archived and now part of A2A.", svg:S("mcp7", 330, "An agent host consults the MCP Registry, llms.txt, OpenAPI and A2A Agent Cards to discover servers, documentation, operations and remote agents; ACP is shown archived into A2A",
  B(20, 100, 170, 100, "sp", ["Agent or host", "needs a capability"], true) +
  B(330, 12, 410, 52, "fill", ["MCP Registry: server.json", "which MCP servers exist, and how to run them"], true) +
  B(330, 82, 410, 52, "fill", ["llms.txt: short map of a docs site", "which pages a model should read"], true) +
  B(330, 152, 410, 52, "fill", ["OpenAPI: REST operations", "which calls can become tools"], true) +
  B(330, 222, 410, 52, "st", ["A2A Agent Card: /.well-known/agent-card.json", "which remote agent can take the task"], true) +
  A("mcp7", "M196 130 L324 40") + A("mcp7", "M196 140 L324 108") + A("mcp7", "M196 160 L324 178") + A("mcp7", "M196 172 L324 248") +
  B(20, 250, 170, 52, "box", ["ACP (archived)", "now part of A2A"], false) + A("mcp7", "M196 276 L324 262", "ln dash")) },

mcp_sampling:{ t:"A server asks for a model completion, with a human in the loop", cap:"A server that needs a model answer returns an input-required result holding a sampling request. The host shows it to the person, who can approve, edit or deny it. Only then does the host call its own model, show the reply for review, and retry the original call with the answer.", svg:S("mcp8", 380, "Sequence: host calls a tool, server returns a sampling request, the person reviews it, the host model answers, the person reviews the reply, the host retries and the server completes",
  B(20, 12, 300, 40, "sp", ["Host (client)"], true) + B(520, 12, 220, 40, "fill", ["MCP server"], true) +
  '<path class="ln dash" d="M170 52 L170 366 M630 52 L630 366"/>' +
  A("mcp8", "M176 82 L624 82") + T(400, 76, "1. tools/call summarize_failure", "sm", "middle") +
  A("mcp8", "M624 118 L176 118", "kac") + T(400, 112, "2. input_required: sampling/createMessage", "sm", "middle") +
  B(40, 140, 260, 40, "ka", ["3. person reviews the prompt", "approve, edit or deny"], false) +
  B(40, 190, 260, 40, "box", ["4. host calls its own model"], false) +
  B(40, 240, 260, 40, "ka", ["5. person reviews the reply"], false) +
  A("mcp8", "M176 306 L624 306") + T(400, 300, "6. tools/call again + inputResponses", "sm", "middle") +
  A("mcp8", "M624 346 L176 346", "acc") + T(400, 340, "7. final result", "sm", "middle")) },

mcp_commerce_map:{ t:"Who answers which question in agentic commerce", cap:"Each layer answers a different question, and the pieces named here come from different groups. A shop may support several. Status follows each project's own pages: ACP is a beta, AP2 an early specification, and Mastercard Agent Pay was not verified.", svg:S("mcp9", 320, "Layers of agentic commerce and the protocols that cover them",
  T(14, 24, "Question", "b") + T(194, 24, "Pieces named in this topic", "b") +
  B(10, 36, 170, 44, "sp", ["What is for sale?"], false) + B(190, 36, 180, 44, "fill", ["OpenAI product feeds", "UCP catalog"]) +
  B(10, 90, 170, 44, "sp", ["What does it cost?"], false) + B(190, 90, 180, 44, "fill", ["ACP checkout_sessions", "UCP checkout"]) +
  B(10, 144, 170, 44, "sp", ["May this agent pay?"], false) + B(190, 144, 180, 44, "ka", ["AP2 mandates", "ACP allowance"]) +
  B(380, 144, 180, 44, "ka", ["Stripe Shared", "Payment Token"]) + B(570, 144, 180, 44, "ka", ["Card network tokens", "Mastercard: not verified"]) +
  B(10, 198, 170, 44, "sp", ["Is the agent known?"], false) + B(190, 198, 180, 44, "st", ["Visa Trusted Agent", "RFC 9421 signature"]) + B(380, 198, 180, 44, "st", ["UCP-Agent profile", "public keys"]) +
  B(10, 252, 170, 44, "sp", ["Pay per request?"], false) + B(190, 252, 180, 44, "pr", ["x402", "HTTP 402 and headers"]) +
  T(570, 66, "carried over REST,", "sm", "middle") + T(570, 82, "MCP or A2A", "sm", "middle")) },

mcp_commerce_flow:{ t:"The teaching checkout: approve, sign, verify", cap:"The agent opens a checkout and asks to complete it. Only the person can approve, and approval produces a signed mandate for that checkout and total. The merchant checks the signature, checkout id, merchant, currency, expiry and limit before it creates an order.", svg:S("mcp10", 340, "Sequence of a checkout with human approval and a signed mandate",
  B(20, 12, 140, 40, "sp", ["Agent"], true) + B(310, 12, 140, 40, "ka", ["Person"], true) + B(600, 12, 140, 40, "fill", ["Merchant API"], true) +
  '<path class="ln dash" d="M90 52 L90 326 M380 52 L380 326 M670 52 L670 326"/>' +
  A("mcp10", "M96 84 L664 84") + T(380, 78, "1. POST /checkout_sessions", "sm", "middle") +
  A("mcp10", "M664 118 L96 118", "kac") + T(380, 112, "2. session cs_001, total 3190", "sm", "middle") +
  A("mcp10", "M96 152 L374 152") + T(235, 146, "3. complete_checkout", "sm", "middle") +
  A("mcp10", "M374 186 L96 186", "acc") + T(235, 180, "4. approve and sign mandate", "sm", "middle") +
  A("mcp10", "M96 222 L664 222") + T(380, 216, "5. /complete + mandate + Idempotency-Key", "sm", "middle") +
  B(470, 238, 270, 40, "st", ["6. verify signature, checkout,", "merchant, expiry, limit"], false) +
  A("mcp10", "M664 306 L96 306", "kac") + T(380, 300, "7. order, or 402 with the reason", "sm", "middle")) },

mcp_registry_layers:{ t:"Discovery in layers: who proves, who lists, who approves", cap:"A name is proven by its owner, listed by a registry, curated by an aggregator, approved by the organisation and enforced by a gateway at call time. Each layer answers a different question, so passing one says nothing about the next.", svg:S("mcp11", 330, "Layers of discovery and approval for MCP servers and agents",
  B(20, 12, 330, 46, "fill", ["1. Namespace owner", "proves a domain or GitHub account"]) +
  B(20, 72, 330, 46, "fill", ["2. Official MCP Registry", "server.json, status, preview"]) +
  B(20, 132, 330, 46, "sp", ["3. Subregistry or marketplace", "ratings, scans, curation in _meta"]) +
  B(20, 192, 330, 46, "ka", ["4. Organisation catalog", "allowlist: server, version, groups"]) +
  B(20, 252, 330, 46, "st", ["5. Gateway or policy layer", "tool filter, limits, approval, logs"]) +
  A("mcp11", "M185 58 L185 70") + A("mcp11", "M185 118 L185 130") + A("mcp11", "M185 178 L185 190") + A("mcp11", "M185 238 L185 250") +
  T(380, 40, "Is this name really theirs?", "sm") + T(380, 100, "What public servers exist?", "sm") +
  T(380, 160, "Is it good, scanned, rated?", "sm") + T(380, 220, "May our agents use it?", "sm") +
  T(380, 280, "May this call run now?", "sm") +
  B(580, 100, 170, 46, "box", ["Agent Cards", "/.well-known/"]) + T(665, 170, "agents are listed", "sm", "middle") + T(665, 186, "the same way", "sm", "middle")) }

});
