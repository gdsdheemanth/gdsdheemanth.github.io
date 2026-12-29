This section is the second of the prerequisites. It teaches how neural networks work, from a single neuron up to the convolutional and recurrent networks that came before transformers, for a data engineer who has not trained one. It builds on [Machine learning foundations](#mlbasics) (features, loss, overfitting, train and test splits) and leads into [Transformers and language models](#transformers), where the same ideas are used at scale.

Every model an agent calls is a neural network. Agent work needs the ideas here: what a loss is, why a model overfits, what an embedding is, why a long context is hard. It rarely needs you to train a network from scratch. Most agent engineers call a trained model through an API, and fine-tune only when evidence says so (see [Fine-tuning, distillation and prompt optimisation for agents](#tuning)). Each topic ends with a short paragraph on where the idea shows up in agents, and says what you can safely skip. The video courses that go with this section are collected in [Start here: a learning path and the best video courses](#learnpath).

**What you will be able to do afterwards**

- Explain what a neuron, a layer and an activation function do, and why a network without non-linearity cannot solve XOR.
- Write the forward and backward pass of a small network by hand, and check the gradients against PyTorch autograd.
- Compare SGD, momentum and Adam, say what a learning rate schedule, dropout, weight decay and normalisation are for, and run a short checklist when training misbehaves.
- Write a complete PyTorch training loop: Dataset, DataLoader, nn.Module, optimiser, evaluation, saving and loading.
- Explain convolutions, pooling and transfer learning, and count parameters in a convolutional versus a dense layer.
- Explain why plain recurrent networks forget, how gates fix it, and why attention replaced recurrence.
- Explain what an embedding is, train a small one with a contrastive loss, and connect it to vector search and RAG.

**A note on sources.** Definitions and history come from the sources named in each topic's resources: Dive into Deep Learning (d2l.ai), the Goodfellow, Bengio and Courville book, the Stanford CS231n notes, the PyTorch tutorials and the original papers on arXiv. All code was run for real on a laptop CPU in seconds, with fixed seeds, and the printed output is the real output. Where a page could not be read, the topic says so. The small datasets either ship inside scikit-learn (digits) or are generated in the code, so nothing is downloaded.

Each topic follows the usual order: plain words, explanation, code, Go deeper, Check yourself, and resources to learn more.

## Neural network basics

This group builds the smallest working pieces. The first topic is the neuron and why layers and non-linearity are needed. The second is how a network learns: a loss to measure error, gradient descent to reduce it and backpropagation to find the gradients. The third is the practice that makes training work in real life, and the fourth puts everything into a PyTorch training loop you can reuse.

### Neurons, layers and activation functions

::: plain
A neuron is a tiny decision rule. It takes some numbers, gives each a weight (how much it matters), adds them up, and answers with one number. One neuron can only draw a straight line between two groups. Stack neurons in layers, with a bend between the layers, and the network can draw almost any shape.
:::

[[fig:dl_neuron]]

**The neuron.** An artificial neuron computes `z = w1*x1 + w2*x2 + ... + b`, where each `x` is an input, each `w` is a weight that says how much that input counts, and `b` is a bias that shifts the result. Then it applies an activation function `f` to get the output `y = f(z)`. If you know linear regression, this is a linear model with a function wrapped around it. The weights and the bias are the numbers training will change.

The first neuron model with a learning rule was the perceptron. It uses a step activation: output 1 if `z` is above zero and 0 otherwise. With hand-picked weights a single such neuron computes AND (weights 1 and 1, bias -1.5: for inputs 1 and 1, `z = 0.5`, so the output is 1, and for 1 and 0, `z = -0.5`, so the output is 0) or OR (bias -0.5). The code below prints both.

**One neuron draws one line.** Plot the four XOR inputs (0,0), (0,1), (1,0) and (1,1). XOR answers 1 when exactly one input is 1. The two points that answer 1 sit on opposite corners, so no single straight line puts them on one side and the other two points on the other side. The Goodfellow, Bengio and Courville book uses XOR as its first worked example of a feedforward network for this reason. In the code, a single logistic neuron trained for 5,000 steps outputs 0.5 for all four inputs: it cannot do better than guessing.

**Layers.** A layer is many neurons that look at the same inputs, each with its own weights. In matrix form a layer is `h = f(x W + b)`, where `x` is the input vector, `W` is a matrix with one column per neuron and `b` holds one bias per neuron. A network is layers in a chain: the output of one is the input of the next. The layers between the input and the output are called hidden layers because training data never shows what they should produce. Adding one hidden layer of four tanh units solves XOR in the code: after training the outputs round to 0, 1, 1, 0.

[[fig:dl_xor]]

**Why the activation function matters.** Suppose every layer is only `x W + b`. Two such layers give `(x A) B = x (A B)`: a single layer with weights `A B`. The code checks this numerically: two linear layers and one layer with the product matrix give the same number, -0.0585. Without a bend between them, depth adds nothing. The activation function is the bend. Common choices:

| Activation | Formula | Output range | Where it is used |
|---|---|---|---|
| Sigmoid | `1 / (1 + exp(-z))` | 0 to 1 | Output of a yes/no classifier; gates |
| Tanh | `(exp(z) - exp(-z)) / (exp(z) + exp(-z))` | -1 to 1 | Hidden units in older networks; recurrent cells |
| ReLU | `max(0, z)` | 0 upwards | Default for hidden layers in many networks |

For example, sigmoid(0) is 0.5, sigmoid(2) is about 0.88, tanh(1) is about 0.76, and ReLU(-2) is 0. ReLU is cheap and does not flatten for positive inputs, which helps training. Sigmoid and tanh flatten at both ends, where their slope is almost zero, and this matters in the next topic.

**What a network can represent.** The universal approximation theorem says that a network with one hidden layer and enough units can approximate any reasonable function to any accuracy. The Goodfellow, Bengio and Courville book states the practical reading well: a large enough network can represent the function, but there is no guarantee that training will find it. So the theorem says the network is expressive enough, and says nothing about how many units are needed, how much data, or whether gradient descent will find the weights. That is why depth, data and training practice matter in the next topics.

```python
import numpy as np

# One neuron: output = activation(w . x + b)
def neuron(x, w, b, act):
    return act(np.dot(w, x) + b)

step = lambda z: 1.0 if z > 0 else 0.0
# A neuron with hand-picked weights computes AND, another computes OR
for name, w, b in [("AND", [1, 1], -1.5), ("OR", [1, 1], -0.5)]:
    outs = [neuron(np.array(x), np.array(w), b, step) for x in [(0,0),(0,1),(1,0),(1,1)]]
    print(name, outs)

# XOR data
X = np.array([[0,0],[0,1],[1,0],[1,1]], float)
y = np.array([[0],[1],[1],[0]], float)

# Single neuron (logistic, no hidden layer) trained by gradient descent: cannot learn XOR
sigmoid = lambda z: 1 / (1 + np.exp(-z))
rng = np.random.default_rng(0)
w = rng.normal(size=(2, 1)); b = np.zeros((1,))
for _ in range(5000):
    p = sigmoid(X @ w + b)
    g = (p - y) / len(X)          # gradient of cross-entropy w.r.t. the pre-activation
    w -= 1.0 * X.T @ g; b -= 1.0 * g.sum(0)
print("single neuron predictions:", np.round(sigmoid(X @ w + b).ravel(), 2))

# Two-layer network: 2 inputs -> 4 tanh hidden units -> 1 sigmoid output
W1 = rng.normal(size=(2, 4)); b1 = np.zeros(4)
W2 = rng.normal(size=(4, 1)); b2 = np.zeros(1)
for step_i in range(5000):
    h = np.tanh(X @ W1 + b1)                 # hidden layer
    p = sigmoid(h @ W2 + b2)                 # output layer
    g2 = (p - y) / len(X)                    # error at the output
    gW2 = h.T @ g2; gb2 = g2.sum(0)
    g1 = (g2 @ W2.T) * (1 - h**2)            # push the error back through tanh
    gW1 = X.T @ g1; gb1 = g1.sum(0)
    for P, G in [(W1,gW1),(b1,gb1),(W2,gW2),(b2,gb2)]:
        P -= 0.5 * G
p = sigmoid(np.tanh(X @ W1 + b1) @ W2 + b2)
print("two-layer predictions:   ", np.round(p.ravel(), 2))
print("two-layer rounded:", (p > 0.5).astype(int).ravel().tolist(), "target:", y.ravel().astype(int).tolist())

# Without a non-linearity, two layers collapse into one linear map
A = rng.normal(size=(2, 4)); B = rng.normal(size=(4, 1))
x = np.array([0.3, -0.7])
print("two linear layers:", (x @ A @ B).round(4), " one layer with A@B:", (x @ (A @ B)).round(4))
```

```text
AND [0.0, 0.0, 0.0, 1.0]
OR [0.0, 1.0, 1.0, 1.0]
single neuron predictions: [0.5 0.5 0.5 0.5]
two-layer predictions:    [0. 1. 1. 0.]
two-layer rounded: [0, 1, 1, 0] target: [0, 1, 1, 0]
two linear layers: [-0.0585]  one layer with A@B: [-0.0585]
```

**Where this shows up in agents.** Every model an agent calls is built from these parts: layers of weights with non-linear activations. Knowing this explains why model files are "just numbers" (the weights) and why a model with billions of weights costs memory. A language model's output layer ends in a softmax over tokens, which is the multi-class version of the sigmoid here ([Agentic AI foundations](#foundations)). For the next architectures see [Transformers and language models](#transformers). Not needed for agent work: choosing activation functions for your own models, or proofs of the approximation theorems.

> **Pitfall:** Reading the universal approximation theorem as "a one-hidden-layer network can learn anything". It says a network can represent any such function, not that training will find it from a finite dataset.

> **Tip:** Checked against the official documentation on 2026-12-29: Goodfellow, Bengio and Courville, "Deep Learning", chapter 6 (the XOR example and the universal approximation discussion). The code was run on Python 3.12.13 with numpy 2.6.0 and torch 2.16.0 (CPU build). The code uses numpy only; seeds are fixed. The history of the perceptron was not checked against a primary source and is not stated beyond the neuron model itself.

::: deeper
**How many hidden units?** The size is a design choice. Four is enough for XOR here, as the run shows; nothing in this topic says it is the smallest that works.

**Width and depth.** The theorem is about one wide hidden layer. In practice deeper networks with fewer units per layer usually represent useful functions with fewer parameters, and are what is used. There is no formula for the right size; it is found by trying sizes and measuring on held-out data.

**Dead ReLUs.** A ReLU unit whose input is always negative outputs zero and has zero slope, so it stops learning. Variants such as leaky ReLU keep a small slope for negative inputs.

> **Interview:** "Why do neural networks need non-linear activation functions?" Without them, stacked layers collapse into one linear map, so depth adds no power and the network could not solve a problem like XOR. The activation function makes each layer bend the space, so a stack of layers can represent curved decision boundaries. I would add that the universal approximation theorem says a wide enough network can represent any reasonable function, but says nothing about whether training finds it.
:::

::: check
?? Why can one neuron not solve XOR, but a network with one hidden layer can?
One neuron separates the inputs with a single straight line, and the two XOR answers of 1 sit on opposite corners, so no line works. A hidden layer re-describes the inputs so the output neuron can separate them with a line in the new space.

?? What is the output of `x @ A @ B` if there is no activation between the layers?
The same as `x @ (A @ B)`: one linear layer. Two linear layers without an activation add no expressive power.

?? Does the universal approximation theorem mean a network will learn any function from data?
No. It says a large enough network can represent the function. It does not say how big, how much data is needed or that gradient descent will find the weights.
:::

::: resources
- Book: [Deep Learning (Goodfellow, Bengio, Courville), chapter 6: deep feedforward networks](https://www.deeplearningbook.org/contents/mlp.html) · the XOR example and the approximation discussion
- Book: [Dive into Deep Learning: multilayer perceptrons](https://d2l.ai/chapter_multilayer-perceptrons/index.html) · hidden layers and activation functions with code
- Course: [Stanford CS231n: neural networks, part 1 (setting up the architecture)](https://cs231n.github.io/neural-networks-1/) · neurons, layers and activation functions
- Docs: [PyTorch tutorials: build the neural network](https://docs.pytorch.org/tutorials/beginner/basics/buildmodel_tutorial.html) · layers and activations in code
- Book: [Neural Networks and Deep Learning (Michael Nielsen)](http://neuralnetworksanddeeplearning.com/) · a free online book that builds the ideas step by step
- Video: [Neural networks (3Blue1Brown)](https://www.youtube.com/playlist?list=PLZHQObOWTQDNU6R1_67000Dx_ZCJB-3pi) · 3Blue1Brown neural networks series
- Video: [Neural Networks and Deep Learning (Course 1 of the Deep Learning Specialization) (DeepLearningAI)](https://www.youtube.com/playlist?list=PLkDaE6sCZn6Ec-XTbcX1uRg2_u4xOEky0) · Course 1 of the Deep Learning Specialization on the DeepLearning.AI channel
- Video: [Neural Networks / Deep Learning (StatQuest with Josh Starmer)](https://www.youtube.com/playlist?list=PLblh5JKOoLUIxGDQs4LFFD--41Vzf-ME1) · StatQuest neural networks playlist
:::

### Training a network: loss, gradient descent and backpropagation

::: plain
Training is a loop of guess, measure, adjust. The loss is a single number that says how wrong the guesses are. Gradient descent adjusts every weight a little in the direction that lowers the loss. Backpropagation is the bookkeeping trick that finds the right direction for millions of weights in one backwards sweep.
:::

**The loss.** A loss function turns "how wrong is this prediction?" into a number that training can lower. Two are used most often. For predicting a number, the mean squared error is `loss = mean((y_hat - y)^2)`, where `y_hat` is the prediction and `y` is the true value; a prediction of 2 for a true 3 costs 1. For choosing a class, cross-entropy is `loss = -log(p)`, where `p` is the probability the model gave to the correct class. A confident right answer (p = 0.8) costs 0.223. A confident wrong answer (p = 0.1) costs 2.303, so the loss punishes confident mistakes hard. A model that guesses uniformly among 10 classes starts at `-log(0.1) = 2.303`, a number used in the debugging checklist in the next topic.

**Gradient descent.** The loss depends on the weights. If you nudge one weight up by a tiny amount and the loss goes up, the slope (the gradient) with respect to that weight is positive, so lowering the weight lowers the loss. The update rule is `w = w - learning_rate * gradient`. The learning rate is how far to step. The sketch below uses `loss = (w - 3)^2` and a rate of 0.2: from w = 0.5 the weight goes 1.5, 2.1, 2.46, 2.68 and approaches the minimum at 3, with smaller steps as the slope flattens. Too small a rate wastes time. Too large a rate overshoots, and the loss can rise.

[[fig:dl_gd]]

Real training uses mini-batches: each step computes the gradient on a small random batch of examples instead of the whole dataset. This is called stochastic gradient descent (SGD) and is cheaper per step, and the noise from the sampling is tolerable.

**The forward pass.** Take a network with one hidden layer: `z1 = x W1 + b1`, `h = tanh(z1)`, `y_hat = h W2 + b2`, `loss = mean((y_hat - y)^2)`. The forward pass computes these from the left and stores each intermediate result, because the backward pass needs them.

**Backpropagation.** The question is how a change in a weight at the start changes the loss at the end. The chain rule from calculus answers it: the slope of a chain of steps is the product of the slopes of the steps. Start at the loss and walk backwards, multiplying local slopes:

1. `d_yhat = 2 * (y_hat - y) / n` is the slope of the loss with respect to each prediction (`n` is the batch size, from the mean).
2. For layer 2, `dW2 = h^T d_yhat` and `db2 = sum(d_yhat)`. The weights that took a big input `h` get a big gradient.
3. Push the error back through layer 2: `d_h = d_yhat W2^T`.
4. Push it through the activation: `d_z1 = d_h * (1 - h^2)`, because the slope of tanh is `1 - tanh(z)^2`.
5. For layer 1, `dW1 = x^T d_z1` and `db1 = sum(d_z1)`.

[[fig:dl_backprop]]

The backward pass reuses the stored forward results and visits each step once, so its cost is of the same order as the forward pass however many weights there are. This is what makes training large networks practical. Notice step 4: if `h` is close to 1 or -1, the factor `1 - h^2` is close to zero, so a saturated tanh blocks the gradient. Multiplying many such small factors across many layers is the vanishing gradient problem, which returns in the sequence models topic.

**Check it.** The code below writes the backward pass in numpy for a batch of four examples, and then computes the same gradients with PyTorch autograd, which does this bookkeeping automatically. Both are printed, and the largest difference over all gradients is about 1e-17. A finite-difference check nudges one weight by 1e-6 and watches the loss: -0.04054, the same as backpropagation. One gradient step with a rate of 0.1 lowers the loss from 0.165382 to 0.128957. Checking gradients against autograd or finite differences is the standard way to test hand-written gradients.

```python
import numpy as np, torch
torch.manual_seed(0)
# Tiny network: 2 inputs -> 3 tanh hidden -> 1 output, mean squared error, one batch of 4 examples
rng = np.random.default_rng(1)
X = rng.normal(size=(4, 2)); y = rng.normal(size=(4, 1))
W1 = rng.normal(size=(2, 3)) * 0.5; b1 = np.zeros(3)
W2 = rng.normal(size=(3, 1)) * 0.5; b2 = np.zeros(1)

# ---- forward pass by hand
z1 = X @ W1 + b1; h = np.tanh(z1)
yhat = h @ W2 + b2
loss = np.mean((yhat - y) ** 2)
# ---- backward pass by hand (chain rule, last layer first)
d_yhat = 2 * (yhat - y) / len(X)          # d loss / d yhat
gW2 = h.T @ d_yhat; gb2 = d_yhat.sum(0)
d_h = d_yhat @ W2.T
d_z1 = d_h * (1 - h ** 2)                 # derivative of tanh is 1 - tanh^2
gW1 = X.T @ d_z1; gb1 = d_z1.sum(0)

# ---- the same thing with PyTorch autograd (float64 so the match is exact)
t = lambda a: torch.tensor(a, dtype=torch.float64, requires_grad=True)
tW1, tb1, tW2, tb2 = t(W1), t(b1), t(W2), t(b2)
tl = ((torch.tanh(torch.tensor(X) @ tW1 + tb1) @ tW2 + tb2 - torch.tensor(y)) ** 2).mean()
tl.backward()
print("loss  by hand:", round(loss, 6), " torch:", round(tl.item(), 6))
print("dL/dW2 by hand:", gW2.ravel().round(6)); print("dL/dW2 torch  :", tW2.grad.numpy().ravel().round(6))
print("dL/dW1 by hand:", gW1.ravel().round(6)); print("dL/dW1 torch  :", tW1.grad.numpy().ravel().round(6))
print("max abs difference over all grads:", max(np.abs(a - b.grad.numpy()).max() for a, b in [(gW1,tW1),(gb1,tb1),(gW2,tW2),(gb2,tb2)]))

# ---- numeric check of one weight: nudge it and see the loss move
eps = 1e-6
W1p = W1.copy(); W1p[0, 0] += eps
lp = np.mean((np.tanh(X @ W1p + b1) @ W2 + b2 - y) ** 2)
print("finite difference for W1[0,0]:", round((lp - loss) / eps, 6), " backprop:", round(gW1[0,0], 6))
# one gradient step lowers the loss
lr = 0.1
W1n, b1n, W2n, b2n = W1 - lr*gW1, b1 - lr*gb1, W2 - lr*gW2, b2 - lr*gb2
print("loss before:", round(loss, 6), "after one step:", round(np.mean((np.tanh(X @ W1n + b1n) @ W2n + b2n - y) ** 2), 6))
```

```text
loss  by hand: 0.165382  torch: 0.165382
dL/dW2 by hand: [-0.128668 -0.015801  0.012385]
dL/dW2 torch  : [-0.128668 -0.015801  0.012385]
dL/dW1 by hand: [-0.04054  -0.015792  0.000506  0.108664  0.037292 -0.00116 ]
dL/dW1 torch  : [-0.04054  -0.015792  0.000506  0.108664  0.037292 -0.00116 ]
max abs difference over all grads: 1.3877787807814457e-17
finite difference for W1[0,0]: -0.04054  backprop: -0.04054
loss before: 0.165382 after one step: 0.128957
```

**Where this shows up in agents.** A loss and gradient descent are how every model an agent uses was trained, and the same ideas appear in fine-tuning ([Fine-tuning for tool use with LoRA](#tuning)) and in reward-based training ([Reinforcement learning from outcomes](#tuning)). Evaluation work uses the loss idea too: a metric is a number you lower or raise on purpose ([Evaluation and observability](#eval)). Not needed for agent work: deriving backpropagation for new layer types, because the framework does it. Knowing the five steps above is enough to read a training log and to reason about why a run diverged.

> **Pitfall:** Forgetting that gradients add up in PyTorch. Each `backward()` adds to the stored gradient, so a loop that never clears it mixes the gradients of every batch.

> **Tip:** Checked against the official documentation on 2026-12-29: PyTorch tutorial "Optimizing model parameters" (the three-step loop and the note that gradients add up), the Dive into Deep Learning chapters, and the Goodfellow, Bengio and Courville book. The code was run on Python 3.12.13 with numpy 2.6.0 and torch 2.16.0 (CPU), in float64 for the gradient comparison.

::: deeper
**Autograd records a graph.** When PyTorch computes with tensors that require gradients, it records each operation. Calling `backward()` walks that graph in reverse and applies the chain rule, which is the same procedure as the five steps above.

**Cross-entropy with logits.** In practice the loss is computed from raw scores (logits) rather than probabilities, because the combined function is more numerically stable. PyTorch's `CrossEntropyLoss` and `BCEWithLogitsLoss` expect logits.

**Non-convex loss.** For a network the loss surface has many valleys. SGD finds a good valley in practice, but nothing guarantees the best one, and the final weights depend on the seed.

> **Interview:** "Explain backpropagation." It is the chain rule applied efficiently. The forward pass computes and stores each layer's output and the loss. The backward pass starts at the loss and multiplies local slopes layer by layer to give the gradient of the loss with respect to every weight, at a cost of the same order as one forward pass. Gradient descent then moves each weight a small step against its gradient. I would mention that frameworks do this with automatic differentiation, and that I check a hand-written gradient against finite differences.
:::

::: check
?? A model gives probability 0.1 to the correct class. What is the cross-entropy loss, and what would a uniform guess over 10 classes give?
`-log(0.1)`, which is 2.303. A uniform guess over 10 classes also gives 2.303 (each class has probability 0.1), so that is the loss a model should start near.

?? In the update `w = w - learning_rate * gradient`, why subtract the gradient?
The gradient points towards higher loss, so stepping the other way lowers the loss.

?? Why does a saturated tanh unit slow learning?
The slope of tanh is `1 - tanh(z)^2`, which is near zero when the output is near 1 or -1. The backward pass multiplies by that slope, so the gradient reaching earlier layers is close to zero.
:::

::: resources
- Book: [Dive into Deep Learning: backpropagation and computational graphs](https://d2l.ai/chapter_multilayer-perceptrons/backprop.html) · forward and backward pass explained with worked steps
- Docs: [PyTorch tutorials: optimizing model parameters](https://docs.pytorch.org/tutorials/beginner/basics/optimization_tutorial.html) · loss, optimiser and the three-step loop
- Docs: [PyTorch tutorials: automatic differentiation with torch.autograd](https://docs.pytorch.org/tutorials/beginner/basics/autogradqs_tutorial.html) · how backward() works
- Course: [Stanford CS231n: optimization and backpropagation](https://cs231n.github.io/optimization-2/) · the chain rule on computational graphs
- Book: [Deep Learning (Goodfellow, Bengio, Courville), chapter 6.5](https://www.deeplearningbook.org/contents/mlp.html) · back-propagation and other differentiation algorithms
- Video: [Neural Networks: Zero to Hero (Andrej Karpathy)](https://www.youtube.com/playlist?list=PLAqhIrjkxbuWI23v9cThsA9GvCAUhRvKZ) · Karpathy's own Zero to Hero playlist, the technical track named on his site
- Video: [Neural networks (3Blue1Brown)](https://www.youtube.com/playlist?list=PLZHQObOWTQDNU6R1_67000Dx_ZCJB-3pi) · 3Blue1Brown neural networks series
:::

### Optimisers and training practice

::: plain
Gradient descent says which way is downhill. An optimiser decides how to walk: plain steps, steps with a running start, or steps scaled for each weight. Training practice is everything else that keeps a run healthy: a sensible learning rate, ways to stop the model memorising, and a short checklist for when the loss does not move.
:::

[[fig:dl_optim]]

**SGD.** Stochastic gradient descent updates each weight by `w = w - lr * g`, where `g` is the gradient on the current mini-batch and `lr` is the learning rate. It is simple, but in a long narrow valley the gradient points mostly across the valley and the weights zig-zag.

**Momentum.** Keep a running velocity: `v = 0.9 * v + g`, then `w = w - lr * v`. The factor 0.9 says "keep 90% of the old direction". Gradients that point the same way over many steps add up, and gradients that flip sign cancel. Dive into Deep Learning describes it as a heavy ball rolling down a trough: it speeds up along the valley and damps the zig-zag across it.

**Adam.** Adam keeps two running averages for each weight: the average of the gradient (the momentum part) and the average of the squared gradient (a measure of how big that weight's gradients usually are). It divides the first by the square root of the second, so each weight gets a step scaled to its own gradient size. The Adam paper (Kingma and Ba, 2014) describes it as based on adaptive estimates of lower-order moments, and as having hyper-parameters that need little tuning. In PyTorch the default learning rate is 0.001, with betas 0.9 and 0.999. Goodfellow, Bengio and Courville credit RMSProp (Hinton, 2012) with the idea of scaling by a moving average of squared gradients.

**What the code shows.** The first part of the code trains the same network three ways on the same small two-moons dataset for 200 full-batch steps. Final training loss: SGD 0.3791, SGD with momentum 0.1859, Adam 0.1548. This is one seed and one problem, so the ranking is a typical picture and not a law. The learning rates differ (0.05, 0.05 and 0.01), so this is a demonstration, not a fair tuning contest.

**Learning rate schedules.** A fixed rate is rarely best: a larger rate early makes quick progress, a smaller rate late settles into a minimum. A schedule changes the rate during the run. PyTorch provides `StepLR` (cut the rate every few epochs) and `CosineAnnealingLR` (lower it smoothly along a cosine curve). With a start of 0.1 over 10 steps the cosine schedule printed 0.0976, 0.0905, 0.0794, 0.0655, 0.05, 0.0345, 0.0206, 0.0095, 0.0024, 0.0.

**Batch size.** A bigger batch gives a less noisy gradient but costs more memory and time per step, and gives fewer steps per epoch. A smaller batch is noisier. It is a setting to tune, not a rule.

**Overfitting and regularisation.** A network with many weights can memorise a small training set and fail on new data. The second part of the code uses a big network (two layers of 128 units) on 60 noisy training points and tests on 2,000 unseen points. All four settings fit the training points almost perfectly (accuracy 0.97 to 1.00), but the test accuracy differs:

| Setting | Train accuracy | Test accuracy |
|---|---|---|
| Plain | 1.000 | 0.768 |
| Weight decay 0.1 | 1.000 | 0.771 |
| Dropout 0.3 | 0.983 | 0.818 |
| Both | 0.967 | 0.833 |

- **Dropout** randomly switches off a fraction of units on each training step. The paper abstract (Srivastava et al., 2014) says this prevents units from co-adapting too much, and that at test time a single network with smaller weights approximates averaging many thinned networks. In PyTorch `model.eval()` turns dropout off for evaluation, so forgetting to call it makes predictions noisy.
- **Weight decay** shrinks the weights a little at each step, which favours simpler functions. Here it barely helped alone (0.771 against 0.768), a reminder that a regulariser's strength has to be tuned. The AdamW paper (Loshchilov and Hutter, 2017) shows that for Adam an L2 penalty and true weight decay are not equivalent, which is why `AdamW` exists.

**Normalisation.** Batch normalisation (Ioffe and Szegedy, 2015) normalises the inputs of a layer for each mini-batch. The abstract says this allows much higher learning rates. Variants such as layer normalisation exist and appear in architecture diagrams; for agent work, knowing that they stabilise training is enough.

**Gradient clipping.** If one gradient is huge, a single step can undo many good ones. Clipping caps the overall gradient length at a threshold and keeps its direction (as Dive into Deep Learning describes it). PyTorch's `clip_grad_norm_` does this and is used in the sequence model code later.

**Debugging training.** Run these checks in order; the second code block runs three of them.

1. The first loss should be near `ln(number of classes)`. For 10 classes that is 2.303, and the run started at 2.307. A very different start points to a bug in the loss or the data.
2. Train on one small batch of 32 examples. A healthy setup memorises it: the loss fell to 0.0008 in 100 Adam steps. If it cannot, the model, loss or labels are wrong.
3. Try learning rates a factor of 10 apart. With plain SGD the loss after 100 steps was 2.306 at 0.0001 (barely moved), 2.202 at 0.01 and 0.628 at 0.1.
4. Compare training and test accuracy. A big gap means overfitting.

```python
import torch, torch.nn as nn
from sklearn.datasets import make_moons
torch.manual_seed(0)
X, y = make_moons(400, noise=0.25, random_state=0)
X = torch.tensor(X, dtype=torch.float32); y = torch.tensor(y, dtype=torch.float32).unsqueeze(1)

def make():
    torch.manual_seed(0)
    return nn.Sequential(nn.Linear(2, 16), nn.ReLU(), nn.Linear(16, 16), nn.ReLU(), nn.Linear(16, 1))

def fit(opt_name, lr, steps=200):
    m = make(); lossf = nn.BCEWithLogitsLoss()
    opts = {"SGD": torch.optim.SGD(m.parameters(), lr=lr),
            "SGD+momentum": torch.optim.SGD(m.parameters(), lr=lr, momentum=0.9),
            "Adam": torch.optim.Adam(m.parameters(), lr=lr)}
    opt = opts[opt_name]
    for _ in range(steps):
        opt.zero_grad(); loss = lossf(m(X), y); loss.backward(); opt.step()
    return loss.item()

print("final training loss after 200 full-batch steps")
for name, lr in [("SGD", 0.05), ("SGD+momentum", 0.05), ("Adam", 0.01)]:
    print(f"  {name:13s} lr={lr:<5} loss={fit(name, lr):.4f}")

# Overfitting: small noisy training set, big network, compare plain / weight decay / dropout
torch.manual_seed(1)
Xa, ya = make_moons(60, noise=0.35, random_state=1)   # 60 training points
Xb, yb = make_moons(2000, noise=0.35, random_state=2) # held-out test
Xa, ya, Xb, yb = [torch.tensor(a, dtype=torch.float32) for a in (Xa, ya, Xb, yb)]
ya, yb = ya.unsqueeze(1), yb.unsqueeze(1)

def run(dropout=0.0, wd=0.0):
    torch.manual_seed(0)
    m = nn.Sequential(nn.Linear(2, 128), nn.ReLU(), nn.Dropout(dropout), nn.Linear(128, 128), nn.ReLU(), nn.Dropout(dropout), nn.Linear(128, 1))
    opt = torch.optim.AdamW(m.parameters(), lr=0.01, weight_decay=wd); lossf = nn.BCEWithLogitsLoss()
    for _ in range(600):
        m.train(); opt.zero_grad(); lossf(m(Xa), ya).backward(); opt.step()
    m.eval()
    with torch.no_grad():
        acc = lambda a, b: ((m(a) > 0).float() == b).float().mean().item()
        return acc(Xa, ya), acc(Xb, yb)
print("\nsetting                 train acc  test acc")
for name, kw in [("plain", {}), ("weight decay 0.1", {"wd": 0.1}), ("dropout 0.3", {"dropout": 0.3}), ("both", {"dropout": 0.3, "wd": 0.1})]:
    tr, te = run(**kw); print(f"{name:22s}  {tr:.3f}     {te:.3f}")
```

```text
final training loss after 200 full-batch steps
  SGD           lr=0.05  loss=0.3791
  SGD+momentum  lr=0.05  loss=0.1859
  Adam          lr=0.01  loss=0.1548

setting                 train acc  test acc
plain                   1.000     0.768
weight decay 0.1        1.000     0.771
dropout 0.3             0.983     0.818
both                    0.967     0.833
```

```python
import math, torch, torch.nn as nn
from sklearn.datasets import load_digits
d = load_digits(); X = torch.tensor(d.data / 16, dtype=torch.float32)[:32]; y = torch.tensor(d.target)[:32]   # one small batch

def make():
    torch.manual_seed(0)
    return nn.Sequential(nn.Linear(64, 64), nn.ReLU(), nn.Linear(64, 10))

# Check 1: with 10 classes, an untrained model should start near ln(10) = 2.303
print("ln(10) =", round(math.log(10), 3), " start loss =", round(nn.functional.cross_entropy(make()(X), y).item(), 3))

# Check 2: a healthy setup can memorise one small batch; if it cannot, there is a bug
m = make(); opt = torch.optim.Adam(m.parameters(), lr=0.01)
for _ in range(100):
    opt.zero_grad(); loss = nn.functional.cross_entropy(m(X), y); loss.backward(); opt.step()
print("one batch, 100 Adam steps, loss =", round(loss.item(), 4))

# Check 3: the learning rate matters; same model, same data, plain SGD
for lr in (1e-4, 1e-2, 1e-1):
    m = make(); opt = torch.optim.SGD(m.parameters(), lr=lr)
    for _ in range(100):
        opt.zero_grad(); loss = nn.functional.cross_entropy(m(X), y); loss.backward(); opt.step()
    print(f"SGD lr={lr:<6} loss after 100 steps = {loss.item():.3f}")

# A learning rate schedule: cosine annealing lowers the rate smoothly over the run
m = make(); opt = torch.optim.SGD(m.parameters(), lr=0.1)
sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=10)
rates = []
for _ in range(10):
    opt.step(); sched.step(); rates.append(round(opt.param_groups[0]["lr"], 4))
print("cosine schedule:", rates)
```

```text
ln(10) = 2.303  start loss = 2.307
one batch, 100 Adam steps, loss = 0.0008
SGD lr=0.0001 loss after 100 steps = 2.306
SGD lr=0.01   loss after 100 steps = 2.202
SGD lr=0.1    loss after 100 steps = 0.628
cosine schedule: [0.0976, 0.0905, 0.0794, 0.0655, 0.05, 0.0345, 0.0206, 0.0095, 0.0024, 0.0]
```

**Where this shows up in agents.** Fine-tuning a model for tool use uses AdamW, a learning rate schedule and the same overfitting checks ([When to fine-tune an agent model](#tuning), [Fine-tuning for tool use with LoRA](#tuning)). The test-versus-train gap is the same idea as an evaluation set that your prompts have not seen ([Evaluation and observability](#eval)). Not needed for agent work: tuning optimiser settings for your own models, or comparing learning rate schedules. The one habit worth keeping: when a metric surprises you, check against the simplest baseline first.

> **Pitfall:** Comparing optimisers at one learning rate. Each optimiser has a different good range, so a fair comparison tunes the rate for each. The comparison above only shows the typical order, on one problem and seed.

> **Tip:** Checked against the official documentation on 2026-12-29: the arXiv abstracts of Adam (1412.6980), Batch Normalization (1502.03167) and Decoupled Weight Decay Regularization (1711.05101), the JMLR abstract for dropout, the Dive into Deep Learning pages on momentum and recurrent networks (gradient clipping), and Goodfellow, Bengio and Courville chapter 8. Optimiser defaults were read from the installed PyTorch objects. The code was run on Python 3.12.13 with torch 2.16.0 and scikit-learn 1.10.0 (CPU). Not read in full: the Adam, batch normalisation and AdamW papers beyond their abstracts.

::: deeper
> **Interview:** "A network's training loss will not go down. What do you check?" I check the starting loss against `ln(classes)`, then try to overfit one small batch: if that fails there is a bug in the data, labels, loss or model. If it works, I vary the learning rate by factors of ten and look at gradient size and for NaNs. Only then do I think about architecture or regularisation. I also confirm the data is shuffled and the model is in train mode.
:::

::: check
?? What does momentum add to plain SGD?
A running velocity: each update follows an average of recent gradients, so steady directions speed up and zig-zag directions cancel.

?? Why call `model.eval()` before measuring test accuracy on a model with dropout?
`eval()` turns dropout off. Otherwise random units are dropped at prediction time and the results are noisy and lower.

?? Training accuracy is 100% and test accuracy is 77%. What is the problem and what are two fixes?
Overfitting. Add dropout or weight decay, get more training data, use a smaller model, or stop earlier.
:::

::: resources
- Paper: [Adam: A Method for Stochastic Optimization](https://arxiv.org/abs/1412.6980) · the Adam paper
- Paper: [Dropout: a simple way to prevent neural networks from overfitting](https://jmlr.org/papers/v15/srivastava14a.html) · Srivastava et al., 2014
- Paper: [Decoupled Weight Decay Regularization](https://arxiv.org/abs/1711.05101) · why AdamW exists
- Paper: [Batch Normalization](https://arxiv.org/abs/1502.03167) · Ioffe and Szegedy
- Book: [Dive into Deep Learning: optimization algorithms](https://d2l.ai/chapter_optimization/index.html) · SGD, momentum, Adam and schedulers with code
- Book: [Deep Learning (Goodfellow, Bengio, Courville), chapter 8](https://www.deeplearningbook.org/contents/optimization.html) · optimisation for training deep models
- Blog: [A Recipe for Training Neural Networks (Andrej Karpathy)](https://karpathy.github.io/2019/04/25/recipe/) · a practical checklist for debugging training
- Video: [Stanford CS230: Deep Learning I Autumn 2025 (Stanford Online)](https://www.youtube.com/playlist?list=PLoROMvodv4rNRRGdS0rBbXOUGA0wjdh1X) · Stanford CS230 Autumn 2025 playlist
- Video: [Neural Networks: Zero to Hero (Andrej Karpathy)](https://www.youtube.com/playlist?list=PLAqhIrjkxbuWI23v9cThsA9GvCAUhRvKZ) · Karpathy's own Zero to Hero playlist, the technical track named on his site
:::

### Building and training a network in PyTorch

::: plain
PyTorch is a library for tensors (grids of numbers) that remembers how a result was computed, so it can work out gradients for you. You describe the network as a class, feed it data in batches, and write a short loop. That loop looks nearly the same for every project, from a digit classifier to a fine-tuned language model.
:::

[[fig:dl_loop]]

**Tensors.** A tensor is a multi-dimensional array, like a numpy array, which can also live on a GPU. The PyTorch tutorial says tensors and numpy arrays can often share the same memory. A batch of 8 by 8 grey images is a tensor of shape `(batch, 1, 8, 8)`; a batch of flattened ones is `(batch, 64)`.

**Autograd.** Tensors created with `requires_grad=True` record every operation applied to them. Calling `loss.backward()` walks that record backwards and fills each tensor's `.grad`. This is what replaced the hand-written backward pass in the previous topic. Inside `torch.no_grad()` nothing is recorded, which is what you want when only predicting.

**Modules.** A model is a class that inherits from `nn.Module`. The constructor creates layers; `forward(x)` says how data flows through them. `model.parameters()` gives all the weights to the optimiser. `nn.Sequential` is a shortcut for a plain chain of layers.

**Datasets and data loaders.** A `Dataset` answers two questions: how many items are there (`__len__`) and what is item `i` (`__getitem__`). A `DataLoader` wraps a dataset, shuffles it and hands out batches. This is the point where a data engineer's skills apply directly: the loader is a small, lazy pipeline from storage to tensors.

**The loop.** For each batch: clear the old gradients (`opt.zero_grad()`), run the forward pass and the loss, call `loss.backward()`, then `opt.step()`. The PyTorch optimisation tutorial states why the first step exists: gradients add up by default, so they are cleared each time to avoid double counting. Around the batch loop sits the epoch loop (one epoch is one pass over the training data) and an evaluation step on held-out data with `model.eval()` and `torch.no_grad()`.

**GPUs.** The code picks a device with `torch.cuda.is_available()` and moves both the model and each batch with `.to(device)`. The model and the data must be on the same device. The example runs on CPU in seconds because digits images are tiny (1,797 images of 8 by 8 pixels, values from 0 to 16, scaled here to 0 to 1).

**Saving and loading.** The PyTorch saving tutorial recommends saving the `state_dict`, which holds only the learned parameters, and loading it into a freshly created model of the same class: `model.load_state_dict(torch.load(PATH, weights_only=True))`, then `model.eval()`. Saving the entire model uses Python's pickle, which ties the file to the exact class and directory layout used when saving.  Only load model files from sources you trust.

**What the code shows.** On the digits data split 75% train and 25% test (1,347 and 450 images), a two-layer network with 4,810 parameters (64 inputs to 64 hidden units to 10 outputs, with dropout 0.2) reaches 0.878 test accuracy after one epoch, 0.913 after two, 0.949 after five and 0.976 after ten. The saved and reloaded model gives 0.976 again, which confirms that saving and loading round-trip.

```python
import torch, torch.nn as nn
from torch.utils.data import Dataset, DataLoader
from sklearn.datasets import load_digits
from sklearn.model_selection import train_test_split

torch.manual_seed(0)
digits = load_digits()                                   # 1797 images, 8x8 pixels, values 0..16
Xtr, Xte, ytr, yte = train_test_split(digits.data / 16.0, digits.target, test_size=0.25, random_state=0, stratify=digits.target)
print("train", Xtr.shape, "test", Xte.shape, "tensor device:", torch.zeros(1).device)

class DigitsData(Dataset):                               # a Dataset answers: how many items, and item number i
    def __init__(self, X, y): self.X = torch.tensor(X, dtype=torch.float32); self.y = torch.tensor(y)
    def __len__(self): return len(self.y)
    def __getitem__(self, i): return self.X[i], self.y[i]

class MLP(nn.Module):                                    # a Module holds layers and defines forward()
    def __init__(self):
        super().__init__()
        self.net = nn.Sequential(nn.Linear(64, 64), nn.ReLU(), nn.Dropout(0.2), nn.Linear(64, 10))
    def forward(self, x): return self.net(x)

train_dl = DataLoader(DigitsData(Xtr, ytr), batch_size=64, shuffle=True)
test_dl = DataLoader(DigitsData(Xte, yte), batch_size=256)
device = "cuda" if torch.cuda.is_available() else "cpu"
model = MLP().to(device)
opt = torch.optim.Adam(model.parameters(), lr=0.01)
lossf = nn.CrossEntropyLoss()                            # takes raw scores (logits) and integer labels

def evaluate():
    model.eval(); right = 0
    with torch.no_grad():                                # no gradients needed when only predicting
        for xb, yb in test_dl:
            right += (model(xb.to(device)).argmax(1).cpu() == yb).sum().item()
    return right / len(test_dl.dataset)

for epoch in range(1, 11):
    model.train(); total = 0.0
    for xb, yb in train_dl:
        xb, yb = xb.to(device), yb.to(device)
        opt.zero_grad()                                  # 1. clear old gradients
        loss = lossf(model(xb), yb)                      # 2. forward pass and loss
        loss.backward()                                  # 3. backward pass fills .grad
        opt.step()                                       # 4. update the weights
        total += loss.item() * len(yb)
    if epoch in (1, 2, 5, 10): print(f"epoch {epoch:2d}  train loss {total/len(train_dl.dataset):.4f}  test accuracy {evaluate():.3f}")

torch.save(model.state_dict(), "digits_mlp.pt")          # save only the weights (state_dict)
fresh = MLP().to(device); fresh.load_state_dict(torch.load("digits_mlp.pt")); model = fresh
print("after load, test accuracy:", round(evaluate(), 3), " parameters:", sum(p.numel() for p in model.parameters()))
```

```text
train (1347, 64) test (450, 64) tensor device: cpu
epoch  1  train loss 1.5975  test accuracy 0.878
epoch  2  train loss 0.5528  test accuracy 0.913
epoch  5  train loss 0.1928  test accuracy 0.949
epoch 10  train loss 0.1080  test accuracy 0.976
after load, test accuracy: 0.976  parameters: 4810
```

**Where this shows up in agents.** Most agent work stops at the API, but the loop above is what sits underneath every fine-tuning library: `transformers` and TRL wrap the same steps ([Fine-tuning for tool use with LoRA](#tuning)). The `state_dict` idea is how adapters are saved and shared. Dataset and DataLoader reappear when you build evaluation sets and batch them through a model ([Evaluation and observability](#eval)). The safe-loading habit applies to any downloaded model file. Not needed for agent work: writing custom layers, mixed precision or multi-GPU training, unless a role centres on model training.

> **Pitfall:** Forgetting `model.eval()` and `torch.no_grad()` at test time. With dropout still on and gradients still recorded, results are noisier and memory use is higher.

> **Tip:** Checked against the official documentation on 2026-12-29: the PyTorch tutorials "Saving and loading models", "Optimizing model parameters", "Datasets and DataLoaders" (page text partly unreadable by the fetch tool), "Tensors" and "Build the neural network". The code was run on Python 3.12.13 with torch 2.16.0 (CPU build) and scikit-learn 1.10.0. The autograd tutorial and the `torch.utils.data` reference could not be read with the fetch tool, so claims about them rest on the code run and the other tutorials.

::: deeper
**Why `CrossEntropyLoss` takes logits.** It applies a log-softmax inside, which is more stable than applying softmax yourself and then a log.

**Why split `train()` and `eval()`.** Some layers behave differently in training: dropout switches units off and batch normalisation uses batch statistics. `eval()` makes them deterministic.

**Reproducibility.** The code sets `torch.manual_seed(0)` and uses fixed splits. Exact numbers can differ between PyTorch versions and hardware, so the printed values here belong to the versions listed in the tip.

> **Interview:** "Walk me through a PyTorch training loop." Build a Dataset and a DataLoader, define the model as an `nn.Module`, pick a loss and an optimiser. For each batch: `zero_grad`, forward, loss, `backward`, `step`. After each epoch switch to `eval()`, evaluate under `no_grad` on held-out data, and keep the best weights with `torch.save(model.state_dict(), path)`. I would mention moving both model and data to the same device, and loading with `weights_only=True`.
:::

::: check
?? Why does the loop call `opt.zero_grad()` every iteration?
Gradients add up in PyTorch. Without clearing, each batch's gradients would mix with the previous ones.

?? What does a `Dataset` need to define, and what does a `DataLoader` add?
`__len__` and `__getitem__`. The `DataLoader` adds batching and shuffling over the dataset.

?? Why save the `state_dict` and not the whole model?
It holds only the parameters, so the file does not depend on the exact class and folder layout, as a pickled whole model does.
:::

::: resources
- Docs: [PyTorch tutorials: the learn-the-basics series](https://docs.pytorch.org/tutorials/beginner/basics/intro.html) · tensors, datasets, models, autograd, optimisation, saving
- Docs: [PyTorch tutorials: saving and loading models](https://docs.pytorch.org/tutorials/beginner/saving_loading_models.html) · state_dict and weights_only
- Docs: [PyTorch reference: torch.utils.data](https://docs.pytorch.org/docs/stable/data.html) · Dataset and DataLoader
- Book: [Dive into Deep Learning: builders' guide](https://d2l.ai/chapter_builders-guide/index.html) · modules, parameters, saving and GPUs
- Docs: [What is torch.nn really? (PyTorch)](https://docs.pytorch.org/tutorials/beginner/nn_tutorial.html) · builds a training loop step by step from scratch
- Video: [Neural Networks: Zero to Hero (Andrej Karpathy)](https://www.youtube.com/playlist?list=PLAqhIrjkxbuWI23v9cThsA9GvCAUhRvKZ) · Karpathy's own Zero to Hero playlist, the technical track named on his site
- Video: [Practical Deep Learning for Coders (Jeremy Howard)](https://www.youtube.com/playlist?list=PLfYUBJiXbdtSvpQjSnJJ_PmDQB_VyT5iU) · Practical Deep Learning for Coders playlist linked from course.fast.ai
- Video: [MIT 6.S191: Introduction to Deep Learning (Alexander Amini)](https://www.youtube.com/playlist?list=PLtBw6njQRU-rwp5__7C0oIVt26ZgjG9NI) · MIT 6.S191 playlist on the course channel
- Video: [Neural Networks: Zero to Hero (Andrej Karpathy)](https://www.youtube.com/playlist?list=PLAqhIrjkxbuWI23v9cThsA9GvCAUhRvKZ) · Karpathy's own Zero to Hero playlist, the technical track named on his site
- Video: [Practical Deep Learning for Coders (Jeremy Howard)](https://www.youtube.com/playlist?list=PLfYUBJiXbdtSvpQjSnJJ_PmDQB_VyT5iU) · Practical Deep Learning for Coders playlist linked from course.fast.ai
- Video: [MIT 6.S191: Introduction to Deep Learning (Alexander Amini)](https://www.youtube.com/playlist?list=PLtBw6njQRU-rwp5__7C0oIVt26ZgjG9NI) · MIT 6.S191 playlist on the course channel
:::

## Architectures

The first group built the general machinery. This group looks at three architectures that solve three kinds of data: images (convolutional networks), sequences (recurrent networks and the reasons they gave way to attention) and meaning (embeddings, which turn anything into a vector that can be compared). The last of these is the one agent builders use every day.

### Convolutional networks and computer vision

::: plain
A photo has millions of pixels, and a dense layer would give every pixel its own weight to every neuron. A convolutional network instead slides one small stencil (a filter) across the picture, so the same few weights look for the same pattern, such as an edge, everywhere. Stacking layers of stencils builds from edges to shapes to objects.
:::

[[fig:dl_conv]]

**Convolution.** A filter is a small grid of weights, for example 3 by 3. Place it over a 3 by 3 patch of the image, multiply the nine pixel values by the nine weights and add the products: that is one output number. Slide the filter one pixel and repeat. The result is a feature map that shows where the pattern appears. In the figure, the filter `[-1 0 1]` in each row responds where the image goes from dark to bright going right; the output is 3 where the patch includes that edge and 0 over the flat bright region. In a real network the filter values are not chosen by hand: they are weights learned by backpropagation.

**Why not a dense layer?** The CS231n notes make the case with numbers: for an AlexNet-style first layer there would be 55 x 55 x 96 = 290,400 neurons, each with 11 x 11 x 3 = 363 weights and one bias, which adds up to 105,705,600 parameters in that layer alone, and the notes say parameter sharing reduces this dramatically. Parameter sharing means all positions in a feature map use the same filter. The code prints the same effect: a dense layer from a 224 x 224 x 3 image to 1,000 units would hold 150,528,000 weights, while a 3 x 3 convolution with 64 filters over 3 channels holds 1,792.

**Channels, padding and pooling.** An image has channels (three for colour, one for grey). A convolutional layer applies many filters at once, each producing a feature map, so the output has one channel per filter. Padding adds a border of zeros so the output keeps its size. Pooling shrinks a feature map: max pooling keeps the largest value in each small window. The CS231n notes say the two common settings are a 2 by 2 window with step 2, which halves the height and width, and a 3 by 3 window with step 2; larger windows are too destructive.

[[fig:dl_cnnpipe]]

**A small network on digits.** The code builds the network in the figure for the 8 by 8 digits images: convolution with 8 filters and ReLU, pooling to 4 by 4, convolution with 16 filters, pooling to 2 by 2, then a linear layer for ten classes. It has 1,898 parameters (80 + 1,168 + 650). A dense network with one hidden layer of 64 units on the same pixels has 4,810. Both were trained for 30 epochs with the same settings and the same seed:

| Model | Parameters | Test accuracy | Accuracy with every test image shifted 1 pixel right |
|---|---|---|---|
| Dense | 4,810 | 0.973 | 0.458 |
| Convolutional | 1,898 | 0.978 | 0.669 |

The convolutional network is a little more accurate with fewer than half the parameters. The shifted column is a test of a hoped-for property: a pattern should be recognised wherever it is. Both models lose accuracy, since pooling gives only some tolerance and this network is tiny, but the convolutional model keeps more (0.669 against 0.458). This is one seed on a toy task, so read it as a demonstration of the idea, not a benchmark.

```python
import torch, torch.nn as nn
from sklearn.datasets import load_digits
from sklearn.model_selection import train_test_split
torch.manual_seed(0)
d = load_digits()
Xtr, Xte, ytr, yte = train_test_split(d.data / 16.0, d.target, test_size=0.25, random_state=0, stratify=d.target)
f = lambda a: torch.tensor(a, dtype=torch.float32).reshape(-1, 1, 8, 8)   # (batch, channels, height, width)
Xtr, Xte = f(Xtr), f(Xte); ytr, yte = torch.tensor(ytr), torch.tensor(yte)

cnn = nn.Sequential(
    nn.Conv2d(1, 8, kernel_size=3, padding=1), nn.ReLU(),    # 8 filters of 3x3: 8x8 -> 8 maps of 8x8
    nn.MaxPool2d(2),                                         # keep the biggest value in each 2x2 patch: 8x8 -> 4x4
    nn.Conv2d(8, 16, kernel_size=3, padding=1), nn.ReLU(),   # 16 filters over the 8 maps
    nn.MaxPool2d(2),                                         # 4x4 -> 2x2
    nn.Flatten(), nn.Linear(16 * 2 * 2, 10))
dense = nn.Sequential(nn.Flatten(), nn.Linear(64, 64), nn.ReLU(), nn.Linear(64, 10))
count = lambda m: sum(p.numel() for p in m.parameters())

def train(m, epochs=30):
    opt = torch.optim.Adam(m.parameters(), lr=0.01); lossf = nn.CrossEntropyLoss()
    for _ in range(epochs):
        perm = torch.randperm(len(Xtr))
        for i in range(0, len(perm), 64):
            idx = perm[i:i+64]; opt.zero_grad(); lossf(m(Xtr[idx]), ytr[idx]).backward(); opt.step()
    m.eval()
acc = lambda m, X: (m(X).argmax(1) == yte).float().mean().item()

shifted = torch.roll(Xte, shifts=1, dims=3)                  # move every image one pixel to the right
for name, m in [("dense", dense), ("cnn", cnn)]:
    train(m)
    with torch.no_grad(): print(f"{name:6s} parameters {count(m):5d}  test acc {acc(m, Xte):.3f}  acc on 1-pixel-shifted test images {acc(m, shifted):.3f}")

# what one 3x3 filter does: slide it over a tiny image and take dot products
import numpy as np
img = np.array([[0,0,1,1,1]]*4, float)
edge = np.array([[-1,0,1]]*3, float)                         # responds to dark-to-bright change left to right
out = np.array([[(img[r:r+3, c:c+3] * edge).sum() for c in range(3)] for r in range(2)])
print("edge filter output on a 4x5 image:\n", out)
# a 224x224x3 image into a dense layer of 1000 units vs a 3x3 conv with 64 filters
print("dense 224*224*3 -> 1000 weights:", 224*224*3*1000, "  conv 3x3, 3 -> 64 filters weights:", 3*3*3*64 + 64)
```

```text
dense  parameters  4810  test acc 0.973  acc on 1-pixel-shifted test images 0.458
cnn    parameters  1898  test acc 0.978  acc on 1-pixel-shifted test images 0.669
edge filter output on a 4x5 image:
 [[3. 3. 0.]
 [3. 3. 0.]]
dense 224*224*3 -> 1000 weights: 150528000   conv 3x3, 3 -> 64 filters weights: 1792
```

**Classic architectures.** A convolutional network is a stack of convolution, activation and pooling blocks followed by a classifier. Deeper networks are harder to train: the ResNet paper (He et al., 2015) introduces residual learning, where layers learn a correction to their input, and reports that such networks are easier to optimise and gain accuracy with depth, with up to 152 layers on ImageNet.

**Transfer learning.** Training a deep vision network from scratch needs a lot of labelled images. The CS231n transfer learning notes describe the usual shortcuts: take a network pretrained on ImageNet, remove the last layer and use the rest as a fixed feature extractor, or keep training (fine-tune) some or all layers on your data. They note that early layers hold generic features such as edges and colour blobs, and later layers are more specific to the original task. The same pattern, pretrain once and adapt cheaply, is how language models are used.

**Where this shows up in agents.** Agents that read screenshots, charts, scanned documents or product photos use vision encoders, usually inside a multimodal model you call through an API ([Voice and multimodal agents](#multimodal)). You do not train them. What you need from this topic is the vocabulary (image tokens, patches, encoders), and the transfer learning pattern. Not needed for agent work: designing vision architectures, or object-detection and segmentation methods, unless the role is in computer vision.

> **Pitfall:** Assuming a convolutional network is shift-invariant by design. Pooling helps, but the test above still lost accuracy on shifted images; invariance is partial and usually improved with data augmentation.

> **Tip:** Checked against the official documentation on 2026-12-29: the Stanford CS231n notes "Convolutional Networks" and "Transfer Learning" and the arXiv abstract of the ResNet paper (1512.03385). The code was run on Python 3.12.13 with torch 2.16.0 and scikit-learn 1.10.0 (CPU), on the 8 by 8 digits images, with numpy 2.6.0 for the filter example. The LeNet page of Dive into Deep Learning was opened but no history claim about LeNet is made here.

::: deeper
**Receptive field.** Each unit in a deeper layer depends on a larger patch of the original image, because each layer looks at a window of the layer before. Stacking small filters lets later units "see" large regions with few weights.

**Strides.** A filter can move more than one pixel at a time (a stride), which also shrinks the output.

**What the filters learn.** The CS231n transfer notes say early layers hold generic features such as edge and colour-blob detectors. This is why pretrained early layers transfer to new tasks.

> **Interview:** "Why use a convolutional layer instead of a dense layer for images?" A dense layer needs one weight per pixel per neuron, which is millions of parameters for a normal image, and it learns each position separately. A convolutional layer reuses one small filter across all positions (parameter sharing), so it has far fewer weights and looks for the same pattern anywhere, then pooling adds some tolerance to small shifts. I would add that today most agent work uses pretrained vision models and fine-tunes at most the last layers.
:::

::: check
?? What does parameter sharing mean in a convolutional layer?
Every position in the image uses the same filter weights, so the layer has a handful of weights per filter instead of a separate set for each position.

?? What does a 2 by 2 max pooling layer with step 2 do to an 8 by 8 feature map?
It keeps the largest value in each 2 by 2 window and outputs a 4 by 4 map.

?? In transfer learning, why are the early layers of a pretrained network reused?
They hold generic features such as edges and colours that are useful for many tasks, while later layers are specific to the original task.
:::

::: resources
- Course: [Stanford CS231n: convolutional networks](https://cs231n.github.io/convolutional-networks/) · layers, parameter sharing, pooling, architectures
- Course: [Stanford CS231n: transfer learning](https://cs231n.github.io/transfer-learning/) · feature extractor versus fine-tuning
- Paper: [Deep Residual Learning for Image Recognition](https://arxiv.org/abs/1512.03385) · He et al., the ResNet paper
- Book: [Dive into Deep Learning: convolutional neural networks](https://d2l.ai/chapter_convolutional-neural-networks/index.html) · from convolutions to LeNet, with code
- Docs: [PyTorch: torch.nn.Conv2d](https://docs.pytorch.org/docs/stable/generated/torch.nn.Conv2d.html) · the layer used in the code
- Video: [Stanford CS231N Deep Learning for Computer Vision I 2025 (Stanford Online)](https://www.youtube.com/playlist?list=PLoROMvodv4rOmsNzYBMe0gJY2XS8AQg16) · Stanford CS231n playlist linked by the course page
- Video: [Deep Learning for Computer Vision (Michigan Online)](https://www.youtube.com/playlist?list=PL5-TkQAfAZFbzxjBHtzdVCWE0Zbhomg7r) · Michigan Online channel playlist Deep Learning for Computer Vision
:::

### Sequence models: RNNs, LSTMs and why they gave way to attention

::: plain
Text, logs and sensor readings arrive in order, and what comes next depends on what came before. A recurrent network reads one item at a time and carries a short memory forward. The trouble is that the memory is rewritten at every step, so a fact from the start fades. Gates let a network decide what to keep, which helps. Attention removed the chain altogether.
:::

**The recurrent idea.** A recurrent neural network (RNN) keeps a hidden state `h`, a vector that summarises everything seen so far. At each step it combines the new input with the previous state to produce a new state: `h_t = g(h_(t-1), x_t)`. Dive into Deep Learning describes this as compressing the whole history into a fixed-size vector, with the same weights used at every step, so the cost per step stays constant however long the sequence is. The network can read sequences of any length with a fixed number of parameters.

**The problem: forgetting.** To learn that the first input matters for the last output, the gradient must travel back through every step in between. At each step it is multiplied by a factor that depends on the weights and the slope of the activation (the saturated-tanh effect from the training topic). If that factor is below one, the product shrinks towards zero with the number of steps: the gradient vanishes, and the network cannot learn the long-range link. If it is above one, the product grows and the gradient explodes, which gradient clipping limits. With a factor of 0.5 per step the signal after 29 steps is `0.5^29`, about 2 x 10^-9, which is effectively zero.

[[fig:dl_unroll]]

**Gates.** The long short-term memory network (LSTM, Hochreiter and Schmidhuber, 1997, with the forget gate added by Gers et al., 2000, as Dive into Deep Learning attributes it) adds a separate memory cell `c`, which is changed only by scaling and adding. Three gates, each a sigmoid between 0 and 1, control it: the input gate decides how much new information to write, the forget gate decides how much of the old cell to keep, and the output gate decides how much of the cell to expose. Dive into Deep Learning notes that, with the gates held fixed, the direct step from one cell to the next is just a scaling by the forget gate. So if the forget gate is near 1, the cell, and the gradient with it, passes through nearly unchanged. For example, with `f = 0.95` the signal after 29 steps is `0.95^29`, about 0.23, against 2 x 10^-9 above. The GRU is a lighter gated variant.

**A task that isolates the problem.** The code builds a synthetic task: each sequence has a single useful value at step 0 (the label, shown as -1 or +1) followed by noise, and the model must report the label at the end. Chance is 0.50. A plain RNN and an LSTM with 16 hidden units were trained for 500 steps each, with gradient clipping:

| Sequence length | RNN accuracy | LSTM accuracy |
|---|---|---|
| 5 | 1.00 | 1.00 |
| 20 | 0.47 | 1.00 |
| 30 | 0.48 | 1.00 |

[[fig:dl_seqacc]]

At length 5 the RNN can remember. By length 20 it is at chance. The LSTM is perfect at lengths 20 and 30. The code also measures how much the loss "feels" step 0 compared with the last step in the untrained models at length 40: the ratio is 1.15e-11 for the RNN and 0.169 for the LSTM. One honest detail: the LSTM here starts with its forget-gate bias set to 1, so the gate begins mostly open. With PyTorch's default bias (forget gate near 0.5 at the start) and 300 training steps, an earlier run of the same LSTM stayed at chance for lengths 20 and 50. Dive into Deep Learning makes the same point: a gated network can represent long memories but does not start with them by default. Gates make long memory possible; training and initialisation still have to find it.

```python
import torch, torch.nn as nn
torch.manual_seed(0)

# Task: the label (0 or 1) is shown ONLY at step 0. The next T-1 steps are random noise.
# The model reads the whole sequence and must report the first value at the end.
def batch(n, T):
    x = torch.randn(n, T, 1)
    label = torch.randint(0, 2, (n,))
    x[:, 0, 0] = label.float() * 2 - 1            # step 0 carries the signal: -1 or +1
    return x, label

class Net(nn.Module):
    def __init__(self, kind):
        super().__init__()
        cell = {"RNN": nn.RNN, "LSTM": nn.LSTM}[kind]
        self.rnn = cell(1, 16, batch_first=True); self.out = nn.Linear(16, 2)
        if kind == "LSTM":                         # start with the forget gate mostly open (PyTorch gate order: input, forget, cell, output)
            for b in (self.rnn.bias_ih_l0, self.rnn.bias_hh_l0): b.data[16:32] = 1.0
    def forward(self, x):
        h, _ = self.rnn(x)
        return self.out(h[:, -1])                  # use the state after the last step

def first_step_gradient(m, T):                     # how much does the loss "feel" step 0?
    x, y = batch(64, T); x.requires_grad_(True)
    nn.functional.cross_entropy(m(x), y).backward()
    return x.grad[:, 0].abs().mean().item() / (x.grad[:, -1].abs().mean().item() + 1e-12)

def train(kind, T, steps=500):
    torch.manual_seed(0); m = Net(kind); opt = torch.optim.Adam(m.parameters(), lr=0.01)
    for _ in range(steps):
        x, y = batch(64, T); opt.zero_grad()
        nn.functional.cross_entropy(m(x), y).backward()
        nn.utils.clip_grad_norm_(m.parameters(), 1.0); opt.step()
    x, y = batch(1000, T)
    with torch.no_grad(): return (m(x).argmax(1) == y).float().mean().item()

print("test accuracy (chance is 0.50)")
print("length   RNN    LSTM")
for T in (5, 20, 30):
    print(f"{T:5d}   {train('RNN', T):.2f}   {train('LSTM', T):.2f}")
# gradient reaching the first step relative to the last step, at T=50 before training
for kind in ("RNN", "LSTM"):
    torch.manual_seed(0); m = Net(kind)
    print(f"{kind}: gradient at step 0 / gradient at last step (T=40, untrained) = {first_step_gradient(m, 40):.2e}")
```

```text
test accuracy (chance is 0.50)
length   RNN    LSTM
    5   1.00   1.00
   20   0.47   1.00
   30   0.48   1.00
RNN: gradient at step 0 / gradient at last step (T=40, untrained) = 1.15e-11
LSTM: gradient at step 0 / gradient at last step (T=40, untrained) = 1.69e-01
```

**Sequence to sequence and its limit.** For tasks such as translation, the sequence to sequence approach (Sutskever et al., 2014) uses one LSTM to map the input sequence to a fixed-size vector and another LSTM to decode the output sequence from it. The attention paper (Bahdanau et al., 2014) conjectured that the fixed-length vector is a bottleneck and proposed letting the decoder look back at the whole input and align with the relevant parts. The transformer paper (Vaswani et al., 2017) went further and proposed a network based solely on attention, with no recurrence or convolution, which its abstract says is more parallelisable and faster to train, and reports 28.4 BLEU on WMT 2014 English-to-German translation. The recurrent chain has a second limit that gates do not remove: step `t` cannot start before step `t - 1` is finished, so training cannot use the parallel hardware well. Attention connects every position to every other directly. That is the subject of [Transformers and language models](#transformers).

**Where this shows up in agents.** Agents work with language models that use attention, not recurrence, but the old problem is the same one you meet as long context: a fact buried far back in a long prompt can be used poorly ([Context engineering](#memory), [Context window management: compaction, summarisation and caching](#memory)). Compaction and memory notes are the agent-level versions of a gate: they decide what to keep. Not needed for agent work: writing LSTM or GRU code, unless you maintain time-series or speech models. Do know the words, because you will see them in papers and interviews, and the one idea to carry is that carrying information through many steps needs a path that does not shrink it.

> **Pitfall:** Saying that LSTMs "solve" vanishing gradients. Gating gives a path where the gradient can survive, and the experiment above shows that it still depends on initialisation and training.

> **Tip:** Checked against the official documentation on 2026-12-29: the Dive into Deep Learning chapters on recurrent networks and LSTMs, and the arXiv abstracts of the sequence to sequence paper (1409.3215), the attention paper (1409.0473) and the transformer paper (1706.03762). The original LSTM paper of 1997 was not opened; its attribution is taken from Dive into Deep Learning. The code was run on Python 3.12.13 with torch 2.16.0 (CPU). The task, sizes and numbers are this course's teaching setup, one seed.

::: deeper
**Encoder and decoder.** The sequence to sequence pattern of an encoder that reads and a decoder that writes survives in transformers; only the mechanism between them changed.

> **Interview:** "Why did transformers replace RNNs and LSTMs for language?" A recurrent network passes information through a chain of steps, so long-range links have to survive many multiplications and the gradient vanishes, and each step must wait for the previous one so training is hard to parallelise. LSTM gates ease the first problem but do not remove it. Attention connects each position to every other directly, which shortens the path between any two tokens to one step and trains in parallel. I would add that the cost is memory that grows with sequence length, which is why context length is a budget in agent systems.
:::

::: check
?? Why does a plain RNN struggle to use information from 30 steps back?
The gradient is multiplied by a factor at each step on the way back. If the factor is below one the product shrinks towards zero, so the network gets almost no learning signal about the early input.

?? What does the forget gate do, and why does it help?
It scales how much of the old memory cell is kept at each step. With a value near one, the memory and its gradient pass through almost unchanged.

?? Name one reason that attention replaced recurrence.
Any one of: a direct path between every pair of positions, so no long chain of multiplications; or parallel training, because a step does not wait for the previous one.
:::

::: resources
- Book: [Dive into Deep Learning: recurrent neural networks](https://d2l.ai/chapter_recurrent-neural-networks/index.html) · hidden states, clipping, vanishing gradients
- Book: [Dive into Deep Learning: modern recurrent networks (LSTM, GRU)](https://d2l.ai/chapter_recurrent-modern/index.html) · gates with code
- Paper: [Sequence to Sequence Learning with Neural Networks](https://arxiv.org/abs/1409.3215) · Sutskever, Vinyals and Le
- Paper: [Neural Machine Translation by Jointly Learning to Align and Translate](https://arxiv.org/abs/1409.0473) · Bahdanau, Cho and Bengio, the attention paper
- Paper: [Attention Is All You Need](https://arxiv.org/abs/1706.03762) · the transformer paper
- Blog: [Understanding LSTM Networks (Christopher Olah)](https://colah.github.io/posts/2015-08-Understanding-LSTMs/) · a picture-led explanation of the gates
- Video: [Deep Learning Course (NYU, Spring 2020) (Yann LeCun)](https://www.youtube.com/playlist?list=PL80I41oVxglKcAHllsU0txr3OuTTaWX2v) · NYU Deep Learning SP20
- Video: [CMU Neural Nets for NLP 2021 (Graham Neubig)](https://www.youtube.com/playlist?list=PL8PYTP1V4I8AkaHEJ7lOOrlex-pcxS-XV) · CMU Neural Nets for NLP 2021 on Neubig's channel
:::

### Embeddings and representation learning

::: plain
An embedding is an address for meaning. A model turns a word, a sentence or an image into a list of numbers so that things with similar meaning end up close together. Once text is numbers, finding "similar to this" is just finding the nearest points. That is how semantic search and RAG work.
:::

**Why vectors.** Computers match exact strings well and meaning poorly. A search for "automobile garage repair" should find a document about "engine brake mechanic", although the two share no word. A learned vector for each text, where distance means difference in meaning, makes that possible. A vector here is a list of numbers, for example eight, produced by a trained network (the encoder).

**Word embeddings.** An embedding layer (`nn.Embedding` in PyTorch) is a lookup table with one learnable vector per word in a vocabulary. The word2vec paper (Mikolov et al., 2013) proposed two architectures for learning word vectors from very large text, evaluated them on word similarity tasks, and reports that high-quality vectors could be learned in under a day from a 1.6 billion word set. The training signal is that words used in similar contexts get similar vectors. Models today produce embeddings for whole sentences or passages instead.

**Sentence embeddings.** The Sentence-BERT paper (Reimers and Gurevych, 2019) explains why this mattered for search: with BERT, finding the most similar pair among 10,000 sentences needs about 50 million inference computations (about 65 hours, per the abstract), because every pair goes through the network together. A siamese network instead encodes each sentence once into a vector, and similarity is then a cheap comparison of vectors. Encode once, compare many times is exactly the structure of vector search.

**Similarity.** The usual comparison is cosine similarity: `cos(u, v) = (u . v) / (|u| |v|)`, where `u . v` is the dot product and `|u|` is the length of `u`. It is the cosine of the angle between the two vectors: 1 when they point the same way, 0 when they are at right angles and -1 when they point in opposite directions. It ignores length, so only direction counts.

[[fig:dl_embedvec]]

**Contrastive learning.** How do you train an encoder so that similar items are close? Show it pairs: a positive pair (two texts that belong together) should get vectors with high cosine similarity, and every other text in the batch (the negatives) should get low similarity. The loss is a softmax over similarities that treats picking the true partner as a classification problem. A probabilistic contrastive loss of this kind appears in the contrastive predictive coding paper (van den Oord et al., 2018), which uses it to learn representations; the loss in the code below is a simplified version of the same idea. Contrastive training is one common way to train such encoders.

**A small model.** The code builds a toy world with three topics (cars, cooking, money), each with ten words, and a bag-of-words encoder: it averages the learned vectors of the words and normalises the result to length 1. Two different three-word sentences about the same topic form a positive pair; the other sentences in the batch are negatives. After 300 steps, a query that shares no word with the car document gets cosine +0.99 with it, against -0.45 and -0.17 for the cooking and money documents. The untrained encoder gave -0.16, -0.36 and 0.19, unrelated to meaning. The learned word vectors also put "car" close to "automobile" (0.95) and "tyre" (0.95) and far from "oven" (-0.43) and "bank" (-0.43).

An honest note on what this toy shows. The encoder learned that words from the same topic belong together only because the training pairs were built from topic labels, and the words are not real language. Real encoders are trained on real text. The toy shows the mechanism (pairs in, structured space out), and not what a real model achieves.

```python
import random, torch, torch.nn as nn, torch.nn.functional as F
random.seed(0); torch.manual_seed(0)

# Toy corpus: three topics, each with its own vocabulary. No two sentences need to share a word to be "about the same thing".
topics = {
    "cars":    "car automobile engine brake tyre garage mechanic repair wheel fuel".split(),
    "cooking": "recipe oven bake flour sugar kitchen chef simmer dough spice".split(),
    "money":   "bank loan interest invoice payment budget credit refund salary tax".split(),
}
vocab = {w: i for i, w in enumerate(sorted(w for ws in topics.values() for w in ws))}
def sentence(topic): return random.sample(topics[topic], 3)
def ids(words): return torch.tensor([vocab[w] for w in words])

class Encoder(nn.Module):                              # bag of words: average the word vectors, then normalise
    def __init__(self, dim=8):
        super().__init__(); self.emb = nn.EmbeddingBag(len(vocab), dim, mode="mean")
    def forward(self, batch_of_word_ids):              # list of 1-D id tensors
        flat = torch.cat(batch_of_word_ids); offs = torch.tensor([0] + [len(b) for b in batch_of_word_ids[:-1]]).cumsum(0)
        return F.normalize(self.emb(flat, offs), dim=1)

enc = Encoder(); opt = torch.optim.Adam(enc.parameters(), lr=0.05)
names = list(topics)
for step in range(300):
    # batch of 12 pairs: two different sentences about the same topic are a positive pair
    ts = [names[i % 3] for i in range(12)]
    a = enc([ids(sentence(t)) for t in ts]); b = enc([ids(sentence(t)) for t in ts])
    logits = a @ b.T / 0.1                              # similarity of every a with every b, scaled by a temperature
    # the right match for row i is column i (an InfoNCE loss); same-topic items elsewhere in the batch also count as matches here
    target = (torch.tensor([names.index(t) for t in ts])[:, None] == torch.tensor([names.index(t) for t in ts])[None, :]).float()
    loss = -(F.log_softmax(logits, 1) * target).sum(1).div(target.sum(1)).mean()
    opt.zero_grad(); loss.backward(); opt.step()
print("final contrastive loss:", round(loss.item(), 3))

@torch.no_grad()
def embed(text): return enc([ids(text.split())])[0]
docs = ["engine brake mechanic", "oven flour chef", "loan interest tax"]
query = "automobile garage repair"                      # shares NO word with the car document
q = embed(query)
print("query:", query)
for d in docs: print(f"  cosine to '{d}': {float(q @ embed(d)):+.2f}")
W = enc.emb.weight.detach()                             # the learned word vectors
cos = lambda u, v: float(F.cosine_similarity(u, v, dim=0))
print("cosine of 'car' to:", {w: round(cos(W[vocab['car']], W[vocab[w]]), 2) for w in ("automobile", "tyre", "oven", "bank")})
torch.manual_seed(1); rand = Encoder()                  # untrained for comparison
with torch.no_grad():
    rq = rand([ids(query.split())])[0]
    print("untrained encoder, same query:", [round(float(rq @ rand([ids(d.split())])[0]), 2) for d in docs])
```

```text
final contrastive loss: 1.388
query: automobile garage repair
  cosine to 'engine brake mechanic': +0.99
  cosine to 'oven flour chef': -0.45
  cosine to 'loan interest tax': -0.17
cosine of 'car' to: {'automobile': 0.95, 'tyre': 0.95, 'oven': -0.43, 'bank': -0.43}
untrained encoder, same query: [-0.16, -0.36, 0.19]
```

**How embeddings power search and RAG.** Documents are split into chunks, each chunk is embedded once and stored in a vector index. At query time the query is embedded with the same encoder, the index returns the nearest chunks by cosine similarity, and those chunks go into the agent's prompt. The same encoder on both sides is what makes the vectors comparable, and changing the model means re-embedding everything.

[[fig:dl_embedrag]]

**Where this shows up in agents.** This is the idea underneath nearly all agent memory and retrieval. Chunking, vector stores, hybrid search with keywords, rerankers and evaluation of retrieval are all built on it ([RAG fundamentals for agents](#memory), [Vector databases for agents: pgvector, Qdrant, Milvus and OpenSearch](#memory), [Embedding and reranker models: Voyage, Cohere and BGE](#memory)). The practical points from this topic: embeddings capture topical similarity, and exact facts such as numbers or names may need keyword search alongside (hybrid search); the encoder is a fixed choice that you re-embed to change; and cosine similarity needs a threshold or a ranking, since it is only a score. Not needed for agent work: training an embedding model from scratch. Do learn to measure retrieval on your own data ([Evaluation and observability](#eval)), because the best off-the-shelf model for your documents is found by measuring, and not by reading a leaderboard.

> **Pitfall:** Comparing vectors from two different embedding models, or from a model and a newer version of itself. The numbers have no shared meaning. Keep the model name and version with every stored vector.

> **Tip:** Checked against the official documentation on 2026-12-29: the arXiv abstracts of word2vec (1301.3781), Sentence-BERT (1908.10084) and contrastive predictive coding (1807.03748). The cosine formula is standard mathematics. The code was run on Python 3.12.13 with torch 2.16.0 (CPU); the corpus is made up in the code and the numbers are this toy's own. The full papers were not read; only their abstracts.

::: deeper
**Normalised vectors.** When vectors have length 1, cosine similarity equals the dot product, which is why many vector stores ask for normalised vectors.

**Temperature.** The code divides similarities by 0.1 before the softmax. It scales the similarities before the softmax and is a setting to tune.

**Dimensions.** The toy uses eight. Real encoders use many more dimensions; the right size is a trade between quality and storage, and your embedding provider's documentation gives it.

> **Interview:** "How do embeddings work, and how are they trained?" An encoder network maps text to a vector so that texts with similar meaning are close, usually measured by cosine similarity. They are commonly trained contrastively: pairs that belong together are pulled close and other items in the batch are pushed apart, using a softmax loss over similarities. For retrieval you embed every chunk once, store the vectors in an index, embed the query with the same model and fetch the nearest chunks. I would add that embeddings are good at topical similarity and weak at exact identifiers, so I would use hybrid search and measure retrieval on my own data.
:::

::: check
?? What does a cosine similarity of 0 mean, and why is cosine used rather than distance?
The vectors are at right angles, so the texts are unrelated in the embedding's space. Cosine looks at direction only, so the length of a vector does not matter.

?? In contrastive training, what are the positives and the negatives?
A positive is a partner that should be close (for example a paraphrase of the same text). The negatives are the other items in the batch, which should be far.

?? Why must the query and the documents use the same encoder?
Vectors from different models live in different spaces, so comparing them is meaningless.
:::

::: resources
- Paper: [Efficient Estimation of Word Representations in Vector Space (word2vec)](https://arxiv.org/abs/1301.3781) · Mikolov et al., 2013
- Paper: [Sentence-BERT: Sentence Embeddings using Siamese BERT-Networks](https://arxiv.org/abs/1908.10084) · Reimers and Gurevych, 2019
- Paper: [Representation Learning with Contrastive Predictive Coding](https://arxiv.org/abs/1807.03748) · van den Oord et al., 2018
- Docs: [PyTorch: torch.nn.Embedding](https://docs.pytorch.org/docs/stable/generated/torch.nn.Embedding.html) · the lookup table layer
- Course: [Stanford CS224N: word vectors](https://web.stanford.edu/class/cs224n/) · the course notes and lectures on word vectors and language models
- Docs: [Sentence Transformers documentation](https://sbert.net/) · training and using sentence embedding models
- Video: [Stanford CS224N Natural Language Processing with Deep Learning I Spring 2024 I Professor Christopher Manning (Stanford Online)](https://www.youtube.com/playlist?list=PLoROMvodv4rOaMFbaqxPDoLWjDaRAdP9D) · CS224N 2024 playlist linked from the course page
- Video: [CMU Neural Nets for NLP 2021 (Graham Neubig)](https://www.youtube.com/playlist?list=PL8PYTP1V4I8AkaHEJ7lOOrlex-pcxS-XV) · CMU Neural Nets for NLP 2021 on Neubig's channel
:::

## Wrap-up

### Cheat sheet

| Task | How |
|---|---|
| Describe a neuron | `y = f(w . x + b)`: weights, a bias and an activation function |
| Explain why depth needs activations | Two linear layers equal one linear layer; the activation adds the bend that XOR needs |
| Pick a loss | Mean squared error for numbers; cross-entropy (on logits) for classes; a fresh 10-class model starts near 2.303 |
| Update weights | `w = w - lr * gradient`, using mini-batches |
| Explain backpropagation | Chain rule from the loss backwards; check hand gradients against autograd |
| Choose an optimiser | AdamW as a default start; SGD with momentum as the classic alternative; tune the rate per optimiser |
| Fight overfitting | More data, dropout, weight decay, smaller model; watch the train versus test gap |
| Debug training | Check the start loss, overfit one batch, vary the rate by factors of ten, then look at the data and the mode |
| Write a PyTorch loop | `zero_grad`, forward, loss, `backward`, `step`; `eval()` and `no_grad()` to test |
| Save a model | `torch.save(model.state_dict(), path)`; load into a new instance; trust the file |
| Handle images | Convolutions share weights; pooling shrinks; reuse a pretrained network (transfer learning) |
| Count parameters | Convolution: kernel size x in channels x out channels + biases; dense: in x out + out |
| Explain why RNNs forget | The gradient shrinks through many steps; gates give it a path that does not shrink |
| Explain the move to attention | Direct links between positions, and training in parallel |
| Compare embeddings | Cosine similarity of vectors from the same model |
| Use embeddings in an agent | Embed chunks once, embed the query with the same model, fetch the nearest chunks |

### Practice

::: try
**1. Count by hand.** A network on 28 x 28 grey images has a dense layer of 128 units followed by a layer of 10 outputs. Then a second network uses one convolution layer of 16 filters of size 5 x 5 on the one-channel image. How many weights and biases are in each of those layers?
:::

?? Answer to 1
Dense: 784 x 128 + 128 = 100,480 for the first layer and 128 x 10 + 10 = 1,290 for the second. Convolution: 5 x 5 x 1 x 16 + 16 = 416. The convolutional layer has far fewer parameters because the same filters are shared across all positions (it still needs a later layer to produce class scores).

::: try
**2. Diagnose.** A new model on 10 classes starts at a loss of 14 and it does not train on a single batch of 32 examples. List the first two things to check.
:::

?? Answer to 2
A fresh model should start near `ln(10) = 2.303`, so a start of 14 points to a bug in the loss or the data (for example labels outside the class range, a loss given probabilities instead of logits, or unscaled inputs). The model should be able to memorise one batch, so also check that gradients are cleared and the optimiser is updating the model's parameters.

::: try
**3. Why gates.** In your own words, explain with numbers why an LSTM with forget gate 0.95 can carry a signal 29 steps but an RNN with a factor of 0.5 per step cannot.
:::

?? Answer to 3
The signal is multiplied by the factor at each step. `0.95^29` is about 0.23, which is still usable, while `0.5^29` is about 2 x 10^-9, which is lost. The gate gives the network control over the factor on the memory path, but it still has to learn to set it.

::: try
**4. Build: a retrieval check with a trained embedding.** Take the embedding code from the last topic and extend it into a small evaluation. Add a fourth topic (for example travel) with ten words. Make 20 test queries of three words each, with the right topic known, and 12 documents of three words each (three per topic). For each query, rank the documents by cosine similarity and report the share of queries where the top document has the right topic. Compare the trained encoder with the untrained one. Then test what happens if you train with only five training steps. Finally, write three sentences on what this toy cannot tell you about a real retrieval system for an agent.
:::

?? Answer to 4
Add the new topic to the `topics` dictionary and change `names` and the batch size to a multiple of four. Evaluate by embedding each query and document with `embed`, ranking by cosine similarity, and counting how often the top document has the same topic. In a run with 20 queries and 12 documents, the untrained encoder scored 0.50 (some random word overlap), five training steps scored 0.80 and 300 steps scored 1.00. What the toy cannot show: real language has ambiguity, names and numbers that do not carry topics; real queries and documents differ in length and style; and retrieval quality in an agent also depends on chunking, hybrid search and reranking, which should be measured on the real documents ([Evaluation and observability](#eval)).

### What comes next

You can now explain how a neural network is built and trained, write a PyTorch training loop, say what convolutions and recurrent networks do and why they were replaced for language, and explain what an embedding is and how it powers retrieval. The next section, **Transformers and language models**, builds on all of these: attention is the fix for the sequence problems seen here, and the transformer is the network behind every model an agent calls. Later, [Context engineering, memory and RAG](#memory) uses embeddings at scale, [Agentic AI foundations](#foundations) shows the agent loop that sits on top of a model, and [Fine-tuning, distillation and prompt optimisation for agents](#tuning) shows when the training ideas from this section are worth using on your own model.
