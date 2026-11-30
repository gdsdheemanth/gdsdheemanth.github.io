/* pyruntime section diagrams */
function pyC(x, y, w, h, c, t){ return '<rect class="' + c + '" x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="10"/><text x="' + (x + 14) + '" y="' + (y + 20) + '" class="b">' + t + '</text>'; }
Object.assign(FIGS, {
pyruntime_bridge: { t: "How the driver Python process reaches the JVM", cap: "Your script starts the JVM itself (spark-submit running PythonGatewayServer), reads the gateway port and secret, and connects with Py4J. A Python DataFrame holds a JavaObject proxy; every method call is a small message to the JVM, and the data stays there.",
  svg: S("pyb1", 280, "Py4J bridge between the Python driver and the JVM driver",
    B(20, 40, 260, 70, "pr", ["Python process", "your script, pyspark package"]) +
    B(480, 40, 260, 70, "sp", ["Driver JVM", "PythonGatewayServer, SparkContext"]) +
    A("pyb1", "M280 62 L478 62") +
    T(380, 54, "1. launch spark-submit", "sm", "middle") +
    A("pyb1", "M478 92 L282 92", "dash") +
    T(380, 108, "2. port + auth secret", "sm", "middle") +
    B(20, 140, 260, 50, "box", ["df  (Python object)", "holds df._jdf proxy"]) +
    B(480, 140, 260, 50, "fill", ["Dataset[Row] in JVM", "logical plan, no rows"]) +
    A("pyb1", "M280 165 L478 165", "acc") +
    T(380, 157, "3. df.filter(...)", "sm", "middle") +
    A("pyb1", "M478 180 L282 180", "dash") +
    T(380, 196, "new proxy (a handle)", "sm", "middle") +
    B(20, 222, 720, 44, "okf", ["Data crosses only on collect(), toPandas(), createDataFrame(local data), or when a Python function runs on executors"], false)
  ) },

pyruntime_worker: { t: "One task with a Python function: daemon, worker and batches", cap: "The executor JVM asks the Python daemon for a worker (forked once, reused by later tasks when spark.python.worker.reuse is true). A writer thread streams input batches over a local socket; the worker runs your function and streams result batches back. Rows are pickled or, on the Arrow paths, columnar Arrow.",
  svg: S("pyw1", 330, "Executor JVM, Python daemon and workers",
    pyC(20, 30, 330, 150, "sp", "Executor JVM") +
    B(40, 70, 140, 44, "box", ["Task thread", "reads partition"]) +
    B(190, 70, 140, 44, "box", ["PythonRunner", "writer thread"]) +
    B(40, 126, 290, 44, "fill", ["Reader: ColumnarBatch / rows", "back into the plan"]) +
    pyC(450, 30, 290, 150, "st", "Python, same host") +
    B(470, 56, 250, 38, "box", ["pyspark.daemon", "listens, forks one worker per task slot"]) +
    B(470, 114, 250, 54, "pr", ["worker.py (reused across tasks)", "deserialize, run your function, serialize"]) +
    A("pyw1", "M530 94 L530 112", "dash") +
    T(540, 107, "fork", "sm") +
    A("pyw1", "M330 98 L468 136") +
    T(380, 108, "input batches", "sm", "middle") +
    A("pyw1", "M468 160 L332 160", "acc") +
    T(400, 176, "result batches", "sm", "middle") +
    B(20, 210, 350, 100, "box", ["Pickle path (BatchEvalPython)", "rows pickled in batches", "cloudpickle ships the function itself"]) +
    B(390, 210, 350, 100, "okf", ["Arrow path (ArrowEvalPython)", "columnar batches, 10,000 rows by default", "pandas UDF, Arrow UDF, toPandas"])
  ) },

pyruntime_ship: { t: "Getting the same Python onto every executor", cap: "A zip given to --py-files is added to sys.path of each worker, which is enough for pure Python. A packed environment given to --archives is unpacked into each container's working directory under the name after the #, and PYSPARK_PYTHON points at the interpreter inside it.",
  svg: S("pys1", 300, "Shipping Python dependencies to executors",
    B(20, 100, 190, 80, "pr", ["spark-submit", "client or cluster mode"]) +
    B(260, 30, 230, 56, "fill", ["deps.zip  (--py-files)", "pure Python only"]) +
    B(260, 120, 230, 56, "fill", ["env.tar.gz#environment", "conda-pack, venv-pack"]) +
    B(260, 210, 230, 56, "fill", ["Cluster image or PEX", "baked or single file"]) +
    A("pys1", "M210 128 L258 58") +
    A("pys1", "M210 140 L258 148") +
    A("pys1", "M210 160 L258 232") +
    pyC(540, 24, 200, 250, "st", "Executor container") +
    B(556, 50, 168, 44, "box", ["sys.path += deps.zip", "import mylib"]) +
    B(556, 116, 168, 56, "box", ["./environment/", "bin/python, site-packages"]) +
    B(556, 196, 168, 56, "okf", ["PYSPARK_PYTHON", "./environment/bin/python"], true) +
    A("pys1", "M490 58 L554 82") +
    A("pys1", "M490 148 L554 148") +
    A("pys1", "M640 176 L640 194", "acc")
  ) }
});
