/* mlbasics: machine learning foundations, original drawings */
Object.assign(FIGS, {

mlb_vectors:{ t:"Similar meaning, similar direction", cap:"Cosine similarity compares the angle between two vectors, not their length. The angles here are drawn to match the cosines printed by the code (cosine 0.987 is about 9 degrees, 0.88 about 28 degrees, 0.073 about 86 degrees). The real vectors have four numbers, so this flat picture is only an illustration.",
  svg:(function(){
    var ox = 90, oy = 250, L = 190, deg = {invoice:15, payment:24, refund:43, banana:101}, s = "";
    function tip(a, l){ var r = a * Math.PI / 180; return [ox + l * Math.cos(r), oy - l * Math.sin(r)]; }
    var col = {invoice:"acc", payment:"stc", refund:"kac", banana:"ln"}, cls = {invoice:"tA", payment:"tS", refund:"tK", banana:""};
    var ids = "mv1", i, k, p, m;
    s += '<path class="ln" d="M' + ox + ' ' + oy + ' L' + (ox + 300) + ' ' + oy + '"/>';
    for (k in deg){
      p = tip(deg[k], k === "refund" ? 150 : (k === "banana" ? 140 : L));
      s += '<path class="' + col[k] + '" d="M' + ox + ' ' + oy + ' L' + p[0].toFixed(1) + ' ' + p[1].toFixed(1) + '" marker-end="url(#' + ids + ')"/>';
    }
    p = tip(15, 120); s += '<path class="dash" d="M' + ox + ' ' + (oy + 14) + ' L' + (ox + 120) + ' ' + (oy + 14) + '"/>';
    s += T(ox + 130, oy + 18, "same direction, shorter: cosine stays 1", "sm", "start");
    p = tip(15, L); s += T(p[0] + 10, p[1] + 2, "invoice", "b tA", "start");
    p = tip(24, L); s += T(p[0] + 10, p[1] - 2, "payment", "b tS", "start");
    p = tip(43, 150); s += T(p[0] - 8, p[1] - 6, "refund", "b tK", "end");
    p = tip(101, 140); s += T(p[0] + 10, p[1] + 4, "banana", "b", "start");
    s += B(430, 40, 310, 170, "box", [""]) + T(585, 66, "Cosine with \"invoice\"", "b", "middle");
    s += T(450, 90, "invoice", "", "start") + T(720, 90, "1.000", "b", "end");
    s += T(450, 120, "payment", "", "start") + T(720, 120, "0.987", "b", "end");
    s += T(450, 150, "refund", "", "start") + T(720, 150, "0.880", "b", "end");
    s += T(450, 180, "banana", "", "start") + T(720, 180, "0.073", "b", "end");
    s += T(585, 238, "1 = same direction, 0 = unrelated", "sm", "middle");
    return '<svg class="dg" viewBox="0 0 760 280" role="img" aria-label="Four arrows from one point: invoice, payment and refund point in similar directions and banana points far away; a table lists cosine similarity to invoice as 1.0, 0.987, 0.88 and 0.073">' + MK(ids) + s + '</svg>';
  })() },

mlb_bayes:{ t:"Bayes rule as counting", cap:"Take 10,000 records, 1% of them bad. A check flags 95% of bad records and 5% of good ones. Of the 590 flagged records only 95 are truly bad, so a flag means about a 16% chance of a bad record. These are the numbers used by the code.",
  svg:S("mb1", 300, "10,000 records split into 100 bad and 9,900 fine; 95 of the bad and 495 of the fine are flagged; 95 of 590 flagged records are bad, about 16 percent",
  B(280, 20, 200, 44, "box", ["10,000 records"]) +
  B(120, 110, 200, 52, "ka", ["100 bad", "1% of records"]) + B(440, 110, 200, 52, "sp", ["9,900 fine", "99% of records"]) +
  A("mb1", "M340 64 L240 108") + A("mb1", "M420 64 L520 108") +
  B(120, 205, 200, 52, "ka", ["95 flagged", "95% of the bad ones"]) + B(440, 205, 200, 52, "sp", ["495 flagged", "5% of the fine ones"]) +
  A("mb1", "M220 162 L220 203") + A("mb1", "M540 162 L540 203") +
  T(380, 281, "95 truly bad out of 590 flagged = 0.161. Few bad records exist, so most flags are false alarms.", "sm", "middle")) },

mlb_descent:{ t:"Gradient descent: walk downhill", cap:"The loss (the error) depends on a parameter w. At each step the algorithm measures the slope and moves w a little way against it. The step size is the learning rate. Near the bottom the slope is small, so the steps shrink.",
  svg:(function(){
    var s = "", ids = "mc1", pts = [], x, y, i;
    var f = function(x){ return 235 - 205 * Math.pow((x - 400) / 300, 2); };
    var d = "M100 " + f(100).toFixed(1);
    for (x = 110; x <= 700; x += 10) d += " L" + x + " " + f(x).toFixed(1);
    s += '<path class="ln" d="M80 250 L720 250"/><path class="ln" d="M80 250 L80 20"/>' + '<path class="acc" d="' + d + '"/>';
    var xs = [130, 230, 310, 360, 385];
    for (i = 0; i < xs.length; i++){ pts.push([xs[i], f(xs[i])]); }
    for (i = 0; i < pts.length; i++){
      s += '<circle cx="' + pts[i][0] + '" cy="' + pts[i][1].toFixed(1) + '" r="6" class="sp"/>';
      if (i < pts.length - 1) s += A(ids, "M" + (pts[i][0] + 8) + " " + (pts[i][1] - 10).toFixed(1) + " L" + (pts[i + 1][0] - 4) + " " + (pts[i + 1][1] - 14).toFixed(1), "kac");
    }
    s += T(158, pts[0][1] - 14, "start", "sm", "start") + T(385, 270, "best w", "b", "middle") + T(400, 288, "(slope is zero)", "sm", "middle");
    s += T(720, 270, "parameter w", "sm", "end") + T(70, 30, "loss", "sm", "end");
    s += B(480, 40, 250, 92, "box", ["Each step", "w = w - learning_rate * slope"]);
    s += T(605, 114, "big slope: big step; small slope: small step", "sm", "middle");
    return '<svg class="dg" viewBox="0 0 760 300" role="img" aria-label="A bowl-shaped loss curve with five points stepping down toward the minimum, steps getting smaller">' + MK(ids) + s + '</svg>';
  })() },

mlb_loop:{ t:"Training and inference", cap:"Training uses labelled examples to find the parameters. Inference uses the finished model on new input. Hyperparameters are chosen by a person before training and are not learned. Everything an agent does with a model is inference.",
  svg:S("ml1", 280, "Training: labelled examples and a learning algorithm produce a model with parameters. Inference: new input goes through the model to give a prediction. Hyperparameters are set by a person before training",
  T(20, 24, "Training (slow, once, or on a schedule)", "b", "start") +
  B(20, 40, 150, 56, "box", ["Examples", "inputs + labels"]) + B(235, 40, 160, 56, "sp", ["Learning algorithm", "reduces the loss"]) + B(460, 40, 170, 56, "okf", ["Model", "learned parameters"]) +
  A("ml1", "M170 68 L233 68") + A("ml1", "M395 68 L458 68") +
  B(235, 130, 160, 44, "ka", ["Hyperparameters", "chosen by us"]) + A("ml1", "M315 130 L315 98", "dash") +
  T(20, 214, "Inference (fast, every request)", "b", "start") +
  B(20, 226, 150, 44, "box", ["New input"]) + B(235, 226, 160, 44, "okf", ["Model", "parameters fixed"]) + B(460, 226, 170, 44, "box", ["Prediction"]) +
  A("ml1", "M170 248 L233 248") + A("ml1", "M395 248 L458 248") + A("ml1", "M545 98 L545 130 L315 130", "dash") + A("ml1", "M545 130 L545 222", "dash")) },

mlb_models:{ t:"Tree, forest and boosting", cap:"A decision tree asks a chain of yes/no questions. A random forest trains many different trees on resampled data and averages them. Gradient boosting trains small trees one after another, each fitted to the errors left by the trees before it.",
  svg:S("mm1", 300, "A single decision tree with three questions; a random forest of several trees whose answers are averaged; gradient boosting with trees in a sequence each correcting the previous",
  T(125, 24, "Decision tree", "b", "middle") + T(380, 24, "Random forest", "b", "middle") + T(635, 24, "Gradient boosting", "b", "middle") +
  B(75, 40, 100, 40, "sp", ["x1 < 3?"]) + B(25, 120, 90, 40, "box", ["x2 < 5?"]) + B(135, 120, 90, 40, "box", ["class A"]) +
  B(5, 200, 70, 36, "okf", ["A"]) + B(85, 200, 70, 36, "ka", ["B"]) +
  A("mm1", "M110 80 L70 118") + A("mm1", "M140 80 L170 118") + A("mm1", "M60 160 L40 198") + A("mm1", "M80 160 L110 198") +
  B(280, 40, 70, 40, "sp", ["tree 1"]) + B(360, 40, 70, 40, "sp", ["tree 2"]) + B(440, 40, 70, 40, "sp", ["tree 3"]) +
  T(380, 106, "each tree sees resampled rows", "sm", "middle") + T(380, 122, "and a random subset of columns", "sm", "middle") +
  A("mm1", "M315 126 L355 160") + A("mm1", "M395 126 L395 158") + A("mm1", "M475 126 L440 160") +
  B(300, 162, 160, 44, "okf", ["Average / vote", "the final answer"]) +
  B(555, 40, 70, 40, "sp", ["tree 1"]) + B(640, 40, 70, 40, "sp", ["tree 2"]) + B(555, 120, 70, 40, "sp", ["tree 3"]) + B(640, 120, 70, 40, "sp", ["..."]) +
  A("mm1", "M625 60 L638 60") + A("mm1", "M675 80 L590 118", "dash") + A("mm1", "M625 140 L638 140") +
  B(560, 200, 150, 44, "okf", ["Sum of all trees", "small steps each"]) + A("mm1", "M635 160 L635 198", "dash") +
  T(380, 280, "forest: trees are independent and run in parallel; boosting: each tree depends on the one before", "sm", "middle")) },

mlb_overfit:{ t:"Overfitting shows up as a gap", cap:"Decision trees of growing depth on noisy data (10% of labels flipped). Training accuracy climbs to 1.0 because the tree memorises the noise. Five-fold cross-validated accuracy stays near 0.77 to 0.79 and then falls. The numbers are those printed by the code.",
  svg:(function(){
    var X0 = 90, X1 = 700, Y0 = 250, Y1 = 40, d = [1, 2, 3, 5, 8, 12, 20];
    var tr = [0.802, 0.812, 0.860, 0.930, 0.983, 0.998, 1.0], cv = [0.772, 0.762, 0.777, 0.783, 0.785, 0.768, 0.773];
    var px = function(i){ return X0 + 20 + i * (X1 - X0 - 40) / 6; }, py = function(v){ return Y0 - (v - 0.74) / 0.27 * (Y0 - Y1); };
    var s = '<path class="ln" d="M' + X0 + ' ' + Y0 + ' L' + X1 + ' ' + Y0 + '"/><path class="ln" d="M' + X0 + ' ' + Y0 + ' L' + X0 + ' ' + Y1 + '"/>', i, a = "", b = "";
    [0.75, 0.80, 0.85, 0.90, 0.95, 1.0].forEach(function(v){ s += '<path class="dash" d="M' + X0 + ' ' + py(v).toFixed(1) + ' L' + X1 + ' ' + py(v).toFixed(1) + '" opacity="0.35"/>' + T(X0 - 8, py(v) + 4, v.toFixed(2), "sm", "end"); });
    for (i = 0; i < 7; i++){ a += (i ? " L" : "M") + px(i).toFixed(1) + " " + py(tr[i]).toFixed(1); b += (i ? " L" : "M") + px(i).toFixed(1) + " " + py(cv[i]).toFixed(1); s += T(px(i), Y0 + 18, d[i], "sm", "middle"); }
    s += '<path class="kac" d="' + a + '"/><path class="acc" d="' + b + '"/>';
    for (i = 0; i < 7; i++) s += '<circle cx="' + px(i).toFixed(1) + '" cy="' + py(tr[i]).toFixed(1) + '" r="4" class="ka"/><circle cx="' + px(i).toFixed(1) + '" cy="' + py(cv[i]).toFixed(1) + '" r="4" class="sp"/>';
    s += T(px(6) - 8, py(1.0) - 8, "training accuracy", "b tK", "end") + T(px(4), py(0.785) + 24, "cross-validated accuracy", "b tA", "middle");
    s += T(X1, Y0 + 38, "tree depth (more depth = more complex model)", "sm", "end") + T(X0 - 8, Y1 - 12, "accuracy", "sm", "end");
    s += '<path class="ln" d="M' + px(6).toFixed(1) + ' ' + (py(1.0) + 6).toFixed(1) + ' L' + px(6).toFixed(1) + ' ' + (py(0.773) - 6).toFixed(1) + '"/>' + T(px(6) + 8, (py(1.0) + py(0.773)) / 2, "gap 0.23", "b", "start");
    return '<svg class="dg" viewBox="0 0 760 300" role="img" aria-label="Line chart of tree depth against accuracy: training accuracy rises from 0.80 to 1.0 while cross-validated accuracy stays between 0.76 and 0.79">' + s + '</svg>';
  })() },

mlb_confusion:{ t:"Reading a confusion matrix", cap:"The random forest on 143 held-out tumours from the breast cancer dataset (class 1 = benign is the positive class). Precision asks: of the cases the model called positive, how many were right? Recall asks: of the real positives, how many did the model find?",
  svg:S("mc2", 280, "Confusion matrix with 49 true negatives, 4 false positives, 4 false negatives and 86 true positives, and the formulas for precision and recall",
  T(230, 28, "predicted 0 (malignant)", "b", "middle") + T(380, 28, "predicted 1 (benign)", "b", "middle") + 
  T(105, 94, "true 0", "b", "end") + T(105, 156, "true 1", "b", "end") +
  B(160, 40, 140, 80, "okf", ["49", "true negative"]) + B(310, 40, 140, 80, "sp", ["4", "false positive"]) +
  B(160, 126, 140, 80, "sp", ["4", "false negative"]) + B(310, 126, 140, 80, "okf", ["86", "true positive"]) +
  B(500, 40, 240, 70, "box", ["Precision = TP / (TP + FP)", "86 / 90 = 0.956"]) + B(500, 126, 240, 80, "box", ["Recall = TP / (TP + FN)", "86 / 90 = 0.956", "how many real positives were found"]) +
  T(305, 240, "green cells are right, orange cells are the two kinds of mistake", "sm", "middle") +
  T(305, 262, "which mistake costs more decides which number to push", "sm", "middle")) },

mlb_embedpath:{ t:"From pixels to a small vector", cap:"Each digit image is 64 numbers. PCA compresses the 64 numbers to 10 that keep about 74% of the variation. k-means groups the images without seeing labels. Nearest neighbours in the compressed space find similar images. Embeddings and vector search use the same idea with learned vectors.",
  svg:S("me1", 250, "A digit image of 64 pixel numbers is compressed by PCA to 10 numbers; k-means groups the vectors into clusters and nearest-neighbour search finds similar images; embeddings and vector search follow the same idea",
  B(20, 50, 150, 70, "box", ["Image", "8 x 8 = 64 numbers", "1,797 images"]) + B(230, 50, 150, 70, "pr", ["PCA", "64 numbers to 10", "keeps 0.738 of variance"]) +
  B(440, 20, 170, 56, "sp", ["k-means", "10 groups, no labels"]) + B(440, 100, 170, 56, "okf", ["Nearest neighbours", "closest images"]) +
  A("me1", "M170 85 L228 85") + A("me1", "M380 70 L438 52") + A("me1", "M380 100 L438 128") +
  B(650, 50, 100, 70, "ka", ["Vector", "search"]) + A("me1", "M610 128 L648 100", "dash") + A("me1", "M610 52 L648 72", "dash") +
  B(20, 180, 720, 52, "fill", ["Same idea, learned instead of computed: a model turns text into a vector, close vectors mean similar meaning", "see Memory, embeddings and vector search"], false)) },

mlb_workflow:{ t:"A machine learning pipeline is a data pipeline", cap:"The same shape as a data pipeline: tables go in, a feature table comes out, and a model is trained from it. The main new risk is that the feature code at training time and at serving time must be the same code on data of the same shape.",
  svg:S("mw1", 330, "Source tables flow through cleaning into a feature table, are split by time, a model is trained and evaluated, registered, and served either in batch or online; the same feature code feeds training and serving; monitoring watches inputs and outputs",
  B(10, 40, 110, 56, "box", ["Source", "tables"]) + B(150, 40, 110, 56, "pr", ["Clean", "and join"]) + B(290, 40, 120, 56, "sp", ["Feature table", "columns = features"]) + B(440, 40, 100, 56, "pr", ["Split", "by time"]) + B(570, 40, 90, 56, "sp", ["Train", "and score"]) + B(680, 40, 70, 56, "okf", ["Model"]) +
  A("mw1", "M120 68 L148 68") + A("mw1", "M260 68 L288 68") + A("mw1", "M410 68 L438 68") + A("mw1", "M540 68 L568 68") + A("mw1", "M660 68 L678 68") +
  B(440, 170, 140, 56, "okf", ["Batch scoring", "a scheduled job"]) + B(610, 170, 140, 56, "okf", ["Online serving", "an API call"]) +
  A("mw1", "M715 98 L715 168") + A("mw1", "M715 98 L560 168", "dash") +
  B(290, 170, 120, 56, "ka", ["Same feature", "code and meaning"]) + A("mw1", "M350 98 L350 168", "dash") + A("mw1", "M410 198 L438 198", "dash") +
  B(10, 270, 740, 44, "fill", ["Monitoring: input drift, missing values, prediction distribution, accuracy once labels arrive"], false) +
  A("mw1", "M510 226 L510 268", "dash") + A("mw1", "M680 226 L680 268", "dash")) },

mlb_leak:{ t:"Leakage: the test set must stay unseen", cap:"Labels here are pure noise, so the honest score is about 0.5. Choosing the 20 best of 2,000 features on all rows before cross-validation scored 0.78, a false result. Doing the selection inside a pipeline, refitted on each training fold, scored 0.59 in this run.",
  svg:S("ml2", 270, "Leaky path: select features using all rows then cross-validate, scoring 0.78. Correct path: split first, select features inside each training fold, scoring 0.59",
  T(20, 24, "Leaky: the test rows helped pick the features", "b tK", "start") +
  B(20, 36, 150, 52, "box", ["All 100 rows"]) + B(215, 36, 170, 52, "ka", ["Pick 20 best features", "looked at every label"]) + B(430, 36, 150, 52, "box", ["Cross-validate"]) + B(625, 36, 125, 52, "ka", ["Score 0.78", "too good"]) +
  A("ml2", "M170 62 L213 62") + A("ml2", "M385 62 L428 62") + A("ml2", "M580 62 L623 62") +
  T(20, 140, "Correct: every step is learned on training rows only", "b tS", "start") +
  B(20, 152, 150, 52, "box", ["All 100 rows"]) + B(215, 152, 170, 52, "okf", ["Split first", "train fold, test fold"]) + B(430, 152, 150, 52, "okf", ["Pipeline: select,", "then fit, per fold"]) + B(625, 152, 125, 52, "okf", ["Score 0.59", "near a coin flip"]) +
  A("ml2", "M170 178 L213 178") + A("ml2", "M385 178 L428 178") + A("ml2", "M580 178 L623 178") +
  T(380, 248, "any step that learns from data (scaling, imputing, selecting) belongs inside the pipeline", "sm", "middle")) }

});
