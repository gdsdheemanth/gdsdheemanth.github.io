/* learnpath: the learning path, the course picker, course-to-section maps and people, original drawings */
Object.assign(FIGS, {

learnpath_road:{ t:"The path from maths to agents", cap:"Thirteen steps in three lanes. Green steps are worth knowing well for agent work, orange steps only for the idea, and plain steps can be skimmed. The order follows the suggested path in the verified catalog; the weights are this course's advice, not a rule.",
  svg:S("lp1", 330, "A road map of thirteen steps in three lanes: maths, machine learning and deep learning, and language models to agents; each step is marked as know well, know the idea, or skim",
  T(20, 24, "Maths", "b", "start") +
  B(20, 34, 165, 50, "sp", ["1 Linear algebra", "know the idea"]) +
  B(205, 34, 165, 50, "sp", ["2 Calculus", "know the idea"]) +
  B(390, 34, 165, 50, "okf", ["3 Probability", "know well"]) +
  B(575, 34, 165, 50, "sp", ["4 Statistics", "know the idea"]) +
  A("lp1", "M185 59 L203 59") + A("lp1", "M370 59 L388 59") + A("lp1", "M555 59 L573 59") +
  T(20, 118, "Machine learning and deep learning", "b", "start") +
  B(20, 128, 165, 50, "okf", ["5 Machine learning", "know well"]) +
  B(205, 128, 165, 50, "okf", ["6 Neural nets, idea", "know well"]) +
  B(390, 128, 165, 50, "okf", ["7 Nets from scratch", "know well"]) +
  B(575, 128, 165, 50, "box", ["8 Deep learning course", "skim"]) +
  A("lp1", "M185 153 L203 153") + A("lp1", "M370 153 L388 153") + A("lp1", "M555 153 L573 153") +
  T(20, 212, "Language models to agents", "b", "start") +
  B(20, 222, 130, 50, "okf", ["9 Transformers", "know well"]) +
  B(167, 222, 130, 50, "sp", ["10 RL basics", "know the idea"]) +
  B(314, 222, 130, 50, "okf", ["11 Agent basics", "know well"]) +
  B(461, 222, 130, 50, "okf", ["12 Agent courses", "know well"]) +
  B(608, 222, 132, 50, "okf", ["13 Tools to safety", "know well"]) +
  A("lp1", "M150 247 L165 247") + A("lp1", "M297 247 L312 247") + A("lp1", "M444 247 L459 247") + A("lp1", "M591 247 L606 247") +
  '<rect class="okf" x="20" y="300" width="14" height="14" rx="3"/>' + T(40, 312, "know well", "sm", "start") +
  '<rect class="sp" x="130" y="300" width="14" height="14" rx="3"/>' + T(150, 312, "know the idea", "sm", "start") +
  '<rect class="box" x="260" y="300" width="14" height="14" rx="3"/>' + T(280, 312, "skim", "sm", "start")) },

learnpath_effort:{ t:"Items per playlist on the path", cap:"The number of items YouTube shows on each playlist, from the catalog. Item counts are not hours: lectures and short explainers differ in length. The probability bar is cut at 100 and the playlist has 266 items.",
  svg:S("lp2", 350, "Bar chart of playlist item counts: linear algebra 16, calculus 12, probability 266 (cut), statistics 62, CS229 17, neural networks 10, Zero to Hero 10, MIT 6.S191 90, CS224N 23, CS234 16, Berkeley Agentic AI 11, CS329Z 18",
  '<path class="ln" d="M250 30 L250 330"/>' +
  [["3Blue1Brown linear algebra",16],["3Blue1Brown calculus",12],["MIT RES.6-012 probability",266],["StatQuest statistics",62],["Stanford CS229 (2026)",17],["3Blue1Brown neural networks",10],["Karpathy Zero to Hero",10],["MIT 6.S191",90],["Stanford CS224N (2024)",23],["Stanford CS234 (2024)",16],["Berkeley Agentic AI (2025)",11],["Stanford CS329Z (2026)",18]].map(function(r, i){
    var y = 36 + i * 25, w = Math.min(r[1], 100) * 3.5, cut = r[1] > 100;
    return T(240, y + 13, r[0], "sm", "end") + '<rect class="' + (i < 4 ? "sp" : i < 8 ? "okf" : "pr") + '" x="250" y="' + y + '" width="' + w + '" height="18" rx="3"/>' + T(250 + w + 8, y + 13, cut ? "266 (bar cut)" : String(r[1]), "b", "start");
  }).join("")) },

learnpath_pick:{ t:"Which maths, ML and deep learning courses to pick", cap:"Three sets for three amounts of time. Each set contains the one before it. Every course named is in the verified catalog; check the course page for the current edition.",
  svg:S("lp3", 250, "Three course sets: a short set of 3Blue1Brown series and Zero to Hero, a standard set adding StatQuest statistics and Stanford CS229 or the Andrew Ng specialization, and a full set adding MIT probability and a deep learning course",
  B(20, 20, 225, 190, "okf", ["Short set", "3Blue1Brown: linear algebra,", "calculus, neural networks", "Karpathy: Zero to Hero", "StatQuest ML (pick videos)"]) +
  B(268, 20, 225, 190, "sp", ["Standard set", "the short set, plus", "StatQuest Statistics Fundamentals", "Stanford CS229 or Ng's", "Machine Learning Specialization"]) +
  B(516, 20, 225, 190, "pr", ["Full set", "the standard set, plus", "MIT RES.6-012 probability", "MIT 6.S191 or Stanford CS230", "Imperial maths (if rusty)"]) +
  A("lp3", "M245 115 L266 115") + A("lp3", "M493 115 L514 115") +
  T(380, 238, "start with the left set; widen only when a gap shows up", "sm", "middle")) },

learnpath_llmmap:{ t:"Language model and RL courses mapped to this course", cap:"Each row is a group of catalog courses and the section of this course it supports. Watch first, then do the matching topics and code in the section.",
  svg:S("lp4", 360, "Seven groups of language model and reinforcement learning courses each linked to the section of this course they support: transformers or rlbasics",
  [["CS224N, CS25, CME295 (Stanford)", "transformers"],["Karpathy: GPT, tokenizer, GPT-2", "transformers"],["CS336 and Raschka: build an LLM", "transformers"],["Hugging Face course, Jamil, Alammar", "transformers"],["DeepMind x UCL, Stanford CS234", "rlbasics"],["CS224R, Berkeley CS 185/285", "rlbasics"],["StatQuest RLHF, Hugging Face Deep RL", "rlbasics"]].map(function(r, i){
    var y = 14 + i * 48;
    return B(20, y, 400, 38, "box", [r[0]]) + A("lp4", "M420 " + (y + 19) + " L478 " + (y + 19)) + B(480, y, 260, 38, r[1] === "transformers" ? "sp" : "okf", ["#" + r[1]]);
  }).join("")) },

learnpath_agentmap:{ t:"Agent courses and talks mapped to this course", cap:"Where each kind of catalog video fits among the agent sections. The mapping uses lecture and talk titles from the catalog; read the course page for the actual syllabus.",
  svg:S("lp5", 440, "Nine groups of agent courses and talks each linked to the agent sections of this course: foundations, patterns, mcp, memory, eval, production and safety, platforms, frameworks, codingagents",
  [["Berkeley agent MOOCs, HF Agents course", "#foundations"],["Anthropic talks on effective agents", "#patterns, #foundations"],["MCP talks and the HF MCP course", "#mcp"],["CS329Z lecture on RAG", "#memory"],["Evals talks: CS329Z, Husain, The Judge", "#eval"],["Safety: CS329Z lecture, Song keynote", "#production, #safety"],["LangGraph, ADK, A2A, LlamaAgents", "#frameworks, #multiagent"],["vLLM talks", "#platforms"],["Claude Code best practices", "#codingagents"]].map(function(r, i){
    var y = 14 + i * 47;
    return B(20, y, 400, 38, "box", [r[0]]) + A("lp5", "M420 " + (y + 19) + " L478 " + (y + 19)) + B(480, y, 260, 38, "okf", [r[1]]);
  }).join("")) },

learnpath_people:{ t:"Who made what, by area", cap:"People from the verified list, grouped by what they made. Only facts the catalog checks are used; the next topic gives each person's details.",
  svg:S("lp6", 380, "People to follow grouped into six areas: maths and machine learning, deep learning, language models, reinforcement learning, agents, and engineering practice",
  B(20, 14, 355, 100, "sp", ["Maths and machine learning", "Grant Sanderson, Josh Starmer, Andrew Ng", "Alexander and Ava Amini"]) +
  B(385, 14, 355, 100, "sp", ["Deep learning", "Yann LeCun, Jeremy Howard", "Andrej Karpathy"]) +
  B(20, 130, 355, 100, "okf", ["Language models", "Christopher Manning, Percy Liang, Tatsunori Hashimoto", "Jay Alammar, Sebastian Raschka, Umar Jamil", "Graham Neubig"]) +
  B(385, 130, 355, 100, "okf", ["Reinforcement learning", "David Silver, Chelsea Finn, Sergey Levine"]) +
  B(20, 246, 355, 100, "pr", ["Agents", "Dawn Song, Xinyun Chen, Diyi Yang, Shunyu Yao", "Aakanksha Chowdhery, Azalia Mirhoseini"]) +
  B(385, 246, 355, 100, "pr", ["Engineering practice", "Chip Huyen, Hamel Husain, Lilian Weng", "Jerry Liu, Harrison Chase, Barry Zhang, Mahesh Murag"])) }

});
