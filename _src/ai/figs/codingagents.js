/* codingagents: coding agents, original drawings */
Object.assign(FIGS, {

codingagents_loop:{ t:"The loop inside a coding agent", cap:"The model never touches the repository. It asks for a tool, the harness checks the permission gate, runs the tool, clips the output and sends it back. When the model stops asking for tools, the harness runs the tests itself before it accepts the answer. The step and cost budget wraps the whole loop.",
  svg:S("ca1", 330, "A task goes to the model, which asks for tools; a permission gate checks each call, tools run on the repository, output is clipped and returned; a final test check ends the loop; a budget wraps everything",
  B(20, 50, 120, 56, "fill", ["Task", "issue or prompt"]) +
  B(175, 50, 130, 56, "okf", ["Model", "Messages API"]) +
  B(340, 50, 130, 56, "sp", ["Permission gate", "allow, ask, deny"]) +
  B(505, 50, 120, 56, "ka", ["Tools", "read, edit, test"]) +
  B(640, 50, 100, 56, "box", ["Repo", "git working tree"]) +
  B(505, 150, 120, 50, "box", ["Clip output", "head and tail"]) +
  B(130, 224, 130, 52, "pr", ["Test check", "harness runs tests"]) +
  B(330, 224, 130, 52, "okf", ["Answer", "diff and summary"]) +
  A("ca1", "M140 78 L169 78") + A("ca1", "M305 78 L334 78") + A("ca1", "M470 78 L499 78") + A("ca1", "M625 78 L634 78") +
  A("ca1", "M565 106 L565 144", "ln dash") +
  A("ca1", "M505 175 L270 175 L270 112", "ln dash") +
  A("ca1", "M200 106 L200 218") +
  A("ca1", "M260 250 L324 250") +
  T(388, 168, "result goes back to the model", "sm", "middle") +
  T(215, 150, "no tool asked", "sm", "middle") +
  T(20, 304, "step and cost budget: stop after N model calls or when estimated spend reaches the cap; dashed arrows return results", "sm")) },

codingagents_gate:{ t:"A permission gate by tool risk", cap:"Each tool call is sorted by what it can change. Reads pass, writes show a diff first, shell commands must match an allow list and everything else is denied. A denial is returned to the model as an error result, so it can try another way. Hooks, rule files and sandboxes in real products are richer versions of the same idea.",
  svg:S("ca2", 262, "A tool call goes to a gate that sorts reads to allow, edits to ask with a diff, allow-listed shell commands to allow and other commands to deny",
  B(20, 90, 120, 56, "fill", ["Tool call", "name and input"]) +
  B(190, 90, 130, 56, "sp", ["Gate", "sort by risk"]) +
  B(380, 14, 170, 48, "okf", ["Read tools", "repo_map, search, read"]) +
  B(380, 80, 170, 48, "ka", ["Edit", "show diff, ask reviewer"]) +
  B(380, 146, 170, 48, "box", ["Shell and tests", "allow list only"]) +
  B(380, 212, 170, 40, "box", ["Anything else", "deny"]) +
  B(600, 14, 140, 48, "okf", ["Run"]) +
  B(600, 80, 140, 48, "ka", ["Run if approved"]) +
  B(600, 146, 140, 48, "box", ["Run if listed"]) +
  B(600, 212, 140, 40, "box", ["Error to model"]) +
  A("ca2", "M140 118 L184 118") +
  A("ca2", "M320 104 L350 104 L350 38 L374 38") + A("ca2", "M320 118 L374 104") + A("ca2", "M320 132 L350 132 L350 170 L374 170") + A("ca2", "M320 140 L350 140 L350 232 L374 232") +
  A("ca2", "M550 38 L594 38") + A("ca2", "M550 104 L594 104") + A("ca2", "M550 170 L594 170") + A("ca2", "M550 232 L594 232")) },

codingagents_surfaces:{ t:"Where each product runs", cap:"A dot means the documentation read on 2026-12-23 names that surface. An empty cell means the page read did not name it, not that it does not exist. For Aider the library is a Python API that its docs call unofficial. Cursor's documentation address now redirects to pages for the Grok Build product. Read the table in the topic for configuration files and headless commands.",
  svg:S("ca3", 372, "A matrix of eight coding agents against five surfaces: terminal, editor, desktop app, cloud and library",
  T(24, 28, "Product", "b") +
  T(250, 28, "Terminal", "b", "middle") + T(350, 28, "Editor", "b", "middle") + T(450, 28, "Desktop app", "b", "middle") + T(560, 28, "Cloud", "b", "middle") + T(660, 28, "Library", "b", "middle") +
  '<line class="ln" x1="16" y1="38" x2="744" y2="38"/>' +
  [["Claude Code",[1,1,1,1,1]],["Codex",[1,1,1,1,1]],["Cursor",[1,0,1,1,0]],["GitHub Copilot",[1,1,0,1,0]],["Aider",[1,0,0,0,1]],["Cline",[1,1,1,0,1]],["OpenHands",[0,0,0,1,1]],["SWE-agent",[1,0,0,0,0]]].map(function(r, i){
    var y = 66 + i * 38, xs = [250, 350, 450, 560, 660];
    return (i % 2 ? '<rect class="fill" x="16" y="' + (y - 22) + '" width="728" height="34" rx="6"/>' : '') + T(24, y, r[0], "b") +
      r[1].map(function(v, j){ return v ? '<circle cx="' + xs[j] + '" cy="' + (y - 5) + '" r="7" fill="var(--kafka)"/>' : ''; }).join("");
  }).join("")) },

codingagents_measure:{ t:"How a coding agent task is graded", cap:"The agent works in a fresh copy of the repository and never sees the grading tests. After it stops, the tests are copied in and run. Resolve rate, steps and cost come from the same run, so cost per resolved task is total spend divided by tasks that passed.",
  svg:S("ca4", 300, "A task set feeds fresh repository copies; an agent run produces a patch; hidden tests grade it; results give resolve rate, steps and cost per resolved task",
  B(20, 40, 140, 56, "fill", ["Task set", "issue, repo, hidden tests"]) +
  B(200, 40, 140, 56, "box", ["Fresh copy", "clean container"]) +
  B(380, 40, 140, 56, "okf", ["Agent run", "step and cost cap"]) +
  B(560, 40, 180, 56, "sp", ["Hidden tests", "copied in after the run"]) +
  B(380, 140, 140, 52, "ka", ["Trace", "steps, tools, tokens"]) +
  B(560, 140, 180, 52, "pr", ["Resolve rate", "passed / tasks"]) +
  B(380, 226, 180, 52, "pr", ["Cost per resolved", "total spend / passed"]) +
  A("ca4", "M160 68 L194 68") + A("ca4", "M340 68 L374 68") + A("ca4", "M520 68 L554 68") +
  A("ca4", "M450 96 L450 134", "ln dash") + A("ca4", "M650 96 L650 134") +
  A("ca4", "M450 192 L450 220") + A("ca4", "M650 192 L650 252 L566 252")) },

codingagents_isolation:{ t:"Four levels of isolation for agent code", cap:"Each step to the right puts a thicker wall between the agent's code and the host kernel. A process jail and a container both talk to the host kernel. gVisor answers system calls in its own user-space kernel, and a microVM has a guest kernel under a hypervisor. Pick the level from how much you trust the code and what the host holds.",
  svg:S("ca5", 330, "Four columns from process jail to microVM showing what the code talks to: the host kernel for a jail and a container, the Sentry for gVisor, a guest kernel for a microVM",
  B(20, 20, 165, 56, "box", ["Process jail", "limits, OS sandbox profile"]) +
  B(205, 20, 165, 56, "pr", ["Container", "namespaces and cgroups"]) +
  B(390, 20, 165, 56, "ka", ["gVisor", "runsc, Sentry kernel"]) +
  B(575, 20, 165, 56, "okf", ["microVM", "Firecracker on KVM"]) +
  B(20, 124, 165, 52, "fill", ["Talks to: host kernel", "all system calls"]) +
  B(205, 124, 165, 52, "fill", ["Talks to: host kernel", "all system calls"]) +
  B(390, 124, 165, 52, "fill", ["Talks to: Sentry", "a kernel in user space"]) +
  B(575, 124, 165, 52, "fill", ["Talks to: guest kernel", "own kernel under KVM"]) +
  A("ca5", "M102 76 L102 118") + A("ca5", "M287 76 L287 118") + A("ca5", "M472 76 L472 118") + A("ca5", "M657 76 L657 118") +
  T(102, 210, "Used in this topic:", "sm", "middle") + T(287, 210, "Used in this topic:", "sm", "middle") + T(472, 210, "Used in this topic:", "sm", "middle") + T(657, 210, "Used in this topic:", "sm", "middle") +
  B(20, 220, 165, 40, "box", ["jail.py"], false) + B(205, 220, 165, 40, "box", ["docker run flags"], false) + B(390, 220, 165, 40, "box", ["--runtime=runsc"], false) + B(575, 220, 165, 40, "box", ["jailer, REST API"], false) +
  A("ca5", "M20 296 L736 296", "kac") +
  T(20, 318, "smaller shared surface with the host kernel", "sm")) },

codingagents_jail:{ t:"The local jail around one command", cap:"The harness copies the repository, starts the command in its own process group and applies the limits. The command sees a snapshot without .git, may write only to the scratch directory, and has no network. Output is clipped and returned as a tool result. If the wall clock runs out, the whole process group is killed.",
  svg:S("ca6", 300, "The harness runs a command in a jail with a repository copy, a scratch directory, resource limits and no network, then clips the output and returns it to the model",
  B(20, 100, 130, 60, "sp", ["Harness", "run_tests, run_shell"]) +
  '<rect class="fill" x="190" y="20" width="400" height="260" rx="10" stroke-dasharray="6 4"/>' +
  T(205, 44, "Jail: one command, one process group", "b") +
  B(210, 62, 170, 56, "box", ["Repo snapshot", "copy without .git"]) +
  B(400, 62, 170, 56, "okf", ["Scratch directory", "the only place to write"]) +
  B(210, 134, 170, 56, "pr", ["Limits", "CPU, file size, open files"]) +
  B(400, 134, 170, 56, "ka", ["No network", "profile or new namespace"]) +
  B(210, 206, 360, 54, "box", ["Wall-clock timeout", "kill the process group when it expires"]) +
  B(630, 100, 110, 60, "okf", ["Clipped output", "tool result"]) +
  A("ca6", "M150 130 L184 130") + A("ca6", "M590 130 L624 130") +
  T(20, 196, "edit_file stays on the host", "sm") + T(20, 214, "after a reviewer approves", "sm")) },

codingagents_browsercontrol:{ t:"Two ways a browser agent sees and acts", cap:"Claude reads a page as a text tree whose elements carry [ref_N] tags, or as a screenshot it clicks by pixel coordinates. Both go through your executor, which applies the URL policy and the human confirmation before it drives the browser. Use refs where the page has a usable tree and coordinates where it does not.",
  svg:S("ca7", 270, "Claude chooses a text tree with refs or a screenshot with coordinates; both pass through the executor with URL policy and confirmation to the browser",
  B(20, 90, 110, 60, "pr", ["Claude", "tool_use blocks"]) +
  B(170, 30, 200, 56, "ka", ["read_page, find", "tree with [ref_N] tags"]) +
  B(170, 154, 200, 56, "sp", ["screenshot, zoom", "image, pixel coordinates"]) +
  B(420, 78, 170, 84, "okf", ["Your executor", "URL policy", "confirm per call"]) +
  B(630, 90, 110, 60, "box", ["Browser", "Playwright"]) +
  A("ca7", "M130 108 L164 66") + A("ca7", "M130 132 L164 176") +
  A("ca7", "M370 58 L414 108") + A("ca7", "M370 182 L414 132") + A("ca7", "M590 120 L624 120") +
  T(170, 236, "refs survive layout shifts", "sm") + T(420, 236, "pixels work on canvas and cross-origin iframes", "sm")) },

codingagents_computerloop:{ t:"The computer-use loop", cap:"Your code resizes the screenshot to fit the image limits and sends it. Claude answers with one or more actions in screenshot pixels. Your code asks for confirmation, divides the coordinates by the scale, acts on the real screen and answers every action with a tool result. The loop ends when Claude asks for no tool or the iteration limit is reached.",
  svg:S("ca8", 270, "A loop of four steps: screenshot resized, Claude picks actions, your code checks and scales coordinates, your code acts on the real screen and returns a tool result",
  B(20, 40, 160, 64, "pr", ["1. Screenshot", "resized to the limits"]) +
  B(210, 40, 160, 64, "okf", ["2. Claude", "picks actions in pixels"]) +
  B(400, 40, 160, 64, "sp", ["3. Check and scale", "confirm, coordinate / scale"]) +
  B(590, 40, 150, 64, "ka", ["4. Act", "real screen, tool result"]) +
  A("ca8", "M180 72 L204 72") + A("ca8", "M370 72 L394 72") + A("ca8", "M560 72 L584 72") +
  A("ca8", "M665 104 L665 170 L100 170 L100 110", "ln dash") +
  T(380, 196, "every tool_use gets a tool_result with toolset_name: computer", "sm", "middle") +
  T(380, 216, "stop when no tool is requested, a call fails (halt text for the rest) or the limit is reached", "sm", "middle") +
  T(380, 156, "next screenshot", "sm", "middle")) },

codingagents_cuguards:{ t:"Layers around a computer-use agent", cap:"The documentation's safety advice, drawn as layers. The desktop sits in a disposable VM with no credentials. Network egress is limited to an allowlist. Your executor checks each call and asks a person to confirm consequential ones. Page text and screenshots are untrusted input that enters from the left.",
  svg:S("ca9", 300, "Nested layers: a dedicated VM, a network allowlist and an executor with human confirmation surround Claude's actions; untrusted page content enters from outside",
  B(20, 112, 124, 70, "sp", ["Web pages", "untrusted input"]) +
  '<rect class="fill" x="176" y="12" width="564" height="276" rx="10"/>' +
  T(192, 36, "Dedicated VM or container: fresh profile, no credentials, no internal network", "sm") +
  '<rect class="box" x="196" y="48" width="524" height="228" rx="10"/>' +
  T(212, 72, "Network egress: domain allowlist, private ranges blocked", "sm") +
  '<rect class="pr" x="216" y="84" width="484" height="180" rx="10"/>' +
  T(232, 108, "Executor: parse URLs, check each call, human confirms consequential actions", "sm") +
  B(246, 126, 424, 120, "okf", ["Claude's actions", "click, type, key, scroll, navigate", "classifiers scan screenshots for injection"]) +
  A("ca9", "M144 147 L240 190")) },

});
