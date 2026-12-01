/* mllib section diagrams */
Object.assign(FIGS, {
mllib_pipeline: { t: "Pipeline.fit() and PipelineModel.transform()", cap: "fit() walks the stages in order: an Estimator is fitted on the data that reaches it and becomes a Transformer, a plain Transformer passes through. The result, a PipelineModel, holds only Transformers and replays them on any new DataFrame.",
  svg: S("ml1", 300, "Pipeline fit produces a PipelineModel that transforms new data",
    T(20, 22, "Pipeline.fit(train)", "b") +
    B(20, 36, 120, 52, "box", ["StringIndexer", "Estimator"]) +
    B(170, 36, 120, 52, "box", ["OneHotEncoder", "Estimator"]) +
    B(320, 36, 120, 52, "fill", ["VectorAssembler", "Transformer"]) +
    B(470, 36, 120, 52, "box", ["StandardScaler", "Estimator"]) +
    B(620, 36, 120, 52, "box", ["LogisticReg", "Estimator"]) +
    A("ml1", "M140 62 L168 62") + A("ml1", "M290 62 L318 62") + A("ml1", "M440 62 L468 62") + A("ml1", "M590 62 L618 62") +
    T(380, 112, "each Estimator.fit() runs a Spark job on the data that reached it, then returns a model", "sm", "middle") +
    A("ml1", "M380 120 L380 150", "acc") +
    T(20, 172, "PipelineModel (what you save)", "b") +
    B(20, 186, 120, 52, "sp", ["Indexer model", "labels"]) +
    B(170, 186, 120, 52, "sp", ["Encoder model", "category sizes"]) +
    B(320, 186, 120, 52, "sp", ["VectorAssembler", "no state"]) +
    B(470, 186, 120, 52, "sp", ["Scaler model", "mean, std"]) +
    B(620, 186, 120, 52, "sp", ["Classifier model", "coefficients"]) +
    A("ml1", "M140 212 L168 212") + A("ml1", "M290 212 L318 212") + A("ml1", "M440 212 L468 212") + A("ml1", "M590 212 L618 212") +
    T(380, 268, "transform(new_df) applies the same learned state, so training and scoring cannot drift apart", "sm", "middle") +
    T(380, 286, "one lazy plan per call: the stages become projections in a single query", "sm", "middle"))
},
mllib_scoring: { t: "Batch scoring: the model is loaded once per Python worker", cap: "The driver ships a function, not the model. Each Python worker process loads the model once on first use and then scores Arrow batches, so the load cost is paid per worker and not per row.",
  svg: S("ml2", 320, "Batch scoring with predict_batch_udf across executors",
    B(20, 30, 150, 56, "box", ["Features table", "Parquet / Iceberg"]) +
    B(20, 130, 150, 56, "fill", ["Driver", "plan + UDF closure"]) +
    A("ml2", "M95 130 L95 88", "dash") +
    T(235, 24, "Executor 1", "b") + T(500, 24, "Executor 2", "b") +
    B(215, 36, 230, 150, "box", [" "], false) +
    B(480, 36, 230, 150, "box", [" "], false) +
    B(226, 62, 108, 44, "pr", ["Py worker", "load model once"]) +
    B(338, 62, 96, 44, "sp", ["1024 rows", "Arrow batch"]) +
    B(491, 62, 108, 44, "pr", ["Py worker", "load model once"]) +
    B(603, 62, 96, 44, "sp", ["1024 rows", "Arrow batch"]) +
    B(228, 128, 206, 44, "okf", ["predict(batch)", "numpy in, numpy out"]) +
    B(493, 128, 206, 44, "okf", ["predict(batch)", "numpy in, numpy out"]) +
    A("ml2", "M170 58 L213 80") + A("ml2", "M170 62 L477 62", "dash") +
    A("ml2", "M278 106 L278 126") + A("ml2", "M543 106 L543 126") +
    B(215, 232, 495, 48, "fill", ["Scored table: features + score column, written back to storage", "output partitions follow input partitions"]) +
    A("ml2", "M330 172 L330 230", "acc") + A("ml2", "M595 172 L595 230", "acc") +
    T(380, 304, "memory per executor = JVM + (Python workers x model size), so size the model against spark.executor.pyspark.memory", "sm", "middle"))
},
mllib_pit: { t: "Point-in-time join: each label sees only the past", cap: "For each label the join picks the latest feature row at or before the label timestamp. A plain join on the key would also match the feature value computed later, which leaks the future into training.",
  svg: S("ml3", 280, "Point-in-time join of labels against feature snapshots on a timeline",
    T(20, 22, "user 42, event time ->", "b") +
    '<path class="ln" d="M20 130 L740 130"/>' +
    B(60, 60, 110, 44, "sp", ["feature v=10", "computed Jan 1"]) +
    B(250, 60, 110, 44, "sp", ["feature v=20", "computed Jan 10"]) +
    B(440, 60, 110, 44, "sp", ["feature v=35", "computed Jan 25"]) +
    A("ml3", "M115 104 L115 126", "ln") + A("ml3", "M305 104 L305 126", "ln") + A("ml3", "M495 104 L495 126", "ln") +
    B(180, 168, 120, 44, "okf", ["label Jan 5", "gets v=10"]) +
    B(370, 168, 120, 44, "okf", ["label Jan 20", "gets v=20"]) +
    A("ml3", "M240 168 L240 134", "acc") + A("ml3", "M430 168 L430 134", "acc") +
    B(580, 168, 160, 44, "pr", ["wrong: Jan 20 label", "joined to v=35 (future)"]) +
    A("ml3", "M660 168 L530 106", "dash") +
    T(380, 246, "match condition: feature_ts <= label_ts, latest wins, per key", "sm", "middle") +
    T(380, 264, "serving at time t sees the same rule, so offline and online agree", "sm", "middle"))
}
});
