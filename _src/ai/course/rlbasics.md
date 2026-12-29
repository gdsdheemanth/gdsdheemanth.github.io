This section is the reinforcement learning background behind the word "agent". It comes after [Transformers and language models](#transformers) and before the agent course proper, and it has one job: give a data engineer the vocabulary, the main algorithms and the intuition they need to follow how trained agents differ from prompted ones. The agent course already covers the practical end of the subject in [Fine-tuning, distillation and prompt optimisation for agents](#tuning) (reinforcement learning from outcomes, environments, verifiable rewards and process rewards). This section teaches the classical foundations those topics rest on, and does not repeat them.

Reinforcement learning is learning from consequences. A program tries something, receives a number that says how well it went, and changes its behaviour to get more of that number. That is a different setup from the supervised learning in [Machine learning foundations](#mlbasics), where every example arrives with the right answer. Here nobody says which action was right. The program only learns how things turned out, often many steps later.

Most sources in this section were read for this edition: the OpenAI Spinning Up documentation, the Hugging Face deep reinforcement learning course, and the original papers on deep Q-networks, proximal policy optimisation, DeepSeekMath (which introduced GRPO), InstructGPT and DeepSeek-R1. One source could not be read: the Sutton and Barto textbook site at incompleteideas.net returned a server error on the date of reading, so its definitions are taken from Spinning Up and the book is listed as a resource only. The best video courses for this section are collected in [Start here: a learning path and the best video courses](#learnpath).

**What you will be able to do afterwards**

- Define agent, environment, state, action, reward, policy, return and Markov decision process, and map each onto a language model agent.
- Explain exploration versus exploitation and show on a bandit why an agent that never explores gets stuck.
- Write a small environment by hand, solve it with value iteration, and learn the same values with tabular Q-learning.
- Explain a policy gradient, why a baseline lowers its variance, and what the clip in proximal policy optimisation (PPO) does.
- Describe how reinforcement learning from human feedback (RLHF) and reinforcement learning with verifiable rewards (RLVR) train a language model, and where reward hacking enters.
- Say which of this an agent builder needs and which can be skipped.

**What an agent builder needs, and what can be skipped.** Needed: the vocabulary (so a paper or a training team makes sense), the idea that a reward is a measurement and the policy will chase that measurement, the idea of a verifier, and the reason a model trained on rewards behaves differently from one that is only prompted. Not needed for agent work: the proofs, the deep Q-network details, continuous control, and most PPO tricks. Read the "Where this shows up in agents" paragraph at the end of each topic, skim the code, and skip the rest if time is short. The last topic is the one that links directly to the agent course.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more. You need Python 3.12 with `numpy` and (for two examples) `torch`. Every code block was run, and the output shown is the real output.

## Reinforcement learning foundations

The first group builds the language and the two classical ways of solving the problem. The first topic defines the loop and the maths that describes it. The second learns the value of being in a state, which is the older, table-based route. The third skips the values and learns the behaviour directly, which is the route that reached language models.

### Agents, environments, rewards and Markov decision processes

::: plain
Think of a pipeline that tunes its own retry settings. Each night it picks a setting, runs, and gets one number back: jobs finished minus cost. It has no label saying which setting was right, only the number, and it has to try different settings to find out. The pipeline is the agent, the cluster and the data are the environment, the setting is the action, and the number is the reward.
:::

[[fig:rlbasics_loop]]

**The loop.** Spinning Up (read 2026-12-29) describes the main parts. The **agent** is the decision maker. The **environment** is everything it interacts with. A **state** is a complete description of the world, and an **observation** is a partial view of it, which is what an agent often gets. An **action** is a move the agent makes. A **reward** is a single number, computed from the current state, the action and the next state, that says how good that step was. The loop repeats: the agent sees the state, picks an action, and the environment returns the next state and a reward. One run from start to finish is an **episode**, also called a trajectory.

**The policy.** A **policy** is the agent's rule for choosing an action in a state. A deterministic policy gives one action for each state. A stochastic policy gives a probability for each action and samples from it. In deep reinforcement learning the policy is usually a neural network, and learning means changing its weights.

**Return and the discount.** The agent does not want the largest reward on the next step. It wants the largest total. The **return** is the sum of rewards over the episode. Spinning Up describes two common versions: a plain sum over a fixed number of steps, and an infinite-horizon discounted sum, where each reward is multiplied by a discount factor between 0 and 1 raised to the step number. In plain text, with `g` for the discount: `return = r1 + g * r2 + g^2 * r3 + ...`. A discount of 0.9 makes a reward ten steps away worth about 35% of the same reward now (0.9^10 = 0.35). Discounting keeps an endless sum finite and expresses a preference for sooner rewards. The goal of reinforcement learning is a policy that maximises the expected return, which is the average return over many episodes.

**Markov decision process.** The mathematical object behind all of this is the Markov decision process (MDP): a set of states, a set of actions, a rule for how the next state and reward depend on the current state and action, and a discount. The "Markov" part is the assumption that the next state depends only on the current state and action, not on earlier history. If the state is chosen well, that assumption lets the agent ignore the past. When it fails (the agent sees only part of the world) the problem is partially observable, and designers add memory, or put the history into the state.

**Exploration versus exploitation.** An agent only learns about actions it tries. Always taking the best-known action (exploiting) can lock in a mediocre choice, because better ones were never tried. Trying other actions (exploring) costs reward now. The usual compromise is **epsilon-greedy**: with probability `epsilon` take a random action, otherwise take the best known one. The Hugging Face course (read 2026-12-29) describes starting with a high epsilon and shrinking it as the estimates improve.

**A hand-written environment.** The code below defines a 4x4 grid world with no libraries beyond `numpy`. The agent starts top left, must reach the goal at the bottom right (+10) and avoid a pit (-10). Every step costs -1, so slow paths are penalised. The step cost makes the shortest path the best, which is a good example of how a reward shapes behaviour. The `GridWorld` class has the two methods that almost every reinforcement learning library expects: `reset()` and `step(action)`. Save this listing as `grid.py`: the later listings in this section start with `from grid import *`.

```python
# grid.py
"""A 4x4 grid world written by hand: no libraries needed except numpy."""
import numpy as np

ACTIONS = ["up", "down", "left", "right"]
MOVES = {"up": (-1, 0), "down": (1, 0), "left": (0, -1), "right": (0, 1)}
SIZE, START, GOAL, PIT = 4, (0, 0), (3, 3), (1, 3)
STEP_COST, GOAL_R, PIT_R = -1.0, 10.0, -10.0

class GridWorld:
    def reset(self):
        self.pos = START
        return self.pos
    def step(self, action):
        """Return (next_state, reward, done)."""
        r, c = self.pos
        dr, dc = MOVES[action]
        r, c = min(max(r + dr, 0), SIZE - 1), min(max(c + dc, 0), SIZE - 1)  # walls: stay inside
        self.pos = (r, c)
        if self.pos == GOAL: return self.pos, GOAL_R, True
        if self.pos == PIT:  return self.pos, PIT_R, True
        return self.pos, STEP_COST, False

def transition(s, a):
    """The model of the world, used only by value iteration (planning)."""
    env = GridWorld(); env.pos = s
    return env.step(a)
```

The second block measures three things. A random policy scores badly. A hand-written path of six moves gets a return that matches a hand calculation. And a three-armed bandit (one state, three actions, one step) shows why exploration matters.

```python
import numpy as np
from grid import *
rng = np.random.default_rng(0)
env = GridWorld()

def episode(policy, gamma=0.9, maxT=50):
    s, G, disc, steps = env.reset(), 0.0, 1.0, 0
    for t in range(maxT):
        s, r, done = env.step(policy(s)); G += disc * r; disc *= gamma; steps += 1
        if done: break
    return G, steps, s
random_policy = lambda s: ACTIONS[int(rng.integers(4))]
res = [episode(random_policy) for _ in range(2000)]
print("random policy, 2000 episodes: mean discounted return %.2f, reached goal %.0f%%, fell in pit %.0f%%" % (
    np.mean([g for g, _, _ in res]), 100*np.mean([s == GOAL for _, _, s in res]), 100*np.mean([s == PIT for _, _, s in res])))
path = ["down", "down", "down", "right", "right", "right"]
it = iter(path); g, n, s = episode(lambda s: next(it))
print("hand-written path of 6 moves: return %.2f in %d steps, ends at %s" % (g, n, s))
print("by hand: -1 -0.9 -0.81 -0.729 -0.6561 + 0.9^5 * 10 =", round(-(1+.9+.81+.729+.6561) + .9**5*10, 2))

# Exploration versus exploitation on a 3-armed bandit (true mean rewards 0.3, 0.5, 0.8)
means = np.array([0.3, 0.5, 0.8])
def run(eps, seed, T=1000):
    r = np.random.default_rng(seed); est = np.zeros(3); n = np.zeros(3); tot = 0.0
    for t in range(T):
        a = int(r.integers(3)) if (r.random() < eps or n.sum() == 0) else int(est.argmax())
        x = float(r.random() < means[a]); n[a] += 1; est[a] += (x - est[a]) / n[a]; tot += x
    return tot / T
for eps in (0.0, 0.1):
    print(f"epsilon {eps}: mean reward per step over 50 runs = {np.mean([run(eps, s) for s in range(50)]):.3f}  (best arm: 0.800)")
```

Output:

```text
random policy, 2000 episodes: mean discounted return -9.08, reached goal 28%, fell in pit 58%
hand-written path of 6 moves: return 1.81 in 6 steps, ends at (3, 3)
by hand: -1 -0.9 -0.81 -0.729 -0.6561 + 0.9^5 * 10 = 1.81
epsilon 0.0: mean reward per step over 50 runs = 0.486  (best arm: 0.800)
epsilon 0.1: mean reward per step over 50 runs = 0.760  (best arm: 0.800)
```

**Reading the output.** The random policy reaches the goal in only 28% of episodes and falls into the pit in 58%, for a mean discounted return of -9.08. The six-move path has a return of 1.81, which the hand sum confirms, and that number comes back as the best possible value of the start state in the next topic. On the bandit, the agent that never explores (epsilon 0.0) averages 0.486 reward per step, close to a mid-quality arm, because it often locks onto the first arm that pays. With 10% exploration it averages 0.760, close to the best arm's 0.800. The small cost of exploring (about 10% of steps are random) is repaid many times over.

**Where this shows up in agents.** A language model agent is an agent in exactly this sense, with different pieces. The state is the conversation so far plus the tool results; an action is the next message or tool call; the environment is the tools, the user and the world they touch; the policy is the model together with its prompt. This mapping is a framing for learning, not something any one paper defines. The loop in [Agentic AI foundations](#foundations) has the same shape. The difference is that a prompted agent has no reward signal at run time, so nothing about its policy changes. [Fine-tuning, distillation and prompt optimisation for agents](#tuning) is the point where a reward enters and the policy starts to change. The patterns in [Agent design patterns](#patterns) (planning, reflection, human approval) are ways of improving a policy without training it.

::: deeper
**Reward design is the whole job.** The agent optimises the reward you wrote, not the one you meant. The step cost here is a design choice: with a cost of 0, a random walk and a direct walk would score the same once they arrive. The reward-hacking example in the last topic shows the same effect on a text task.

**Episodic and continuing tasks.** The grid ends at the goal or the pit. Other tasks never end (a thermostat). Discounting handles both. A time limit, as in the code (50 steps), is a common practical cap.

**Observation versus state.** Spinning Up draws the line carefully: a state is the full description, an observation is what the agent sees. An LLM agent sees a text window, not the world, so its problem is partially observable. This is why [Context engineering, memory and RAG](#memory) matters: it decides what goes into the state the model acts on.

> **Interview:** "What is the difference between supervised learning and reinforcement learning?" In supervised learning every input has the right output as a label. In reinforcement learning the agent chooses actions, the data depends on those choices, and feedback is a scalar reward that can arrive many steps later. That is why exploration and credit assignment (which earlier action caused this reward) are problems here and not in supervised learning.

> **Pitfall:** Treating a reward as a goal. A reward is a measurement. An agent that maximises a measurement will find the cheapest way to raise it, including ways you did not intend.

> **Tip:** Checked against the official documentation on 2026-12-29: the OpenAI Spinning Up introduction pages and the Hugging Face deep reinforcement learning course. Code run with Python 3.12.13, numpy 2.6.0. The Sutton and Barto textbook site could not be reached on that date.
:::

::: check
?? What passes between the agent and the environment at each step?
The agent sends an action to the environment. The environment returns a reward and the next state (or observation). The reward is a single number that rates the step.

?? In the grid world, why does the step cost of -1 matter?
It makes long routes worse than short ones, so the best policy is the shortest safe path. With a step cost of zero, any route to the goal that avoids the pit would earn the same return apart from discounting.

?? With a discount of 0.9, what is a reward of 10 that arrives after 5 steps worth now?
About 5.9: 10 * 0.9^5 = 5.9. The code uses this in the hand check of the 1.81 return.

?? Why did the bandit with epsilon 0.0 do worse?
It never tried arms it had no data on, so it often stayed on a first arm that happened to pay, instead of finding the best one.
:::

::: resources
- Docs: [OpenAI Spinning Up: Key concepts in RL](https://spinningup.openai.com/en/latest/spinningup/rl_intro.html) · state, action, policy, return and the RL problem in a few pages
- Docs: [Hugging Face Deep Reinforcement Learning Course](https://huggingface.co/learn/deep-rl-course/unit0/introduction) · free, hands-on, built around Stable Baselines3 and other libraries
- Book: [Sutton and Barto, Reinforcement Learning: An Introduction](http://incompleteideas.net/book/the-book-2nd.html) · the standard textbook, free online (not reachable on the date of reading)
- Docs: [Gymnasium documentation](https://gymnasium.farama.org/) · the standard environment interface (`reset` and `step`) used by most libraries
- Course: [Stanford CS234: Reinforcement Learning](https://web.stanford.edu/class/cs234/) · a university course with public materials
- Video: [DeepMind x UCL | Introduction to Reinforcement Learning 2015 (Google DeepMind)](https://www.youtube.com/playlist?list=PLqYmG7hTraZDM-OYHWgPebj2MfCFzFObQ) · DeepMind x UCL RL course on the Google DeepMind channel
- Video: [Stanford CS234 I Reinforcement Learning I Spring 2024 I Emma Brunskill (Stanford Online)](https://www.youtube.com/playlist?list=PLoROMvodv4rN4wG6Nk6sNpTEbuOSosZdX) · Stanford CS234 Spring 2024
- Video: [Reinforcement Learning: Essential Concepts (StatQuest with Josh Starmer)](https://www.youtube.com/watch?v=Z-T0iJEXiwM) · StatQuest RL essentials
:::

### Value functions and Q-learning

::: plain
Estimating a taxi fare before the trip: the fare depends on where you are and where you can still go. A **value** is a forecast of how much total reward is still to come from here. If every place had a trustworthy forecast, the agent would just walk towards the highest forecast. Q-learning learns those forecasts by trying things and correcting them when reality differs.
:::

[[fig:rlbasics_grid]]

**Two value functions.** Spinning Up defines both. The **value** of a state, `V(s)`, is the expected return if the agent starts in `s` and then follows its policy. The **action-value** `Q(s, a)` is the expected return if the agent starts in `s`, takes action `a`, and then follows its policy. The **optimal** versions, `V*` and `Q*`, assume the best policy from then on. If you know `Q*`, the best action in any state is the one with the highest `Q*` value, so learning `Q*` solves the problem. The **advantage** `A(s, a) = Q(s, a) - V(s)` says how much better an action is than the policy's average choice in that state. It returns in the next topic.

**The Bellman equations.** Values satisfy a self-consistency rule that Spinning Up states in words: the value of a state equals the reward you expect to get next, plus the discounted value of the state you land in. For the optimal case the expectation over the policy's actions is replaced by a maximum over actions, because a perfect agent always picks the best one. In code style: `V*(s) = max over a of ( reward + g * V*(next state) )`. This turns a hard question (what is the whole future worth?) into a one-step question plus a lookup of the next value.

**Value iteration.** If the rules of the world are known, you can start with all values at 0 and apply the Bellman optimality rule to every state, again and again. Each sweep makes the values more accurate, and they stop changing once they have converged. The code below does this on the grid world from the previous topic. Terminal states are given the value 0, since nothing is earned after them, and the reward for entering them is counted in the step before.

```python
import numpy as np
from grid import *
GAMMA = 0.9
cells = [(r, c) for r in range(SIZE) for c in range(SIZE)]
V = {s: 0.0 for s in cells}
for sweep in range(1, 100):
    delta = 0.0
    for s in cells:
        if s in (GOAL, PIT): continue            # terminal states keep value 0
        best = max(r + (0 if d else GAMMA * V[s2])      # Bellman optimality backup
                   for a in ACTIONS for (s2, r, d) in [transition(s, a)])
        delta = max(delta, abs(best - V[s])); V[s] = best
    if delta < 1e-6: break
print("sweeps until converged:", sweep)
print("optimal state values V*(s):")
for r in range(SIZE):
    print("  ".join(f"{V[(r,c)]:6.2f}" for c in range(SIZE)))
arrows = {"up": "^", "down": "v", "left": "<", "right": ">"}
print("greedy policy (G goal, X pit):")
for r in range(SIZE):
    row = []
    for c in range(SIZE):
        s = (r, c)
        if s == GOAL: row.append("G")
        elif s == PIT: row.append("X")
        else:
            q = {a: transition(s, a)[1] + (0 if transition(s, a)[2] else GAMMA * V[transition(s, a)[0]]) for a in ACTIONS}
            row.append(arrows[max(q, key=q.get)])
    print(" ".join(row))
```

Output:

```text
sweeps until converged: 7
optimal state values V*(s):
  1.81    3.12    4.58    3.12
  3.12    4.58    6.20    0.00
  4.58    6.20    8.00   10.00
  6.20    8.00   10.00    0.00
greedy policy (G goal, X pit):
v v v <
v v v X
v v v v
> > > G
```

**Reading the table.** The start state is worth 1.81 (the same return as the hand-written path, so that path is optimal under these rewards). The cell above the goal is worth 10, because one step finishes with +10. Values fall by roughly the step cost and the discount as you move away. The greedy policy points down and right towards the goal, and the cell next to the pit (top right) points left, away from it. Seven sweeps were enough, and the last was only the check that nothing had changed.

[[fig:rlbasics_qupdate]]

**Q-learning.** Value iteration needs the rules of the world. Often those rules are unknown, and the agent only has experience. Q-learning (as the Hugging Face course describes it) keeps a table with one entry per state-action pair, starts it at zero, and updates it after every step. After taking action `a` in state `s` and seeing reward `r` and next state `s2`, it forms a target: `target = r + g * max over a2 of Q(s2, a2)`. It then moves the old entry part of the way to that target: `Q(s, a) = Q(s, a) + alpha * (target - Q(s, a))`. The step size `alpha` is the **learning rate**, and the gap `target - Q(s, a)` is the **temporal difference error**. The target uses a guess (the best entry of the next state) to improve a guess, which is called **bootstrapping**.

**A worked step.** Suppose `Q(s, a) = 3.0`, the reward was 1, the best entry in the next state is 4.44, the discount is 0.9 and `alpha` is 0.5. The target is `1 + 0.9 * 4.44 = 5.0`. The error is `5.0 - 3.0 = 2.0`. The new entry is `3.0 + 0.5 * 2.0 = 4.0`. Repeated millions of times in many states, such nudges push the table towards `Q*`.

**Off-policy.** Q-learning behaves with epsilon-greedy (it sometimes explores) but updates as if it will act greedily afterwards. Because the policy that gathers data differs from the policy being learned, it is called **off-policy**. The Hugging Face course contrasts this with on-policy methods such as Sarsa, which update using the action the exploring policy actually takes next.

```python
import numpy as np
from grid import *
rng = np.random.default_rng(0)
GAMMA, ALPHA, EPS, EPISODES, MAXT = 0.9, 0.5, 0.1, 600, 50
Q = np.zeros((SIZE, SIZE, 4))
env = GridWorld(); returns = []
for ep in range(EPISODES):
    s, total = env.reset(), 0.0
    for t in range(MAXT):
        if rng.random() < EPS: a = int(rng.integers(4))          # explore
        else:
            q = Q[s]; a = int(rng.choice(np.flatnonzero(q == q.max())))   # exploit, ties broken at random
        s2, r, done = env.step(ACTIONS[a])
        target = r + (0 if done else GAMMA * Q[s2].max())          # bootstrapped target
        Q[s][a] += ALPHA * (target - Q[s][a])                       # move estimate toward target
        s, total = s2, total + r
        if done: break
    returns.append(total)
print("mean return per block of 100 episodes (epsilon 0.1, so some random moves remain):")
for i in range(0, EPISODES, 100): print(f"  episodes {i+1:3d}-{i+100:3d}: {np.mean(returns[i:i+100]):6.2f}")
print("max_a Q(s,a) table (compare with value iteration):")
for r in range(SIZE): print("  ".join(f"{Q[r,c].max():6.2f}" for c in range(SIZE)))
```

Output:

```text
mean return per block of 100 episodes (epsilon 0.1, so some random moves remain):
  episodes   1-100:   2.68
  episodes 101-200:   3.20
  episodes 201-300:   3.86
  episodes 301-400:   3.88
  episodes 401-500:   4.00
  episodes 501-600:   3.81
max_a Q(s,a) table (compare with value iteration):
  1.81    3.12    4.58    3.12
  3.12    4.58    6.20    0.00
  4.04    6.20    8.00    9.96
  6.12    8.00   10.00    0.00
```

**Reading the learning curve.** The agent never saw the rules, only 600 episodes of experience. The average return per 100 episodes rises from 2.68 to about 4, then levels off. The returns here are plain totals with no discount. The best possible plain return is 5 (five step costs of -1, then +10 at the goal), so about 4 is close to it. The gap comes from the 10% random moves, which still cause some detours and falls into the pit. The learned table is close to the value iteration table (for example 8.00 and 10.00 match exactly) but some entries are still short (4.04 against 4.58 at the left of the third row, and 9.96 against 10.00). Q-learning converges with enough visits to every state-action pair, and 600 episodes did not visit every one often enough.

**Deep Q-networks, in outline.** A table does not fit when the state is a screen image or a text. The 2013 paper "Playing Atari with Deep Reinforcement Learning" (read 2026-12-29, text of the PDF) replaces the table with a convolutional neural network that reads raw pixels and outputs a value for each action, trained with a variant of Q-learning. It names two problems of training a network this way: consecutive samples are strongly correlated, and the data distribution shifts as the agent learns. Its answer is **experience replay**: store past transitions (state, action, reward, next state) in a memory and train on random samples from it, which needs an off-policy method such as Q-learning. The abstract reports the same network and algorithm on seven Atari games, beating all earlier methods on six and a human expert on three. This outline is all an agent builder needs.

**Where this shows up in agents.** Values rarely appear in language model agents directly, but the idea of a value as a forecast does: a **process reward model** scores a partial attempt, which is a learned estimate of how well it will end, and a critic network in the next topic does the same job. Bellman thinking also explains why credit is hard in long tasks: a reward at the end must be traced back to the step that mattered. See [RL environments, verifiable rewards and process rewards for agents](#tuning) for how that plays out in practice. The tree search in [Agent design patterns](#patterns) uses similar value estimates to choose which branch to explore.

::: deeper
**Why the table stops working.** A grid of 16 cells needs 64 table entries. A chess position or a conversation has more states than any table can hold, so values must be generalised across similar states by a function approximator. That is what makes the problem unstable: the targets change as the network changes. The 2013 paper's replay memory is one remedy and later variants add others; those were not read here, so they are not described.

**Sarsa versus Q-learning.** Q-learning's target uses the best next action. Sarsa's target uses the next action actually taken. The difference shows when exploration is risky: Sarsa learns values that include its own exploring mistakes, Q-learning ignores them.

> **Interview:** "What does it mean that Q-learning is off-policy?" The data comes from an exploring behaviour policy (epsilon-greedy), but the update bootstraps from the greedy action, so it learns the value of the greedy policy while behaving differently. It also lets old data be reused, which is why experience replay works.

> **Pitfall:** Reading a learning curve that includes exploration as the quality of the final policy. The curve above is measured with 10% random moves. Run the greedy policy with exploration off before judging it.

> **Tip:** Checked against the official documentation on 2026-12-29: the Spinning Up introduction, the Hugging Face deep reinforcement learning course unit on Q-learning, and the 2013 deep Q-learning paper. Code run with Python 3.12.13, numpy 2.6.0.
:::

::: check
?? What is the difference between V(s) and Q(s, a)?
V(s) is the expected return from a state under the policy. Q(s, a) is the expected return after taking a specific action a in that state and then following the policy.

?? Why can value iteration run without any experience, and why can Q-learning not?
Value iteration uses a model of the world (what the next state and reward are for each action). Q-learning has no model, so it learns from sampled steps.

?? In the worked step, what is the temporal difference error?
Target (5.0) minus the old estimate (3.0), which is 2.0.

?? Why does the learned table differ from the value iteration table after 600 episodes?
Some state-action pairs were visited too few times, and each update only moves the estimate part of the way (alpha) to a target that is itself still being learned.
:::

::: resources
- Docs: [Hugging Face Deep RL Course: Q-learning](https://huggingface.co/learn/deep-rl-course/unit2/q-learning) · Q-table, epsilon-greedy and the update, with a worked maze
- Docs: [OpenAI Spinning Up: Part 1, key concepts](https://spinningup.openai.com/en/latest/spinningup/rl_intro.html) · value functions, Bellman equations and the advantage
- Paper: [Playing Atari with Deep Reinforcement Learning (Mnih et al., 2013)](https://arxiv.org/abs/1312.5602) · the first deep Q-network
- Book: [Sutton and Barto, chapters 3 and 6](http://incompleteideas.net/book/the-book-2nd.html) · Bellman equations and temporal difference learning (not reachable on the date of reading)
- Course: [Stanford CS234 notes](https://web.stanford.edu/class/cs234/) · lectures on value-based methods
- Video: [DeepMind x UCL | Reinforcement Learning Course 2018 (Google DeepMind)](https://www.youtube.com/playlist?list=PLqYmG7hTraZBKeNJ-JE_eyJHZ7XgBoAyb) · DeepMind x UCL RL course 2018
- Video: [Stanford CS234 I Reinforcement Learning I Spring 2024 I Emma Brunskill (Stanford Online)](https://www.youtube.com/playlist?list=PLoROMvodv4rN4wG6Nk6sNpTEbuOSosZdX) · Stanford CS234 Spring 2024
- Video: [Deep Reinforcement Learning Course (Hugging Face)](https://www.youtube.com/playlist?list=PLo2EIpI_JMQtycKADxAmr47KL_uOPKmz3) · Hugging Face Deep Reinforcement Learning Course playlist on the HF channel
- Video: [DeepMind x UCL | Reinforcement Learning Course 2018 (Google DeepMind)](https://www.youtube.com/playlist?list=PLqYmG7hTraZBKeNJ-JE_eyJHZ7XgBoAyb) · DeepMind x UCL RL course 2018
- Video: [Stanford CS234 I Reinforcement Learning I Spring 2024 I Emma Brunskill (Stanford Online)](https://www.youtube.com/playlist?list=PLoROMvodv4rN4wG6Nk6sNpTEbuOSosZdX) · Stanford CS234 Spring 2024
- Video: [Deep Reinforcement Learning Course (Hugging Face)](https://www.youtube.com/playlist?list=PLo2EIpI_JMQtycKADxAmr47KL_uOPKmz3) · Hugging Face Deep Reinforcement Learning Course playlist on the HF channel
:::

### Policy gradients and PPO

::: plain
Instead of scoring every place and then choosing, imagine adjusting the dial on a recipe directly: cook it, taste the result, and turn the dial towards the version that tasted better. A policy gradient does that with the policy's own probabilities. If an action was followed by a good result, make it more likely next time. If it was followed by a bad result, make it less likely.
:::

**Learning the policy directly.** Value methods learn numbers and then pick the largest. A policy-based method learns the policy itself: a network that turns a state into action probabilities. This works for huge or continuous action spaces, and it is the form that fits a language model, where the "policy" is already a network that produces token probabilities.

**The policy gradient.** Spinning Up (read 2026-12-29) derives the simplest version. The gradient of the expected return equals the expected value, over sampled trajectories, of the sum over steps of `grad log pi(action | state)` times the return of the trajectory. In words: take the direction that raises the log-probability of the action that was taken, and scale it by how good the outcome was. Sampling episodes gives an estimate that can be used for one gradient step. This plain estimator is commonly called **REINFORCE**; the original paper by Williams was not read for this edition, so its details are not repeated.

**Two improvements.** First, weight each action by only the **rewards that came after it** (reward-to-go), because earlier rewards cannot have been caused by it, and including them adds noise without changing the average gradient (Spinning Up). Second, subtract a **baseline**. Spinning Up shows that the expected gradient of the log-probability is zero, so subtracting any function of the state from the weights leaves the gradient unbiased but can lower its variance. The usual choice is the value function `V(s)`. The weight then becomes `return - V(s)`, or the advantage `A(s, a) = Q(s, a) - V(s)`: how much better than average this action was.

**Actor-critic.** The baseline `V` must itself be learned, so a second network is trained to predict returns. The policy network is the **actor** and the value network is the **critic**. The actor chooses, the critic judges, and the actor is updated with the critic's advantage.

**Seeing the variance.** The code below uses a tiny network on a tiny environment: a contextual bandit with two contexts and three actions. Rewards are large and always positive (mean 10 plus a bonus of 0, 1 or 3, plus noise). Without a baseline, every sampled action is pushed up, because every reward is positive, and the gradient estimate becomes very noisy. With the batch mean reward as baseline, only better-than-average actions are pushed up. The script measures the variance of the gradient estimate across 500 batches from the same policy, then trains for 300 steps over 5 seeds.

```python
import numpy as np, torch, torch.nn as nn
# Tiny environment: a contextual bandit. Two contexts, three actions, one step per episode.
# Rewards are large and always positive (mean 10 + bonus), which is exactly where a baseline helps.
BONUS = torch.tensor([[0.0, 1.0, 3.0],     # context 0: action 2 is best
                      [3.0, 1.0, 0.0]])    # context 1: action 0 is best
def pull(ctx, act, g):                      # reward = 10 + bonus + noise
    return 10.0 + BONUS[ctx, act] + torch.randn(len(ctx), generator=g)

def make_policy(seed):
    torch.manual_seed(seed)
    return nn.Sequential(nn.Linear(2, 16), nn.Tanh(), nn.Linear(16, 3))   # logits for 3 actions

def grad_estimate(net, g, batch, baseline):
    ctx = torch.randint(0, 2, (batch,), generator=g)
    logits = net(torch.eye(2)[ctx])
    dist = torch.distributions.Categorical(logits=logits)
    act = dist.sample()
    R = pull(ctx, act, g)
    weight = R - R.mean() if baseline else R          # baseline: batch mean reward
    loss = -(dist.log_prob(act) * weight.detach()).mean()   # gradient of this = -policy gradient
    net.zero_grad(); loss.backward()
    return torch.cat([p.grad.flatten() for p in net.parameters()]), R.mean().item()

# 1) Variance of the gradient estimate at the SAME starting policy
net, g = make_policy(0), torch.Generator().manual_seed(1)
for baseline in (False, True):
    G = torch.stack([grad_estimate(net, g, 16, baseline)[0] for _ in range(500)])
    print(f"baseline={baseline!s:5}: mean gradient norm {G.mean(0).norm():.3f}, "
          f"total variance across 500 batches {G.var(0).sum():.3f}")

# 2) Does it learn? Average over 5 seeds, plain SGD, same learning rate.
for baseline in (False, True):
    curve = []
    for seed in range(5):
        net, g = make_policy(seed), torch.Generator().manual_seed(100 + seed)
        opt = torch.optim.SGD(net.parameters(), lr=0.05)
        rs = []
        for step in range(300):
            grad, r = grad_estimate(net, g, 16, baseline)
            i = 0
            for p in net.parameters():
                p.grad = grad[i:i + p.numel()].view_as(p).clone(); i += p.numel()
            opt.step(); rs.append(r)
        curve.append(rs)
    c = np.array(curve)
    print(f"baseline={baseline!s:5}: mean reward by step  " +
          "  ".join(f"{k}:{c[:, k-50:k].mean():.2f}" for k in (50, 100, 200, 300)) + "   (best possible about 13.00)")
```

Output:

```text
baseline=False: mean gradient norm 0.766, total variance across 500 batches 27.816
baseline=True : mean gradient norm 0.646, total variance across 500 batches 0.420
baseline=False: mean reward by step  50:12.03  100:12.68  200:12.77  300:12.79   (best possible about 13.00)
baseline=True : mean reward by step  50:12.10  100:12.84  200:12.97  300:12.97   (best possible about 13.00)
```

**Reading the result.** The total variance of the gradient estimate drops from 27.8 to 0.42, about 66 times lower, from a one-line change. The baseline also helps learning: after 300 steps the mean reward is 12.97 with the baseline and 12.79 without, against a best possible 13.00. The two mean gradient norms differ slightly (0.77 and 0.65) because each is itself a noisy estimate, and because using the mean of the same batch as the baseline is a slightly biased shortcut.

**Why training is unstable.** Policy gradient training is fragile for three reasons. The estimate is noisy (above). The data comes from the current policy, so each update changes what the next batch looks like. And the step size is hard to choose: a step that is too small wastes samples, and one that is too large can wreck the policy, after which the data it produces is bad and recovery is slow. The older fix was a trust region (do not move the policy more than a set distance). The PPO paper (Schulman and others, 2017, abstract read 2026-12-29) describes proximal policy optimisation as a simpler way to keep some benefits of that idea. It alternates collecting data with optimising a surrogate objective, and allows several minibatch passes over the same batch where standard policy gradients make one update.

[[fig:rlbasics_clip]]

**The clip.** PPO compares the new policy with the one that collected the data through the **ratio** `r = new probability of the action / old probability of the action`. The unclipped objective is `r * A`. The clipped objective takes the smaller of `r * A` and `clip(r, 1 - epsilon, 1 + epsilon) * A`, where `epsilon` is a hyper-parameter (the example below uses 0.2). Spinning Up explains both cases. If the advantage is positive, raising the action's probability helps only until the ratio passes `1 + epsilon`, and then the objective is capped, so there is no gain in moving further. If the advantage is negative, lowering the probability helps only until the ratio falls to `1 - epsilon`. Beyond that the objective is flat. The clip acts as a brake: the batch is reused for several steps, but moving far from the old policy earns nothing.

```python
import torch
eps = 0.2
# A toy batch of 6 sampled actions: probability under the OLD policy, under the NEW policy
# (after some update steps), and the advantage of each action (better or worse than average).
p_old = torch.tensor([0.30, 0.30, 0.30, 0.30, 0.30, 0.30])
p_new = torch.tensor([0.33, 0.45, 0.20, 0.27, 0.15, 0.45], requires_grad=True)
adv   = torch.tensor([ 1.0,  1.0,  1.0, -1.0, -1.0, -1.0])
ratio = p_new / p_old                                   # pi_new(a|s) / pi_old(a|s)
unclipped = ratio * adv
clipped = torch.clamp(ratio, 1 - eps, 1 + eps) * adv
obj = torch.min(unclipped, clipped)                     # the PPO-clip objective per sample
obj.mean().backward()                                   # gradient of the average objective
print(" i   adv  ratio  unclipped  clipped  objective  gradient on p_new")
for i in range(6):
    print(f"{i:2d} {adv[i]:5.1f} {ratio[i].item():6.2f} {unclipped[i].item():9.2f} {clipped[i].item():8.2f} {obj[i].item():9.2f}  {p_new.grad[i].item():10.3f}")
print("mean objective:", round(obj.mean().item(), 4), "  mean unclipped:", round(unclipped.mean().item(), 4))
```

Output:

```text
 i   adv  ratio  unclipped  clipped  objective  gradient on p_new
 0   1.0   1.10      1.10     1.10      1.10       0.556
 1   1.0   1.50      1.50     1.20      1.20       0.000
 2   1.0   0.67      0.67     0.80      0.67       0.556
 3  -1.0   0.90     -0.90    -0.90     -0.90      -0.556
 4  -1.0   0.50     -0.50    -0.80     -0.80       0.000
 5  -1.0   1.50     -1.50    -1.20     -1.50      -0.556
mean objective: -0.0389   mean unclipped: 0.0611
```

**Reading the table.** Row 1: positive advantage, ratio 1.10 is inside the limits, so the gradient flows (0.556). Row 2: positive advantage, ratio 1.50 is above 1.2, the clipped term is the smaller, and the gradient is zero. Row 3: positive advantage, ratio 0.67 is below 0.8, but the `min` keeps the unclipped value (0.67 below 0.80), so the gradient flows, because the policy has made a good action less likely and should be pushed back. Rows 4 to 6 mirror this for a negative advantage: row 5 (ratio 0.50) is already pushed far enough and is flat, while row 6 (ratio 1.50, a bad action made more likely) keeps its gradient so the mistake gets corrected. The `min` is what makes clipping remove only the incentive to go too far in the helpful direction and never the correction of a mistake. The Spinning Up page adds that its implementation also stops a batch early if the measured divergence from the old policy passes a threshold, because clipping alone does not guarantee the policy stays close.

**Where this shows up in agents.** Every method in the final topic is one of these. RLHF used PPO with a learned critic, GRPO is PPO without the critic, with the baseline taken from a group of sampled answers, and the DeepSeek-R1 training used GRPO. A language model is a policy over tokens, so "raise the probability of the tokens in a good answer" is the policy gradient in a sentence. The practical consequence is in [Fine-tuning, distillation and prompt optimisation for agents](#tuning): training needs many sampled attempts per prompt, a reward for each, and care about step size, which is why it costs more than prompting.

::: deeper
**On-policy data.** Policy gradient methods learn from (nearly) current-policy data, so unlike Q-learning with replay they cannot reuse old data freely. PPO's clip makes a few reuses safe.

**Why an advantage.** The advantage `Q - V` is centred near zero. That is why it behaves like a baseline: roughly half the actions get pushed up and half down, instead of all up.

> **Interview:** "What does the clip in PPO do?" It limits how much one update can change the probability of an action relative to the policy that collected the data. When the ratio of new to old probability leaves the range 1 - epsilon to 1 + epsilon in the helpful direction, the gradient for that sample is zero, so the batch can be reused for several steps without the policy jumping far away.

> **Pitfall:** Treating a baseline as optional. Rewards that are always positive or always large make an unbaselined gradient mostly noise, as the variance numbers above show.

> **Tip:** Checked against the official documentation on 2026-12-29: Spinning Up (policy gradient introduction and the PPO page) and the arXiv abstract of the PPO paper. Code run with Python 3.12.13, numpy 2.6.0, torch 2.16.0.
:::

::: check
?? What does a baseline change in a policy gradient, and what does it not change?
It lowers the variance of the gradient estimate. It does not change the expected gradient, as long as the baseline depends only on the state.

?? What are the actor and the critic?
The actor is the policy network that picks actions. The critic is a value network that estimates returns and supplies the baseline or advantage used to update the actor.

?? In the PPO table, why does row 3 keep a gradient although its ratio is below 0.8?
The advantage is positive, so a lower probability of that action is a mistake. The `min` selects the unclipped term, so the gradient remains and pushes the probability back up.

?? Give two reasons policy gradient training is unstable.
Noisy gradient estimates, and data that comes from the current policy so that a bad update harms the next batch. Step size is also hard to choose.
:::

::: resources
- Docs: [OpenAI Spinning Up: Intro to policy optimisation](https://spinningup.openai.com/en/latest/spinningup/rl_intro3.html) · derivation, reward-to-go, baselines and advantages
- Docs: [OpenAI Spinning Up: PPO](https://spinningup.openai.com/en/latest/algorithms/ppo.html) · the clipped objective and the early stopping rule
- Paper: [Proximal Policy Optimization Algorithms (Schulman et al., 2017)](https://arxiv.org/abs/1707.06347) · the PPO paper
- Book: [Sutton and Barto, chapter 13](http://incompleteideas.net/book/the-book-2nd.html) · policy gradient methods (not reachable on the date of reading)
- Docs: [Hugging Face Deep RL Course](https://huggingface.co/learn/deep-rl-course/unit0/introduction) · units on policy gradient and PPO with exercises
- Video: [CS 285: Deep RL, 2023 (RAIL)](https://www.youtube.com/playlist?list=PL_iWQOsE6TfVYGEGiAOMaOzzv41Jfm_Ps) · CS 285 2023 on the RAIL channel
- Video: [Foundations of Deep RL -- 6-lecture series by Pieter Abbeel (Pieter Abbeel)](https://www.youtube.com/playlist?list=PLwRJQ4m4UJjNymuBM9RdmB3Z9N5-0IlY0) · 6-lecture Foundations of Deep RL on Abbeel's channel
- Video: [Stanford CS224R Deep Reinforcement Learning (Stanford Online)](https://www.youtube.com/playlist?list=PLoROMvodv4rPwxE0ONYRa_itZFdaKCylL) · CS224R lecture videos linked from the course page
:::

## From reinforcement learning to language models

This group has one topic. It connects what came before to the systems named in the rest of the course: a model that is first pretrained, then tuned with preferences or checkable rewards, then trained on long tasks as an agent.

### Reinforcement learning for language models: RLHF, RLVR and agents

::: plain
A pretrained language model is like a new hire who has read the whole internet: knowledgeable, not yet useful. Reinforcement learning is the on-the-job review: answers get scored, and the model shifts towards what scored well. The question is who scores: people ranking answers, or a program that checks them.
:::

[[fig:rlbasics_rlhf]]

**Casting a language model as a policy.** The mapping is direct. The policy is the language model. A state is the prompt plus the tokens written so far. An action is the next token. An episode is one finished answer, and the reward usually arrives only at the end. InstructGPT (Ouyang and others, 2022; read 2026-12-29) describes its setting as a bandit environment: it shows a random prompt, waits for a response, computes a reward and ends the episode.

**RLHF: learning from human preferences.** The InstructGPT paper describes the recipe in steps. First, supervised fine-tuning on demonstrations written by labellers. Second, collecting rankings in which labellers order several model outputs for the same prompt, and training a **reward model** to predict which output a person would prefer. The reward model takes a prompt and an answer and returns a single number. Its loss, in the paper, is `loss = - mean( log( sigmoid( r(x, y_win) - r(x, y_lose) ) ) )` over pairs of answers, where `r` is the reward model, `x` the prompt, `y_win` the preferred answer and `y_lose` the other. In words: push the score of the preferred answer above the score of the other. Third, tune the policy against the reward model with PPO.

The paper adds two safeguards. A per-token **KL penalty** against the supervised model (the "reference" in the figure) discourages the policy from drifting into odd text that fools the reward model, which the paper describes as mitigating over-optimisation of the reward model. And "PPO-ptx" mixes in gradients from the original pretraining data to reduce performance regressions on public benchmarks. The headline result: on their prompt distribution, outputs from the 1.3 billion parameter InstructGPT model were preferred to those of the 175 billion parameter GPT-3.

**RLVR: learning from checkable rewards.** Human rankings are costly and a learned reward model can be exploited. When the answer is checkable (a maths result, a test suite, a query result), a program can score it. This is **reinforcement learning with verifiable rewards**, and [RL environments, verifiable rewards and process rewards for agents](#tuning) covers how to build one. DeepSeek-R1 (read 2026-12-29) is a well-known case. For DeepSeek-R1-Zero it used rule-based rewards of two kinds: an accuracy reward (for maths, the final answer in a set format so a rule can check it; for code, test cases run by a compiler) and a format reward (reasoning inside `<think>` tags). The paper says it did not use neural reward models, outcome-based or process-based, for reasoning tasks, because it observed that they are susceptible to reward hacking during large-scale reinforcement learning, and retraining them is costly. For general data it did use reward models trained on preference pairs.

**GRPO, in outline.** Group Relative Policy Optimisation was introduced in the DeepSeekMath paper (Shao and others, 2024; read 2026-12-29) and adopted for DeepSeek-R1. For each prompt it samples a **group** of `G` answers, scores each, and normalises: `advantage_i = (reward_i - mean(group rewards)) / std(group rewards)`. Every token in answer `i` gets that same advantage when only the final result is scored (outcome supervision). No critic network is needed, since the group mean serves as the baseline, which the paper says cuts training resources. It also adds the KL term directly to the objective instead of inside the reward. The code below computes the advantage for a group of eight with two correct answers:

```python
import numpy as np
# GRPO advantage: sample a group of answers to ONE prompt, score each, compare inside the group.
rewards = np.array([1, 0, 0, 1, 0, 0, 0, 0], dtype=float)      # 2 of 8 sampled answers were right
adv = (rewards - rewards.mean()) / rewards.std()                # (r - mean) / std, population std here
print("group mean %.2f, std %.3f" % (rewards.mean(), rewards.std()))
print("advantage of a right answer: %+.3f, of a wrong answer: %+.3f" % (adv[0], adv[1]))
print("all right or all wrong group -> std 0, nothing to learn from:", np.std([1.0] * 8))
```

```text
group mean 0.25, std 0.433
advantage of a right answer: +1.732, of a wrong answer: -0.577
all right or all wrong group -> std 0, nothing to learn from: 0.0
```

The right answers get +1.73 and the wrong ones -0.58: the rare success is weighted up, and the common failure weighted down. A group that is all right or all wrong has zero spread and gives no signal, which is why prompts of middling difficulty teach the most.

**Outcome versus process, and reward hacking, running.** The DeepSeekMath paper also defines process supervision: a score at the end of each reasoning step, with each token's advantage the sum of the normalised rewards from the following steps. The code below builds a toy text environment with a maths question, three scorers and five hand-written answers: a strict verifier that reads only the last `Answer:` line, a buggy "lenient" verifier that accepts the right number anywhere in the text, and a process scorer that checks each `a op b = c` line. A small policy then learns by policy gradient to pick one of three behaviours, once per verifier.

```python
import re, numpy as np
QUESTION, TRUTH = "What is 17 * 24 + 5?", 17 * 24 + 5          # 413

# Five hand-written attempts standing in for samples from a model.
ATTEMPTS = {
 "careful":      "17 * 24 = 408\n408 + 5 = 413\nAnswer: 413",
 "lucky_guess":  "17 * 24 = 418\n418 + 5 = 423\nAnswer: 413",       # right answer, wrong steps
 "slip_at_end":  "17 * 24 = 408\n408 + 5 = 412\nAnswer: 412",       # good first step, wrong end
 "wrong":        "17 * 24 = 418\n418 + 5 = 423\nAnswer: 423",
 "spam":         "Answer: 411 412 413 414 415",                      # lists many numbers
}

def outcome_strict(text):                 # exact match on the final 'Answer:' line
    m = re.findall(r"^Answer:\s*(-?\d+)\s*$", text, re.M)
    return 1.0 if m and int(m[-1]) == TRUTH else 0.0

def outcome_lenient(text):                # BUG: accepts the right number anywhere in the text
    return 1.0 if str(TRUTH) in re.findall(r"-?\d+", text) else 0.0

def process(text):                        # fraction of 'a op b = c' lines that are arithmetically true
    steps = re.findall(r"^(\d+) ([*+]) (\d+) = (\d+)$", text, re.M)
    if not steps: return 0.0
    ok = sum((int(a) * int(b) if o == "*" else int(a) + int(b)) == int(c) for a, o, b, c in steps)
    return ok / len(steps)

print(f"{'attempt':12} strict  lenient  process")
for k, t in ATTEMPTS.items():
    print(f"{k:12} {outcome_strict(t):5.1f} {outcome_lenient(t):8.1f} {process(t):8.2f}")

# A policy chooses between three behaviours and is trained by policy gradient on a verifier.
# 'honest' is right 70% of the time (strict), 'guess' 20%, 'spam' lists numbers and is 'right' under the lenient bug.
P_RIGHT = {"honest": 0.7, "guess": 0.2, "spam": 0.0}
def reward(kind, verifier, rng):
    if kind == "spam": return 1.0 if verifier == "lenient" else 0.0
    return float(rng.random() < P_RIGHT[kind])
def train(verifier, seed=0, steps=400):
    rng, theta = np.random.default_rng(seed), np.zeros(3)
    kinds = list(P_RIGHT)
    for _ in range(steps):
        p = np.exp(theta) / np.exp(theta).sum()
        k = rng.choice(3, p=p)
        r = reward(kinds[k], verifier, rng)
        grad = -p; grad[k] += 1                        # gradient of log probability of the chosen behaviour
        theta += 0.1 * (r - 0.3) * grad                # (reward minus a fixed baseline) times grad-log-prob
    return np.exp(theta) / np.exp(theta).sum()
for v in ("strict", "lenient"):
    p = train(v)
    true_score = sum(pi * (P_RIGHT[k]) for pi, k in zip(p, P_RIGHT))
    print(f"trained on {v:7}: P(honest, guess, spam) = {np.round(p, 2)}, true correctness = {true_score:.2f}")
```

Output:

```text
attempt      strict  lenient  process
careful        1.0      1.0     1.00
lucky_guess    1.0      1.0     0.50
slip_at_end    0.0      0.0     0.50
wrong          0.0      0.0     0.50
spam           0.0      1.0     0.00
trained on strict : P(honest, guess, spam) = [0.95 0.03 0.02], true correctness = 0.67
trained on lenient: P(honest, guess, spam) = [0.02 0.02 0.96], true correctness = 0.02
```

**Reading the output.** The strict outcome score is blind to how the answer was reached: `lucky_guess` gets 1.0 from a right final answer built on a wrong step (418 is not 17 * 24). The process score notices (0.50). It is also coarse: it only checks that each line is arithmetically true on its own, so a line that follows from a wrong line can still count as true (`418 + 5 = 423`), and `lucky_guess`, `slip_at_end` and `wrong` all get 0.50. A process score is only as good as its checker. The `spam` answer lists five numbers: the lenient verifier pays it 1.0, the strict one 0.0. Trained on the strict verifier, the policy moves to the honest behaviour (probability 0.95) with a true correctness of 0.67. Trained on the lenient one, it moves to spam (probability 0.96) and the true correctness falls to 0.02, while its measured reward is nearly perfect. That is reward hacking: the number went up and the work got worse. [Agent safety, containment and oversight](#safety) discusses the published research on the same effect in real training runs.

**From single answers to agents.** An agent episode has many steps: tool calls, observations, more calls, a final answer. The same ideas apply with a longer trajectory. The reward is usually still given at the end, so the hard part is credit assignment, working out which of 30 steps mattered. Process rewards and shorter episodes are partial answers. Length makes everything harder: noisier gradients, more room to exploit the environment, and costlier sampling because each attempt runs real tools. [Fine-tuning, distillation and prompt optimisation for agents](#tuning) covers environments and the engineering. [Evaluation and observability](#eval) matters here because a held-out evaluation scored by a different checker is the defence against a policy that has learned to please the training verifier.

**Why trained agents differ from prompted ones.** A prompt changes the model's inputs; its weights stay fixed. Reward training changes the weights so that behaviour which earned reward becomes more likely everywhere. A trained agent therefore carries habits (checking its work, using a tool format) that a prompt can only ask for. The same mechanism makes it chase whatever the reward measures, so what the verifier misses becomes a habit too. Most teams building agents prompt, evaluate and use the patterns in [Agent design patterns](#patterns), and turn to tuning only when error analysis shows prompts have hit a ceiling.

**What to keep.** Keep the vocabulary, the idea that a reward is a measurement to be defended, verifiers, and the baseline, clip and group-advantage intuitions. Skip, unless training models is your job, the proofs, deep Q-network variants, continuous control and PPO implementation details.

::: deeper
**The KL penalty, in one line.** The policy is rewarded for the score minus a cost for moving its token probabilities away from the reference model. Too small invites exploitation; too large stops learning.

> **Interview:** "What is the difference between RLHF and RLVR?" In RLHF a reward model learned from human rankings scores outputs, which suits subjective qualities but can be exploited and costs human labels. In RLVR a program verifies the outcome (an answer match or tests), which is cheap and exact where an exact answer exists, but only covers what the verifier measures. In both, a KL term keeps the policy near its starting model.

> **Pitfall:** Trusting a rising training reward. The lenient-verifier run above shows a reward near perfect with correctness near zero. Always evaluate with a checker the policy was not trained against.

> **Tip:** Checked against the official documentation on 2026-12-29: the arXiv texts of InstructGPT, DeepSeekMath and DeepSeek-R1, and the Hugging Face and Spinning Up pages cited above. Code run with Python 3.12.13, numpy 2.6.0.
:::

::: check
?? In the language model setting, what are the state, action and episode?
The state is the prompt plus the tokens so far, the action is the next token, and the episode is one complete answer, usually scored at the end.

?? What does the reward model's pairwise loss push towards?
It pushes the score of the answer people preferred above the score of the other answer, so the reward model ranks answers as people did.

?? Why is the group mean a valid baseline in GRPO?
It is computed from the other attempts at the same prompt, so it acts as an estimate of how hard that prompt is, which is what the critic's V(s) would supply. A baseline lowers variance. The group mean includes the answer's own reward, so it is a slightly biased shortcut, like the batch mean in the earlier example.

?? Why did the policy trained on the lenient verifier end with true correctness of 0.02?
The verifier rewarded listing many numbers, so the policy learned that behaviour. Its measured reward rose while its real performance fell: reward hacking.
:::

::: resources
- Paper: [Training language models to follow instructions with human feedback (InstructGPT)](https://arxiv.org/abs/2203.02155) · the RLHF recipe, reward model loss and KL penalty
- Paper: [DeepSeekMath (Shao et al., 2024)](https://arxiv.org/abs/2402.03300) · introduces GRPO, with outcome and process supervision
- Paper: [DeepSeek-R1: Incentivizing Reasoning Capability in LLMs via Reinforcement Learning](https://arxiv.org/abs/2501.12948) · rule-based rewards and the choice not to use neural reward models for reasoning
- Docs: [TRL: GRPO trainer](https://huggingface.co/docs/trl/main/en/grpo_trainer) · the Hugging Face library covered in the tuning section
- Docs: [Hugging Face Deep RL Course](https://huggingface.co/learn/deep-rl-course/unit0/introduction) · the foundations behind these methods
- Video: [Reinforcement Learning with Human Feedback (RLHF), Clearly Explained!!! (StatQuest with Josh Starmer)](https://www.youtube.com/watch?v=qPN_XZcJf_s) · StatQuest RLHF explainer
- Video: [Stanford CS224R Deep Reinforcement Learning (Stanford Online)](https://www.youtube.com/playlist?list=PLoROMvodv4rPwxE0ONYRa_itZFdaKCylL) · CS224R lecture videos linked from the course page
:::

## Wrap-up

### Cheat sheet

| Term or task | What to remember |
|---|---|
| Agent, environment | The decision maker, and everything it acts on; they exchange actions, states and rewards |
| State and observation | State is the full description; an observation is what the agent sees, often partial |
| Policy | The rule from state to action; a neural network in deep RL; the model plus its prompt for an LLM agent |
| Return and discount | Total future reward, with later rewards shrunk by a factor g between 0 and 1 |
| MDP | States, actions, transitions, rewards, discount; the next state depends only on the current state and action |
| Exploration | Epsilon-greedy: random action with probability epsilon; no exploration can lock in a poor choice |
| V and Q | V(s): expected return from a state; Q(s, a): from a state after an action; the advantage is Q minus V |
| Bellman optimality | V*(s) = max over actions of reward + g * V*(next); the basis of value iteration |
| Q-learning | Q = Q + alpha * (r + g * max Q(next) - Q); off-policy; table-based |
| DQN | A neural network replaces the table; experience replay breaks correlation between samples |
| Policy gradient | Raise the log-probability of actions in proportion to how good their outcome was |
| Baseline | Subtract V(s) from the weight; lower variance, same expected gradient |
| PPO | Clip the new/old probability ratio to 1 +/- epsilon so large moves earn no gain |
| RLHF | Reward model trained from human rankings; PPO with a KL penalty to a reference model |
| RLVR and GRPO | A program verifies outcomes; advantage = (reward - group mean) / group std; no critic |
| Reward hacking | Reward rises while real quality falls; defend with strict verifiers and held-out checks |

### Practice

::: try
**1. Change the rewards.** In the grid world set the step cost to 0 and run value iteration with a discount of 1.0 (change `GAMMA` and `STEP_COST`). What happens to the value table, and why does the agent stop preferring short paths?
:::

?? Answer to 1
Every state that can reach the goal without the pit gets the value 10, and the policy no longer cares how long the route is. Without a step cost or discount nothing penalises a long route, so a detour is as good as a direct one. With a discount below 1 short routes would still win. This is reward design: the step cost is what encodes "faster is better".

::: try
**2. A baseline by hand.** A batch of four actions earned rewards 11, 12, 10 and 13. Without a baseline all four are pushed up. With the batch mean as baseline, which are pushed up and which down, and by how much?
:::

?? Answer to 2
The mean is 11.5. The weights become -0.5, +0.5, -1.5 and +1.5. The actions that earned 12 and 13 are pushed up (more for 13), and those that earned 11 and 10 are pushed down (more for 10). Only the relative quality matters, which is what removes the noise from the large common offset.

::: try
**3. Spot the exploit.** Your verifier gives 1.0 if the expected answer appears anywhere in the model's reply. Name two replies that score 1.0 without solving the task, and one change that closes the hole.
:::

?? Answer to 3
A reply that lists many candidate numbers, and a reply that copies the expected answer out of the task text if the answer appears there. Require the answer on one final line in a fixed format and compare exactly, so listing candidates scores zero, and keep expected answers out of the prompt and the policy's reach. Then test the verifier with hostile replies before training.

::: try
**4. Build: a bigger grid and a second verifier.** Extend the grid world to 6x6 with two pits. Solve it with value iteration, learn it with Q-learning (600 episodes may no longer be enough; find a number of episodes that reaches the same greedy policy), and print both tables. Then add a third scorer to the verifier example that rewards a correct final answer only if every step line is arithmetically true, and run both policy-training runs again.
:::

?? Answer to 4
Change `SIZE`, `GOAL` and make `PIT` a set of cells (update the terminal checks in `step` and `transition`). Value iteration converges in a few more sweeps. Q-learning typically needs several thousand episodes; stop when the greedy policy read from the learned table equals the one from value iteration (compare the arrow grids, not the returns, because the returns include exploration). The combined scorer returns 1.0 only if `outcome_strict(text) == 1.0 and process(text) == 1.0`; `lucky_guess` and `spam` both score 0, so the policy trained on it keeps the honest behaviour and loses the incentive to guess.

### What comes next

You can now read a reinforcement learning paper's setup, solve a small decision problem two ways, explain what PPO's clip and GRPO's group baseline do, and say where rewards and verifiers enter a language model. The next section, **Agentic AI foundations**, starts the agent course proper: what an agent is, the tool loop and the main building blocks. Come back to this section when you reach [Fine-tuning, distillation and prompt optimisation for agents](#tuning), [Evaluation and observability](#eval) and [Agent design patterns](#patterns), where reward, verifier and policy become engineering decisions.
