Machine learning and deep learning words that the agent course assumes: vectors and gradients, how models are trained and evaluated, neural network layers, the transformer, how language models are trained and decoded, and the reinforcement learning vocabulary behind modern agents. Each entry gives a plain definition and links to the prerequisite topic that teaches it.

## A to Z

### Activation function

The bend applied after a layer's weighted sum, such as ReLU, sigmoid or tanh. Without it, stacked layers collapse into one linear layer, so it is what lets a network represent more than straight lines.

Learn more: [Neurons, layers and activation functions](agentic-ai-guide.html#deeplearning:0.0)

### Actor-critic

Two networks: the actor is the policy and the critic is a learned value function that supplies the baseline. The actor is updated with the critic's advantage.

Learn more: [Policy gradients and PPO](agentic-ai-guide.html#rlbasics:0.2)

### Adam

An optimiser that keeps running averages of each weight's gradient and squared gradient, and divides one by the square root of the other so every weight gets a step scaled to its own gradients. It is the common default for training and fine-tuning.

Learn more: [Optimisers and training practice](agentic-ai-guide.html#deeplearning:0.2)

### Advantage

How much better an action was than average in its state, `Q - V`. It is centred near zero, so roughly half the actions are pushed up and half down.

Learn more: [Policy gradients and PPO](agentic-ai-guide.html#rlbasics:0.2)

### Agent (reinforcement learning)

The decision maker that observes, acts and receives rewards. An LLM agent fits this picture but sees only a text window, so its problem is partially observable.

Learn more: [Agents, environments, rewards and Markov decision processes](agentic-ai-guide.html#rlbasics:0.0)

### Autograd

PyTorch's automatic differentiation. Tensors with `requires_grad=True` record each operation, and `loss.backward()` walks that record in reverse applying the chain rule.

Learn more: [Building and training a network in PyTorch](agentic-ai-guide.html#deeplearning:0.3)

### Backpropagation

Walks backwards from the loss and multiplies local slopes by the chain rule to get the gradient of the loss with respect to every weight. It is the procedure that makes training deep networks practical.

Learn more: [Training a network: loss, gradient descent and backpropagation](agentic-ai-guide.html#deeplearning:0.1)

### Base rate

How common something is before any evidence is seen, such as 1% of records being bad. Ignoring it makes a flag or a classifier look far more trustworthy than it is.

Learn more: [Probability and statistics for machine learning](agentic-ai-guide.html#mlbasics:0.1)

### Baseline (reinforcement learning)

A value subtracted from the return before weighting an action. It cuts the variance of the gradient, on the page by about 66 times, without changing its average.

Learn more: [Policy gradients and PPO](agentic-ai-guide.html#rlbasics:0.2)

### Batch normalisation

Normalises the inputs of a layer for each mini-batch, which allows much higher learning rates. Layer normalisation is a variant that appears in transformer diagrams.

Learn more: [Optimisers and training practice](agentic-ai-guide.html#deeplearning:0.2)

### Bayes rule

The formula `P(A | B) = P(B | A) * P(A) / P(B)` that updates a belief when evidence arrives. The page teaches it by counting: with a 1% base rate, a check that flags 95% of bad records and 5% of good ones is right on only about 16% of its flags.

Learn more: [Probability and statistics for machine learning](agentic-ai-guide.html#mlbasics:0.1)

### Bellman equation

A self-consistency rule: the value of a state equals the expected next reward plus the discounted value of the state you land in. For optimal values the expectation over actions becomes a maximum.

Learn more: [Value functions and Q-learning](agentic-ai-guide.html#rlbasics:0.1)

### Bias and variance

Bias is error from a model too simple to represent the pattern. Variance is error from a model too sensitive to the particular training sample, like a deep tree that changes when a few rows change.

Learn more: [Evaluating models: overfitting, metrics and validation](agentic-ai-guide.html#mlbasics:1.2)

### Bootstrap sample

Rows drawn at random with replacement from the training data. Each tree in a random forest trains on its own bootstrap sample.

Learn more: [Supervised learning: regression, classification, trees and ensembles](agentic-ai-guide.html#mlbasics:1.1)

### Byte-pair encoding (BPE)

Starts from single characters or bytes, counts every adjacent pair of symbols in the training text, merges the most frequent pair into a new symbol and repeats. Each merge adds one entry to the vocabulary.

Learn more: [Tokenisation and language modelling](agentic-ai-guide.html#transformers:0.0)

### Calibration

A model is calibrated when its probabilities match reality: among cases given 0.8, about 80% should be positive. Probabilities from a model are not guaranteed to be calibrated, which is why a model can be wrong with high confidence.

Learn more: [Evaluating models: overfitting, metrics and validation](agentic-ai-guide.html#mlbasics:1.2)

### Causal mask

Sets the scores of all later positions to minus infinity before the softmax so a token cannot see the ones after it. It makes next-token training valid and is why earlier keys and values never change, which the KV cache relies on.

Learn more: [Attention and the transformer architecture](agentic-ai-guide.html#transformers:0.1)

### Chain rule

The slope of nested functions is the product of the slopes of the pieces. A neural network is a long chain of nested functions, so the chain rule is what lets training work out how every weight affects the loss.

Learn more: [Calculus and gradients](agentic-ai-guide.html#mlbasics:0.2)

### Chinchilla scaling

The finding that, for a fixed compute budget, parameters and training tokens should grow in equal proportion, rather than spending most of an increase on model size. A 70 billion parameter model on 1.4 trillion tokens beat a 280 billion parameter one with the same compute.

Learn more: [Pretraining and scaling laws](agentic-ai-guide.html#transformers:1.0)

### Confusion matrix

A count of the four kinds of answer to a yes/no problem: true positives, true negatives, false positives (false alarms) and false negatives (misses). Precision, recall and F1 are all read from it.

Learn more: [Evaluating models: overfitting, metrics and validation](agentic-ai-guide.html#mlbasics:1.2)

### Constitutional AI

Replaces much human labelling with a written list of principles: the model critiques and revises its own answers against them, and AI feedback on preferences replaces human comparisons.

Learn more: [Post-training: instruction tuning, RLHF and preference optimisation](agentic-ai-guide.html#transformers:1.1)

### Contrastive learning

Trains an encoder on pairs: a positive pair should get vectors with high cosine similarity and every other item in the batch (the negatives) should get low similarity. It is one common way to train embedding models.

Learn more: [Embeddings and representation learning](agentic-ai-guide.html#deeplearning:1.2)

### Contrastive loss

A softmax over similarities that treats picking the true partner among the batch as a classification problem. Dividing similarities by a small temperature before the softmax sharpens it.

Learn more: [Embeddings and representation learning](agentic-ai-guide.html#deeplearning:1.2)

### Convolution

Slides a small grid of weights, a filter, over an image, multiplying and adding at each position to produce a feature map that shows where a pattern occurs. Sharing the filter across positions needs far fewer parameters than a dense layer.

Learn more: [Convolutional networks and computer vision](agentic-ai-guide.html#deeplearning:1.0)

### Credit assignment

Working out which earlier action caused a reward. It is the hard part of training agents, because the reward usually arrives at the end of a trajectory of many tool calls.

Learn more: [Reinforcement learning for language models: RLHF, RLVR and agents](agentic-ai-guide.html#rlbasics:1.0)

### Cross-entropy loss

The loss `-log(p)` of the probability a model gave to the right answer. It rewards confident correct answers and punishes confident wrong ones, and it is the training signal for classifiers and language models.

Learn more: [Probability and statistics for machine learning](agentic-ai-guide.html#mlbasics:0.1)

### Cross-validation

Splitting the rows into `k` folds and training `k` times, each time scoring on the fold left out, then averaging the scores. It gives a steadier estimate than one split and is used to tune settings so the test set is scored only once.

Learn more: [Evaluating models: overfitting, metrics and validation](agentic-ai-guide.html#mlbasics:1.2)

### Data leakage

Using information in building the model that would not be available at prediction time, which gives overly optimistic scores. Examples are choosing features on all rows before splitting, outcome columns, and random splits of time-ordered data.

Learn more: [The machine learning workflow for data engineers](agentic-ai-guide.html#mlbasics:1.4)

### DataLoader

Wraps a dataset, shuffles it and hands out batches. It is a lazy, batched reader, so it is where a data engineer's pipeline skills apply directly.

Learn more: [Building and training a network in PyTorch](agentic-ai-guide.html#deeplearning:0.3)

### Decision tree

A chain of yes/no questions about single features that ends in a prediction at a leaf. Each question is chosen to make the resulting groups as pure as possible, for example by Gini impurity.

Learn more: [Supervised learning: regression, classification, trees and ensembles](agentic-ai-guide.html#mlbasics:1.1)

### Decoder-only model

A transformer that uses only the decoder half with a causal mask. GPT-style language models are built this way.

Learn more: [Attention and the transformer architecture](agentic-ai-guide.html#transformers:0.1)

### Deep Q-network (DQN)

Replaces the Q table with a neural network, which is needed when the state is an image or text. Targets move as the network changes, which makes training unstable.

Learn more: [Value functions and Q-learning](agentic-ai-guide.html#rlbasics:0.1)

### Dimensionality reduction

Replacing many columns with a few numbers that keep most of the structure, as PCA does. It is the classical cousin of embeddings.

Learn more: [Unsupervised learning: clustering and dimensionality reduction](agentic-ai-guide.html#mlbasics:1.3)

### Direct preference optimisation (DPO)

Trains on chosen and rejected answers directly, using the log-ratio of the policy to a frozen reference model as an implicit reward. It needs no reward model and no sampling loop, so it is simpler than RLHF.

Learn more: [Post-training: instruction tuning, RLHF and preference optimisation](agentic-ai-guide.html#transformers:1.1)

### Dot product

Multiply two vectors of equal length position by position and add the results, like `SUM(a.x * b.x)` in SQL. It is large when the vectors point the same way, and attention scores and similarity search are built on it.

Learn more: [Linear algebra for machine learning](agentic-ai-guide.html#mlbasics:0.0)

### Dropout

Randomly switches off a fraction of units on each training step so that units cannot co-adapt. In the page's experiment it lifted test accuracy from 0.768 to 0.818, and it is turned off for evaluation.

Learn more: [Optimisers and training practice](agentic-ai-guide.html#deeplearning:0.2)

### Environment

Everything the agent interacts with. It returns the next state and a reward in answer to each action.

Learn more: [Agents, environments, rewards and Markov decision processes](agentic-ai-guide.html#rlbasics:0.0)

### Exploration versus exploitation

An agent only learns about actions it tries. Always taking the best-known action can lock in a mediocre choice, while trying others costs reward now, and epsilon-greedy picks a random action with a small probability.

Learn more: [Agents, environments, rewards and Markov decision processes](agentic-ai-guide.html#rlbasics:0.0)

### F1 score

The harmonic mean of precision and recall, one number that is low if either is low. It is more honest than accuracy when classes are unbalanced.

Learn more: [Evaluating models: overfitting, metrics and validation](agentic-ai-guide.html#mlbasics:1.2)

### Feature

An input column derived from raw data, such as orders in the last 30 days. The features of a row are what the model sees.

Learn more: [What machine learning is: learning from data](agentic-ai-guide.html#mlbasics:1.0)

### Feature engineering

Deriving model inputs from raw data: aggregates, window functions, joins, bucketing and parsing. It is the part of machine learning closest to what a data engineer already does.

Learn more: [The machine learning workflow for data engineers](agentic-ai-guide.html#mlbasics:1.4)

### Feature map

The output of one filter: a grid showing where in the input its pattern was found. A convolutional layer applies many filters, giving one feature map per filter.

Learn more: [Convolutional networks and computer vision](agentic-ai-guide.html#deeplearning:1.0)

### Forward pass

Running an input through the network from left to right to get the prediction and the loss, keeping every intermediate result because the backward pass needs them.

Learn more: [Training a network: loss, gradient descent and backpropagation](agentic-ai-guide.html#deeplearning:0.1)

### Generalisation

Giving good answers on data the model has not seen. It is the real goal of learning, and it is why part of the data is held back for testing.

Learn more: [What machine learning is: learning from data](agentic-ai-guide.html#mlbasics:1.0)

### Gradient

The vector of partial derivatives of the loss with respect to every adjustable number. It points in the direction that raises the loss fastest, so training steps against it.

Learn more: [Calculus and gradients](agentic-ai-guide.html#mlbasics:0.2)

### Gradient boosting

Builds small trees one after another, each fitted to the errors the trees so far still make and added in small steps scaled by a learning rate. It often gives the best accuracy on tabular data but is more sensitive to settings than a forest.

Learn more: [Supervised learning: regression, classification, trees and ensembles](agentic-ai-guide.html#mlbasics:1.1)

### Gradient clipping

Caps the overall gradient length at a threshold and keeps its direction, so one huge gradient cannot undo many good steps. It limits exploding gradients in sequence models.

Learn more: [Optimisers and training practice](agentic-ai-guide.html#deeplearning:0.2)

### Group-relative advantage

In GRPO, each answer's reward minus the mean of its group, divided by the group's standard deviation. The group mean replaces a critic network as the baseline.

Learn more: [Reinforcement learning for language models: RLHF, RLVR and agents](agentic-ai-guide.html#rlbasics:1.0)

### Hidden layer

A layer between the input and the output of a network. Each hidden layer is `h = f(x W + b)`, and a network is such layers in a chain.

Learn more: [Neurons, layers and activation functions](agentic-ai-guide.html#deeplearning:0.0)

### Hierarchical clustering

Builds nested clusters by merging the closest groups step by step into a tree called a dendrogram. It needs no `k` up front but does not scale well to millions of rows.

Learn more: [Unsupervised learning: clustering and dimensionality reduction](agentic-ai-guide.html#mlbasics:1.3)

### Hyperparameter

A setting a person chooses before training that training does not change, such as the learning rate or the maximum tree depth. It is chosen by comparing scores on held-out data.

Learn more: [What machine learning is: learning from data](agentic-ai-guide.html#mlbasics:1.0)

### k-means

A clustering method: choose `k`, start with `k` centres, assign every row to the nearest centre, move each centre to the mean of its rows and repeat. It minimises inertia, the sum of squared distances to the centres.

Learn more: [Unsupervised learning: clustering and dimensionality reduction](agentic-ai-guide.html#mlbasics:1.3)

### KL penalty

A cost for moving the policy's token probabilities away from a reference model. Too small invites exploitation of the reward model, and too large stops learning.

Learn more: [Post-training: instruction tuning, RLHF and preference optimisation](agentic-ai-guide.html#transformers:1.1)

### KV cache memory

Each token adds one key and one value vector per layer and per key-value head, so the cache grows linearly with tokens and with every concurrent user. It is the reason long context and big batches cost memory.

Learn more: [Inference: decoding, sampling, the KV cache and long context](agentic-ai-guide.html#transformers:1.2)

### Label

The right answer that goes with an example, such as a species or a price. Supervised learning needs labels, and self-supervised learning takes them from the data itself.

Learn more: [What machine learning is: learning from data](agentic-ai-guide.html#mlbasics:1.0)

### Law of large numbers

The average of a sample gets closer to the true expectation as the sample grows. It is why an accuracy measured on 20 test rows is shaky and one measured on 20,000 rows is steady, and why agent runs fluctuate.

Learn more: [Probability and statistics for machine learning](agentic-ai-guide.html#mlbasics:0.1)

### Learning rate

The step size in gradient descent, chosen by a person. Too small makes training slow, and too large overshoots and can make the loss blow up, so it is the main practical setting in training and fine-tuning.

Learn more: [Calculus and gradients](agentic-ai-guide.html#mlbasics:0.2)

### Learning rate schedule

A rule that changes the learning rate during a run, such as cutting it every few epochs or lowering it smoothly along a cosine curve. A larger rate early makes quick progress and a smaller one late settles into a minimum.

Learn more: [Optimisers and training practice](agentic-ai-guide.html#deeplearning:0.2)

### Linear regression

Predicts a number as a weighted sum of the features plus an offset. Training picks the weights that minimise the squared error.

Learn more: [Supervised learning: regression, classification, trees and ensembles](agentic-ai-guide.html#mlbasics:1.1)

### Logistic regression

A classifier that computes the same weighted sum and turns it into a probability with sigmoid, or with softmax for several classes. It trains on log loss and is the usual first baseline for tabular data.

Learn more: [Supervised learning: regression, classification, trees and ensembles](agentic-ai-guide.html#mlbasics:1.1)

### Long short-term memory (LSTM)

A recurrent network with a separate memory cell controlled by input, forget and output gates. A forget gate near 1 lets the cell and its gradient pass through nearly unchanged, which fixes much of the vanishing gradient. The GRU is a lighter gated variant.

Learn more: [Sequence models: RNNs, LSTMs and why they gave way to attention](agentic-ai-guide.html#deeplearning:1.1)

### Loss function

One number that says how wrong the predictions are, which training tries to lower. Mean squared error is common for numbers and cross-entropy for classes.

Learn more: [Training a network: loss, gradient descent and backpropagation](agentic-ai-guide.html#deeplearning:0.1)

### Machine learning pipeline

A chain of transformers followed by a model that is fitted once and applied in the same order at prediction. It keeps preprocessing from leaking test data and gives training and serving one definition.

Learn more: [The machine learning workflow for data engineers](agentic-ai-guide.html#mlbasics:1.4)

### Markov decision process (MDP)

The maths of the setting: states, actions, a rule for the next state and reward given the current ones, and a discount. The Markov assumption is that the next state depends only on the current state and action.

Learn more: [Agents, environments, rewards and Markov decision processes](agentic-ai-guide.html#rlbasics:0.0)

### Matrix

A rectangular grid of numbers with a shape written as rows by columns. A neural network layer is a matrix of adjustable weights that turns an input vector into an output vector.

Learn more: [Linear algebra for machine learning](agentic-ai-guide.html#mlbasics:0.0)

### Matrix-vector product

Dot every row of a matrix with a vector to get one number per row. Scoring a query against a whole table of stored embeddings, and one layer of a neural network, are both this operation.

Learn more: [Linear algebra for machine learning](agentic-ai-guide.html#mlbasics:0.0)

### Mean squared error

A loss for predicting numbers: the average of the squared gaps between prediction and truth. The page uses it to fit a straight line by gradient descent.

Learn more: [Calculus and gradients](agentic-ai-guide.html#mlbasics:0.2)

### Mini-batch

A small group of training examples used to compute one gradient step. A larger batch gives a less noisy gradient but costs more memory per step, so batch size is a setting to tune.

Learn more: [Optimisers and training practice](agentic-ai-guide.html#deeplearning:0.2)

### MLOps

The lifecycle around a model: version data and code, train as a repeatable job, record metrics, store the model in a registry, deploy for batch or online serving, monitor for drift and retrain.

Learn more: [The machine learning workflow for data engineers](agentic-ai-guide.html#mlbasics:1.4)

### Module (nn.Module)

The PyTorch class a model inherits from. The constructor creates layers, `forward(x)` says how data flows, and `model.parameters()` gives the weights to the optimiser.

Learn more: [Building and training a network in PyTorch](agentic-ai-guide.html#deeplearning:0.3)

### Momentum

Keeps a running velocity so that gradients pointing the same way add up and gradients that flip sign cancel. It is described as a heavy ball rolling down a trough.

Learn more: [Optimisers and training practice](agentic-ai-guide.html#deeplearning:0.2)

### Multi-head attention

Runs several attention computations in parallel on smaller slices of the vector, so a token can look at its subject, the previous token and a matching bracket at once. The original paper used 8 heads with 64 numbers each.

Learn more: [Attention and the transformer architecture](agentic-ai-guide.html#transformers:0.1)

### Nearest-neighbour search

Finding the stored vectors closest to a given vector by a metric such as cosine. Once rows are vectors, this works without labels and is the core of vector search and agent memory.

Learn more: [Unsupervised learning: clustering and dimensionality reduction](agentic-ai-guide.html#mlbasics:1.3)

### Neuron

Computes a weighted sum of its inputs plus a bias and passes the result through an activation function. One neuron can only draw one straight line, which is why it cannot solve XOR.

Learn more: [Neurons, layers and activation functions](agentic-ai-guide.html#deeplearning:0.0)

### Non-convex loss

A loss surface with many valleys. Gradient descent finds a good valley in practice, but nothing guarantees the best one and the final weights depend on the random seed.

Learn more: [Training a network: loss, gradient descent and backpropagation](agentic-ai-guide.html#deeplearning:0.1)

### Norm

The length of a vector: square each number, add them up and take the square root. Dividing a dot product by both norms gives cosine similarity, and scaling stored vectors to norm 1 once makes each later comparison a single dot product.

Learn more: [Linear algebra for machine learning](agentic-ai-guide.html#mlbasics:0.0)

### Off-policy and on-policy

Off-policy learning, such as Q-learning, learns from data gathered by a different policy than the one being improved. On-policy methods, such as Sarsa and policy gradients, learn from the current policy's data and cannot reuse old data freely.

Learn more: [Value functions and Q-learning](agentic-ai-guide.html#rlbasics:0.1)

### One-hot encoding

Turning a category into numbers with one 0/1 column per category value.

Learn more: [The machine learning workflow for data engineers](agentic-ai-guide.html#mlbasics:1.4)

### Outcome supervision

Scoring only the final result of an answer, so every token gets the same advantage. It is simple but blind to how the answer was reached, for example a right answer built on a wrong step.

Learn more: [Reinforcement learning for language models: RLHF, RLVR and agents](agentic-ai-guide.html#rlbasics:1.0)

### Perplexity

The exponential of the average loss per token. A perplexity of 13.7 means the model is about as unsure as if it chose among 14 equally likely tokens at each step.

Learn more: [Tokenisation and language modelling](agentic-ai-guide.html#transformers:0.0)

### Point-in-time correctness

A feature for a row must use only information available when that row's prediction would have been made. Joining today's customer spend onto last year's rows breaks it, the same bug as a slowly changing dimension joined without validity dates.

Learn more: [The machine learning workflow for data engineers](agentic-ai-guide.html#mlbasics:1.4)

### Policy

The agent's rule for choosing an action in a state, either one action per state or a probability for each. In deep reinforcement learning it is a neural network, and for an LLM it is the model itself.

Learn more: [Agents, environments, rewards and Markov decision processes](agentic-ai-guide.html#rlbasics:0.0)

### Policy gradient

Learns the policy directly by moving in the direction that raises the log probability of actions in proportion to the return they led to. It fits language models, where the policy is already a network that outputs token probabilities.

Learn more: [Policy gradients and PPO](agentic-ai-guide.html#rlbasics:0.2)

### Pooling

Shrinks a feature map by keeping a summary of each small window, usually the largest value (max pooling). A 2 by 2 window with step 2 halves the height and width.

Learn more: [Convolutional networks and computer vision](agentic-ai-guide.html#deeplearning:1.0)

### Positional encoding

Information about order added to the token vectors, because attention alone treats its input as a bag. The original paper added fixed sinusoidal vectors.

Learn more: [Attention and the transformer architecture](agentic-ai-guide.html#transformers:0.1)

### Precision

Of the cases the model called positive, the share that were right: `TP / (TP + FP)`. It matters when a false alarm is costly, for example for an agent guardrail.

Learn more: [Evaluating models: overfitting, metrics and validation](agentic-ai-guide.html#mlbasics:1.2)

### Principal component analysis (PCA)

Finds new axes, at right angles to each other and ordered by how much variation they capture, so that a few numbers can stand for many. It computes a compressed vector with a fixed formula, where an embedding model learns one with a neural network.

Learn more: [Unsupervised learning: clustering and dimensionality reduction](agentic-ai-guide.html#mlbasics:1.3)

### Process supervision

Scoring each reasoning step instead of only the end. It notices a lucky guess, but it is coarse and can be gamed if it only checks local steps.

Learn more: [Reinforcement learning for language models: RLHF, RLVR and agents](agentic-ai-guide.html#rlbasics:1.0)

### Proximal policy optimisation (PPO)

A policy gradient method that clips the ratio of the new to the old policy probability, so one update cannot move the policy too far. It was the algorithm used in the RLHF stage of InstructGPT.

Learn more: [Policy gradients and PPO](agentic-ai-guide.html#rlbasics:0.2)

### Q-learning

Learns a table of action-values from experience alone, updating `Q(s, a)` toward the reward plus the discounted best value of the next state. It is off-policy: it explores but updates as if it will act greedily.

Learn more: [Value functions and Q-learning](agentic-ai-guide.html#rlbasics:0.1)

### Query, key and value

Three learned projections of each token vector. The query is what a token is looking for, the key is what it offers to be matched on and the value is the content it passes on.

Learn more: [Attention and the transformer architecture](agentic-ai-guide.html#transformers:0.1)

### Random forest

Many different decision trees averaged. Each tree sees a bootstrap sample of the rows and a random subset of the columns at each split, which makes the average steadier than any single tree.

Learn more: [Supervised learning: regression, classification, trees and ensembles](agentic-ai-guide.html#mlbasics:1.1)

### Recall

Of the real positives, the share the model found: `TP / (TP + FN)`. It matters when a miss is costly.

Learn more: [Evaluating models: overfitting, metrics and validation](agentic-ai-guide.html#mlbasics:1.2)

### Receptive field

The patch of the original input that a unit in a deeper layer depends on. Stacking small filters lets later units see large regions with few weights.

Learn more: [Convolutional networks and computer vision](agentic-ai-guide.html#deeplearning:1.0)

### Recurrent neural network (RNN)

Keeps a hidden state that summarises everything seen so far and updates it at each step from the new input. It handles sequences, but each step must wait for the previous one.

Learn more: [Sequence models: RNNs, LSTMs and why they gave way to attention](agentic-ai-guide.html#deeplearning:1.1)

### ReLU

The activation `max(0, z)`: zero for negative inputs and unchanged for positive ones. It is cheap and does not flatten for positive inputs, but a unit stuck at negative inputs stops learning (a dead ReLU).

Learn more: [Neurons, layers and activation functions](agentic-ai-guide.html#deeplearning:0.0)

### Residual connection

The output of a layer is its input plus the layer's result, so layers learn a correction and information and gradients have a direct path. ResNet used it to train much deeper networks, and transformer blocks use it too.

Learn more: [Convolutional networks and computer vision](agentic-ai-guide.html#deeplearning:1.0)

### Return and discount

The return is the total reward over an episode. A discount factor shrinks later rewards so that sooner is worth more and infinite tasks still have a finite total.

Learn more: [Agents, environments, rewards and Markov decision processes](agentic-ai-guide.html#rlbasics:0.0)

### Reward

The number the environment gives after an action. It is a measurement, and the policy will chase the measurement you wrote, not the goal you meant.

Learn more: [Agents, environments, rewards and Markov decision processes](agentic-ai-guide.html#rlbasics:0.0)

### Reward model

A language model trained on human comparisons of answers to predict which one people prefer, giving a score to any answer. RLHF then optimises the policy against it.

Learn more: [Post-training: instruction tuning, RLHF and preference optimisation](agentic-ai-guide.html#transformers:1.1)

### ROC curve and AUC

The ROC curve plots the true positive rate against the false positive rate as the threshold moves. The area under it, AUC, is the probability that a random positive scores higher than a random negative, so it measures ranking quality without choosing a threshold.

Learn more: [Evaluating models: overfitting, metrics and validation](agentic-ai-guide.html#mlbasics:1.2)

### Scaling law

A power-law relationship between test loss and model parameters, training tokens or compute. Labs fit it on small runs and extrapolate to judge whether a larger run is worth its compute, but it predicts loss, not task ability.

Learn more: [Pretraining and scaling laws](agentic-ai-guide.html#transformers:1.0)

### Self-attention

Each token scores every token in the same sequence by a dot product of its query with their keys, turns the scores into weights with softmax and takes a weighted sum of the values. Compute and memory for the score matrix grow with the square of the sequence length.

Learn more: [Attention and the transformer architecture](agentic-ai-guide.html#transformers:0.1)

### Self-supervised learning

Learning where the labels come from the data itself, for example hiding the next word of a sentence and asking the model to predict it. It is how language models are pretrained.

Learn more: [What machine learning is: learning from data](agentic-ai-guide.html#mlbasics:1.0)

### Sentence embedding

One vector for a whole sentence or passage, so that distance means difference in meaning. Sentence-BERT made this practical for search by avoiding a model run for every pair of sentences.

Learn more: [Embeddings and representation learning](agentic-ai-guide.html#deeplearning:1.2)

### Sequence-to-sequence model

An encoder reads the input sequence into a vector and a decoder writes the output sequence from it, as in translation. The fixed-size vector was a bottleneck, which attention was first proposed to remove.

Learn more: [Sequence models: RNNs, LSTMs and why they gave way to attention](agentic-ai-guide.html#deeplearning:1.1)

### Softmax

A function that turns a list of raw scores into positive numbers that add up to 1, so they can be read as probabilities. A classifier and a language model both end with it.

Learn more: [Probability and statistics for machine learning](agentic-ai-guide.html#mlbasics:0.1)

### Special token

A control entry in the vocabulary, such as an end-of-text marker, that chat formats use to separate turns. Frameworks escape or reject such strings in user text.

Learn more: [Tokenisation and language modelling](agentic-ai-guide.html#transformers:0.0)

### State and observation

A state is a complete description of the world and an observation is a partial view of it. LLM agents get observations, which is why context engineering decides what they can act on.

Learn more: [Agents, environments, rewards and Markov decision processes](agentic-ai-guide.html#rlbasics:0.0)

### state_dict

The dictionary of a model's learned parameters. PyTorch recommends saving it and loading it into a freshly created model of the same class, then calling `model.eval()`.

Learn more: [Building and training a network in PyTorch](agentic-ai-guide.html#deeplearning:0.3)

### Stochastic gradient descent (SGD)

Updates each weight by `w = w - lr * g`, where `g` is the gradient on the current mini-batch. It is simple, but in a long narrow valley the weights zig-zag.

Learn more: [Optimisers and training practice](agentic-ai-guide.html#deeplearning:0.2)

### Subword tokenisation

Splitting text into pieces between whole words and single characters, so that common words stay whole and rare words such as table names are built from parts. It avoids both unknown words and very long sequences.

Learn more: [Tokenisation and language modelling](agentic-ai-guide.html#transformers:0.0)

### Tensor

A multi-dimensional array, like a numpy array, that can also live on a GPU. A batch of 8 by 8 grey images is a tensor of shape `(batch, 1, 8, 8)`.

Learn more: [Building and training a network in PyTorch](agentic-ai-guide.html#deeplearning:0.3)

### Top-k sampling

Keeps only the `k` most likely tokens and renormalises before sampling. It keeps the same count whether the model is sure or unsure, unlike top-p.

Learn more: [Inference: decoding, sampling, the KV cache and long context](agentic-ai-guide.html#transformers:1.2)

### Training loop

For each batch: clear old gradients with `opt.zero_grad()`, run the forward pass and the loss, call `loss.backward()`, then `opt.step()`. Gradients add up by default, so clearing them avoids double counting.

Learn more: [Building and training a network in PyTorch](agentic-ai-guide.html#deeplearning:0.3)

### Training-serving skew

Features at serving time differ from those used in training, for example because a batch job and an API use different code or tables. The fixes are one shared feature definition, one fitted pipeline for both, and logging of serving features.

Learn more: [The machine learning workflow for data engineers](agentic-ai-guide.html#mlbasics:1.4)

### Transfer learning

Starting from a network pretrained on a large dataset such as ImageNet, either using it as a fixed feature extractor or continuing to train it on new data. It works because early layers learn generic features such as edges.

Learn more: [Convolutional networks and computer vision](agentic-ai-guide.html#deeplearning:1.0)

### Transformer block

One layer made of an attention sub-layer and a position-wise feed-forward network, each wrapped in a residual connection and normalisation. Attention moves information between tokens, and the feed-forward network processes each token on its own.

Learn more: [Attention and the transformer architecture](agentic-ai-guide.html#transformers:0.1)

### Underfitting

A model too simple to capture the pattern, so it scores badly on both training and new data. It is the high bias end of the trade-off.

Learn more: [Evaluating models: overfitting, metrics and validation](agentic-ai-guide.html#mlbasics:1.2)

### Universal approximation theorem

A network with one hidden layer and enough units can approximate any reasonable function to any accuracy. It says a solution exists, not that training will find it, and in practice deeper networks use fewer parameters.

Learn more: [Neurons, layers and activation functions](agentic-ai-guide.html#deeplearning:0.0)

### Value function

The expected return from a state if the agent follows its policy. The action-value `Q(s, a)` is the expected return after taking action `a` in state `s` and following the policy after that.

Learn more: [Value functions and Q-learning](agentic-ai-guide.html#rlbasics:0.1)

### Value iteration

Starts all values at 0 and applies the Bellman rule to every state again and again until the values stop changing. It needs the rules of the world to be known.

Learn more: [Value functions and Q-learning](agentic-ai-guide.html#rlbasics:0.1)

### Vanishing gradient

When a gradient is multiplied by a factor below one at every step, it shrinks toward zero over many steps, so the network cannot learn long-range links. With 0.5 per step the signal after 29 steps is about 2 x 10^-9.

Learn more: [Sequence models: RNNs, LSTMs and why they gave way to attention](agentic-ai-guide.html#deeplearning:1.1)

### Vector

An ordered list of numbers, such as one row of a numeric table. Machine learning turns words, images and customers into vectors so that they can be compared with one operation.

Learn more: [Linear algebra for machine learning](agentic-ai-guide.html#mlbasics:0.0)

### Weight decay

Shrinks the weights a little at each step, which favours simpler functions. AdamW exists because for Adam an L2 penalty and true weight decay are not the same.

Learn more: [Optimisers and training practice](agentic-ai-guide.html#deeplearning:0.2)

### Word embedding

A learned vector for each word in a vocabulary, kept in a lookup table, so that words used in similar ways get similar vectors. The word2vec paper learned them from very large text.

Learn more: [Embeddings and representation learning](agentic-ai-guide.html#deeplearning:1.2)
