/* rlbasics: reinforcement learning basics, original drawings */
Object.assign(FIGS, {

rlbasics_loop:{ t:"The agent and environment loop", cap:"At each step the agent sees a state, picks an action, and the environment returns a reward and the next state. The agent's goal is the total reward over the episode, not any single reward.",
  svg:S("rl1", 250, "The agent sends an action to the environment; the environment sends back a state and a reward; the policy and the return are noted",
  B(40, 60, 220, 80, "sp", ["Agent", "policy: state to action"]) +
  B(500, 60, 220, 80, "okf", ["Environment", "rules of the world"]) +
  A("rl1", "M260 82 L498 82", "acc") + T(380, 74, "action a(t)", "b", "middle") +
  A("rl1", "M498 120 L262 120", "kac") + T(380, 140, "state s(t+1) and reward r(t+1)", "b", "middle") +
  T(380, 200, "return = r(1) + g * r(2) + g^2 * r(3) + ...   (g is the discount, between 0 and 1)", "sm", "middle") +
  T(380, 226, "repeat until the episode ends; learning changes the policy so the return grows", "sm", "middle")) },

rlbasics_grid:{ t:"The grid world: optimal values and the greedy policy", cap:"Numbers are the optimal state values V* from value iteration with discount 0.9, step cost -1, goal +10 and pit -10 (the real output of the code below). Arrows are the greedy policy. Blue is the start, green the goal, orange the pit.",
  svg:(function(){ var V=[[1.81,3.12,4.58,3.12],[3.12,4.58,6.20,0],[4.58,6.20,8.00,10.00],[6.20,8.00,10.00,0]];
    var P=[["\u2193","\u2193","\u2193","\u2190"],["\u2193","\u2193","\u2193","pit"],["\u2193","\u2193","\u2193","\u2193"],["\u2192","\u2192","\u2192","goal"]];
    var s=""; for(var r=0;r<4;r++) for(var c=0;c<4;c++){ var x=230+c*76, y=14+r*58, cls="box", g=(r==3&&c==3), p=(r==1&&c==3), st=(r==0&&c==0);
      cls = g?"okf":(p?"ka":(st?"sp":"box"));
      s += '<rect class="'+cls+'" x="'+x+'" y="'+y+'" width="72" height="54" rx="6"/>';
      if(!g&&!p){ s += T(x+36,y+25,V[r][c].toFixed(2),"b","middle")+T(x+36,y+44,P[r][c],"sm","middle"); }
      else { s += T(x+36,y+33,g?"goal +10":"pit -10","b","middle"); } }
    return S("rl2", 256, "A four by four grid with optimal values from 1.81 at the start to 10 next to the goal, arrows pointing toward the goal, a pit at row two column four", s + T(60,40,"start is top left","sm","start") + T(60,66,"goal is bottom right","sm","start")); })() },

rlbasics_qupdate:{ t:"One Q-learning update", cap:"The table entry Q(s, a) is nudged toward a target made of the reward just seen plus the discounted best entry of the next state. The learning rate alpha sets how far it moves. Numbers are an example.",
  svg:S("rl3", 230, "Number line showing an old estimate of 3.0, a target of 5.0, and a new estimate of 4.0 with learning rate 0.5",
  '<path class="ln" d="M60 120 L700 120"/>' +
  '<circle cx="180" cy="120" r="8" fill="var(--accent)"/><circle cx="500" cy="120" r="8" fill="var(--kafka)"/><circle cx="340" cy="120" r="8" fill="var(--ok)"/>' +
  T(180, 96, "old Q(s, a) = 3.0", "b", "middle") + T(500, 96, "target = r + g * max Q(s'', a'')", "b", "middle") + T(340, 150, "new Q = 4.0", "b", "middle") +
  T(500, 150, "5.0 = 1 + 0.9 * 4.44", "sm", "middle") + T(180, 150, "start of the step", "sm", "middle") +
  A("rl3", "M190 120 L330 120", "acc") +
  T(380, 36, "new = old + alpha * (target - old)", "mono", "middle") + T(380, 58, "alpha = 0.5: move halfway to the target", "sm", "middle") +
  T(380, 196, "the gap (target - old) is the temporal difference error", "sm", "middle")) },

rlbasics_clip:{ t:"The PPO clipped objective", cap:"The objective for one sample as a function of the probability ratio (new policy over old), with epsilon 0.2. Left: the action was better than average (advantage +1). Right: it was worse (advantage -1). The flat part is where the gradient is zero, so a large move in the helpful direction earns nothing more. A move in the wrong direction is not clipped.",
  svg:S("rl4", 270, "Two line charts of the PPO clip objective against the probability ratio. With advantage plus one the line rises and goes flat above ratio 1.2. With advantage minus one the line is flat below ratio 0.8 and falls above it.",
  '<path class="ln" d="M40 190 L340 190"/><path class="ln" d="M440 70 L740 70"/>' +
  T(40, 22, "Advantage +1: objective = min(r, clip(r)) * 1", "b", "start") + T(440, 22, "Advantage -1: objective = min(-r, -clip(r))", "b", "start") +
  '<path class="acc" d="M90 190 L190 150 L240 130 L340 130"/>' +
  '<path class="kac" d="M490 110 L590 110 L740 170"/>' +
  '<path class="dash" d="M190 190 L190 150"/><path class="dash" d="M240 190 L240 130"/><path class="dash" d="M590 70 L590 110"/><path class="dash" d="M640 70 L640 120"/>' +
  T(190, 208, "0.8", "sm", "middle") + T(240, 208, "1.2", "sm", "middle") + T(590, 62, "0.8", "sm", "middle") + T(640, 62, "1.2", "sm", "middle") +
  T(40, 226, "ratio r = new probability / old probability (x axis)", "sm", "start") + T(440, 226, "same x axis; zero line is at the top", "sm", "start") +
  T(290, 118, "flat: no gradient", "sm", "middle") + T(540, 130, "flat: no gradient", "sm", "middle") +
  T(120, 150, "rises", "sm", "middle") + T(700, 140, "falls", "sm", "middle") +
  T(40, 254, "min() keeps the more pessimistic of the two, so clipping never rewards a large move", "sm", "start")) },

rlbasics_rlhf:{ t:"Reinforcement learning for a language model", cap:"The policy is the language model, an action is a token, an episode is one answer. A reward model (from human rankings) or a program (a verifier) scores the finished answer. A penalty keeps the policy near the starting model.",
  svg:S("rl5", 290, "A prompt goes to the policy language model, which writes an answer; a reward model or verifier scores the answer; an update step changes the policy; a KL penalty links the policy to a frozen reference model",
  B(20, 40, 110, 56, "box", ["Prompt", "from a dataset"]) +
  B(170, 40, 150, 56, "sp", ["Policy", "language model"]) +
  B(360, 40, 120, 56, "box", ["Answer", "a sequence of tokens"]) +
  B(520, 20, 200, 44, "okf", ["Verifier (program)", "RLVR: right or wrong"]) +
  B(520, 76, 200, 44, "ka", ["Reward model (learned)", "RLHF: human preferences"]) +
  A("rl5", "M130 68 L168 68") + A("rl5", "M320 68 L358 68") + A("rl5", "M480 58 L518 44") + A("rl5", "M480 78 L518 98") +
  B(170, 170, 150, 50, "pr", ["Update step", "PPO or GRPO"]) +
  '<path class="ln" d="M720 42 L730 42 L730 98 L720 98"/>' + A("rl5", "M730 70 L742 70 L742 195 L322 195", "kac") + T(560, 186, "reward (from either scorer)", "b", "middle") +
  A("rl5", "M245 170 L245 98", "acc") + T(252, 140, "better weights", "sm", "start") +
  B(330, 230, 200, 44, "fill", ["Frozen reference model", "the model you started from"]) +
  A("rl5", "M330 252 L285 222", "dash") + T(545, 248, "KL penalty keeps", "sm", "start") + T(545, 262, "the policy close", "sm", "start")) }

});
