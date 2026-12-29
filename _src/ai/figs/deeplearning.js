/* deeplearning: neural networks and deep learning, original drawings (numbers come from the code in the section) */
function dlCircle(cx, cy, r, c){ return '<circle class="' + c + '" cx="' + cx + '" cy="' + cy + '" r="' + r + '"/>'; }
function dlGrid(x, y, rows, cell, c, hi){
  var s = '';
  rows.forEach(function(row, r){ row.forEach(function(v, k){
    s += '<rect class="' + (hi && hi(r, k) ? 'sp' : c) + '" x="' + (x + k * cell) + '" y="' + (y + r * cell) + '" width="' + cell + '" height="' + cell + '"/>' +
         '<text x="' + (x + k * cell + cell / 2) + '" y="' + (y + r * cell + cell / 2 + 4) + '" text-anchor="middle">' + v + '</text>';
  }); });
  return s;
}
function dlBar(x, y, w, h, c, label, val){
  return '<rect class="' + c + '" x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="3"/>' +
         T(x - 8, y + h / 2 + 4, label, "", "end") + T(x + w + 8, y + h / 2 + 4, val, "b", "start");
}

Object.assign(FIGS, {

dl_neuron:{ t:"One artificial neuron", cap:"A neuron multiplies each input by a weight, adds the products and a bias, and passes the sum through an activation function. The weights and the bias are what training changes.",
  svg:S("dl1", 230, "Two inputs x1 and x2 are multiplied by weights w1 and w2, added with a bias b to form z, passed through an activation function f, and produce the output y",
  B(20, 55, 80, 44, "box", ["Input x1"]) + B(20, 135, 80, 44, "box", ["Input x2"]) +
  B(270, 85, 170, 60, "sp", ["Weighted sum", "z = w1*x1 + w2*x2 + b"]) +
  B(490, 85, 120, 60, "pr", ["Activation", "y = f(z)"]) +
  B(660, 85, 80, 60, "okf", ["Output", "y"]) +
  A("dl1", "M100 77 L268 105") + A("dl1", "M100 157 L268 125") + A("dl1", "M440 115 L488 115") + A("dl1", "M610 115 L658 115") +
  T(165, 78, "weight w1", "sm", "middle") + T(165, 168, "weight w2", "sm", "middle") +
  B(300, 170, 110, 36, "fill", ["bias b"]) + A("dl1", "M355 170 L355 147", "dash") +
  T(380, 24, "f can be a step, sigmoid, tanh or ReLU", "sm", "middle")) },

dl_xor:{ t:"Why a hidden layer solves XOR", cap:"A single neuron draws one straight line and cannot separate XOR (it ended at 0.5 for every input in the code). A hidden layer of four tanh units re-describes the inputs so a final neuron can separate them: after training the outputs rounded to 0, 1, 1, 0.",
  svg:S("dl2", 290, "Network with two inputs, a hidden layer of four units and one output; every unit is connected to every unit in the next layer",
  (function(){ var s = '', ins = [95, 195], hid = [50, 120, 190, 260 - 10], i, j;
    for (i = 0; i < 2; i++) for (j = 0; j < 4; j++) s += '<path class="ln" d="M110 ' + ins[i] + ' L290 ' + (hid[j] + 20) + '" opacity="0.55"/>';
    for (j = 0; j < 4; j++) s += '<path class="ln" d="M310 ' + (hid[j] + 20) + ' L490 145" opacity="0.55"/>';
    for (i = 0; i < 2; i++) s += dlCircle(95, ins[i], 16, "box");
    for (j = 0; j < 4; j++) s += dlCircle(300, hid[j] + 20, 16, "pr");
    s += dlCircle(500, 145, 16, "okf");
    s += T(95, 238, "Input", "b", "middle") + T(95, 256, "x1, x2", "sm", "middle") + T(300, 20, "Hidden layer", "b", "middle") + T(300, 36, "4 tanh units", "sm", "middle") + T(500, 238, "Output", "b", "middle") + T(500, 256, "1 sigmoid unit", "sm", "middle");
    s += T(80, 98, "x1", "sm", "end") + T(80, 198, "x2", "sm", "end");
    return s; })() +
  B(570, 60, 170, 170, "fill", ["Inputs to output", "0 0  gives  0", "0 1  gives  1", "1 0  gives  1", "1 1  gives  0"])) },

dl_backprop:{ t:"Forward pass, then backward pass", cap:"The forward pass computes and stores each step. The backward pass starts at the loss and multiplies local slopes going backwards (the chain rule), so every weight receives its own gradient in one sweep.",
  svg:S("dl3", 250, "Forward chain of layer 1, tanh, layer 2 and loss with arrows to the right, and a backward arrow beneath it that carries the gradients dL/dyhat, dL/dh and dL/dz1 to the left",
  T(20, 24, "Forward: compute and store each result", "b", "start") +
  B(20, 36, 140, 56, "sp", ["Layer 1", "z1 = x W1 + b1"]) + B(200, 36, 140, 56, "pr", ["tanh", "h = tanh(z1)"]) +
  B(380, 36, 140, 56, "sp", ["Layer 2", "yhat = h W2 + b2"]) + B(560, 36, 140, 56, "ka", ["Loss", "L = mean((yhat-y)^2)"]) +
  A("dl3", "M160 64 L198 64") + A("dl3", "M340 64 L378 64") + A("dl3", "M520 64 L558 64") +
  T(20, 134, "Backward: multiply local slopes, last step first", "b", "start") +
  A("dl3", "M700 156 L20 156", "acc") +
  T(540, 148, "dL/dyhat", "sm", "middle") + T(360, 148, "dL/dh", "sm", "middle") + T(180, 148, "dL/dz1", "sm", "middle") +
  B(380, 176, 140, 40, "fill", ["gives dL/dW2, dL/db2"]) + B(20, 176, 140, 40, "fill", ["gives dL/dW1, dL/db1"]) +
  A("dl3", "M450 174 L450 160", "dash") + A("dl3", "M90 174 L90 160", "dash") +
  T(380, 240, "the same numbers autograd finds, to 17 decimal places in the code below", "sm", "middle")) },

dl_gd:{ t:"Gradient descent walks downhill", cap:"The loss depends on a weight w. At each step the weight moves against the slope by a distance set by the learning rate. This sketch uses loss = (w - 3)^2 and a learning rate of 0.2, starting at w = 0.5; the numbers are computed from that formula.",
  svg:(function(){ var X = function(w){ return 60 + w * 105; }, Y = function(L){ return 205 - 17 * L; }, d = '', w, pts = [0.5], s = '', k;
    for (w = 0; w <= 6.01; w += 0.25) d += (d ? ' L' : 'M') + X(w).toFixed(1) + ' ' + Y((w - 3) * (w - 3)).toFixed(1);
    for (k = 0; k < 4; k++) pts.push(pts[k] - 0.2 * 2 * (pts[k] - 3));
    s += '<path class="ln" d="M50 205 L700 205"/><path class="ln" d="M50 30 L50 205"/><path class="acc" d="' + d + '"/>';
    for (k = 0; k < 5; k++) s += dlCircle(X(pts[k]), Y((pts[k] - 3) * (pts[k] - 3)), 6, k === 4 ? "okf" : "ka");
    for (k = 0; k < 4; k++) s += '<path class="dash" d="M' + X(pts[k]).toFixed(1) + ' ' + (Y((pts[k] - 3) * (pts[k] - 3)) + 0).toFixed(1) + ' L' + X(pts[k + 1]).toFixed(1) + ' ' + Y((pts[k + 1] - 3) * (pts[k + 1] - 3)).toFixed(1) + '" marker-end="url(#dl4)"/>';
    s += T(X(0.5) - 14, Y(6.25) - 14, "start, w = 0.5", "sm", "start") + T(X(3), 232, "weight w (minimum at 3)", "sm", "middle") + T(56, 24, "loss", "sm", "start") +
         T(X(pts[4]) + 14, Y((pts[4] - 3) * (pts[4] - 3)) - 20, "after 4 steps, w = " + pts[4].toFixed(2), "sm", "start") + T(X(5), 80, "steps get smaller as", "sm", "middle") + T(X(5), 96, "the slope flattens", "sm", "middle");
    return S("dl4", 250, "A bowl-shaped loss curve with a point that moves in four steps toward the minimum, with smaller steps as it nears the bottom", s); })() },

dl_optim:{ t:"Measured results from the code in this topic", cap:"Top: final training loss after 200 full-batch steps on the same small problem (lower is better). Bottom: accuracy on 2,000 unseen points after 600 steps on 60 noisy training points; all four models reached 97% or more on the training points. Bars start at zero. One seed each, so small gaps are not firm evidence.",
  svg:S("dl5", 330, "Bar chart of final loss: SGD 0.379, SGD with momentum 0.186, Adam 0.155; bar chart of test accuracy: plain 0.768, weight decay 0.771, dropout 0.818, both 0.833",
  T(20, 22, "Final training loss", "b", "start") +
  dlBar(200, 34, 0.3791 * 800 / 0.9 * 0.9, 26, "ka", "SGD, lr 0.05", "0.379") +
  dlBar(200, 68, 0.1859 * 800 / 0.9 * 0.9, 26, "sp", "SGD + momentum 0.9", "0.186") +
  dlBar(200, 102, 0.1548 * 800 / 0.9 * 0.9, 26, "okf", "Adam, lr 0.01", "0.155") +
  T(20, 170, "Test accuracy with a big network on little data", "b", "start") +
  dlBar(200, 182, 0.768 * 400, 26, "ka", "no regularisation", "0.768") +
  dlBar(200, 216, 0.771 * 400, 26, "ka", "weight decay 0.1", "0.771") +
  dlBar(200, 250, 0.818 * 400, 26, "sp", "dropout 0.3", "0.818") +
  dlBar(200, 284, 0.833 * 400, 26, "okf", "dropout and weight decay", "0.833")) },

dl_loop:{ t:"The PyTorch training loop", cap:"Every training script repeats these steps for each batch. zero_grad runs before backward so the gradients of the last batch do not add into this one. After the epochs, switch to eval mode, evaluate without gradients, and save the weights.",
  svg:S("dl6", 250, "Five steps in a row: get a batch, forward pass, compute loss, backward pass, optimiser step, with an arrow returning from the last step to the first for the next batch",
  B(16, 36, 128, 56, "box", ["1 Batch", "from DataLoader"]) + B(166, 36, 128, 56, "sp", ["2 Forward", "preds = model(x)"]) +
  B(316, 36, 128, 56, "ka", ["3 Loss", "loss = lossf(preds, y)"]) + B(466, 36, 128, 56, "pr", ["4 Backward", "loss.backward()"]) +
  B(616, 36, 128, 56, "okf", ["5 Update", "opt.step()"]) +
  A("dl6", "M144 64 L164 64") + A("dl6", "M294 64 L314 64") + A("dl6", "M444 64 L464 64") + A("dl6", "M594 64 L614 64") +
  A("dl6", "M680 94 L680 122 L80 122 L80 94", "dash") + T(380, 116, "next batch, then next epoch", "sm", "middle") +
  B(16, 150, 340, 40, "fill", ["opt.zero_grad() goes first in each pass"]) +
  B(396, 150, 348, 40, "fill", ["after the epochs: model.eval(), torch.no_grad()"]) +
  B(396, 200, 348, 40, "okf", ["torch.save(model.state_dict(), path)"]) +
  A("dl6", "M200 150 L200 124", "dash")) },

dl_conv:{ t:"A convolution slides one small filter over the image", cap:"A 3x3 filter is multiplied with the 3x3 patch under it and the nine products are added to give one output number; the filter then moves one pixel. The same nine weights are used everywhere. This filter responds to a dark-to-bright edge going left to right.",
  svg:S("dl7", 230, "A four by five image with a three by three window highlighted, a three by three edge filter, and the two by three output grid with values 3, 3, 0 in each row",
  T(20, 30, "Image (4 x 5)", "b", "start") +
  dlGrid(20, 44, [[0,0,1,1,1],[0,0,1,1,1],[0,0,1,1,1],[0,0,1,1,1]], 34, "box", function(r, k){ return r < 3 && k < 3; }) +
  T(236, 112, "*", "b", "middle") +
  T(290, 30, "Filter (3 x 3)", "b", "start") +
  dlGrid(290, 56, [[-1,0,1],[-1,0,1],[-1,0,1]], 34, "pr") +
  T(420, 112, "=", "b", "middle") +
  T(460, 30, "Output (2 x 3)", "b", "start") +
  dlGrid(460, 73, [[3,3,0],[3,3,0]], 34, "okf") +
  T(580, 100, "Same 9 weights at", "sm", "start") + T(580, 116, "every position:", "sm", "start") + T(580, 132, "that is parameter", "sm", "start") + T(580, 148, "sharing.", "sm", "start") +
  T(20, 214, "The blue window gives 3 (the first output cell): the sum of the products of the 9 pixels and the 9 filter weights.", "sm", "start")) },

dl_cnnpipe:{ t:"The small convolutional network from the code", cap:"Input 1 x 8 x 8. Two rounds of convolution, ReLU and 2 x 2 max pooling shrink the map and grow the number of channels, then a linear layer scores ten digits. The parameter counts add up to 1,898, against 4,810 for the dense network.",
  svg:S("dl8", 250, "Six stages: the image, convolution with ReLU giving 8 maps of 8 by 8, max pooling giving 8 maps of 4 by 4, convolution giving 16 maps of 4 by 4, max pooling giving 16 maps of 2 by 2, and flatten plus linear giving 10 scores",
  B(17, 40, 106, 64, "box", ["Image", "1 x 8 x 8"]) + B(141, 40, 106, 64, "sp", ["Conv + ReLU", "8 x 8 x 8"]) + B(265, 40, 106, 64, "pr", ["Max pool", "8 x 4 x 4"]) +
  B(389, 40, 106, 64, "sp", ["Conv + ReLU", "16 x 4 x 4"]) + B(513, 40, 106, 64, "pr", ["Max pool", "16 x 2 x 2"]) + B(637, 40, 106, 64, "okf", ["Flatten + linear", "64 to 10"]) +
  A("dl8", "M123 72 L139 72") + A("dl8", "M247 72 L263 72") + A("dl8", "M371 72 L387 72") + A("dl8", "M495 72 L511 72") + A("dl8", "M619 72 L635 72") +
  T(194, 134, "80 weights", "sm", "middle") + T(442, 134, "1,168 weights", "sm", "middle") + T(690, 134, "650 weights", "sm", "middle") +
  T(318, 134, "0", "sm", "middle") + T(566, 134, "0", "sm", "middle") +
  B(20, 170, 720, 56, "fill", ["80 + 1,168 + 650 = 1,898 parameters", "Dense network on the same input: 64 x 64 + 64 + 64 x 10 + 10 = 4,810"])) },

dl_unroll:{ t:"Why gates keep a signal alive", cap:"Top: a plain recurrent network rewrites its state at every step, so a signal from step 0 and its gradient are multiplied by a factor below one again and again. Bottom: an LSTM keeps a separate cell state that is only scaled by the forget gate, so a forget gate near one carries it across.",
  svg:S("dl9", 300, "Top row: four recurrent steps where the early signal shrinks at each step. Bottom row: an LSTM cell state line passing through four forget-gate multipliers close to one, so the signal remains",
  T(20, 24, "Plain RNN: the state is rewritten each step", "b", "start") +
  B(20, 40, 100, 50, "ka", ["step 1", "h1"]) + B(190, 40, 100, 50, "ka", ["step 2", "h2"]) + B(360, 40, 100, 50, "ka", ["step 3", "h3"]) + B(530, 40, 100, 50, "ka", ["step 4", "h4"]) +
  A("dl9", "M120 65 L188 65") + A("dl9", "M290 65 L358 65") + A("dl9", "M460 65 L528 65") +
  T(154, 56, "x 0.5", "sm", "middle") + T(324, 56, "x 0.5", "sm", "middle") + T(494, 56, "x 0.5", "sm", "middle") + T(690, 70, "signal fades", "sm", "middle") +
  T(20, 150, "LSTM: the cell state c passes through, scaled only by the forget gate f", "b", "start") +
  '<path class="stc" d="M20 200 L640 200" marker-end="url(#dl9)"/>' +
  [90, 240, 390, 540].map(function(x){ return dlCircle(x, 200, 16, "st") + T(x, 205, "x", "b", "middle") + T(x, 236, "f = 0.95", "sm", "middle"); }).join("") +
  T(690, 205, "signal stays", "sm", "middle") +
  T(380, 280, "0.5 ^ 29 is about 2 x 10^-9, while 0.95 ^ 29 is about 0.23 (computed, not measured)", "sm", "middle")) },

dl_seqacc:{ t:"Plain RNN against LSTM on the remember-the-first-step task", cap:"Accuracy on 1,000 new sequences after 500 training steps (chance is 0.50). The label appears only at step 0 and the rest of the sequence is noise. Both models share size and training; the LSTM started with its forget gate mostly open. One seed.",
  svg:S("dl10", 260, "Grouped bars of accuracy by sequence length: at length 5 both are 1.00; at length 20 RNN 0.47 and LSTM 1.00; at length 30 RNN 0.48 and LSTM 1.00",
  '<path class="dash" d="M70 130 L740 130"/>' + T(738, 124, "chance", "sm", "end") +
  [["length 5", 1.00, 1.00], ["length 20", 0.47, 1.00], ["length 30", 0.48, 1.00]].map(function(r, i){
    var x = 110 + i * 220, o = '';
    o += '<rect class="ka" x="' + x + '" y="' + (210 - r[1] * 160) + '" width="60" height="' + (r[1] * 160) + '"/><rect class="okf" x="' + (x + 70) + '" y="' + (210 - r[2] * 160) + '" width="60" height="' + (r[2] * 160) + '"/>';
    o += T(x + 30, 204 - r[1] * 160, r[1].toFixed(2), "b", "middle") + T(x + 100, 204 - r[2] * 160, r[2].toFixed(2), "b", "middle") + T(x + 65, 232, r[0], "sm", "middle");
    return o; }).join("") +
  '<path class="ln" d="M70 210 L740 210"/>' +
  '<rect class="ka" x="290" y="6" width="14" height="14"/>' + T(310, 18, "plain RNN", "sm", "start") + '<rect class="okf" x="400" y="6" width="14" height="14"/>' + T(420, 18, "LSTM", "sm", "start")) },

dl_embedvec:{ t:"Embeddings turn text into vectors, and cosine measures the angle", cap:"A schematic in two dimensions (the real vectors in the code have eight). The query shares no word with the car document, yet its vector points the same way after training. Values are from the code: +0.99, -0.45 and -0.17.",
  svg:S("dl11", 270, "Vectors from the origin: the query and the car document point almost the same way, the cooking document points the opposite side, the money document points away to the lower right",
  '<path class="ln" d="M40 135 L360 135" opacity="0.4"/><path class="ln" d="M200 20 L200 250" opacity="0.4"/>' +
  '<path class="acc" d="M200 135 L291 93" marker-end="url(#dl11)"/><path class="stc" d="M200 135 L297 90" marker-end="url(#dl11)"/>' +
  '<path class="kac" d="M200 135 L156 49" marker-end="url(#dl11)"/><path class="dash" d="M200 135 L217 230" marker-end="url(#dl11)"/>' +
  T(236, 66, "query and car document", "sm", "start") + T(166, 40, "cooking document", "sm", "end") + T(224, 244, "money document", "sm", "start") +
  B(420, 30, 320, 56, "sp", ["Query", "automobile garage repair"]) +
  B(420, 100, 320, 40, "okf", ["engine brake mechanic", "cosine +0.99"], false) +
  B(420, 154, 320, 40, "ka", ["oven flour chef", "cosine -0.45"], false) +
  B(420, 208, 320, 40, "fill", ["loan interest tax", "cosine -0.17"], false)) },

dl_embedrag:{ t:"Where embeddings sit in search and RAG", cap:"Documents and queries go through the same encoder. Documents are embedded once and stored in a vector index; each query is embedded at request time, compared by cosine similarity, and the top matches are placed in the agent's prompt. The memory topics build this part.",
  svg:S("dl12", 250, "Index time: documents go through the encoder into a vector index. Query time: the query goes through the same encoder, nearest vectors are fetched from the index and passed to the agent as context",
  T(20, 24, "Index time (once)", "b", "start") +
  B(20, 36, 150, 56, "box", ["Documents", "chunks of text"]) + B(240, 36, 150, 56, "pr", ["Encoder", "text to vector"]) + B(460, 36, 280, 56, "okf", ["Vector index", "one vector per chunk"]) +
  A("dl12", "M170 64 L238 64") + A("dl12", "M390 64 L458 64") +
  T(20, 134, "Query time (every request)", "b", "start") +
  B(20, 146, 150, 56, "box", ["User query", "a question"]) + B(240, 146, 150, 56, "pr", ["Same encoder", "text to vector"]) + B(460, 146, 130, 56, "sp", ["Nearest by", "cosine"]) + B(610, 146, 130, 56, "ka", ["Agent prompt", "top matches"]) +
  A("dl12", "M170 174 L238 174") + A("dl12", "M390 174 L458 174") + A("dl12", "M590 174 L608 174") +
  A("dl12", "M600 94 L560 144", "dash") +
  T(380, 232, "the same encoder on both sides is what makes the vectors comparable", "sm", "middle")) }

});
