This section is for data engineers who will not tune models but who build everything around them: the feature pipelines that turn raw tables into model inputs, the jobs that train at scale, the batch jobs that score millions of rows, and the checks that keep training and production consistent. It assumes you know DataFrames and the execution model from the earlier sections, and that you have read [Code organization, CI/CD and orchestration](#codeorg) so that "a job that runs on a schedule and writes a table" is familiar. No statistics background is needed; the vocabulary is introduced as it appears.

**What you will be able to do afterwards**

- Explain Transformer, Estimator, Pipeline and PipelineModel, and say why you save the whole fitted pipeline and not just the classifier.
- Build a feature pipeline with `StringIndexer`, `OneHotEncoder`, `VectorAssembler` and a scaler, and handle categories that were never seen in training.
- Decide when to train with MLlib, when to pull a sample to one machine, and when to use `TorchDistributor` or the DeepSpeed distributor.
- Score a large table with a model trained elsewhere using `predict_batch_udf`, loading the model once per worker.
- Build a training set with a point-in-time correct join and explain training/serving skew and leakage.
- Say what changes when Spark ML runs through Spark Connect, and when a graph workload needs GraphFrames.

**The big picture.** A model is only a function from a feature vector to a number. Almost every production failure around models is a data failure: the vector was built one way in training and another way in production, the labels were joined to features from the future, or the model file on disk is not the one the job thinks it loaded. The data engineer owns those seams. Spark helps in four places: `pyspark.ml` for preprocessing and classical models on big tables, distributors for deep-learning training, pandas UDFs for scoring, and joins for building trustworthy training sets.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** Feature stores, model registries and ML platforms as a whole system are covered in the [Data Engineering course](index.html#aiml). This section stays on what Spark itself does.

## Building features and models

A model is trained once and used many times, and the two uses must see identical inputs. The first group is about making that guarantee structural instead of a matter of discipline. Spark's answer is the pipeline: a list of steps that is fitted once and then replayed unchanged.

The second topic in the group goes one level down, to the individual feature steps and to what happens to a fitted pipeline afterwards: saving, loading, versioning and tracking runs.

### Transformers, Estimators and `Pipeline`

::: plain
Think of a recipe card system. A **Transformer** is a step that follows fixed instructions, such as "convert to lowercase". An **Estimator** is a step that must first taste the ingredients to write its own instructions, such as "scale every number by the average you saw". Calling `fit()` is the tasting. The finished, written-down instructions are a model, and a **Pipeline** is the whole recipe book that you can hand to a different kitchen.
:::

`pyspark.ml` is the DataFrame-based machine-learning library of Spark. It has three core abstractions.

- A **Transformer** has `transform(df)`, which returns a new DataFrame with extra columns. `VectorAssembler` is one. A fitted model is also a Transformer: a trained classifier adds `rawPrediction`, `probability` and `prediction` columns.
- An **Estimator** has `fit(df)`, which learns something from the data and returns a Transformer. `StringIndexer` learns which string maps to which number; `StandardScaler` learns means and standard deviations; `LogisticRegression` learns coefficients.
- A **Pipeline** is itself an Estimator holding an ordered list of stages. `fit(df)` returns a **PipelineModel**, which is a Transformer holding only fitted stages.

[[fig:mllib_pipeline]]

The `fit` call walks the stages in order. For a Transformer stage it simply applies it. For an Estimator stage it fits it on the DataFrame as transformed by all earlier stages, stores the resulting model, and applies that model to produce the input of the next stage. Fitting therefore triggers real Spark jobs (a pass to count categories, a pass to compute means), but `transform` stays lazy: it only extends the logical plan with projections, so the whole PipelineModel becomes part of one query that Catalyst optimises.

```python
stages = [
    StringIndexer(inputCols=["country", "device"], outputCols=["c_i", "d_i"], handleInvalid="keep"),
    OneHotEncoder(inputCols=["c_i", "d_i"], outputCols=["c_v", "d_v"]),
    VectorAssembler(inputCols=["c_v", "d_v", "sessions", "spend"], outputCol="raw"),
    StandardScaler(inputCol="raw", outputCol="features"),
    LogisticRegression(featuresCol="features", labelCol="churned"),
]
model = Pipeline(stages=stages).fit(train)
model.write().overwrite().save("/models/churn/v12")        # whole pipeline, not just the classifier
scored = PipelineModel.load("/models/churn/v12").transform(new_df)
# unseen country "FR" and device "tv" -> c_i=3.0, d_i=2.0 (the extra "keep" bucket); prediction=0.0
```

On Spark 4.3.0 the fitted stages are `StringIndexerModel`, `OneHotEncoderModel`, `VectorAssembler`, `StandardScalerModel` and `LogisticRegressionModel`; the indexer's `labelsArray` shows what it learned (for example `['IN', 'DE', 'US']`, ordered by frequency). Saving the whole PipelineModel is what makes training and scoring identical: the category mapping and the scaling constants travel with the classifier.

Three habits keep pipelines healthy:

1. **Fit on training data only.** Fitting a scaler on the full table before splitting leaks test statistics into training. Split first, fit the pipeline on the training part, then call `transform` on the rest.
2. **Keep the raw columns in the pipeline.** The pipeline starts from the raw table columns and ends at features. Do not hand-build intermediate tables that scoring would have to recreate.
3. **Put the label outside the transform path.** At scoring time the label does not exist, so no stage may read it. Only the final Estimator takes `labelCol`.

> **Pitfall:** `Pipeline.fit()` does not mutate the pipeline. It returns a new PipelineModel. Reusing the original Pipeline object for scoring raises an error, because it has no fitted stages.

> **Tip:** Name output columns after what they mean (`country_idx`, `country_vec`), not `out1`, `out2`. Pipeline stages chain by column name, and a wrong name fails late with an analysis error that mentions a column and not the stage.

::: deeper
**The class hierarchy.** In `pyspark.ml.base`, `Transformer`, `Estimator` and `Model` extend a common `Params` mixin that stores parameters with defaults, documentation and validation. `Pipeline` and `PipelineModel` live in `pyspark.ml.pipeline`. Most Python classes are thin wrappers (`JavaEstimator`, `JavaModel`) around the Scala implementation: `fit` builds the JVM object, copies parameters over and calls the Scala `fit`. That is why a pipeline runs at JVM speed and why custom Python stages need `DefaultParamsReadable` and `DefaultParamsWritable` to be saved.

**Caching and `fit`.** Iterative algorithms such as logistic regression and gradient-boosted trees scan the training data once per iteration. The ML library persists its input when the DataFrame is not already cached (the `handlePersistence` behaviour in the Scala code), but you can often do better by caching the already-transformed feature DataFrame explicitly: `features = prep_model.transform(train).cache()`, then fit the final estimator on it. This avoids re-running indexing and scaling on every iteration.

> **Interview:** "Why do you serialise a PipelineModel and not just the model?" A strong answer: the classifier is only the last step. Its coefficients make sense only for the exact vector layout produced by the indexer, encoder, assembler and scaler. If scoring rebuilds those steps independently, any difference in category order, scaling constants or handling of unseen values silently changes the input to the same coefficients and the predictions are wrong without any error. The PipelineModel carries the fitted state with it, so the training and scoring paths are the same object.
:::

::: check
?? What is the difference between an Estimator and a Transformer, and which one is a trained model?
An Estimator learns from data through `fit()` and returns a Transformer. A Transformer maps a DataFrame to a new DataFrame through `transform()`. A trained model is a Transformer.

?? A teammate scales the whole table, splits it into train and test, then fits the model. What is wrong?
The scaler's mean and standard deviation were computed using test rows, which leaks test information into training. Split first and fit the pipeline, including the scaler, on the training part only.

?? Why is `fit()` expensive but `transform()` cheap to define?
`fit()` runs Spark jobs over the data to learn state. `transform()` only adds projections to the logical plan and runs when an action needs the result.
:::

::: resources
- Docs: [MLlib guide](https://spark.apache.org/docs/latest/ml-guide.html) · official guide to the DataFrame-based API and its pipeline concepts
- Docs: [ML Pipelines](https://spark.apache.org/docs/latest/ml-pipeline.html) · Transformer, Estimator, Pipeline and parameter handling in detail
- Docs: [Feature extraction, transformation and selection](https://spark.apache.org/docs/latest/ml-features.html) · every built-in feature transformer with examples
- Docs: [Model selection and tuning](https://spark.apache.org/docs/latest/ml-tuning.html) · `CrossValidator`, `TrainValidationSplit` and parallelism
- Paper: [MLlib: Machine Learning in Apache Spark](https://arxiv.org/abs/1505.06807) · the design paper for the library
- Repo: [pyspark/ml/pipeline.py](https://github.com/apache/spark/blob/master/python/pyspark/ml/pipeline.py) · how `fit` and `transform` walk the stages
:::

### Feature transformers, persistence and tracking

::: plain
Models understand only lists of numbers. Feature transformers are the translation desk: they turn a country name into a number, a number into a standard scale, and a dozen separate columns into one list. Once the translation rules are learned they are written into a file, and that file needs a label and a history, just like any other release you ship.
:::

Four transformers cover most tabular work.

| Stage | Kind | Learns on `fit` | Output |
| --- | --- | --- | --- |
| `StringIndexer` | Estimator | frequency-ordered list of distinct values per column | a double index per value (0.0 is the most frequent) |
| `OneHotEncoder` | Estimator | number of categories per index column | a sparse vector, one slot per category |
| `VectorAssembler` | Transformer | nothing | one vector column from numeric, boolean and vector columns |
| `StandardScaler` | Estimator | mean and standard deviation per vector slot | the scaled vector |

**`StringIndexer`.** It sorts values by frequency (`stringOrderType` defaults to `frequencyDesc`) and assigns 0, 1, 2 and so on. The setting `handleInvalid` decides what happens at scoring time when a value was never seen: `error` (the default) fails the job, `skip` drops the row, and `keep` puts the value in one extra bucket whose index equals the number of known labels. For a production scoring job `keep` is almost always the right choice, because a new country should produce a degraded prediction and not a failed batch. Dropping rows silently with `skip` loses data and is a trap for row counts.

**`OneHotEncoder`.** Index 2 does not mean "twice index 1", but a linear model would treat it that way if you passed the raw index. One-hot encoding replaces the index with a vector that has a single 1. By default `dropLast=True` drops the last category to avoid perfectly correlated columns; with `handleInvalid="keep"` an extra slot is added for unseen values. Tree-based models handle indices directly and do not need encoding.

**`VectorAssembler`.** Algorithms in `pyspark.ml` take a single vector column, usually called `features`. The assembler concatenates numeric, boolean and vector columns. It has its own `handleInvalid` (`error`, `skip`, `keep`) for null and NaN values, and it fails by default when it meets a null. Decide the null policy on purpose: impute with `Imputer` (mean, median or mode learned on training data) or let the assembler keep NaN for algorithms that tolerate it.

**Scalers.** `StandardScaler` (zero mean, unit variance, `withMean` is off by default because it destroys sparsity), `MinMaxScaler` and `MaxAbsScaler` rescale each slot. Linear models, logistic regression with regularisation and distance-based models need scaling. Tree ensembles do not.

> **Pitfall:** A pipeline that scales a sparse one-hot vector with `withMean=True` turns it into a dense vector of the same width. With 100,000 categories that is a memory explosion on the driver and executors. Leave `withMean` off for sparse input.

**Persistence.** `model.write().overwrite().save(path)` writes a directory: a JSON metadata file per stage with the class name, the parameters and the Spark version, plus Parquet files with learned data (for example the indexer's labels or the classifier's coefficients). `PipelineModel.load(path)` reads it back, including through `pyspark.ml.util.MLReader`. The path can be local, HDFS or an S3-compatible bucket such as MinIO. Because the format is Spark's own, a saved pipeline loads in Spark but not in scikit-learn or a low-latency JVM-free service. For low-latency serving teams often export a trained model to a different format (for example ONNX) and keep the Spark pipeline for batch jobs only.

**Versioning and tracking.** A saved directory is just files, so versioning is a process. Three rules make it safe:

1. **Immutable paths.** Write to a new versioned path (`/models/churn/v12`) and never overwrite one that a job may be reading.
2. **A run record.** Store with each model the training table snapshot (for example an Iceberg snapshot id), the code revision, the parameters and the evaluation metrics.
3. **A pointer, not a path, in jobs.** Scoring jobs read "the current model" from a registry entry and log which version they used in their output.

MLflow is the usual open-source tool for this. A training job opens a run, logs parameters and metrics with `mlflow.log_param` and `mlflow.log_metric`, and logs the model with the Spark flavour (`mlflow.spark.log_model`). The Model Registry then gives each registered model numbered versions and aliases such as `champion`, so a scoring job loads `models:/churn@champion` and a promotion is an alias move, not a code change. For the platform view of registries, see the [Data Engineering course](index.html#aiml).

::: deeper
**What is inside a saved stage.** For `StringIndexerModel` the layout is `stages/0_StringIndexer_<uid>/metadata/part-00000` (JSON with `class`, `timestamp`, `sparkVersion`, `uid`, `paramMap`) and `data/` (Parquet with `labelsArray`). The `uid` suffix lets two stages of the same class coexist in one pipeline. Metadata records the Spark version that wrote it, which is what you inspect when a model refuses to load after an upgrade.

**Dense versus sparse.** `VectorAssembler` emits a sparse or dense `Vector` per row, whichever is smaller. A million-column one-hot vector with a handful of non-zero entries costs a handful of numbers per row when sparse. Converting to a pandas or NumPy array for scoring with a Python library can silently densify it and exhaust memory. Check `features.size` before scoring.

> **Interview:** "A scoring job started failing after a new country appeared. What happened and how do you prevent it?" The `StringIndexer` in the saved pipeline used `handleInvalid="error"`, and the new value is not in its labels. Prevention: set `handleInvalid="keep"` so unseen values go to a reserved bucket, monitor the share of rows in that bucket as a data-drift signal, and retrain on a schedule so new categories get their own index.
:::

::: check
?? What does `handleInvalid="keep"` do in a `StringIndexer` and what does `skip` do?
`keep` assigns unseen values to an extra index equal to the number of known labels. `skip` drops the rows that contain unseen values, which silently lowers row counts.

?? Why one-hot encode an index before a linear model?
The index is an arbitrary label, but a linear model treats it as a magnitude. One-hot encoding gives each category its own weight.

?? Why write each model version to a new path?
A scoring job may be reading the old path; overwriting it changes results mid-run and destroys the ability to roll back.
:::

::: resources
- Docs: [Feature transformers](https://spark.apache.org/docs/latest/ml-features.html) · parameters and examples for the indexer, encoder, assembler and scalers
- Docs: [ML persistence](https://spark.apache.org/docs/latest/ml-pipeline.html#ml-persistence-saving-and-loading-pipelines) · saving and loading pipelines and the compatibility rules
- Docs: [MLflow tracking](https://mlflow.org/docs/latest/ml/tracking/) · runs, parameters, metrics and artefacts
- Docs: [MLflow Model Registry](https://mlflow.org/docs/latest/ml/model-registry/) · versions, aliases and stage promotion
- Repo: [StringIndexer.scala](https://github.com/apache/spark/blob/master/mllib/src/main/scala/org/apache/spark/ml/feature/StringIndexer.scala) · ordering and `handleInvalid` logic
:::

## Training and scoring at scale

Two jobs touch the model and they have opposite shapes. Training reads a table, repeats many passes over it and produces one small artefact. Scoring reads a table once, applies the artefact to every row and produces a table as big as its input. Training is hard to parallelise and usually small enough to need little parallelism; scoring parallelises perfectly and is where Spark earns its keep.

The first topic is about choosing where training runs. The second is the scoring job, which is the part of ML that a data engineer most often owns end to end.

### Training at scale or on one node

::: plain
Teaching one student takes a tutor, not a stadium. Teaching a model is similar: most models are small enough to learn on one strong machine, as long as that machine is fed well. Spark helps when the data to learn from is too large for one machine, or when the training itself must be shared across many GPUs. For everything else, Spark's job is to prepare the data and hand a clean sample to a tutor.
:::

Teams pick one of four patterns. The choice depends on the algorithm family and on how large the training data really is.

| Pattern | Where training runs | Good for | Watch out for |
| --- | --- | --- | --- |
| Sample and train on one node | one machine, scikit-learn, XGBoost, LightGBM | most tabular problems; tens of GB after sampling and feature selection | the sample must be representative; Spark builds it, one node trains |
| MLlib estimators | executors, driven from the driver | logistic regression, linear regression, trees, ALS, k-means on tables too big for one node | fewer algorithms than the Python ecosystem; each iteration is a Spark job |
| `TorchDistributor` | Python training processes launched on executors | PyTorch and PyTorch Lightning training, single or multi-GPU | needs GPU-aware scheduling and data loading you design yourself |
| DeepSpeed distributor | `deepspeed` launcher on executors | very large models that need ZeRO sharding | same as above plus a DeepSpeed config |

**MLlib estimators.** They are distributed by data parallelism over the RDD or DataFrame partitions. Logistic regression with L-BFGS, for example, computes a gradient on every partition, sums the gradients with a `treeAggregate` and updates the coefficients on the driver; that is one Spark job per iteration. Costs follow directly: each iteration pays task launch and aggregation latency, so a table that fits in executor memory but is not cached becomes slow. Cache the prepared feature DataFrame and size the executors so that it fits.

**Sample and train on one node.** Often the right answer. If feature selection and aggregation have shrunk 2 TB of events to a 20 GB feature table, a single 64 GB machine trains a gradient-boosted model faster and with better libraries than a cluster. Spark's role is the heavy lifting: joins, windows, sampling and writing Parquet. Interviewers like to hear that distributed training is a cost you accept only when it is needed.

**`TorchDistributor`.** Introduced in Spark 3.4, it lets you run a PyTorch training function across the cluster without leaving Spark. It starts the training processes inside Spark tasks and sets up the environment variables that `torch.distributed` needs (rank, world size, master address). Because the processes must all start together and wait for each other, it uses Spark's **barrier execution mode**: either all tasks of the stage are scheduled at once or none run, and if one fails the whole stage is retried.

```python
from pyspark.ml.torch.distributor import TorchDistributor

def train(lr):                      # a normal PyTorch DDP training function
    import torch.distributed as dist
    dist.init_process_group("nccl")
    ...                             # build model, wrap in DistributedDataParallel, train, return metrics
    return {"loss": 0.12}

result = TorchDistributor(num_processes=4, local_mode=False, use_gpu=True).run(train, 1e-3)
```

`num_processes` is the number of training processes. With `local_mode=True` they run on the driver machine (one machine, several GPUs). With `local_mode=False` they are spread across executors, one process per task slot, which on a GPU cluster means each executor needs the GPU resources configured (`spark.executor.resource.gpu.amount`, `spark.task.resource.gpu.amount`). On Spark 4.3.0 the signature is `TorchDistributor(num_processes=1, local_mode=True, use_gpu=True)` and `run(train_object, *args, **kwargs)`; `train_object` can also be the path of a script.

**DeepSpeed distributor.** Added in Spark 3.5 as `DeepspeedTorchDistributor`, taking `numGpus`, `nnodes`, `localMode`, `useGpu` and `deepspeedConfig` (a path or a dictionary). It uses the DeepSpeed launcher so that models too big for one GPU are partitioned across workers (ZeRO stages). Reach for it only when a model does not fit otherwise.

> **Pitfall:** Distributed deep-learning training is limited by how fast data reaches the GPUs, not by Spark. Reading Parquet row by row through the DataFrame API into a PyTorch loader can starve the GPUs. Write the training set to a format and layout the training process can stream (sharded files on shared storage) and read it directly in the training function.

> **Tip:** Do not log everything from every rank. Have rank 0 write checkpoints and metrics to shared storage, and return only a small result from `run`.

::: deeper
**Barrier execution (SPIP SPARK-24374).** In barrier mode the scheduler launches all tasks of a stage only when it can place every one of them at the same time. Tasks can call `BarrierTaskContext.barrier()` to synchronise and `allGather` to exchange small values such as addresses. A stage with fewer free slots than tasks waits instead of running partially, which is why a busy cluster can make a distributed training job sit in "pending". Speculative execution is not used for barrier stages, and a single failed task restarts the whole stage.

**Where the data goes.** `TorchDistributor` ships the function, not the data. The function itself reads whatever it needs from storage; common patterns are a shared-filesystem set of shards or a converter library that materialises a Spark DataFrame to files and then streams them. Keep the function self-contained: it is pickled with `cloudpickle`, and imports at the top of the driver script are not guaranteed to exist inside the training process.

**GPU scheduling.** Spark 3.1 introduced stage-level scheduling with resource profiles, so the preparation stage can run on CPU executors and the training stage on GPU executors. Use `ResourceProfileBuilder` with `TaskResourceRequests` and `ExecutorResourceRequests`. Without it a GPU cluster is billed while a CPU-bound preparation stage runs.

**Failure shape.** A training failure typically surfaces as a barrier stage failure in the Spark UI with a Python traceback from one rank and "killed" messages from the others. Look at the first failing rank's stderr in the executor logs, not the last: the others fail only because the collective operation lost a participant.

> **Interview:** "When would you not use Spark to train?" A good answer: when the prepared data fits on one machine and the algorithm has a mature single-node implementation. Distributed training adds iteration latency, memory pressure from caching and operational cost, and Spark MLlib offers fewer algorithms. Use Spark to build the training table, sample or aggregate it, and train on one node. Choose MLlib when the data truly does not fit and the algorithm is supported, and `TorchDistributor` when the model is deep and needs several GPUs.
:::

::: check
?? Why does `TorchDistributor` rely on barrier execution?
All training processes must start together and communicate during training. Barrier mode schedules all tasks at the same time or none, and restarts the whole stage when one fails.

?? A prepared feature table is 15 GB. What is the cheapest sound training approach for a gradient-boosted model?
Write it to Parquet, load it on one machine and train there with a mature single-node library. A cluster adds cost without need.

?? What does `local_mode=True` mean in `TorchDistributor`?
The training processes run on the driver machine, using its GPUs, instead of being spread over executors.
:::

::: resources
- Docs: [TorchDistributor API](https://spark.apache.org/docs/latest/api/python/reference/api/pyspark.ml.torch.distributor.TorchDistributor.html) · parameters, local and distributed mode
- Docs: [DeepspeedTorchDistributor API](https://spark.apache.org/docs/latest/api/python/reference/api/pyspark.ml.deepspeed.deepspeed_distributor.DeepspeedTorchDistributor.html) · parameters for DeepSpeed training
- Docs: [Barrier execution mode settings](https://spark.apache.org/docs/latest/configuration.html#barrier-execution-mode) · `spark.barrier.sync.timeout` for `barrier()` calls (the scheduling rules are in the SPARK-24374 SPIP below)
- Docs: [Stage level scheduling](https://spark.apache.org/docs/latest/configuration.html#stage-level-scheduling-overview) · CPU stages and GPU stages in one application
- Docs: [SPARK-24374 Barrier execution](https://issues.apache.org/jira/browse/SPARK-24374) · the SPIP behind `TorchDistributor`
- Docs: [MLlib guide](https://spark.apache.org/docs/latest/ml-guide.html) · algorithms available in `pyspark.ml`
:::

### Batch scoring with pandas UDFs

::: plain
Imagine a factory where each worker needs a heavy machine. You do not want every worker to unpack the machine for every single part. Each worker unpacks it once at the start of the shift and then processes crate after crate. Batch scoring works the same way: load the model once per worker process, then feed it batches of rows.
:::

You have a model trained elsewhere (scikit-learn, XGBoost, PyTorch, ONNX) and a table with a hundred million rows to score. A plain Python UDF would call the model once per row, paying serialisation cost each time. A **pandas UDF** moves data in Apache Arrow batches (the `spark.sql.execution.arrow.maxRecordsPerBatch` setting, default 10,000 rows) and hands the function whole pandas Series, so the model sees a vectorised batch. The remaining cost is loading the model: do it per row and it dominates; do it per batch and it still repeats thousands of times; do it once per worker process and it is negligible.

`predict_batch_udf` in `pyspark.ml.functions` (added in Spark 3.4) packages that pattern. You pass a function that returns the predict function. Spark calls the outer function once per Python worker, caches the result, and calls the inner function with NumPy batches of at most `batch_size` rows.

[[fig:mllib_scoring]]

```python
from pyspark.ml.functions import predict_batch_udf
from pyspark.sql.types import FloatType

def make_predict_fn():
    w = load_weights("/models/ranker/v3")      # runs once per Python worker (here: a tiny stand-in)
    def predict(a, b):                         # one NumPy array per input column
        return a * w[0] + b * w[1]
    return predict

rank = predict_batch_udf(make_predict_fn, return_type=FloatType(), batch_size=1024)
scored = features.withColumn("score", rank("a", "b"))     # a=4.0, b=8.0 -> score=18.0 with w=(0.5, 2.0)
```

How inputs map to arguments is the part most often gotten wrong. Pass **one argument per feature column**; the predict function then receives one NumPy array per column. Passing a single `array` column makes Spark treat it as a tensor column, and on 4.3.0 it raises `ValueError: Tensor columns require input_tensor_shapes` unless you also give `input_tensor_shapes`. Use that parameter for genuine tensor inputs (images, embeddings) and list the shape of each input; use separate columns for ordinary tabular features. For several outputs return a dictionary or a struct type.

Steps to build a reliable scoring job:

1. **Read the model from an immutable versioned path** (see the previous topic) and log the version into the output table.
2. **Scope memory.** Each Python worker holds one model copy. With four cores per executor there can be four copies, and they live outside the JVM heap, so budget `spark.executor.pyspark.memory` and `spark.executor.memoryOverhead` for them.
3. **Choose `batch_size`** to fit the model's sweet spot: larger for GPU or vectorised C code, smaller when memory per row is large. The Arrow batch size from Spark is a separate, upper-level setting.
4. **Control parallelism with partitions.** Scoring cost is the model cost per row times rows, so partitions should be sized for the model's speed, not for shuffle. Use `repartition(n)` to give every core work, and a few hundred megabytes of input per task.
5. **Write the output idempotently**: overwrite a partition of the output table, keyed by run date and model version, so a rerun replaces and does not duplicate.

| Option | Use when | Cost |
| --- | --- | --- |
| `predict_batch_udf` | model is a Python callable on NumPy batches | model per worker; pickling the loader |
| `mapInPandas` / `mapInArrow` | you want full control of a batch iterator | you write the loading and batching yourself |
| Spark ML `PipelineModel.transform` | model was trained with `pyspark.ml` | JVM speed, no Python workers |
| Scalar pandas UDF | simple column math | loading must be in a global or cached helper |

> **Pitfall:** Loading the model inside the predict function, not in the outer one, reloads it for every batch. Keep the heavy load in the function passed to `predict_batch_udf`.

> **Tip:** Run the job on a 1,000-row sample first and compare predictions with the notebook where the model was trained. Differences point to a different feature order or type, which is the most common scoring bug.

::: deeper
**What `predict_batch_udf` builds.** It wraps your function in a pandas UDF of the iterator-of-series kind, so the loader runs once when the first batch arrives in a worker and the Python worker is reused across tasks by default (`spark.python.worker.reuse` is true). If worker reuse is turned off, the model reloads for every task.

**Python worker memory.** Where the cluster manager enforces container limits (YARN or Kubernetes), Python memory is the usual suspect when containers die. If `spark.executor.pyspark.memory` is set, Spark limits each worker with Python's `resource` module (not enforced on Windows or macOS), so the model load fails with a `MemoryError` in the worker. If it is not set, Python shares the `spark.executor.memoryOverhead` space, and growth beyond it gets the container killed by YARN or Kubernetes (exit code 137 on Kubernetes). In both cases the root cause is Python memory, not JVM heap.

> **Interview:** "Score 500 million rows with a scikit-learn model: how?" A strong answer: ship the model as a versioned artefact, use `predict_batch_udf` or `mapInPandas` so the model loads once per Python worker, feed it Arrow batches, size partitions and `spark.executor.pyspark.memory` for the number of model copies per executor, write the output as an overwrite of a keyed partition, and log the model version into the output so any prediction can be traced.
:::

::: check
?? Why is `predict_batch_udf` faster than a plain Python UDF?
It moves data in Arrow batches, calls the model with vectorised NumPy input, and loads the model once per Python worker instead of per row.

?? How many copies of the model are in memory on an executor with 4 cores?
Up to four, one per concurrent Python worker, held outside the JVM heap. Budget `spark.executor.pyspark.memory` for them.

?? A scoring job fails with "Tensor columns require input_tensor_shapes". What happened?
A single `array` column was passed, which Spark treats as a tensor input. Pass one column per feature or provide `input_tensor_shapes`.
:::

::: resources
- Docs: [predict_batch_udf](https://spark.apache.org/docs/latest/api/python/reference/api/pyspark.ml.functions.predict_batch_udf.html) · signature, batch size and tensor shapes
- Docs: [Pandas UDFs](https://spark.apache.org/docs/latest/api/python/tutorial/sql/arrow_pandas.html) · Arrow batching and the UDF types
- Docs: [Python UDF performance and memory](https://spark.apache.org/docs/latest/configuration.html#runtime-environment) · `spark.executor.pyspark.memory` and worker reuse
- Docs: [SPARK-40264 predict_batch_udf](https://issues.apache.org/jira/browse/SPARK-40264) · the change that added it
- Docs: [mapInPandas](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/api/pyspark.sql.DataFrame.mapInPandas.html) · batch iterator control when `predict_batch_udf` is too rigid
:::

## Features in production and special workloads

A model that scores well in a notebook can still fail in production for reasons that have nothing to do with the algorithm. The last group covers the two places where a data engineer's decisions decide the outcome: how features are defined and joined, and how Spark ML and graph workloads fit into modern Spark deployments.

### Feature pipelines, point-in-time joins and skew

::: plain
Imagine predicting tomorrow's weather using a newspaper printed the day after. The prediction would look brilliant in testing and be useless in practice. Training data must contain only what was known at the moment of each decision. And the moment the forecast is used for real, it must be computed from the same kind of newspaper it was trained on, not a different one.
:::

**Training/serving skew** is any difference between how a feature is computed for training and how it is computed when the model runs for real. The usual causes are mundane: two code bases (SQL for training, Java for serving), different time zones or window boundaries, different defaults for missing values, a join key normalised in one path and not the other, or a source table that is backfilled offline but arrives late online. The model never errors; it just quietly performs worse.

**Leakage** is the neighbouring bug: a training row contains information that would not have existed at prediction time. A "customer churned" label joined to a "total spend" feature that includes spend after the churn date is leakage. Offline metrics look excellent and production results collapse.

Three defences work together.

1. **Define each feature once.** A feature definition is a query or function with a name, an owner, an entity key, a timestamp and a freshness expectation. The same definition feeds the **offline store** (tables in Iceberg or Delta on object storage, used for training and batch scoring) and the **online store** (a key-value store such as Redis or Cassandra, used for low-latency serving). Open-source projects such as Feast implement this pattern; the platform view lives in the [Data Engineering course](index.html#aiml) and the table formats in [the lakehouse topics](index.html#lakehouse).
2. **Build training sets with point-in-time correct joins.** For each label row with event time `t`, take the latest feature row with feature time `<= t`, per entity key.
3. **Monitor.** Compare feature distributions in production against training (mean, null rate, share of unseen categories, population stability index) and alert on drift. Log the feature vector that was actually scored.

[[fig:mllib_pit]]

The point-in-time join is an **as-of join**: a join on key equality plus "the nearest earlier row" on time. Before as-of joins existed in Spark SQL there were two common workarounds. One joins on the key, filters `feature_ts <= label_ts`, and keeps the latest per label with a window function or `max_by`; it shuffles every pair of rows per key, which explodes for entities with long histories. The other buckets time into fixed intervals and joins on the bucket, which is cheap but approximate.

On Spark 4.3.0 the SQL `ASOF JOIN` syntax exists but is gated behind `spark.sql.join.asofJoin.enabled` (off by default; without it the parser raises `UNSUPPORTED_FEATURE.ASOF_JOIN`). With the flag on:

```sql
SELECT l.u, l.ts, f.v
FROM labels l ASOF JOIN features f
  MATCH_CONDITION (l.ts >= f.fts) ON l.u = f.u
ORDER BY l.ts
-- (1, 2024-01-05, 10), (1, 2024-01-20, 20): each label gets the latest earlier feature row
```

The `MATCH_CONDITION` states the time rule and `ON` states the key equality. The window-function version on the same data returns the same two rows, which is a useful cross-check while the feature is new.

> **Pitfall:** Using event time for the label and processing time for the feature (or the reverse) is a quiet source of leakage. A feature stamped with the time it was computed, not the time the underlying event happened, can look "available" earlier than it really was. Store both an event timestamp and a **created** timestamp, and join on the one that matches what the online system could have known.

> **Tip:** Keep a **feature table per entity and cadence**, with partitions by date, and write it with an overwrite of one partition per run so reruns are idempotent. Training sets then become reads of immutable snapshots, which pairs naturally with Iceberg snapshot ids stored in the model's run record.

::: deeper
**Anatomy of a feature store lookup.** Training: `entity_df` (keys and label timestamps) joins each feature view as of its timestamp. Batch scoring: the same join with "now" as the timestamp. Online: the key is looked up in the key-value store, which holds the latest value per key written by a materialisation job or a streaming job. The streaming job must apply the same transformation code as the batch job, which is easiest when both use Spark with the same function (see [pure DataFrame functions in the testing section](#testing)).

**Cost of the window-function join.** For `L` labels per key and `F` feature rows per key the filtered join creates up to `L x F` rows before the window picks one. An entity with 10,000 labels and 10,000 feature versions produces 100 million intermediate rows for one key. Skew mitigation (salting the key) or pre-bucketing time helps; a native as-of join avoids the blow-up by sorting both sides on time within each key.

> **Interview:** "How do you prevent training/serving skew?" A strong answer: one feature definition and one implementation feed both paths, point-in-time joins build training sets so each label sees only earlier feature values, the model artefact includes preprocessing (the PipelineModel) so transforms are identical, and a CI test plus production monitoring compare offline and online values. Also log the exact feature vector at scoring time, so any disagreement can be replayed.
:::

::: check
?? What is leakage and how does a point-in-time join prevent it?
Leakage is training on information that would not have existed at prediction time. A point-in-time join gives each label only the latest feature values at or before its timestamp.

?? Name three causes of training/serving skew.
Separate code paths for the two uses, different time windows or time zones, and different handling of missing or unseen values. Late-arriving data in the offline path is a fourth.

?? Why is a window-function as-of join expensive and what does a native ASOF JOIN change?
It builds all key-matched pairs before filtering to the latest, which multiplies rows for entities with long histories. A native as-of join processes each key in time order and avoids the intermediate explosion.
:::

::: resources
- Docs: [Data Engineering course: AI/ML data platforms](index.html#aiml) · feature stores, registries and the platform view
- Docs: [Data Engineering course: lakehouse formats](index.html#lakehouse) · Iceberg and Delta snapshots for reproducible training sets
- Docs: [Feast documentation](https://docs.feast.dev/) · open-source feature store, point-in-time joins and online serving
- Paper: [Hidden Technical Debt in Machine Learning Systems](https://papers.nips.cc/paper_files/paper/2015/hash/86df7dcfd896fcaf2674f757a2463eba-Abstract.html) · the classic case for treating data and glue code as first-class
- Docs: [Spark SQL join hints and joins](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-join.html) · join syntax reference
:::

### Spark ML on Spark Connect and GraphFrames

::: plain
Spark Connect is a window onto a Spark cluster: your notebook sits on the outside and sends requests through it, and the work happens inside. For ML it means the training and scoring you write in a thin client still run on the cluster. Graph work is a different shape of problem: not rows but things and the links between them, such as accounts linked by shared devices, and GraphFrames is the tool that treats a pair of DataFrames as a network.
:::

**Spark ML over Connect.** With [Spark Connect](#connect) the client has no JVM and talks to the server over gRPC. The classic `pyspark.ml` API wraps Java objects in the driver JVM through Py4J, which a Connect client cannot do. The Connect-compatible implementation keeps the same estimator and transformer API but keeps the fitted model on the server: the client holds only a reference (an id in a server-side cache), calls such as `fit` and `transform` become plan messages, and results such as coefficients are fetched on request. On the installed 4.3.0 the package `pyspark.ml.connect` also exists with a small set of native Python implementations (`Pipeline`, `PipelineModel`, evaluators and a few feature transformers) intended for use on a Connect client. Which classic algorithms are supported over Connect in your release is listed in the Spark ML documentation and in the release notes; check the list before moving a notebook, because an unsupported class fails at fit time on the client.

What changes in practice:

- **Models stay on the server.** A fitted model is a handle valid for the Connect session. Save it (`model.write().save(path)`) to keep it, and do not assume a handle survives a session timeout or reattach.
- **Large results are explicit.** Pulling coefficients or a large transformed DataFrame to the client moves data over the network; do it deliberately.
- **User code is shipped.** A pandas UDF in a scoring job still runs in Python workers on executors, with its dependencies installed there, not on the client.
- **Versions matter.** The client and server must be compatible; pin the client version to the cluster.

**Graphs.** Graph problems such as PageRank, connected components, shortest paths and triangle counts are not natural for SQL, because they iterate: each round propagates information along edges until nothing changes. Spark's original library for this is **GraphX**, a Scala RDD API with no Python interface. **GraphFrames** is a separate package (not part of the Spark distribution) that represents a graph as two DataFrames, `vertices` with an `id` column and `edges` with `src` and `dst` columns, and offers PageRank, connected components, label propagation, shortest paths, triangle count and **motif finding**, a pattern language such as `(a)-[e]->(b); (b)-[e2]->(a)` for mutual relationships. Because it is DataFrame-based, graph results join straight back into feature tables, for example a connected-component id used as a fraud-ring feature.

```python
from graphframes import GraphFrame           # needs the graphframes package matching your Spark and Scala version
g = GraphFrame(vertices, edges)              # vertices(id, ...), edges(src, dst, ...)
spark.sparkContext.setCheckpointDir("/tmp/ckpt")   # connected components needs a checkpoint directory
cc = g.connectedComponents()                 # adds a "component" column to each vertex
```

Use graph algorithms when the feature is a property of connectivity. If the feature is a fixed-depth neighbourhood (for example a count of devices shared with other accounts), a self-join and a `groupBy` is simpler and cheaper than a graph library. For a graph that does not fit in cluster memory or needs low-latency traversal, a graph database is the better home; see the databases material in the [Data Engineering course](index.html#design).

::: deeper
**Why iterative algorithms are hard on Spark.** Each graph iteration is one or more joins and aggregations, so a connected-components run over a large graph is dozens of shuffle-heavy jobs. The query plan lineage grows with every iteration, which is why GraphFrames asks for a checkpoint directory: it truncates lineage periodically. A job that fails with a very deep plan or driver out-of-memory during an iterative algorithm usually needs checkpointing or fewer iterations.

**Skew in graphs.** Real graphs have hubs: a single vertex with millions of edges. Joins on `src` or `dst` then put those edges in one partition. Adaptive Query Execution splits skewed sort-merge join partitions, but a hub inside an iterative algorithm shows up as one task running far longer than the rest in every iteration. Remove or sample extreme hubs before running connected components.

**Connect and extra packages.** With Spark Connect, third-party Spark packages that call internal JVM APIs from the client do not work, because the client has no JVM. A library must provide a Connect-compatible client or run on the server side. Confirm Connect support for GraphFrames in its documentation before using it from a Connect notebook.

> **Interview:** "When would you use GraphFrames and when not?" A good answer: when the signal is global connectivity, such as component membership, PageRank or shortest paths, over a graph too big for one machine. Not for a fixed number of hops, where a self-join with aggregation is clearer and cheaper, and not for interactive traversal, which belongs in a graph database. Also mention that iterative algorithms need checkpointing, and that hubs cause skew.
:::

::: check
?? What is the main practical difference when running Spark ML through Spark Connect?
The client has no JVM, so fitted models stay on the server and the client holds a handle. Save models to storage to keep them, and check that the algorithm is supported over Connect.

?? Why does `connectedComponents` need a checkpoint directory?
It is iterative, and the query lineage grows each round. Checkpointing truncates the lineage and keeps planning and memory under control.

?? You need "number of other accounts sharing a device with this account". Do you need GraphFrames?
No. That is a fixed one-hop neighbourhood: self-join accounts on device and aggregate with `groupBy`.
:::

::: resources
- Docs: [MLlib guide](https://spark.apache.org/docs/latest/ml-guide.html) · the official guide, including supported algorithms
- Docs: [Spark Connect overview](https://spark.apache.org/docs/latest/spark-connect-overview.html) · architecture, clients and what runs where
- Docs: [GraphFrames](https://graphframes.io/) · API reference, algorithms and motif finding
- Docs: [GraphX programming guide](https://spark.apache.org/docs/latest/graphx-programming-guide.html) · the RDD-based Scala predecessor
- Paper: [GraphFrames: An Integrated API for Mixing Graph and Relational Queries](https://people.eecs.berkeley.edu/~matei/papers/2016/grades_graphframes.pdf) · the design paper
:::

## Wrap-up

### Cheat sheet

| Idea | Remember |
| --- | --- |
| Transformer | `transform(df)` returns a DataFrame with added columns; fitted models are Transformers |
| Estimator | `fit(df)` learns state and returns a Transformer |
| Pipeline / PipelineModel | `fit` returns a PipelineModel; save the whole PipelineModel, not the classifier alone |
| `StringIndexer` | frequency-ordered index; use `handleInvalid="keep"` in production |
| `OneHotEncoder` | index to sparse vector; `dropLast=True` by default |
| `VectorAssembler` | builds the `features` vector; decide the null policy on purpose |
| Scalers | needed for linear and distance models; `withMean` off for sparse vectors |
| Fit order | split first, fit on train only, transform the rest |
| Persistence | immutable versioned paths, run record with data snapshot and code revision |
| MLflow | runs log params, metrics, model; registry aliases such as `champion` |
| Train where? | prepared data fits one machine: train there; else MLlib; deep models: `TorchDistributor` (3.4), DeepSpeed (3.5) |
| Barrier mode | all tasks start together or none; one failure restarts the stage |
| `predict_batch_udf` | model loaded once per Python worker; one argument per feature column |
| Python memory | model copies per executor = concurrent workers; budget `spark.executor.pyspark.memory` |
| Skew vs leakage | skew: different computation online; leakage: information from the future |
| Point-in-time join | latest feature with `feature_ts <= label_ts` per key; `ASOF JOIN` is behind `spark.sql.join.asofJoin.enabled` |
| ML on Connect | models live on the server; save them; check algorithm support |
| GraphFrames | vertices plus edges DataFrames; checkpoint dir for connected components; separate package |

### Practice

::: try
**1.** A pipeline of indexer, encoder, assembler and logistic regression was fitted last month. Today's scoring job fails with `Unseen label: BR`. Describe the cause and the fix.
:::

?? Answer to 1
The saved `StringIndexer` has `handleInvalid="error"` and "BR" was not in the training data. Refit with `handleInvalid="keep"` (and the encoder with `handleInvalid="keep"` as well) so unseen values map to a reserved bucket, monitor the share of rows in that bucket, and schedule retraining so new categories get their own index.

::: try
**2.** Write the scoring job for a model stored at `/models/risk/v7` that is a scikit-learn pickle, over a table `features` with numeric columns `f1`, `f2`, `f3`. The output must be safe to rerun.
:::

?? A solution to 2

```python
from pyspark.ml.functions import predict_batch_udf
from pyspark.sql.types import DoubleType

def make_fn():
    import pickle
    clf = pickle.load(open("/models/risk/v7/model.pkl", "rb"))     # once per Python worker
    return lambda f1, f2, f3: clf.predict_proba(
        __import__("numpy").column_stack([f1, f2, f3]))[:, 1]

risk = predict_batch_udf(make_fn, return_type=DoubleType(), batch_size=2048)
out = features.withColumn("risk", risk("f1", "f2", "f3")).withColumn("model", F.lit("risk/v7"))
out.write.mode("overwrite").option("replaceWhere", "run_date = '2026-12-01'").format("delta").save(path)
```

The model version is stored in the output, and the keyed overwrite makes a rerun replace the partition instead of duplicating rows.

::: try
**3.** A churn model scores 0.92 AUC offline and 0.71 in production. List the first three things you check, in order.
:::

?? Answer to 3
First check for leakage: does any training feature use data after the label time, and was the training set built with a point-in-time join. Second, compare feature distributions and null rates between training and the logged production vectors to find skew. Third, check that the scoring job uses the saved PipelineModel and the intended model version, and that unseen-category and null handling match training.

::: try
**4.** Spark 4.3 with the as-of flag disabled: build the point-in-time training set from `labels(u, ts, y)` and `features(u, fts, v)` using DataFrames only.
:::

?? A solution to 4

```python
j = labels.join(features, "u").where(features.fts <= labels.ts)
train = (j.groupBy("u", labels.ts, "y")
          .agg(F.max_by("v", "fts").alias("v")))
```

On the sample data this returns `v=10` for the 5 January label and `v=20` for the 20 January label. For entities with long histories, filter the feature side to a bounded look-back window first, or enable the native as-of join.

### What comes next

You now know the data engineer's part of ML: pipelines, training choices, scoring jobs and consistent features. The next section, [Security and governance](#security), covers who may read the data these models use, how to protect sensitive columns, and how to audit access.
