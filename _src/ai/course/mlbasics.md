This section is the first of the prerequisites: the machine learning that sits underneath every later topic in the course. It is written for a data engineer who is strong in SQL, Python, Spark and pipelines, and who is heading for an agentic AI engineer or forward deployed engineer role. Nothing here is needed to call a model through an API. It is needed to understand why embeddings work, what an evaluation score really means, why a retrieval step returns the wrong chunk, and what the people who train the models are talking about. The next sections build on it: [Neural networks and deep learning](#deeplearning) and [Transformers and language models](#transformers), and then the agent course starts at [Agentic AI foundations](#foundations). The best video courses for this section are collected in [Start here: a learning path and the best video courses](#learnpath).

Each idea is taught the same way: plain words first, then the mechanism, then code that was run for real with numpy and scikit-learn, then a short paragraph on where the idea shows up in agents. The maths is written in plain text, for example `y = w * x + b`, and every symbol is explained in words. The code needs no downloads: it uses datasets that ship inside scikit-learn or are generated in the code, fixed random seeds, and a few seconds on a laptop CPU.

**What you will be able to do afterwards**

- Compute a dot product, a cosine similarity and a matrix-vector product, and say why embeddings and neural network layers are the same maths.
- Apply Bayes rule to a flagging check, and explain why a model's output is a probability and what softmax does.
- Compute a slope with the chain rule and run gradient descent from scratch until it matches the closed-form answer.
- Describe the learning problem: training, inference, parameters, hyperparameters and the main types of learning.
- Train and compare logistic regression, a decision tree, a random forest and gradient boosting, and read precision, recall, ROC and a confusion matrix.
- Spot overfitting with cross-validation, avoid leakage with a pipeline, and explain training versus serving skew in data engineering terms.

**What is not needed for agent work.** Proofs, eigenvalue algebra by hand, the full zoo of distributions, hypothesis-testing tables and hand-tuning of every classical algorithm. Each topic ends by saying which parts to skip, so the time goes to the ideas the later sections lean on.

## The maths you need

Three short topics cover the maths that machine learning leans on. Linear algebra gives the language of vectors and matrices, which is what embeddings and neural network layers are made of. Probability explains why models output probabilities and what a score means. Calculus gives the slope that tells a learning algorithm which way to move. The bridge between them is one sentence: a model is a function with adjustable numbers inside, and learning is adjusting those numbers by following a slope of an error measured with probability.

### Linear algebra for machine learning

::: plain
A row in a table of numeric columns is a vector. A table of such rows is a matrix. Asking "how alike are these two rows?" is a dot product. Machine learning turns almost everything, a word, an image, a customer, into a row of numbers so that this one operation can compare them.
:::

[[fig:mlb_vectors]]

**Vectors and matrices.** A vector is an ordered list of numbers, such as `[0.9, 0.8, 0.1, 0.0]`. It can be read as a point in space, or as an arrow from the origin to that point. A matrix is a rectangular grid of numbers. Its shape is written (rows, columns): a table with 4 rows and 4 columns has shape (4, 4). In the code below, the matrix `E` holds one made-up four-number "embedding" per word. Real embeddings are produced by a model and have hundreds or thousands of numbers, but they are used in the same way.

**The dot product.** To take the dot product of two vectors of the same length, multiply them position by position and add up the results. For invoice `[0.9, 0.8, 0.1, 0.0]` and payment `[0.8, 0.9, 0.2, 0.1]` the result is `0.9*0.8 + 0.8*0.9 + 0.1*0.2 + 0.0*0.1 = 0.72 + 0.72 + 0.02 + 0 = 1.46`. In SQL terms it is `SUM(a.x * b.x)` over matching columns. The result is large when the two vectors are large in the same positions. The textbook Dive into Deep Learning introduces the dot product, matrix-vector products, norms and the angle between vectors in one chapter, and its geometric reading is the one that matters here: the dot product equals the length of the first vector times the length of the second times the cosine of the angle between them.

**Length and cosine similarity.** The norm of a vector is its length: square every number, add them up and take the square root. Dividing the dot product by both lengths removes the effect of length and leaves only the angle. This is cosine similarity: `cosine(a, b) = (a . b) / (norm(a) * norm(b))`. It is 1 when two vectors point the same way, 0 when they are unrelated (at right angles) and negative when they point in opposite directions. In the output below invoice and payment score 0.987, invoice and refund 0.88, and invoice and banana 0.073. If every vector is first scaled to length 1, the plain dot product equals the cosine.

**The matrix-vector product.** Take a matrix with `m` rows and `n` columns and a vector with `n` numbers. Dot each row with the vector. The result is a vector with `m` numbers. In the code, `E @ q` scores all four words against the query in one operation, which is exactly what a search step does against a table of stored vectors, only with millions of rows. The `@` operator is matrix multiplication in numpy. The shapes must line up: the number of columns of the matrix must equal the length of the vector, and the shape error numpy raises when they do not is the most common bug in the whole topic.

**Why neural networks are matrix maths.** One layer of a neural network computes `output = W @ x + b`, where `x` is the input vector, `W` is a matrix of adjustable numbers called weights, and `b` is a vector of adjustable numbers called biases. The example with a (2, 4) matrix turns four numbers into two. A network is many such layers in a row with simple bends between them. Training means adjusting the numbers in `W` and `b`, which is the subject of the calculus topic. Processing a whole batch of inputs at once is a matrix-matrix product.

**Embeddings.** An embedding is a vector that a model learned to assign to an item, a word, a sentence or an image, so that items with similar meaning get vectors pointing in similar directions. The hand-made vectors above only imitate this. Their cosine ordering (payment closer to invoice than refund, banana far away) is what a useful embedding model produces on real text.

```python
"""Vectors, dot products, cosine similarity and a matrix-vector product (made-up 4-number 'embeddings')."""
import numpy as np

# Each word is a vector of 4 numbers. Real embeddings have hundreds or thousands of numbers.
words = ["invoice", "payment", "refund", "banana"]
E = np.array([[0.9, 0.8, 0.1, 0.0],    # invoice
              [0.8, 0.9, 0.2, 0.1],    # payment
              [0.7, 0.6, 0.6, 0.0],    # refund
              [0.0, 0.1, 0.0, 0.9]])   # banana

def cosine(a, b):
    # dot product divided by the two lengths: 1 = same direction, 0 = unrelated
    return a @ b / (np.linalg.norm(a) * np.linalg.norm(b))

q = E[0]                                # the query: "invoice"
print("dot with invoice:   ", np.round(E @ q, 3))            # one matrix-vector product scores every word
print("cosine with invoice:", np.round([cosine(q, v) for v in E], 3))

# A layer of a neural network is the same operation: output = W @ x + b
W = np.array([[1.0, 0.0, 0.5, 0.0],
              [0.0, 1.0, 0.0, 0.5]])   # shape (2, 4): maps 4 numbers to 2 numbers
b = np.array([0.1, -0.1])
print("W @ x + b:", W @ q + b, " shapes:", W.shape, q.shape)

# Output:
# dot with invoice:    [1.46 1.46 1.17 0.08]
# cosine with invoice: [1.    0.987 0.88  0.073]
# W @ x + b: [1.05 0.7 ]  shapes: (2, 4) (4,)
```

::: deeper
**Normalise once, compare many times.** Cosine similarity needs two lengths per comparison. Scaling every stored vector to length 1 once, at write time, turns each later comparison into a single dot product. The ranking is identical to cosine ranking.

**Skip for agent work:** determinants, inverses by hand, eigenvalue algebra and matrix decompositions. They matter for the theory of dimensionality reduction (the unsupervised topic mentions PCA) but a reader who can multiply a matrix by a vector, read a shape and explain cosine similarity has what the later sections use.

**Where it shows up in agents.** Retrieval-augmented generation embeds text, stores the vectors and ranks stored vectors by cosine similarity to the query vector. That is the whole mechanism of [Context engineering, memory and RAG](#memory), with cosine similarity and embeddings defined in the glossary. Inside a language model, attention scores are dot products between vectors, covered in [Transformers and language models](#transformers).

> **Interview:** "What is cosine similarity and why use it instead of Euclidean distance for text embeddings?" Cosine similarity is the dot product divided by the two vector lengths, so it compares direction only. Text embedding models encode meaning in direction, and the length can vary with things like text length, so ignoring length gives a more stable comparison. If vectors are normalised to length 1, cosine ranking and Euclidean ranking give the same order, so the choice matters less than being consistent between indexing and querying.
:::

> **Tip:** Checked against the official documentation on 2026-12-29: the Dive into Deep Learning linear algebra chapter, and the numpy `linalg` reference. The code was run on Python 3.12.13 with numpy 2.6.0. The four-number vectors are made up for teaching and were not produced by an embedding model.

::: check
?? Compute the dot product of `[1, 2, 3]` and `[4, 0, -1]` and say what the shape of `W @ x` is for `W` with shape (5, 3) and `x` with 3 numbers.
`1*4 + 2*0 + 3*(-1) = 4 + 0 - 3 = 1`. The result of `W @ x` has 5 numbers, because each of the 5 rows of `W` is dotted with `x`.

?? Two vectors have cosine similarity 1.0 but different lengths. Are they the same vector?
No. They point in the same direction, but one can be a longer copy of the other. Cosine similarity ignores length by design.

?? Why does a neural network layer have the form `W @ x + b`?
It is a weighted combination of every input for each output (a row of `W` dotted with `x`) plus an adjustable offset. The numbers in `W` and `b` are what training adjusts.
:::

::: resources
- Book: [Dive into Deep Learning, Linear Algebra](https://d2l.ai/chapter_preliminaries/linear-algebra.html) · dot products, matrix-vector products, norms, with code
- Book: [Mathematics for Machine Learning](https://mml-book.github.io/) · free PDF; linear algebra and analytic geometry chapters
- Book: [Deep Learning, Linear Algebra (Goodfellow, Bengio, Courville)](https://www.deeplearningbook.org/contents/linear_algebra.html) · the standard reference chapter
- Docs: [numpy linear algebra routines](https://numpy.org/doc/stable/reference/routines.linalg.html) · `norm`, `matmul` and friends
- Docs: [scikit-learn nearest neighbours](https://scikit-learn.org/stable/modules/neighbors.html) · the `cosine` metric and how neighbour search uses distances
- Video: [Essence of linear algebra (3Blue1Brown)](https://www.youtube.com/playlist?list=PLZHQObOWTQDPD3MizzM2xVFitgF8hE_ab) · visual linear algebra series from the 3Blue1Brown channel
- Video: [MIT 18.06 Linear Algebra, Spring 2005 (MIT OpenCourseWare)](https://www.youtube.com/playlist?list=PLE7DDD91010BC51F8) · MIT 18.06 full lecture series by Prof. Gilbert Strang on the official MIT OpenCourseWare channel
:::

### Probability and statistics for machine learning

::: plain
A probability is a number between 0 and 1 that says how often something happens. Machine learning models rarely say "this is spam". They say "0.93 likely spam", and every decision downstream depends on reading that number correctly, including knowing how rare the thing is in the first place.
:::

[[fig:mlb_bayes]]

**Random variables and distributions.** A random variable is a quantity whose value depends on chance, such as the result of a die roll or whether a record is bad. A distribution says how likely each value is. A fair die has a uniform distribution: each face has probability 1/6. A yes/no event has a Bernoulli distribution with one number `p`, the chance of yes. Heights, measurement noise and many averages follow a bell-shaped normal distribution, described by its mean and its spread. A classifier's output over several classes is a categorical distribution: one probability per class, adding to 1.

**Expectation and variance.** The expectation is the average value you would get over many repeats, weighted by probability. For a die it is `(1+2+3+4+5+6)/6 = 3.5`. The variance measures how far values usually fall from that average: take each value's difference from the mean, square it, and average. For the die this is 2.917, and the standard deviation is the square root of the variance. In data engineering terms these are `AVG` and `VAR_POP` over the whole population of outcomes.

**Sampling and the law of large numbers.** A sample is a handful of draws from a distribution. The average of a sample is itself random, but it gets closer to the true expectation as the sample grows. In the output below, 10 rolls average 3.0, 1,000 rolls average 3.458 and 100,000 rolls average 3.511. The same logic explains why a test set of 20 rows gives a shaky accuracy and a test set of 20,000 rows gives a steady one, and why random sampling of a table is a fair summary of the table.

**Bayes rule.** Bayes rule updates a belief when evidence arrives: `P(A | B) = P(B | A) * P(A) / P(B)`. Here `P(A | B)` reads "the probability of A given B", and `P(A)` is the base rate, how common A is before seeing the evidence. The easiest way to use it is to count. Imagine 10,000 records of which 1% are bad. A check flags 95% of bad records and also flags 5% of good records. Then 100 are bad and 95 of them are flagged. Of the 9,900 good records, 495 are flagged. The flagged group has 590 records, and only 95 are bad, so `P(bad | flagged) = 95 / 590 = 0.161`. The simulation in the code agrees at 0.161. A check that sounds accurate still produces mostly false alarms when the bad thing is rare. This base-rate effect is the most useful single idea in the topic for data engineers, because data quality checks, fraud rules and safety filters all behave this way.

**Why models output probabilities.** Most real problems are noisy: the same inputs can come with different outcomes. A model that returns a probability describes that uncertainty instead of hiding it. A classifier ends with a vector of raw scores called logits, one per class. The softmax function turns them into probabilities: `softmax(z_i) = exp(z_i) / sum_j exp(z_j)`. Exponentiating makes every number positive and dividing by the total makes them add to 1. Logits `[2.0, 1.0, 0.1]` become `[0.659, 0.242, 0.099]`.

**Probabilities as the training signal.** A model that gives the right answer a probability of 0.659 can be scored by `loss = -log(0.659) = 0.417`. A better model that gives it 0.99 scores 0.01, and a model that gives it 0.01 scores 4.6. This loss, called cross-entropy or log loss, rewards confident correct answers and punishes confident wrong ones, and it is the training signal used for classifiers and for language models alike.

```python
"""Bayes rule, sampling, expectation, variance and softmax."""
import numpy as np
rng = np.random.default_rng(0)

# Bayes rule: how likely is a record to be bad given that a check flagged it?
p_bad, p_flag_given_bad, p_flag_given_ok = 0.01, 0.95, 0.05
p_flag = p_flag_given_bad * p_bad + p_flag_given_ok * (1 - p_bad)
p_bad_given_flag = p_flag_given_bad * p_bad / p_flag
print(f"P(bad | flagged) = {p_bad_given_flag:.3f}")

# Check it by simulation: sample 1,000,000 records and count.
n = 1_000_000
bad = rng.random(n) < p_bad
flag = np.where(bad, rng.random(n) < p_flag_given_bad, rng.random(n) < p_flag_given_ok)
print(f"simulated        = {bad[flag].mean():.3f}  ({flag.sum()} flagged records)")

# Expectation and variance of a fair die, then the law of large numbers.
faces = np.arange(1, 7)
print("E[X] =", faces.mean(), " Var[X] =", round(((faces - faces.mean()) ** 2).mean(), 3))
for k in (10, 1000, 100000):
    s = rng.integers(1, 7, size=k)
    print(f"{k:>6} rolls: mean {s.mean():.3f}  std {s.std():.3f}")

# Softmax turns raw scores (logits) into probabilities that sum to 1.
logits = np.array([2.0, 1.0, 0.1])
p = np.exp(logits) / np.exp(logits).sum()
print("softmax:", np.round(p, 3), "sum =", p.sum())

# Output:
# P(bad | flagged) = 0.161
# simulated        = 0.161  (58773 flagged records)
# E[X] = 3.5  Var[X] = 2.917
#     10 rolls: mean 3.000  std 1.612
#   1000 rolls: mean 3.458  std 1.726
# 100000 rolls: mean 3.511  std 1.704
# softmax: [0.659 0.242 0.099] sum = 1.0
```

::: deeper
**A language model is a distribution over the next token.** At each step a language model outputs one probability per token in its vocabulary, using softmax over logits. Generating text means sampling from that distribution. Dividing the logits by a number called the temperature before softmax makes the distribution flatter (more varied text) or sharper (more predictable text). The behaviour of specific settings in specific model APIs is documented by each provider and is not covered here.

**Skip for agent work:** a catalogue of distributions, hypothesis-testing tables, confidence-interval formulas and Markov chain Monte Carlo. A reader who can apply Bayes rule by counting, read a standard deviation and explain softmax has what is needed.

**Where it shows up in agents.** Every evaluation number is a statistic from a sample, so its trustworthiness depends on the sample size and on base rates; [Evaluation and observability](#eval) builds on this. Fluctuations between runs of an agent are sampling effects, and the reason a model can be wrong with high confidence is that probabilities from a model are not guaranteed to be calibrated, which the evaluation topic in this section returns to.

> **Interview:** "A fraud model flags 95% of fraud and wrongly flags 5% of good transactions. Fraud is 1% of traffic. Is the model good?" Count 10,000 transactions: 95 true flags and 495 false flags, so only about 16% of flags are real fraud. Whether that is acceptable depends on the cost of a missed fraud versus a wrongly blocked customer, and on what an alert costs to review.
:::

> **Tip:** Checked against the official documentation on 2026-12-29: the Dive into Deep Learning probability chapter and the scikit-learn calibration page. The code was run on Python 3.12.13 with numpy 2.6.0. The record counts and the check rates are made-up teaching numbers.

::: check
?? A test has 99% sensitivity and 99% specificity, and the condition affects 0.1% of people. What is roughly P(condition | positive test)?
Count 100,000 people: 100 have it and 99 test positive; 99,900 do not and about 999 test positive. So about 99 of 1,098 positives are real, near 9%.

?? What does softmax do and what must the output sum to?
It turns any list of numbers into a list of positive numbers that add up to 1, so they can be read as probabilities. The sum is 1.

?? Why does the average of 100,000 die rolls sit closer to 3.5 than the average of 10 rolls?
The law of large numbers: the sample average converges to the expectation as the sample grows. The variation of the average shrinks with sample size.
:::

::: resources
- Book: [Dive into Deep Learning, Probability and Statistics](https://d2l.ai/chapter_preliminaries/probability.html) · random variables, expectation, variance, sampling, with code
- Book: [Deep Learning, Probability and Information Theory](https://www.deeplearningbook.org/contents/prob.html) · distributions, Bayes rule, cross-entropy
- Tool: [Seeing Theory](https://seeing-theory.brown.edu/) · a visual introduction to probability and statistics from Brown University
- Docs: [SciPy statistics tutorial](https://docs.scipy.org/doc/scipy/tutorial/stats.html) · the `scipy.stats` distributions
- Docs: [scikit-learn probability calibration](https://scikit-learn.org/stable/modules/calibration.html) · when a model's probability can be trusted as a probability
- Video: [MIT RES.6-012 Introduction to Probability, Spring 2018 (MIT OpenCourseWare)](https://www.youtube.com/playlist?list=PLUl4u3cNGP60hI9ATjSFgLZpbNJ7myAg6) · MIT RES.6-012 intro to probability
- Video: [Statistics Fundamentals (StatQuest with Josh Starmer)](https://www.youtube.com/playlist?list=PLblh5JKOoLUK0FLuzwntyYI10UQFUhsY9) · short statistics explainers from the StatQuest channel
:::

### Calculus and gradients

::: plain
A hiker in thick fog cannot see the valley but can feel which way the ground slopes under their boots. Stepping a little way downhill, again and again, reaches the bottom. The slope is the derivative, and walking downhill is gradient descent, the algorithm that trains almost every model in the course.
:::

[[fig:mlb_descent]]

**Derivatives.** The derivative of a function at a point is its slope there: how much the output changes for a very small change in the input. For `f(x) = x^2` the derivative is `2x`, so at `x = 3` the slope is 6. The code checks this without any rules: it moves `x` a tiny bit each way, `(f(3 + h) - f(3 - h)) / (2h)`, and prints 6.0. Machine learning libraries do the same job exactly with a method called automatic differentiation, covered in [Neural networks and deep learning](#deeplearning).

**Partial derivatives and the gradient.** A model has many adjustable numbers. A partial derivative is the slope with respect to one of them while holding the others still. The gradient is the vector of all the partial derivatives. It points in the direction that increases the loss fastest, so stepping against it decreases the loss fastest.

**The chain rule.** Many functions are nested: `y = (3x + 1)^2` means "multiply by 3 and add 1, then square". The chain rule says that the slope of a nested function is the product of the slopes of the pieces: write `u = 3x + 1`, then `dy/dx = (dy/du) * (du/dx) = 2u * 3`. At `x = 2`, `u = 7`, so the slope is `2 * 7 * 3 = 42`, and the numeric check in the code agrees. A neural network is a long chain of nested functions, so the chain rule, applied layer by layer from the output backwards, is exactly what backpropagation is. Nothing more is needed to understand its idea.

**Loss.** A loss function is a single number that says how wrong the model is on the data. For a straight-line model `y_hat = w * x + b`, where `w` and `b` are the two adjustable numbers (the slope and the intercept), a common choice is the mean squared error: `loss = mean((y_hat - y)^2)`, the average squared gap between prediction and truth.

**Gradient descent.** Start with any values of `w` and `b`. Compute the gradient of the loss with respect to each. Move each number a small step in the opposite direction: `w = w - learning_rate * dloss/dw`. Repeat. The learning rate is the step size, chosen by a person. The code does this for 50 noisy points around the line `y = 2x + 1`. The loss falls from 159.3 at step 0 to 0.7455 at step 10, and the estimate settles at `w = 2.0089`, `b = 0.8537` after 2,000 steps. The closed form, a direct formula for the best straight line found with `np.linalg.lstsq`, gives `w = 2.0089`, `b = 0.8538`. Both reach the same answer, which shows that gradient descent is a method of searching and not an approximation of something else. The values are near but not equal to 2 and 1 because the data has noise.

**Why `b` moves slowly.** In the output, `w` is almost right by step 10 while `b` is still creeping. The gradient for `b` is smaller than for `w`, because the inputs (0 to 10) are large and the input to `b` is the constant 1. Putting the inputs on similar scales, for example by subtracting the mean and dividing by the standard deviation, makes descent faster. This is the reason scaling features is standard practice.

**The learning rate.** Too small and the walk is slow. Too large and each step overshoots the bottom. The last lines of the output show three rates over 100 steps: 0.001 leaves a loss of 0.7455, 0.01 reaches 0.7135, and 0.05 diverges, reaching a loss of about 2.7e+83. Choosing and adjusting the learning rate is the main practical control in training. Training large models uses variants of this loop that compute the gradient on a small random batch of the data at each step, called stochastic or mini-batch gradient descent, and variants that adapt the step size, such as Adam.

```python
"""Derivatives, the chain rule, and gradient descent from scratch compared with the closed form."""
import numpy as np
rng = np.random.default_rng(1)

# A derivative is the slope. Check d/dx of f(x) = x^2 at x = 3 by a tiny step: it should be 2x = 6.
f = lambda x: x ** 2
h = 1e-6
print("numeric slope at 3:", round((f(3 + h) - f(3 - h)) / (2 * h), 4))

# Chain rule: y = (3x + 1)^2. Inner u = 3x + 1, outer u^2. dy/dx = 2u * 3.
x = 2.0; u = 3 * x + 1
print("chain rule:", 2 * u * 3, " numeric:", round(((3*(x+h)+1)**2 - (3*(x-h)+1)**2) / (2*h), 3))

# Data: y = 2x + 1 plus noise
X = rng.uniform(0, 10, 50); y = 2 * X + 1 + rng.normal(0, 1, 50)

# Gradient descent for loss = mean((w*X + b - y)^2)
w, b, lr = 0.0, 0.0, 0.01          # lr = learning rate, the step size
for step in range(2001):
    err = w * X + b - y
    dw = 2 * np.mean(err * X)      # partial derivative of the loss with respect to w
    db = 2 * np.mean(err)          # partial derivative with respect to b
    w -= lr * dw; b -= lr * db     # step downhill
    if step in (0, 10, 100, 2000):
        print(f"step {step:>4}: w={w:.4f} b={b:.4f} loss={np.mean(err**2):.4f}")

# Closed form (least squares) for comparison
A = np.c_[X, np.ones_like(X)]
w_cf, b_cf = np.linalg.lstsq(A, y, rcond=None)[0]
print(f"closed form: w={w_cf:.4f} b={b_cf:.4f}")

# The learning rate matters: same loop, three step sizes, 100 steps each
for lr in (0.001, 0.01, 0.05):
    w = b = 0.0
    for _ in range(100):
        err = w * X + b - y
        w -= lr * 2 * np.mean(err * X); b -= lr * 2 * np.mean(err)
    print(f"lr={lr}: loss after 100 steps = {np.mean((w * X + b - y) ** 2):.4g}")

# Output:
# numeric slope at 3: 6.0
# chain rule: 42.0  numeric: 42.0
# step    0: w=1.4828 b=0.2259 loss=159.2651
# step   10: w=2.0863 b=0.3402 loss=0.7455
# step  100: w=2.0613 b=0.5063 loss=0.7135
# step 2000: w=2.0089 b=0.8537 loss=0.6865
# closed form: w=2.0089 b=0.8538
# lr=0.001: loss after 100 steps = 0.7455
# lr=0.01: loss after 100 steps = 0.7135
# lr=0.05: loss after 100 steps = 2.742e+83
```

::: deeper
**Convex and non-convex losses.** The squared-error loss for a straight line is bowl-shaped, so descent reaches the one bottom, and the closed form exists. The loss of a deep network has many valleys and flat regions. Descent still works well in practice, but there is no guarantee of finding the single best answer, and the path depends on the starting values and the random seed.

**Skip for agent work:** integration, second derivatives, Hessians and the proofs of convergence. Differentiating by hand beyond the chain rule is also not needed, since libraries do it.

**Where it shows up in agents.** Fine-tuning a model is gradient descent on a loss over your own examples, with the learning rate as a main setting; [Fine-tuning, distillation and prompt optimisation for agents](#tuning) builds on this topic. Reinforcement learning, the training method behind modern reasoning models, uses the gradient of expected reward, covered in [Reinforcement learning basics](#rlbasics).

> **Interview:** "Explain gradient descent and what goes wrong with the learning rate." Compute the slope of the loss with respect to each parameter, step each parameter a small amount against its slope, and repeat. If the rate is too small, training is slow; if too large, the loss bounces around or blows up. A person picks the rate and can reduce it as training goes on.
:::

> **Tip:** Checked against the official documentation on 2026-12-29: the Dive into Deep Learning calculus chapter and its chapter on gradient descent in the optimisation part. The code was run on Python 3.12.13 with numpy 2.6.0 and a fixed seed. The data is generated in the code.

::: check
?? What is the derivative of `f(x) = x^2` at `x = 5`, and which way does gradient descent step there?
`2 * 5 = 10`. The slope is positive, so descent steps in the negative direction, toward smaller `x`.

?? Use the chain rule on `y = (2x + 5)^3`.
Let `u = 2x + 5`. Then `dy/dx = 3u^2 * 2 = 6 * (2x + 5)^2`.

?? Gradient descent on the line example ended at the same numbers as `lstsq`. Why use descent at all?
The closed form only exists for simple models like a straight line. Descent works for any model whose loss can be differentiated, including neural networks, where no formula exists.
:::

::: resources
- Book: [Dive into Deep Learning, Calculus](https://d2l.ai/chapter_preliminaries/calculus.html) · derivatives, partial derivatives, gradients and the chain rule with code
- Book: [Dive into Deep Learning, Landscapes and Gradient Descent](https://d2l.ai/chapter_optimization/gd.html) · learning rate, divergence, why descent works
- Book: [Deep Learning, Numerical Computation](https://www.deeplearningbook.org/contents/numerical.html) · gradient-based optimisation
- Book: [Mathematics for Machine Learning](https://mml-book.github.io/) · vector calculus and continuous optimisation chapters
- Docs: [scikit-learn linear models](https://scikit-learn.org/stable/modules/linear_model.html) · least squares and the other linear models
- Video: [Essence of calculus (3Blue1Brown)](https://www.youtube.com/playlist?list=PLZHQObOWTQDMsr9K-rj53DwVRMYO3t5Yr) · visual calculus series from the 3Blue1Brown channel
- Video: [Mathematics for Machine Learning - Multivariate Calculus (Digital Media - Imperial College London)](https://www.youtube.com/playlist?list=PLiiljHvN6z193BBzS0Ln8NnqQmzimTW23) · Imperial College London multivariate calculus playlist (Mathematics for Machine Learning)
:::

## Core machine learning

The first group gave the tools: vectors, probabilities and slopes. This group uses them. The first topic states the learning problem in one place, so the words used everywhere later (training, inference, parameter, hyperparameter, label) have fixed meanings. The second topic shows the supervised models that cover most tabular problems, trained for real on a built-in dataset. The third asks how to tell whether a model is any good. The fourth covers learning without labels, which leads straight to embeddings and vector search. The fifth puts the whole workflow in data engineering terms.

### What machine learning is: learning from data

::: plain
In ordinary programming a person writes the rules and the computer applies them to data. In machine learning a person supplies data and the right answers, and the computer finds the rules. The rules end up as a pile of numbers inside a model, and the model is then used on data it has never seen.
:::

[[fig:mlb_loop]]

**The learning problem.** Machine learning starts from examples. Each example has inputs, called features (the columns of a row), and often a label, the answer that goes with them. The aim is a function that maps inputs to labels. A function that only repeats the training answers is useless, because new inputs will differ. The goal is generalisation: good answers on data the model has not seen. The Dive into Deep Learning chapter on generalisation makes this concrete with two students. One memorises every past exam answer and does well only on those exact questions. The other learns the pattern and does well on new exams.

**The parts.** Four things define a learning problem. The data: a table of features and labels. The model: a function with adjustable numbers, such as `y_hat = w * x + b`. The loss: one number measuring how wrong the model is on the data, as in the calculus topic. The optimiser: the procedure that changes the numbers to lower the loss, most often gradient descent. Training is that loop.

**Parameters and hyperparameters.** The adjustable numbers that training finds are the parameters, also called weights. In the code below, a logistic regression on the iris dataset (150 flowers, 4 measurements each, 3 species) learns a (3, 4) matrix of coefficients and 3 intercepts, which is 15 numbers. Hyperparameters are settings that a person chooses before training and that training does not change, such as the learning rate, the number of trees or the maximum depth of a tree. The output shows a tree with `max_depth=1` that has only 3 nodes and scores 0.667 on the test set, and a tree with `max_depth=3` that has 9 nodes and scores 0.956. The depth is a hyperparameter, and the nodes it learns are parameters. Hyperparameters are chosen by testing on held-out data, which the evaluation topic covers.

**Training and inference.** Training is the slow phase: it fits the parameters to labelled data. Inference is the fast phase: the finished model with fixed parameters is applied to a new input and produces a prediction, as in `model.predict(new)`. No learning happens at inference. In data engineering terms, training is a batch job that produces an artifact (the parameters), and inference is that artifact applied row by row, like a user-defined function in a query or a call behind an API. A call to a hosted language model is inference only: the provider did the training.

**Regression and classification.** The label decides the task. If the label is a number (a price, a duration), the task is regression. If it is a category (spam or not, which species), it is classification. A classifier usually returns a probability per class, as the output shows: the new flower gets probability 0.976 for class 0 and 0.024 for class 1.

**Types of learning.** In supervised learning, every training example has a label, and the model learns to predict it. In unsupervised learning, there are no labels and the model looks for structure, such as groups or compressed representations, which is the fourth topic of this group. In self-supervised learning, the labels come from the data itself, for example hiding the next word of a sentence and asking the model to predict it. This is the idea behind the pretraining of language models, which [Transformers and language models](#transformers) explains. In reinforcement learning, there are no answers, only a reward signal after a sequence of choices, covered in [Reinforcement learning basics](#rlbasics).

**Data split.** To measure generalisation honestly, part of the data is held back and never used for training. The code holds back 30% with `train_test_split`. The argument `stratify=y` keeps the class proportions the same in both parts, and `random_state=0` fixes the shuffle so the run can be repeated.

```python
"""Training versus inference, parameters versus hyperparameters, on the iris dataset."""
from sklearn.datasets import load_iris
from sklearn.model_selection import train_test_split
from sklearn.linear_model import LogisticRegression
from sklearn.tree import DecisionTreeClassifier

X, y = load_iris(return_X_y=True)                       # 150 flowers, 4 measurements each, 3 species
X_tr, X_te, y_tr, y_te = train_test_split(X, y, test_size=0.3, random_state=0, stratify=y)

model = LogisticRegression(max_iter=1000)
model.fit(X_tr, y_tr)                                   # TRAINING: learn the parameters from labelled data
print("parameters learned:", model.coef_.size + model.intercept_.size, "numbers",
      "(coef_", model.coef_.shape, "+ intercept_", model.intercept_.shape, ")")
print("test accuracy:", round(model.score(X_te, y_te), 3))

# INFERENCE: one new flower goes in, class probabilities come out. No learning happens here.
new = [[5.1, 3.5, 1.4, 0.2]]
print("predicted class:", model.predict(new), "probabilities:", model.predict_proba(new).round(3))

# max_depth is a HYPERPARAMETER: we choose it before training; it is not learned from the data.
for depth in (1, 3):
    tree = DecisionTreeClassifier(max_depth=depth, random_state=0).fit(X_tr, y_tr)
    print(f"tree max_depth={depth}: {tree.tree_.node_count} nodes learned, test accuracy {tree.score(X_te, y_te):.3f}")

# Output:
# parameters learned: 15 numbers (coef_ (3, 4) + intercept_ (3,) )
# test accuracy: 1.0
# predicted class: [0] probabilities: [[0.976 0.024 0.   ]]
# tree max_depth=1: 3 nodes learned, test accuracy 0.667
# tree max_depth=3: 9 nodes learned, test accuracy 0.956
```

::: deeper
**Models are compression of data.** A trained model keeps what generalises and discards the rest. A tree with 9 nodes cannot store 105 training rows, so it has to learn a rule. A very large model can store a lot of its training data, and the next topic on overfitting is about what happens when it stores too much.

**Skip for agent work:** formal learning theory (VC dimension, PAC bounds) and the long list of classical algorithms. The ideas of features, labels, loss, parameters, hyperparameters, train versus inference and generalisation are the whole needed vocabulary.

**Where it shows up in agents.** An agent is mostly inference: the model's parameters were fixed long before. Tuning an agent usually means changing the prompt, the tools or the retrieval, not the parameters, and [Fine-tuning, distillation and prompt optimisation for agents](#tuning) says when changing parameters is worth it. The next sections show how a deep network and then a transformer are models in exactly this sense.

> **Interview:** "What is the difference between a parameter and a hyperparameter?" A parameter is learned from data during training, such as the weights of a model. A hyperparameter is set by a person before training, such as the learning rate or maximum tree depth, and is chosen by comparing performance on held-out data.
:::

> **Tip:** Checked against the official documentation on 2026-12-29: the Dive into Deep Learning generalisation chapter, the Google Machine Learning Crash Course landing page, and the scikit-learn decision tree page. The code was run on Python 3.12.13 with numpy 2.6.0 and scikit-learn 1.10.0. In this version the `C` argument of `LogisticRegression` prints a deprecation warning that points to `alpha`, so the code leaves the default regularisation unchanged.

::: check
?? A model has 15 learned numbers and a learning rate of 0.01. Which is the parameter count and which is a hyperparameter?
The 15 learned numbers are the parameters. The learning rate of 0.01 is a hyperparameter.

?? Is a call to a hosted language model training or inference?
Inference. The provider trained the model; the call applies the fixed parameters to your input.

?? Why is `stratify=y` used when splitting?
It keeps the proportion of each class the same in the training and test parts, so a rare class does not end up missing from one of them.
:::

::: resources
- Book: [Dive into Deep Learning, Generalization](https://d2l.ai/chapter_linear-regression/generalization.html) · training error versus generalisation error, with the exam analogy and code
- Course: [Google Machine Learning Crash Course](https://developers.google.com/machine-learning/crash-course) · free, with exercises
- Book: [An Introduction to Statistical Learning](https://www.statlearning.com/) · free PDFs for the R and the Python editions
- Book: [Deep Learning, Machine Learning Basics](https://www.deeplearningbook.org/contents/ml.html) · the formal definition of a learning algorithm
- Docs: [scikit-learn decision trees](https://scikit-learn.org/stable/modules/tree.html) · a model whose learned structure you can read
- Video: [Machine Learning Specialization by Andrew Ng (DeepLearningAI)](https://www.youtube.com/playlist?list=PLkDaE6sCZn6FNC6YRfRQc_FbeQrF8BwGI) · DeepLearning.AI official channel playlist titled Machine Learning Specialization by Andrew Ng
- Video: [Stanford CS229 Machine Learning | Spring 2026 (Stanford Online)](https://www.youtube.com/playlist?list=PLaqpC4kq8Gpw) · Stanford CS229 playlist on Stanford Online
:::

### Supervised learning: regression, classification, trees and ensembles

::: plain
Supervised learning is learning from solved examples. Show the model thousands of rows with the answer attached, and it finds the pattern that links the columns to the answer. For tables of ordinary columns (amounts, counts, categories) a handful of model families do most of the work.
:::

[[fig:mlb_models]]

**Linear regression.** Predict a number as a weighted sum of the features: `y_hat = w1*x1 + w2*x2 + ... + b`. Training chooses the weights that minimise the squared error. The scikit-learn user guide states it as minimising the residual sum of squares between observed and predicted targets. This is the model from the calculus topic, with more columns.

**Logistic regression.** Despite the name it is a classifier. It computes the same weighted sum, called the score, and then converts it to a probability: for two classes with `sigmoid(z) = 1 / (1 + exp(-z))`, for several classes with softmax. Training minimises the log loss from the probability topic. A positive weight means the feature pushes toward the class. It works best when the features are on similar scales, so the code puts a `StandardScaler` in front of it, inside a pipeline.

**Decision trees.** A tree asks a chain of yes/no questions about single features, such as `radius < 15?`, and ends at a leaf with a prediction. To choose each question, the algorithm tries splits and keeps the one that makes the groups most pure. The scikit-learn guide gives Gini impurity as one measure: `H = sum over classes of p * (1 - p)`, where `p` is the share of each class in the group. It is 0 when all rows in a group have one class. Trees need no scaling, handle mixed columns and can be read. The guide lists their weakness too: unconstrained trees grow over-complex and overfit, and small changes in the data can give a very different tree. Setting `max_depth` limits this.

**Random forests.** One tree is unstable, but many different trees, averaged, are steady. A random forest trains many trees. Each tree sees a bootstrap sample (rows drawn at random with replacement), which scikit-learn uses by default, and each split considers only a random subset of the columns. The trees are different from one another, and averaging their votes cancels much of their individual noise. The trees are independent, so they can be trained in parallel.

**Gradient boosting.** Boosting builds trees one after another. Each new small tree is fitted to the errors that the trees so far still make, and its prediction is added in small steps scaled by a learning rate. The user guide calls gradient boosting a generalisation of boosting to any differentiable loss, credits Friedman (2001) and describes it as excellent for tabular data, in classification and regression. It names two implementations in scikit-learn, `GradientBoostingClassifier` and the faster histogram-based `HistGradientBoostingClassifier`. The same gradient idea from the calculus topic is at work, but the gradient is followed in the space of predictions by adding a tree, not by changing weights.

**The experiment.** The code loads the breast cancer dataset: 569 tumours with 30 measurements each, labelled malignant (0) or benign (1). It holds back 25% (143 rows) and trains the four models. All four score between 0.916 and 0.958 accuracy. Logistic regression and gradient boosting both got 137 of the 143 right. The random forest got 135 and the tree of depth 3 got 131. Those gaps are two to six rows. On a test set this size they are within what a different random split could change, so the output does not show that one family is better. Judging fairly needs cross-validation, which is the next topic. The confusion matrix in the output is explained there.

**Choosing a model.** For tabular data, start with logistic regression as a baseline and a tree ensemble as the strong default. Use the simplest model that meets the need. Neural networks are the tool for images, audio and text, because there the features are not columns.

```python
"""Four supervised models on the breast cancer dataset, with metrics and a confusion matrix."""
from sklearn.datasets import load_breast_cancer
from sklearn.model_selection import train_test_split
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.linear_model import LogisticRegression
from sklearn.tree import DecisionTreeClassifier
from sklearn.ensemble import RandomForestClassifier, GradientBoostingClassifier
from sklearn.metrics import accuracy_score, precision_score, recall_score, confusion_matrix

X, y = load_breast_cancer(return_X_y=True)              # 569 tumours, 30 measurements; 1 = benign, 0 = malignant
X_tr, X_te, y_tr, y_te = train_test_split(X, y, test_size=0.25, random_state=0, stratify=y)
print("rows:", X.shape, " test rows:", len(y_te))

models = {
    "logistic regression": make_pipeline(StandardScaler(), LogisticRegression(max_iter=1000)),
    "decision tree (depth 3)": DecisionTreeClassifier(max_depth=3, random_state=0),
    "random forest": RandomForestClassifier(n_estimators=200, random_state=0),
    "gradient boosting": GradientBoostingClassifier(random_state=0),
}
for name, m in models.items():
    pred = m.fit(X_tr, y_tr).predict(X_te)
    print(f"{name:<24} acc {accuracy_score(y_te, pred):.3f}  precision {precision_score(y_te, pred):.3f}  recall {recall_score(y_te, pred):.3f}")

pred = models["random forest"].predict(X_te)
print("confusion matrix (rows = true 0,1; columns = predicted 0,1):")
print(confusion_matrix(y_te, pred))

# Output:
# rows: (569, 30)  test rows: 143
# logistic regression      acc 0.958  precision 0.967  recall 0.967
# decision tree (depth 3)  acc 0.916  precision 0.943  recall 0.922
# random forest            acc 0.944  precision 0.956  recall 0.956
# gradient boosting        acc 0.958  precision 0.977  recall 0.956
# confusion matrix (rows = true 0,1; columns = predicted 0,1):
# [[49  4]
#  [ 4 86]]
```

::: deeper
**Out-of-bag estimate.** The user guide notes that a random forest can estimate its own generalisation error from the rows left out of each bootstrap sample (out-of-bag samples) with `oob_score=True`, which gives a check without a separate split.

**Skip for agent work:** support vector machines, kernel tricks, naive Bayes derivations and the details of any one boosting library. A reader who can train a baseline, a forest and a boosted model, and who knows why the forest averages and the booster corrects, has the needed ground.

**Where it shows up in agents.** Small classifiers are common inside agent systems: a router that decides which tool or model to use, a guardrail that scores an input, a ranker that reorders retrieved chunks. When an agent in [Agents for data engineering](#dataagents) must predict a number from many rows of structured data, the right move is often to call a tabular model as a tool and not to ask a language model to guess. Judging any of these needs the measures in the next topic and the habits in [Evaluation and observability](#eval).

> **Interview:** "Random forest versus gradient boosting?" A forest averages many deep, independent trees trained on resampled data, which reduces variance and is hard to overfit badly. Boosting builds shallow trees in sequence, each correcting the previous errors, which usually gives higher accuracy on tabular data but is more sensitive to settings like learning rate and number of trees and can overfit if run too long.
:::

> **Tip:** Checked against the official documentation on 2026-12-29: the scikit-learn user guide pages on linear models, decision trees and ensembles. The code was run on Python 3.12.13 with numpy 2.6.0 and scikit-learn 1.10.0 on the built-in breast cancer dataset. The scores come from a single 75/25 split, so small differences between models are not conclusive.

::: check
?? Why does the code put `StandardScaler` before logistic regression but not before the tree?
Logistic regression combines features in a weighted sum, so features on very different scales distort training. A tree splits on one feature at a time, so scale does not matter.

?? What is the difference in how a forest and a boosted model build their trees?
A forest trains many independent trees on resampled data and averages them. Boosting trains trees in sequence, each fitted to the errors of the trees before it.

?? Gradient boosting scored 0.958 and the random forest 0.944 on one split. Can you conclude boosting is better?
No. The gap is two rows of 143, which a different split could reverse. Use cross-validation on several splits.
:::

::: resources
- Docs: [scikit-learn ensembles: gradient boosting, random forests, bagging](https://scikit-learn.org/stable/modules/ensemble.html) · what each does and its settings
- Docs: [scikit-learn decision trees](https://scikit-learn.org/stable/modules/tree.html) · impurity measures, strengths and weaknesses
- Docs: [scikit-learn linear models](https://scikit-learn.org/stable/modules/linear_model.html) · least squares and logistic regression
- Book: [An Introduction to Statistical Learning](https://www.statlearning.com/) · regression, classification, trees and boosting, free
- Docs: [scikit-learn model evaluation](https://scikit-learn.org/stable/modules/model_evaluation.html) · the metrics used to compare models fairly
- Video: [CORNELL CS4780 "Machine Learning for Intelligent Systems" (Kilian Weinberger)](https://www.youtube.com/playlist?list=PLl8OlHZGYOQ7bkVbuRthEsaLr7bONzbXS) · Cornell CS4780 playlist, linked from the course page
- Video: [Machine Learning (StatQuest with Josh Starmer)](https://www.youtube.com/playlist?list=PLblh5JKOoLUICTaGLRoHQDuF_7q2GfuJF) · StatQuest machine learning playlist
:::

### Evaluating models: overfitting, metrics and validation

::: plain
A student who memorises last year's exam scores full marks on last year's exam and fails this year's. A model is the same. Its score on the data it trained on says almost nothing. Only a score on data it never saw says how it will behave on the next batch.
:::

[[fig:mlb_overfit]]

**Train, validation and test sets.** The scikit-learn guide puts it plainly: a model that only repeats the labels of the samples it has just seen would score perfectly and still fail on new data, which is overfitting. So part of the data is held out. The training set fits the parameters. A validation set is used to compare models and choose hyperparameters. The test set is touched once, at the end, to report the final number. If the test set is used to make choices, it stops being a fair test.

**Cross-validation.** A single split can be lucky or unlucky, and holding out data wastes it. In k-fold cross-validation the rows are divided into `k` groups, called folds. The model is trained on `k - 1` folds and scored on the fold left out, and this is repeated `k` times so that every fold is the test fold once. The average of the `k` scores is the estimate, and their spread shows how stable it is. For classifiers, scikit-learn's `cross_val_score` uses stratified folds by default, which keep class proportions equal in every fold.

**Underfitting and overfitting.** The code builds noisy data where 10% of the labels are flipped on purpose, then trains decision trees of increasing `max_depth`. Training accuracy climbs from 0.802 at depth 1 to 1.0 at depth 20, because a deep tree memorises every row, noise included. Cross-validated accuracy stays between 0.762 and 0.785 across all depths, and is lower at depth 20 (0.773) than at depth 8 (0.785). The gap between training and validation scores, 0.23 at depth 20, is the signature of overfitting. A model that scores poorly on both is underfitting: it is too simple to capture the pattern. In the noisy-label setting, the cross-validated curve is also flat, which tells the practitioner that more model complexity will not help and the remaining error is mostly noise.

**Bias and variance.** Two sources of error explain this. Bias is error from a model that is too simple to represent the pattern: a straight line through a curve. Variance is error from a model that is too sensitive to the particular training sample: a deep tree that changes a lot when a few rows change. Making a model more complex lowers bias and raises variance. The goal is the depth, the number of trees or the amount of regularisation where validation error is lowest. More data lowers variance without raising bias, which is why collecting data often beats tuning a model.

[[fig:mlb_confusion]]

**The confusion matrix.** For a yes/no problem the model's answers fall into four groups. True positives (TP) and true negatives (TN) are right answers. False positives (FP) are alarms for something that was not there, and false negatives (FN) are misses. The random forest from the previous topic produced, on 143 tumours, 49 TN, 4 FP, 4 FN and 86 TP. Accuracy is `(TP + TN) / total = 135 / 143 = 0.944`.

**Precision, recall and F1.** Precision is `TP / (TP + FP)`: of the cases called positive, the share that was right. Recall is `TP / (TP + FN)`: of the real positives, the share found. Here both are 86/90 = 0.956. F1 is their harmonic mean, a single number that is low if either is low. Accuracy is misleading when classes are unbalanced. In the second experiment only 10.6% of rows are positive, so a model that always answers "negative" would score about 89% accuracy and find nothing.

**Thresholds and the trade-off.** A classifier produces a probability, and a threshold turns it into a yes or no. Lowering the threshold finds more positives and raises false alarms. The output shows it: at a threshold of 0.5 precision is 0.632 and recall is only 0.283; at 0.3 they are 0.520 and 0.561; at 0.1 precision falls to 0.293 while recall rises to 0.769. Which point is right depends on the cost of each mistake, and it is a business decision, not a model property.

**ROC and AUC.** The ROC curve plots the true positive rate (recall) against the false positive rate as the threshold moves from high to low. The area under it, AUC, summarises ranking quality without choosing a threshold: it is the probability that a randomly chosen positive gets a higher score than a randomly chosen negative. 0.5 is chance and 1.0 is perfect. Here it is 0.842. When positives are rare, the precision-recall curve, which scikit-learn also provides, is usually more informative, because AUC can look good while precision is poor.

**Calibration.** A calibrated model's probabilities match reality: among cases given 0.8, about 80% should be positive, as the scikit-learn calibration page defines it. The code compares the average predicted probability with the actual positive rate in five groups of rows. The pairs run from 0.004 predicted against 0.020 actual up to 0.381 against 0.368, so this model is reasonably calibrated, and its Brier score (the mean squared gap between probability and outcome, lower is better) is 0.0706. The calibration page warns that the Brier score mixes calibration with discriminating power, so it is of limited use for judging calibration alone.

```python
"""Overfitting with cross-validation curves, plus precision, recall, ROC AUC and calibration."""
import numpy as np
from sklearn.datasets import make_classification
from sklearn.model_selection import train_test_split, validation_curve
from sklearn.tree import DecisionTreeClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import precision_score, recall_score, roc_auc_score, brier_score_loss
from sklearn.calibration import calibration_curve

# Noisy data: 10% of the labels are flipped on purpose (flip_y), so a perfect fit means memorised noise.
X, y = make_classification(n_samples=600, n_features=20, n_informative=5, flip_y=0.1, random_state=0)
depths = [1, 2, 3, 5, 8, 12, 20]
tr, va = validation_curve(DecisionTreeClassifier(random_state=0), X, y, param_name="max_depth",
                          param_range=depths, cv=5, scoring="accuracy")
print("max_depth  train acc  cross-val acc")
for d, a, b in zip(depths, tr.mean(1), va.mean(1)):
    print(f"{d:>9}  {a:>9.3f}  {b:>13.3f}")

# Threshold metrics on an imbalanced problem (about 10% positives)
X, y = make_classification(n_samples=4000, n_features=10, n_informative=4, weights=[0.9], random_state=1)
X_tr, X_te, y_tr, y_te = train_test_split(X, y, test_size=0.5, random_state=0, stratify=y)
clf = LogisticRegression(max_iter=1000).fit(X_tr, y_tr)
p = clf.predict_proba(X_te)[:, 1]
print("positives in test:", round(y_te.mean(), 3), " ROC AUC:", round(roc_auc_score(y_te, p), 3))
for t in (0.5, 0.3, 0.1):
    pred = (p >= t).astype(int)
    print(f"threshold {t}: precision {precision_score(y_te, pred):.3f}  recall {recall_score(y_te, pred):.3f}")

# Calibration: when the model says 0.7, is it right about 70% of the time?
frac, mean_p = calibration_curve(y_te, p, n_bins=5, strategy="quantile")
print("predicted vs actual rate per bin:", np.round(mean_p, 3), np.round(frac, 3), " Brier:", round(brier_score_loss(y_te, p), 4))

# Output:
# max_depth  train acc  cross-val acc
#         1      0.802          0.772
#         2      0.812          0.762
#         3      0.860          0.777
#         5      0.930          0.783
#         8      0.983          0.785
#        12      0.998          0.768
#        20      1.000          0.773
# positives in test: 0.106  ROC AUC: 0.842
# threshold 0.5: precision 0.632  recall 0.283
# threshold 0.3: precision 0.520  recall 0.561
# threshold 0.1: precision 0.293  recall 0.769
# predicted vs actual rate per bin: [0.004 0.014 0.036 0.095 0.381] [0.02  0.028 0.035 0.08  0.368]  Brier: 0.0706
```

::: deeper
**Do not tune on the test set.** Each time a test score is looked at and a change is made because of it, some of the test set leaks into the model. Search over many settings with cross-validation on the training data, and score the test set once. The next topic shows leakage in its sneakier forms.

**Skip for agent work:** the full list of regression metrics, statistical tests between models and learning-curve theory. Precision, recall, thresholds, the gap between training and validation and sample size are what matter.

**Where it shows up in agents.** Everything in [Evaluation and observability](#eval) is this topic applied to agents: a test set of tasks held apart from the ones used to write prompts, precision and recall for a judge or a guardrail, confidence from sample size, and the warning that a score used to make choices stops being a fair test. The glossary term "overfitting the metric" names the same failure.

> **Interview:** "Your classifier has 95% accuracy. Is it good?" Not enough information. Ask the class balance: if 95% of rows are negative, always saying no gives that. Ask for precision and recall at the working threshold, the cost of each kind of mistake, how the score was measured (held-out data, cross-validation), and whether the probabilities are calibrated if they are shown to users.
:::

> **Tip:** Checked against the official documentation on 2026-12-29: the scikit-learn pages on cross-validation, model evaluation and probability calibration, and the Dive into Deep Learning generalisation chapter. The code was run on Python 3.12.13 with numpy 2.6.0 and scikit-learn 1.10.0 on data generated in the code with fixed seeds. The curve is from one noisy dataset, so the exact numbers would change with another seed.

::: check
?? Training accuracy is 0.999 and cross-validated accuracy is 0.77. What is happening, and what could help?
Overfitting: the model memorised the training data. Use a simpler model (limit depth), add regularisation, get more data or remove noisy features.

?? Why can 99% accuracy be a bad result?
If 99% of the rows are one class, always predicting that class scores 99% and finds nothing of the rare class. Check precision and recall.

?? You lower a classifier's threshold from 0.5 to 0.1. What happens to recall and precision, usually?
Recall rises because more cases are called positive, and precision usually falls because more of those calls are wrong.
:::

::: resources
- Docs: [scikit-learn cross-validation](https://scikit-learn.org/stable/modules/cross_validation.html) · k-fold, stratified folds, validation curves
- Docs: [scikit-learn model evaluation](https://scikit-learn.org/stable/modules/model_evaluation.html) · every metric above, with the code to compute it
- Docs: [scikit-learn probability calibration](https://scikit-learn.org/stable/modules/calibration.html) · calibration curves and the Brier score
- Repo: [Underfitting vs overfitting in scikit-learn](https://scikit-learn.org/stable/auto_examples/model_selection/plot_underfitting_overfitting.html) · polynomial degrees on a curve
- Book: [Dive into Deep Learning, Generalization](https://d2l.ai/chapter_linear-regression/generalization.html) · bias, variance, model complexity, validation sets
- Video: [CORNELL CS4780 "Machine Learning for Intelligent Systems" (Kilian Weinberger)](https://www.youtube.com/playlist?list=PLl8OlHZGYOQ7bkVbuRthEsaLr7bONzbXS) · Cornell CS4780 playlist, linked from the course page
- Video: [Machine Learning (StatQuest with Josh Starmer)](https://www.youtube.com/playlist?list=PLblh5JKOoLUICTaGLRoHQDuF_7q2GfuJF) · StatQuest machine learning playlist
:::

### Unsupervised learning: clustering and dimensionality reduction

::: plain
Give someone a box of unlabelled photographs and ask them to sort it. With no instructions they will make piles of things that look alike. Unsupervised learning does that with numbers: it finds groups and shortcuts in data that has no labels, and the shortcuts are the seed of the embeddings used in every retrieval system.
:::

[[fig:mlb_embedpath]]

**What there is to learn without labels.** With no right answers, a model can still find structure: which rows are alike (clustering), which few directions carry most of the variation (dimensionality reduction), and which rows are closest to a given row (neighbour search). Because there is no label, "good" is harder to define. The usual check is usefulness downstream or, when labels do exist for checking only, agreement with them.

**k-means clustering.** You choose `k`, the number of groups. The algorithm starts with `k` centres, assigns every row to the nearest centre, moves each centre to the mean of its rows, and repeats until nothing changes. The scikit-learn guide describes the goal as minimising the inertia, the sum of squared distances from each row to its centre, and notes that it requires the number of clusters to be given and works best for clusters of similar size and round shape. In the code, 1,797 images of handwritten digits, each 8 by 8 pixels (64 numbers), are grouped into 10 clusters without using the digit labels. The cluster sizes run from 87 to 247. To check, the adjusted Rand index compares the clusters with the true digits: 1 is perfect agreement and about 0 is chance. The result is 0.666, so the clusters follow the digits in part but not fully, which is expected from a method that only sees pixels.

**Hierarchical clustering.** This builds nested clusters by merging the closest groups step by step, giving a tree called a dendrogram. It needs no `k` up front, because the tree can be cut at any height. The cost is that it does not scale well to millions of rows.

**PCA.** Principal component analysis finds new axes, called components, that are at right angles to each other and ordered by how much of the variation in the data they capture. The scikit-learn guide describes it as decomposing a dataset into successive orthogonal components that explain a maximum amount of variance. It centres the data but does not scale it, so features on different scales need scaling first. Keeping only the first few components compresses each row. In the output, 10 components keep 0.738 of the variance of the 64 pixels, and every image shrinks from 64 numbers to 10, with shape (1797, 10). Compression has uses beyond storage: it removes noise and makes later steps faster.

**Nearest neighbours.** Once rows are vectors, the closest rows to a given row are found by distance. The code builds a nearest-neighbour index on the 10-number vectors with the cosine metric from the linear algebra topic. Image 0 is a zero, and its five nearest neighbours are all zeros. No labels were used, yet closeness in the compressed space found the same kind of image. The same neighbour search also powers a supervised method, k-nearest neighbours, which predicts a row's label from the labels of its closest rows.

**Why this leads to embeddings and vector search.** PCA computes a 10-number vector for each image with a fixed formula. An embedding model does the same job with a learned neural network: it turns a sentence, a picture or a row into a vector, so that things with similar meaning end up close. Nearest-neighbour search over those vectors is what a vector database does. The exact method compares the query with every stored vector, which is slow at millions of vectors, so production systems use approximate neighbour search. This is the whole mechanism of retrieval-augmented generation, covered in [Context engineering, memory and RAG](#memory).

```python
"""k-means, PCA and nearest neighbours on the digits dataset."""
import numpy as np
from sklearn.datasets import load_digits
from sklearn.cluster import KMeans
from sklearn.decomposition import PCA
from sklearn.metrics import adjusted_rand_score
from sklearn.neighbors import NearestNeighbors

X, y = load_digits(return_X_y=True)                     # 1,797 images of digits, 8x8 pixels = 64 numbers each
print("shape:", X.shape)

km = KMeans(n_clusters=10, n_init=10, random_state=0).fit(X)   # labels y are NOT used for fitting
print("cluster sizes:", np.bincount(km.labels_))
print("agreement with the true digits (adjusted Rand, 1 = perfect):", round(adjusted_rand_score(y, km.labels_), 3))

pca = PCA(n_components=10, random_state=0).fit(X)
print("variance explained by 10 components:", pca.explained_variance_ratio_.sum().round(3))
Z = pca.transform(X)                                     # 64 numbers -> 10 numbers per image
print("compressed shape:", Z.shape)

# Nearest neighbours in the compressed space: the closest images to image 0
nn = NearestNeighbors(n_neighbors=6, metric="cosine").fit(Z)
_, idx = nn.kneighbors(Z[:1])
print("image 0 is a", y[0], "; its 5 nearest neighbours are digits", y[idx[0][1:]])

# Output:
# shape: (1797, 64)
# cluster sizes: [178 223 208  87 178 182 169 150 247 175]
# agreement with the true digits (adjusted Rand, 1 = perfect): 0.666
# variance explained by 10 components: 0.738
# compressed shape: (1797, 10)
# image 0 is a 0 ; its 5 nearest neighbours are digits [0 0 0 0 0]
```

::: deeper
**Pick `k` by evidence, not by wish.** The number of clusters is a choice. Plot inertia against `k`, or compute a clustering score for several values, and prefer the value after which more clusters add little. Cluster labels are arbitrary: cluster 3 in one run is not cluster 3 in another, so do not store them as stable identifiers.

**Skip for agent work:** Gaussian mixture models, t-SNE and UMAP details, and the proofs behind PCA. A reader who can explain that PCA compresses rows to fewer numbers, that k-means groups rows by distance and that neighbour search finds close rows has the picture the next sections extend.

**Where it shows up in agents.** Clustering helps with agent logs and support tickets: group thousands of failed conversations into a few themes, then read one per group. [Evaluation and observability](#eval) uses this to find failure modes. Compression and neighbour search are the core of agent memory in [Context engineering, memory and RAG](#memory).

> **Interview:** "How does a vector database find similar documents?" Each document is turned into an embedding vector by a model. The query is embedded the same way. The database returns the stored vectors closest to the query by a metric such as cosine similarity, using an approximate index so it does not compare against every vector. The quality depends mostly on the embedding model and the chunking, not on the index.
:::

> **Tip:** Checked against the official documentation on 2026-12-29: the scikit-learn pages on clustering, decomposition and nearest neighbours. The code was run on Python 3.12.13 with numpy 2.6.0 and scikit-learn 1.10.0 on the built-in digits dataset with fixed seeds. The cluster sizes can differ on another platform or version.

::: check
?? What does PCA keep when it reduces 64 numbers to 10?
The 10 directions along which the data varies most, so the compressed rows preserve as much of the variation as 10 numbers can (0.738 of it in this run).

?? k-means found clusters without labels. How can you tell whether they are any good?
Compare them with held-back labels if some exist (for example with the adjusted Rand index), or judge them by how useful they are for the next step. Inspecting a few rows from each cluster also helps.

?? What is the link between nearest neighbours in the code and a vector database?
Both return the stored vectors closest to a query vector under a metric such as cosine. A vector database adds an approximate index so that it scales, and uses learned embeddings as the vectors.
:::

::: resources
- Docs: [scikit-learn clustering](https://scikit-learn.org/stable/modules/clustering.html) · k-means, hierarchical clustering and how to compare methods
- Docs: [scikit-learn decomposition](https://scikit-learn.org/stable/modules/decomposition.html) · PCA and its relatives
- Docs: [scikit-learn nearest neighbours](https://scikit-learn.org/stable/modules/neighbors.html) · neighbour search, metrics and indexes
- Book: [An Introduction to Statistical Learning](https://www.statlearning.com/) · the unsupervised learning chapter, free
- Book: [Mathematics for Machine Learning](https://mml-book.github.io/) · PCA derived from first principles
- Video: [Stanford CS229 Machine Learning | Spring 2026 (Stanford Online)](https://www.youtube.com/playlist?list=PLaqpC4kq8Gpw) · Stanford CS229 playlist on Stanford Online
- Video: [Machine Learning (StatQuest with Josh Starmer)](https://www.youtube.com/playlist?list=PLblh5JKOoLUICTaGLRoHQDuF_7q2GfuJF) · StatQuest machine learning playlist
:::

### The machine learning workflow for data engineers

::: plain
A model is a new kind of table transformation, and the work around it will feel familiar: clean the sources, build a feature table, split by time, run a job, ship the result, watch it in production. The new risks are quiet ones. A model can be wrong without any job failing, because the data it saw in training differs from the data it sees in use.
:::

[[fig:mlb_workflow]]

**Features are columns.** A feature is an input column derived from raw data. Feature engineering is what a data engineer already does: aggregates (orders in the last 30 days), window functions, joins, bucketing, parsing. Categories become numbers by one-hot encoding (one 0/1 column per category). Numeric columns are often scaled, and missing values are filled in (imputed). Each of these steps has parameters learned from data, such as the median or the mean, so each is part of the model and not just a transformation.

**Point-in-time correctness.** A feature for a row must use only information available when that row's prediction would have been made. Joining "customer lifetime spend" computed today onto last year's rows tells the model about the future. This is the same bug as a slowly changing dimension joined without validity dates.

**Pipelines are DAGs.** A scikit-learn `Pipeline` chains steps: transformers first, a model last. Calling `fit` once fits every step in order on the training data. Calling `predict` applies the fitted steps in the same order. The user guide lists three reasons: convenience, joint parameter search across all steps, and safety, because pipelines help avoid leaking statistics from the test data into the trained model during cross-validation. A `ColumnTransformer` applies different steps to different columns, as in the code, where `age` is imputed with its median and scaled, and `plan` is one-hot encoded. At larger scale the same graph runs in an orchestrator as a DAG of tasks.

[[fig:mlb_leak]]

**Leakage.** The scikit-learn guide defines data leakage as using information in building the model that would not be available at prediction time, which gives overly optimistic estimates. The demonstration makes it vivid. The labels are random noise, so no model can beat 0.5. With 2,000 random features and 100 rows, choosing the 20 features most related to the labels on all rows, then cross-validating, scores 0.78. The score is high because the selection step saw the labels of the rows that were later used for testing. Putting the same selection inside a pipeline, so it is refitted on each training fold only, gives 0.59 in this run, close to chance, as it should. The rule is that any step that learns from data (scaling, imputing, feature selection, encoding) must be fitted on training rows only.

**Other leaks to look for.** A column that records the outcome or is created after it (a "refund_issued" flag when predicting churn). Duplicate rows or the same customer in both train and test. Random splits of time-ordered data, where the model trains on the future. Prefer a split by time or by customer.

**Data quality.** Models fail quietly on bad inputs. Check schema and types, missing-value rates, ranges, and category values before training and again at serving. The small pipeline shows the defensive side: a new row with a missing `age` and a never-seen `plan` of `enterprise` still gets a prediction (probabilities 0.65 and 0.35), because the imputer fills the gap and the encoder was set to ignore unknown categories. Whether that is the right behaviour is a design decision, and silent handling should be logged. The held-out accuracy of 1.0 on 4 rows in the output means nothing: the dataset has 12 rows and exists only to show the mechanics.

**Training versus serving skew.** Skew means the features at serving time differ from those used in training: different code in a batch job and in an API, a column computed from different tables, a stale lookup. Google's "Rules of Machine Learning" lists it as a main pitfall and its Rule 29 recommends saving the set of features used at serving time and logging them, so that they can be used for training and checked against it. The practical defences are to ship one fitted pipeline object that holds both the feature steps and the model, to share feature code between both paths, and to log serving features.

**MLOps basics.** The lifecycle is: version the data and code, run training as a repeatable job, record the metrics, store the model with its pipeline in a registry, deploy it for batch scoring (a scheduled job writing a table) or online serving (an API), monitor, and retrain. Monitoring watches the inputs (drift in distributions, missing values), the outputs (the distribution of predictions) and accuracy when true labels arrive, which can be days or months later. A drop in a job's success rate shows up in a dashboard at once. A drop in model quality shows up only if monitoring is set up for it.

```python
"""A leakage demonstration and a small scikit-learn Pipeline."""
import numpy as np, pandas as pd
from sklearn.datasets import make_classification
from sklearn.model_selection import train_test_split, cross_val_score
from sklearn.feature_selection import SelectKBest, f_classif
from sklearn.pipeline import Pipeline
from sklearn.compose import ColumnTransformer
from sklearn.preprocessing import StandardScaler, OneHotEncoder
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression

# Leakage demo: labels are pure noise (no real signal), 2,000 random features, 100 rows.
rng = np.random.default_rng(0)
X = rng.normal(size=(100, 2000)); y = rng.integers(0, 2, 100)
# WRONG: pick the 20 'best' features using ALL rows, then cross-validate.
X_sel = SelectKBest(f_classif, k=20).fit_transform(X, y)
print("leaky   accuracy:", cross_val_score(LogisticRegression(max_iter=1000), X_sel, y, cv=5).mean().round(3))
# RIGHT: selection inside the pipeline, so it is refitted on each training fold only.
pipe = Pipeline([("select", SelectKBest(f_classif, k=20)), ("clf", LogisticRegression(max_iter=1000))])
print("correct accuracy:", cross_val_score(pipe, X, y, cv=5).mean().round(3), "(the true score of a coin flip is 0.5)")

# A small pipeline over a table with numbers, categories and missing values
df = pd.DataFrame({
    "age": [25, 32, np.nan, 51, 46, 29, 38, np.nan, 60, 41, 35, 28],
    "plan": ["free", "pro", "pro", "team", "free", "free", "team", "pro", "team", "pro", "free", "free"],
    "churned": [1, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1]})
pre = ColumnTransformer([
    ("num", Pipeline([("fill", SimpleImputer(strategy="median")), ("scale", StandardScaler())]), ["age"]),
    ("cat", OneHotEncoder(handle_unknown="ignore"), ["plan"])])
model = Pipeline([("prep", pre), ("clf", LogisticRegression())])
train, test = train_test_split(df, test_size=4, random_state=0, stratify=df["churned"])
model.fit(train[["age", "plan"]], train["churned"])
new = pd.DataFrame({"age": [np.nan], "plan": ["enterprise"]})     # a missing age and an unseen category
print("held-out accuracy:", model.score(test[["age", "plan"]], test["churned"]), " new row ->", model.predict_proba(new).round(3))

# Output:
# leaky   accuracy: 0.78
# correct accuracy: 0.59 (the true score of a coin flip is 0.5)
# held-out accuracy: 1.0  new row -> [[0.65 0.35]]
```

::: deeper
**Why the data engineer is at an advantage.** In many teams the hard part of machine learning is the data: finding the right tables, getting point-in-time joins right, producing the same features in two places and noticing when a source changes. These are data engineering skills. The modelling itself is often a few lines of library code, as the code on this page shows.

**Skip for agent work:** deep feature-store product comparisons and large-scale training infrastructure. The habits above carry straight over.

**How this connects to agent systems.** The same workflow reappears with different parts. Embedding a document collection is a feature pipeline: ingest, chunk, embed, index, and re-embed when the embedding model changes, as described in [Context engineering, memory and RAG](#memory). A prompt, a retrieval step and a tool list are the "features" of an agent, and an agent tested on a different kind of input than it runs on suffers a skew problem. Evaluating with a held-out set of tasks, as in [Evaluation and observability](#eval), is cross-validation in spirit. Agents that work on data platforms and call these tools are covered in [Agents for data engineering](#dataagents). The next section starts from the model family that replaced hand-built features: [Neural networks and deep learning](#deeplearning).

> **Interview:** "What is training-serving skew and how do you prevent it?" The features computed at serving differ from those the model was trained on, for example because the batch and online paths use different code or tables. Prevent it with one shared feature definition, one fitted pipeline artifact for both, logging of serving features for use in later training, and monitoring that compares live feature distributions with training ones.
:::

> **Tip:** Checked against the official documentation on 2026-12-29: the scikit-learn pages on common pitfalls (data leakage), pipelines and composite estimators, and Google's "Rules of Machine Learning". The code was run on Python 3.12.13 with numpy 2.6.0, pandas 3.1.2 and scikit-learn 1.10.0 with fixed seeds. The leakage scores come from one random dataset, so another seed gives other numbers with the same pattern: the leaky score is high and the honest one is near 0.5.

::: check
?? Why is choosing features on the whole dataset before cross-validation wrong?
The selection step used the labels of rows that are later used for testing, so the test scores are optimistic. Selection must be fitted inside each training fold, which a pipeline does automatically.

?? What is point-in-time correctness?
A feature for a row must only use data that existed when the prediction would have been made. Joining a value computed later leaks the future.

?? Name two ways to reduce training-serving skew.
Use one shared feature definition or one fitted pipeline object for training and serving, and log the features used at serving time and compare them with the training data.
:::

::: resources
- Docs: [scikit-learn common pitfalls, including data leakage](https://scikit-learn.org/stable/common_pitfalls.html) · inconsistent preprocessing and leakage with correct examples
- Docs: [scikit-learn pipelines and composite estimators](https://scikit-learn.org/stable/modules/compose.html) · `Pipeline` and `ColumnTransformer`
- Docs: [Rules of Machine Learning (Google)](https://developers.google.com/machine-learning/guides/rules-of-ml) · best practices for ML engineering, including training-serving skew
- Docs: [scikit-learn feature selection](https://scikit-learn.org/stable/modules/feature_selection.html) · and why selection belongs inside a pipeline
- Course: [Google Machine Learning Crash Course](https://developers.google.com/machine-learning/crash-course) · data preparation and production topics
- Video: [Machine Learning Specialization by Andrew Ng (DeepLearningAI)](https://www.youtube.com/playlist?list=PLkDaE6sCZn6FNC6YRfRQc_FbeQrF8BwGI) · DeepLearning.AI official channel playlist titled Machine Learning Specialization by Andrew Ng
- Video: [Stanford CS229: Machine Learning Course | Summer 2019 (Anand Avati) (Stanford Online)](https://www.youtube.com/playlist?list=PLoROMvodv4rNH7qL6-efu_q2_bPuy0adh) · Stanford CS229 Summer 2019 playlist by Stanford Online
:::

## Wrap-up

### Cheat sheet

| Task | How |
|---|---|
| Compare two vectors | Cosine similarity: `a @ b / (norm(a) * norm(b))`; 1 = same direction, 0 = unrelated |
| Score many stored vectors at once | One matrix-vector product: `E @ q` |
| Describe a neural network layer | `output = W @ x + b`, with weights `W` and biases `b` learned |
| Use Bayes rule | Count: of the flagged cases, how many are truly positive? `P(A given B) = P(B given A) * P(A) / P(B)` |
| Turn scores into probabilities | Softmax: `exp(z_i) / sum(exp(z_j))`; the results sum to 1 |
| Train by gradient descent | Compute the slope of the loss for each parameter, step against it, repeat; pick the learning rate |
| State the learning problem | Features and labels, a model with parameters, a loss, an optimiser; the aim is generalisation |
| Tell parameters from hyperparameters | Parameters are learned in training; hyperparameters (depth, learning rate, number of trees) are chosen first |
| Pick a tabular model | Logistic regression baseline, then a random forest or gradient boosting |
| Measure honestly | Hold out a test set; use cross-validation to compare; touch the test set once |
| Spot overfitting | Training score high, validation score lower; the gap grows with model complexity |
| Read a confusion matrix | TP, FP, FN, TN; precision = TP/(TP+FP); recall = TP/(TP+FN) |
| Pick a threshold | A business choice between false alarms and misses, read from the precision-recall trade-off |
| Compress and search | PCA to fewer numbers, nearest-neighbour search on the vectors; learned embeddings do the same |
| Avoid leakage | Fit every learning step inside a pipeline on training rows only; split time-ordered data by time |
| Avoid skew | One fitted pipeline for training and serving; log serving features; monitor drift |

### Practice

::: try
**1. Cosine by hand.** Compute the cosine similarity of `[3, 4]` and `[4, 3]`, then of `[3, 4]` and `[6, 8]`. What does each tell you?
:::

?? Answer to 1
For `[3, 4]` and `[4, 3]` the dot product is 12 + 12 = 24 and both lengths are 5, so the cosine is 24 / 25 = 0.96: nearly the same direction. For `[3, 4]` and `[6, 8]` the dot product is 18 + 32 = 50, the lengths are 5 and 10, so the cosine is 50 / 50 = 1.0: the same direction, different length. Cosine ignores length.

::: try
**2. A noisy flag.** A data quality rule flags 90% of bad rows and 2% of good rows. 0.5% of rows are bad. If a row is flagged, how likely is it to be bad?
:::

?? Answer to 2
Count 100,000 rows: 500 bad, of which 450 are flagged; 99,500 good, of which 1,990 are flagged. Of 2,440 flagged rows, 450 are bad, which is about 18%. Most flags are false alarms, so the rule is useful as a trigger for review and weak as an automatic block.

::: try
**3. Spot the leak.** A churn model uses a column `days_since_last_login` computed on the day the data was exported, after the churn date, and scores 0.99 AUC. List two checks before celebrating.
:::

?? Answer to 3
Check whether each feature was available at the prediction time (here the column was computed after the outcome, which leaks it), and recompute features point-in-time. Also split by time, not at random, and compare with a simple baseline: a 0.99 score on a hard problem is a signal to look for a leak first.

::: try
**4. Build: a leakage-safe model comparison.** Use the code on this page as a starting point. Load the breast cancer dataset, build a `Pipeline` with `StandardScaler` and a classifier, and compare logistic regression, a random forest and gradient boosting with 5-fold stratified cross-validation, printing the mean and standard deviation of each score. Then add `SelectKBest(k=10)` to the pipeline and show that results stay honest. Finally, write one paragraph saying which model you would ship and why, using precision and recall, not accuracy alone.
:::

?? Answer to 4
Use `cross_val_score(Pipeline([("scale", StandardScaler()), ("clf", model)]), X, y, cv=StratifiedKFold(5, shuffle=True, random_state=0), scoring="f1")` for each model and print `scores.mean()` and `scores.std()`. Adding `("select", SelectKBest(f_classif, k=10))` before the classifier inside the same pipeline refits the selection on each training fold, so no label information from test folds enters. The paragraph should name the model with the best mean, mention whether the differences are larger than the standard deviation, and note which error (missed malignant tumours, that is recall on the malignant class, or false alarms) matters more, since that sets the threshold.

### What comes next

You can now do the core maths of machine learning in code, train and evaluate the standard models on a table, avoid leakage with a pipeline and describe a model's life in the data engineering terms of features, pipelines and skew. The next section, **Neural networks and deep learning**, takes the matrix, probability and gradient ideas of this section and stacks them into networks with many layers, trains them with backpropagation, and shows why they work on text and images where hand-built columns do not. After that, [Transformers and language models](#transformers) introduces the architecture of the models that agents call.
