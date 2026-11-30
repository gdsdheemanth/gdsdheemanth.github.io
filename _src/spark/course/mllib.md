This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### The data engineer's part of ML

::: plain
Data scientists build models; data engineers build what surrounds them: feature pipelines, training datasets, batch scoring jobs, and the guarantees that features mean the same thing in training and in production. Interviewers ask about this boundary, so you need working knowledge of `pyspark.ml`, not research depth.
:::



### Transformers, estimators and pipelines

- A **Transformer** maps a DataFrame to a DataFrame (for example a fitted scaler, or a trained model adding a `prediction` column).
- An **Estimator** has a `fit()` method that learns from data and returns a Transformer (for example `StringIndexer` learns the category-to-index mapping).
- A **Pipeline** chains stages; `pipeline.fit(train)` returns a **PipelineModel** that applies exactly the same steps to new data.

```python
from pyspark.ml import Pipeline
from pyspark.ml.feature import StringIndexer, OneHotEncoder, VectorAssembler, StandardScaler
from pyspark.ml.classification import LogisticRegression

idx = StringIndexer(inputCols=["country", "device"], outputCols=["country_i", "device_i"], handleInvalid="keep")
ohe = OneHotEncoder(inputCols=["country_i", "device_i"], outputCols=["country_v", "device_v"])
vec = VectorAssembler(inputCols=["country_v", "device_v", "sessions_7d", "spend_30d"], outputCol="raw")
scl = StandardScaler(inputCol="raw", outputCol="features")
lr = LogisticRegression(featuresCol="features", labelCol="churned")

model = Pipeline(stages=[idx, ohe, vec, scl, lr]).fit(train)
model.write().overwrite().save("s3://models/churn/v12")
scored = model.transform(spark.table("features.daily"))
```

Saving the whole pipeline, not just the classifier, is what keeps training and scoring consistent: the same category mapping and scaling are applied in both. `handleInvalid="keep"` avoids failures on categories unseen during training.

### Batch inference with deep-learning or scikit-learn models

For models trained outside Spark, score in parallel with pandas-based functions. `predict_batch_udf` (Spark 3.4) wraps the pattern: load the model once per Python worker, then feed batches.

```python
from pyspark.ml.functions import predict_batch_udf
from pyspark.sql.types import FloatType
import numpy as np

def make_predict_fn():
    model = load_model("s3://models/ranker/v3")          # runs once per worker
    def predict(x: np.ndarray) -> np.ndarray:
        return model.predict(x)
    return predict

rank = predict_batch_udf(make_predict_fn, return_type=FloatType(), batch_size=1024)
scored = features.withColumn("score", rank(F.array("f1", "f2", "f3")))
```

Distributed **training** of deep-learning models is supported with `TorchDistributor` (3.4) and a DeepSpeed distributor (3.5), which run training processes on executors using barrier execution.

### Training/serving skew and feature stores

The most damaging ML data bug is **training/serving skew**: a feature computed one way in the offline training pipeline and another way online (different time windows, time zones, default values, or data that would not have been available at prediction time, called **leakage**). Defences:

- define each feature **once** and compute it for both offline and online use (a **feature store** pattern: offline tables for training, an online key-value store for serving, kept in sync);
- build training sets with **point-in-time joins**, joining each label to feature values as they were at the label's timestamp (ASOF JOIN in Spark 4.3, or windowed joins before);
- monitor feature distributions in production against training.

### Spark ML on Connect and graphs

Since Spark 4.1, Spark ML pipelines work over **Spark Connect**, so serverless and Connect-based notebooks can train and score. For graph workloads (PageRank, connected components, motif finding) **GraphFrames** provides a DataFrame-based API usable from Python; GraphX is the older Scala RDD API.

### Check yourself

::: check
?? What is the difference between an Estimator and a Transformer?
An Estimator learns from data with fit() and produces a Transformer; a Transformer maps a DataFrame to a new DataFrame.

?? Why save the whole PipelineModel rather than just the classifier?
So preprocessing steps (indexing, encoding, scaling) are applied identically at training and scoring time.

?? How do you score a large table with a scikit-learn model efficiently?
Use predict_batch_udf or a pandas UDF that loads the model once per worker and scores batches in parallel.

?? What is training/serving skew and how do you prevent it?
Features computed differently in training and production; prevent it with shared feature definitions, a feature store, point-in-time correct training sets and monitoring.

?? Why are point-in-time joins needed when building training sets?
To use only feature values available at the label's time, avoiding leakage from future data.
:::

## Topics

The essentials of this area, one topic at a time.

### Transformers, Estimators and `Pipeline`

A Transformer maps a DataFrame to a DataFrame; an Estimator is fit on data to produce a Transformer (a model); a Pipeline chains them so training and inference use identical steps.

### Feature transformers: `VectorAssembler`, `StringIndexer`, `OneHotEncoder`, scalers

Turn raw columns into the feature vector MLlib algorithms expect.

### Model persistence and versioning

Save fitted pipelines with `save()` and track versions, for example in MLflow.

### Distributed batch inference with pandas UDFs and `predict_batch_udf` (3.4)

Load a model once per worker and score batches in parallel.

### Distributed training with `TorchDistributor` (3.4) and the DeepSpeed distributor (3.5)

Run PyTorch distributed training on Spark executors.

### Spark ML on Spark Connect (GA in 4.1)

MLlib pipelines work from Connect clients.

### Feature pipelines and offline/online consistency

Compute features once and serve the same definitions for training and online inference to avoid skew.

### GraphFrames for graph workloads

DataFrame-based graph queries and algorithms such as PageRank and connected components.
