This section is for an engineer who can already write a correct PySpark job and now has to make it a service other people depend on: something that is built by a pipeline, shipped to a cluster the author does not control, scheduled, re-run safely and paid for by a named team. It assumes the DataFrame API, the deployment modes in [Running Spark: cluster managers and spark-submit](#deploy), the driver and executor Python processes in [Python on the JVM: how PySpark runs](#pyruntime), and the test layers from [Testing PySpark code](#testing). Nothing here needs a cloud account: the examples use YARN or Kubernetes, an internal artifact store, MinIO or HDFS, and open source tools.

**What you will be able to do afterwards**

- Lay out a Spark project as a package with a thin entry point, pure transforms and typed per-environment settings, and explain why each boundary is there.
- Ship a job and its Python dependencies to executors with a wheel, `--py-files`, a packed environment and `--archives`, or a container image, and say which one fits YARN, Kubernetes and Spark Connect.
- Describe a CI/CD pipeline for a Spark job: what runs on a pull request, what runs on merge, how versions are published and how a rollback works.
- Write an Airflow DAG that submits a date-parameterised, idempotent Spark job, and explain retries, catch-up, backfills, executors and what changed in Airflow 3.
- Capture lineage with OpenLineage, assign ownership and attribute cost to teams on a shared cluster.
- Answer "how do you productionise a Spark job?" in two minutes with concrete choices.

**The big picture**

A notebook cell is a program that only its author can run, once, on one cluster, with the data as it happened to be that day. A production job has to survive five changes of context. Another person must be able to **build** it, another machine must **run** it with the same dependencies, a scheduler must **start** it at the right time for the right period, an operator must be able to **re-run** it for yesterday or last March without corrupting the output, and a finance or compliance person must be able to **find out** what it read, wrote and cost.

Each of those is a small piece of engineering with a known answer. Layout and configuration make the code buildable and environment-neutral. Packaging makes the runtime reproducible. CI/CD makes change safe. Orchestration makes execution repeatable. Lineage, ownership and cost make the job accountable. The mental model to keep is that the **job is a pure function of its inputs: code version, configuration, logical date and input tables**. Everything in this section exists to make that sentence true.

[[fig:codeorg_layout]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more. Testing itself, local sessions and the pytest fixture are covered in [Testing PySpark code](#testing) and not repeated here; the Data Engineering course covers orchestration as a general discipline in [orchestration](index.html#orchestration), and this section concentrates on how Spark jobs fit into it.

## From notebook to package

The first group is about what the code looks like on disk and how it is configured. These choices are cheap on day one and very expensive to change after thirty jobs share a habit. The goal is a layout where a new engineer can find the logic, the I/O and the settings without reading the whole job, and where the same artifact runs unchanged in development, staging and production.

The second topic, packaging, is where most real incidents come from: a job that works on the author's machine and fails on the cluster because an executor has a different Python, a missing C library or another version of pandas. The answer is to treat the runtime as part of the release, and to ship it deliberately.

### Project layout, entry points and per-environment config

::: plain
A restaurant kitchen has a menu (what is offered), recipes (how each dish is made), a pantry (where ingredients come from) and a rota (who cooks when). A notebook puts all four on one page. A project separates them: the **entry point** is the order ticket that starts a dish, the **transforms** are the recipes, the **I/O module** is the pantry, and the **configuration** is the menu that changes per restaurant branch. You can then change a supplier or a menu without rewriting any recipe.
:::

A Spark project is an ordinary Python package built from a `pyproject.toml`, with a `src/` layout so that tests import the installed package rather than whatever is in the current directory. The useful split has four parts.

| Part | Contains | Rule |
| --- | --- | --- |
| Entry point (`jobs/daily_orders.py`) | Argument parsing, settings, `SparkSession` creation, calling read, transform and write in order | No business logic; a few dozen lines |
| Transforms (`transforms/`) | Functions that take DataFrames and plain values and return a DataFrame | Pure: no reads, writes or clocks; unit-tested |
| I/O (`io/tables.py`) | Reading and writing tables, paths, formats, MERGE and partition-overwrite helpers | The only place that names a storage system |
| Settings (`config.py` and `conf/*.toml`) | Table names, paths, partition counts, feature flags | Typed, validated, one object passed in |

`spark-submit` wants a single Python file as its application, so the repository keeps a tiny `main.py` that does `from orders_pipeline.jobs.daily_orders import main; main()`, or the job is started with `python -m orders_pipeline.jobs.daily_orders` inside a container. Either way the logic lives in the installed package. `[project.scripts]` in `pyproject.toml` can also declare a console entry point, which is convenient for containers and for running a job locally.

**Settings** have three distinct sources, and mixing them is the usual mistake. *Structure* (which tables exist, how many shuffle partitions in production) is versioned in the repository as a base file plus one small override file per environment. *Run parameters* (the logical date, a backfill flag) come from the command line, because the scheduler changes them on every run. *Secrets* (passwords, tokens, keys) come from the environment, a Kubernetes secret or a vault, and never from a file in the repository. The loader below merges base and environment files into one frozen object; it uses only the standard library (`tomllib` is in Python 3.11 and later).

```python
@dataclass(frozen=True)
class Settings:
    orders_in: str; orders_out: str; spark_conf: dict

def load(env: str, root: Path = Path("conf")) -> Settings:
    raw = tomllib.loads((root / "base.toml").read_text())
    for k, v in tomllib.loads((root / f"{env}.toml").read_text()).items():
        raw[k] = {**raw.get(k, {}), **v}          # one-level merge: environment wins
    return Settings(**raw["tables"], spark_conf=raw["spark"])
# load("prod") -> Settings(orders_in='prod.raw.orders', ..., spark_conf={'spark.sql.shuffle.partitions': '400'})
```

Two kinds of configuration deserve separate treatment. **Job settings** (table names) are read by your code. **Spark settings** (`spark.sql.shuffle.partitions`, executor memory) are read by Spark, and the session builder applies the `spark_conf` map. Resource settings that must exist before the JVM starts (`spark.executor.memory`, `spark.driver.memory`, `spark.executor.instances`) cannot be changed from inside a running session: they belong on the `spark-submit` command or the orchestrator task, not in `spark.conf.set`. Settings that are safe at runtime (most `spark.sql.*` settings) can be set in the job, which is why the per-environment file can hold them.

> **Pitfall:** Branching on the environment inside the code (`if env == "prod": ...`) hides differences where tests cannot see them. Keep one code path and let the settings object carry every difference, so a test can build a `Settings` with test tables and run the same path.

> **Tip:** Fail fast on bad settings. Validate at load time (the table name is non-empty, the partition count is a positive integer, the date parses) so a typo costs one second at the start, not a failed stage after an hour.

::: deeper
**Why `src/` layout.** With the package at the repository root, `pytest` may import the source tree directly and tests pass even when the built wheel is missing a file or a subpackage. With `src/`, tests only see what was installed, so a missing `__init__.py` or a data file left out of the wheel shows up in CI instead of on the cluster. Package data such as default settings files is read with `importlib.resources`, not with paths relative to `__file__`, because a wheel unpacked by `--py-files` may be a zip.

**Where the session is created.** One `SparkSession.builder.getOrCreate()` call in the entry point, never inside a transform. A transform that creates its own session cannot be tested with the shared fixture, and in a notebook it would silently reuse a session with other settings. Application-wide properties that identify the run (`spark.app.name`, a job description set with `spark.sparkContext.setJobDescription`) are set here, because they become the names in the Spark UI, the history server and lineage events.

**Configuration precedence.** Spark itself resolves settings in a fixed order: values set programmatically on the `SparkConf` or builder win, then flags passed to `spark-submit`, then `spark-defaults.conf`. Reproducing that order for job settings (command line over environment file over base file) keeps behaviour predictable. A common production pattern is to keep cluster-wide defaults such as event-log directories and shuffle service settings in `spark-defaults.conf` managed by the platform team, and to keep only job-specific overrides in the repository.

**Typed settings versus a dictionary.** A frozen dataclass or a Pydantic model turns "KeyError in the middle of the write stage" into "invalid settings at start-up", gives editors autocompletion and lets mypy check every use. The cost is one class per job family. A shared base class with `env`, `run_date` and `spark_conf`, plus one subclass per pipeline, is enough.

> **Interview:** *"How do you structure a PySpark project?"* A good answer: "A package with a thin entry point, pure transform functions, an I/O module that is the only code naming storage, and a typed settings object loaded from a base file plus an environment override. Logic is unit-tested in local mode; the entry point is covered by one integration test. The date comes from the command line, secrets from the environment, and nothing checks the environment name in code. That keeps one artifact for dev, staging and production."
:::

::: check
?? Why does `spark-submit` still need a small `main.py` if the logic lives in a package?
`spark-submit` takes a single application file to run. The file only imports and calls the package's `main`, so the logic stays installable, versioned and testable while the cluster still gets the file it expects.

?? Where does each kind of configuration come from: table names, the run date, a database password?
Table names from versioned per-environment files, the run date from the command line (the scheduler changes it each run), and the password from the environment or a secret store, never from the repository.

?? Why can `spark.executor.memory` not be set with `spark.conf.set` inside the job?
It is read when executors are requested, before the job code runs, so it must be given to `spark-submit` or the orchestrator task. Most `spark.sql.*` settings can be changed at runtime.
:::

::: resources
- Docs: [Spark configuration](https://spark.apache.org/docs/latest/configuration.html) · precedence of SparkConf, spark-submit flags and spark-defaults.conf, and which properties are runtime-settable
- Docs: [Python Packaging User Guide: pyproject.toml](https://packaging.python.org/en/latest/guides/writing-pyproject-toml/) · metadata, dependencies and script entry points
- Docs: [Python packaging: src layout vs flat layout](https://packaging.python.org/en/latest/discussions/src-layout-vs-flat-layout/) · why tests should import the installed package
- Docs: [tomllib](https://docs.python.org/3/library/tomllib.html) · standard-library TOML parsing
- Book: [The Internals of Apache Spark: spark-submit](https://books.japila.pl/apache-spark-internals/tools/spark-submit/) · how arguments become SparkConf
:::

### Packaging code and dependencies for the executors

::: plain
Sending a recipe to a kitchen in another building is not enough: they also need your special spice mix, and it has to be the same mix. Your code is the recipe; the Python libraries it imports are the spices. On a cluster, the "other building" is dozens of executor machines you do not own, each running its own Python. Packaging is the discipline of sending the recipe and the exact spices together, so every machine cooks the same dish.
:::

[[fig:codeorg_ship]]

Spark runs your Python code in two places. The **driver** runs the entry point. **Executors** start Python worker processes (see [Python on the JVM](#pyruntime)) that import your code whenever a UDF, `mapInPandas` or RDD function runs. If the worker cannot import a module, the task fails with `ModuleNotFoundError` on the executor, even though the driver was fine. Packaging has two parts: **your code** and **third-party packages**.

**Your code as a wheel.** A wheel is a built, versioned zip of the package. CI produces it once per merge (`python -m build`), and the version number is baked into the file name, so `orders_pipeline-1.8.2-py3-none-any.whl` always means the same code. A pure-Python wheel can be given to Spark with `--py-files`, which places it on the `PYTHONPATH` of the driver and every worker. That is enough when the wheel has no compiled dependencies beyond what the cluster already has.

**Third-party packages.** `--py-files` is not a package manager: it cannot install pandas, pyarrow or scikit-learn with their native libraries and their dependencies. The options differ in where the environment comes from.

| Option | How it works | Best for | Cost |
| --- | --- | --- | --- |
| Pre-installed on every node | The platform team maintains one Python environment | One shared environment, rarely changing | Every job shares one version set; upgrades are coordinated events |
| Packed environment (`venv-pack`, `conda-pack`) | CI packs a virtual environment into `env.tar.gz`; `--archives env.tar.gz#environment` unpacks it per application | YARN, standalone and Kubernetes; per-job dependencies | Archive size (hundreds of MB) is copied to each node; cached per application |
| Container image | The image contains Spark, the interpreter and all packages; `spark.kubernetes.container.image` selects it | Kubernetes | Image build and registry; heaviest to change, best reproducibility |
| `--py-files` | Ships `.py`, `.zip` or wheel files onto `PYTHONPATH` | Your own pure-Python code | No native dependencies, no resolution |
| `--packages` | Maven coordinates for JVM jars, resolved by Ivy at submit time | Connectors such as the Kafka source | Needs repository access from the driver; vendor jars for air-gapped clusters |

The packed-environment recipe is documented in the Spark guide on Python package management. CI builds the environment on a machine with the same OS and CPU architecture as the cluster, installs the pinned requirements and the wheel, and packs it. The submission then points workers at the interpreter inside the unpacked archive:

```bash
python -m venv pyenv && . pyenv/bin/activate
pip install -r requirements.lock dist/orders_pipeline-1.8.2-py3-none-any.whl venv-pack
venv-pack -o pyspark_venv.tar.gz
export PYSPARK_DRIVER_PYTHON=python PYSPARK_PYTHON=./environment/bin/python
spark-submit --archives pyspark_venv.tar.gz#environment main.py --env prod --date 2026-11-30
# cluster deploy mode: --conf spark.pyspark.python=./environment/bin/python instead of the exports
```

The part after `#` is the directory name the archive is unpacked under, in the working directory of each container. The same effect is available as the `spark.archives` setting. On Kubernetes with an image, none of this is needed: the image is the environment, and the interpreter is whatever the image provides.

**Pinning.** A lock file (`pip-compile`, `uv pip compile`, `poetry.lock`, a conda lock file) records exact versions of every transitive dependency, so a rebuild next month yields the same environment. The pins that matter most are the ones tied to Spark: the **Python minor version** must be identical on driver and executors (a mismatch aborts the worker with a version error), and **pyarrow and pandas** must be in the ranges the installed PySpark supports for `pandas_udf`, `mapInPandas` and Arrow-based conversions.

> **Pitfall:** Do not list `pyspark` as a runtime dependency of the wheel. The cluster supplies Spark, and a second copy inside the packed environment can shadow it with a different version. Declare it as a development or test extra, pinned to the cluster's version, so local tests and the cluster agree.

> **Pitfall:** An environment built on a laptop with a different OS, CPU architecture (arm64 against x86-64) or glibc can contain wheels that import fine locally and crash with an illegal-instruction or missing-library error on executors. Build in CI, in an image that matches the cluster nodes.

> **Tip:** Keep two artifacts with different change rates. The environment changes when dependencies change (rarely); the wheel changes on every merge (daily). Cache the environment archive by the hash of the lock file and rebuild only the wheel on most merges.

::: deeper
**How `--archives` reaches the executor.** On YARN the file is uploaded to the application's staging directory in HDFS, registered as a distributed-cache archive and unpacked by the NodeManager into each container's working directory, so `./environment` exists next to the executor process. On Kubernetes, files named by `--archives`, `--files` and `--py-files` that are on the submitting machine are first uploaded to the location in `spark.kubernetes.file.upload.path` (a path on HDFS, MinIO or another shared store reachable from the cluster); the driver and executors then download and unpack them. The Spark-level mechanism is `SparkContext.addArchive`, `addFile` and `addPyFile`, which the driver serves to executors over its file server. A downloaded file is fetched once per executor per application, not per task.

**Spark Connect.** With a thin client, the user's Python code runs on the client machine and only the plan is sent to the server. Functions executed on the server (UDFs, `mapInPandas`) still need their dependencies there. The session's `addArtifacts(path, pyfile=True)` or `archive=True` ships a zip or an archive to the server side for those workers, so the same packaging questions apply, with the artifact upload API replacing `--py-files` and `--archives`. See [Spark Connect](#connect).

**YARN-specific shortcuts.** `spark.yarn.archive` and `spark.yarn.jars` point to a pre-uploaded copy of Spark's own jars in HDFS so that each submission does not re-upload hundreds of megabytes. `spark.yarn.dist.archives` is the YARN-specific cousin of `--archives`. Both are performance and operations details, not correctness ones.

**JVM jars on-prem.** `--packages` and `spark.jars.packages` resolve Maven coordinates with Ivy on the driver, which needs access to Maven Central or to an internal mirror (`spark.jars.repositories`, `spark.jars.ivySettings`). On locked-down clusters the common practice is to download the jars once into the internal artifact store, then ship them with `--jars` or bake them into the image, so a submission never depends on the public internet.

**Startup cost.** A 400 MB archive copied to 200 executors is real startup time, and on YARN each new application re-uploads it unless the file is already in HDFS and referenced there. Large environments are usually put in a shared store and referenced by URL (`hdfs:///envs/pyenv-<lockhash>.tar.gz#environment`), which makes uploads a one-time cost and gives the environment an immutable address.

> **Interview:** *"A job works locally and fails on the cluster with ModuleNotFoundError in a UDF. What do you check?"* A good answer: "The driver succeeded, so the entry point's imports are fine; the failure is in a Python worker on an executor. I check that the module or its dependency is actually on the executor: the packed environment is unpacked and `PYSPARK_PYTHON` or `spark.pyspark.python` points inside it, the Python minor version matches, and the wheel is on `--py-files`. I confirm with a tiny job that imports the module inside a `mapPartitions` and prints `sys.executable` and the package version. Long term I move to a locked, CI-built environment or image so this cannot drift."
:::

::: check
?? Why does a missing package show up as an executor error even though the driver ran fine?
UDFs and Python functions run in Python worker processes on executors, which import their own copy of modules. The driver's environment is not shared with them unless it was shipped or installed there.

?? When is `--py-files` enough and when do you need `--archives` or an image?
`--py-files` is enough for your own pure-Python code. Native or many third-party dependencies (pandas, pyarrow) need a packed environment unpacked with `--archives`, or a container image.

?? Why should the wheel not depend on `pyspark`?
The cluster provides Spark; a second copy in the shipped environment can shadow it with a different version. List it only as a pinned development extra.
:::

::: resources
- Docs: [Python package management in PySpark](https://spark.apache.org/docs/latest/api/python/tutorial/python_packaging.html) · virtualenv, conda-pack and venv-pack, PEX, `--py-files` and `--archives`
- Docs: [Submitting applications](https://spark.apache.org/docs/latest/submitting-applications.html) · `--py-files`, `--files`, `--archives`, `--packages` and bundling dependencies
- Docs: [Running Spark on Kubernetes](https://spark.apache.org/docs/latest/running-on-kubernetes.html) · container images and `spark.kubernetes.file.upload.path` for local dependencies
- Docs: [Running Spark on YARN](https://spark.apache.org/docs/latest/running-on-yarn.html) · distributed cache, `spark.yarn.archive` and `spark.yarn.dist.archives`
- Repo: [conda/conda-pack](https://github.com/conda/conda-pack) · packing conda environments, with `venv-pack` as its virtualenv sibling
- Docs: [pip-tools](https://pip-tools.readthedocs.io/) · compiling pinned lock files from loose requirements
:::

## Shipping and running changes

With code laid out and packaged, the next questions are how changes reach production safely and how jobs run on a schedule. The two topics are connected by one idea: **every artifact is versioned and immutable, and every run is identified by a logical date**. CI/CD makes the first half true; orchestration makes the second half true.

The testing section described what each test layer proves. This group is about where those layers run, in what order, and what the pipeline does after they pass.

### CI/CD pipelines for Spark jobs

::: plain
A car factory does not let one person hand-build a car and drive it off the lot. Every car goes down the same line: parts checks, assembly, a test track, a final inspection, a serial number. CI/CD is the production line for code. A change enters at one end, passes the same automated checks every time, and leaves with a version number that tells you exactly what it contains and lets you send the previous model back out if something goes wrong.
:::

[[fig:codeorg_cicd]]

A pipeline for a Spark job has two phases with different goals. The **pull request phase** gives fast feedback to the author. The **merge phase** produces and verifies the release artifact. A runner such as GitLab CI, Jenkins, Woodpecker or GitHub Actions runs both; the tool matters less than the order and the rules.

**Pull request phase (minutes).**

1. **Lint and format** (`ruff`, `black` or equivalent) and import-order checks. They fail in seconds and stop style debates.
2. **Type check** (`mypy` or `pyright`). Spark code gains a lot from types on transform signatures and on the settings object. The `pyspark` package ships type hints, so `DataFrame -> DataFrame` functions are checked end to end.
3. **Unit tests in local mode** with the shared session fixture from [Testing PySpark code](#testing): hundreds of small tests, finishing in a minute or two. Pure-Python tests run first because they need no JVM.
4. **Schema and contract checks**: the output schema is compared with a checked-in expected schema, so a column rename is a visible diff in the pull request, not a surprise for downstream readers.
5. **Static checks on the orchestration code**: the DAG files import without errors and have no cycles (`DagBag` loading in a test), and the SQL or YAML for the job parses.

**Merge phase (tens of minutes).**

1. **Build once.** Create the wheel, the packed environment (if the lock file changed) and the container image, and tag them with the version and the commit hash. Nothing is rebuilt later; the artifact that was tested is the artifact that is deployed.
2. **Integration tests** on a small, realistic sample with the real file formats and catalog behaviour: Parquet, Iceberg or Delta tables on MinIO, a Kafka container if the job reads a topic, and a local or Kind (Kubernetes in Docker) cluster so that serialization, packaging and `--archives` are exercised, which local mode cannot do.
3. **Staging run** (for important jobs): run the new version on one sampled production day into a staging namespace and compare the result with the output of the current release row by row or by aggregates. For risky logic changes or an engine upgrade this is **shadow mode**: the new version runs alongside the old one, writes to a separate table, and the comparison runs before anyone switches.
4. **Publish** the artifacts to an immutable store (Nexus or Artifactory for wheels, an OCI registry for images, MinIO or HDFS for environment archives) under their version.
5. **Deploy** by moving a pointer, not by copying files into a server. The pointer is an Airflow Variable, a Helm value or a Git tag in a deployment repository that the orchestrator reads, saying "daily_orders runs 1.8.2". The next scheduled run picks it up.

**Rollback** is setting the pointer back to the previous version. Because versions are immutable and the job is idempotent, nothing is rebuilt, and affected dates can be re-run after the pointer is fixed. This is the property that makes the immutability rule worth its storage cost.

| Stage | Catches | Typical cost |
| --- | --- | --- |
| Lint, types | Typos, wrong signatures, missing imports | Seconds |
| Unit tests | Logic errors in transforms | 1 to 3 minutes |
| Integration on sample data | Packaging, I/O formats, catalog and Kafka behaviour | 5 to 15 minutes |
| Staging comparison | Semantic drift, performance regressions, engine upgrade effects | One production-day run |

> **Pitfall:** Deploying by overwriting `latest` (a mutable wheel name, an image tag `latest`) means a retry of yesterday's run can pick up today's code, and "what ran?" has no answer. Use unique versions everywhere, and record the version in the Spark application's name or a tag so the Spark UI and lineage events show it.

> **Tip:** Keep the pull request phase under ten minutes. A pipeline that takes forty minutes teaches people to batch changes, which makes each change riskier and each failure harder to attribute.

::: deeper
**Testing the packaging, not only the logic.** A large class of production failures never appears in local-mode unit tests: a module missing from the wheel, a different Python on executors, a UDF that cannot be pickled, a path that exists only on the author's machine. An integration job that installs the built wheel into a fresh environment, packs it and runs one small job through `spark-submit` on a Kind cluster or a standalone cluster in containers catches all of these. The test is a smoke test: a dozen rows, one UDF, one write.

**Comparing outputs in staging.** A comparison that scales is done in Spark itself: join the old and new output on the business key, then report row-count differences, null-rate differences per column and the number and a sample of mismatched rows. Tolerances are explicit for floating-point columns. Treating the comparison result as a pipeline gate, not a dashboard someone may read, is what makes shadow mode a control instead of a ritual.

**Environment promotion.** Promote the same version through development, staging and production, changing only the settings. If production needs a code change that staging did not see, the pipeline has already failed its main purpose. Schema migrations for output tables are a separate versioned step run before the code that needs them (add columns first, then deploy code, then retire old columns), because rolling back code is easy and rolling back a table schema is not.

**Pipeline security.** The runner gets short-lived credentials to the artifact stores and a deploy token scoped to the deployment repository, not cluster admin rights. Dependency scanning on the lock file and image scanning on the registry belong in the merge phase. The related topics for the Spark cluster itself are in [Spark security](#security).

**Why not deploy from a laptop.** A manual `spark-submit` from a laptop leaves no record of which code and settings ran, uses personal credentials and cannot be reproduced. Even when a hotfix is urgent, the fastest safe route is to run the same pipeline with a skipped optional stage, not to bypass it.

> **Interview:** *"Walk me through CI/CD for a Spark job."* A good answer: "On each pull request: lint, type check and fast unit tests in local mode, plus a schema check. On merge the pipeline builds the wheel, packed environment and image once, runs integration tests on sample data against real formats and a small Kind or standalone cluster so packaging is exercised, and for risky changes runs a staging comparison against the current release. Artifacts are published under immutable versions and deployment is a pointer change in the orchestrator, so rollback is a pointer change too. Jobs are idempotent by logical date, so after a rollback I can re-run the affected dates."
:::

::: check
?? Why build the artifact once at merge and not rebuild per environment?
So the artifact that passed the tests is exactly the one that runs in production. Rebuilding per environment can pick up different dependency versions and breaks that guarantee.

?? What does a staging comparison catch that unit tests do not?
Semantic and performance differences on realistic data: different row counts, null rates or aggregates, a changed join result, or a slower plan after a version or engine upgrade.

?? How do you roll back a bad release of a scheduled Spark job?
Move the orchestrator's version pointer back to the previous immutable version and re-run the affected dates. This works because artifacts are never overwritten and the job's output is idempotent.
:::

::: resources
- Docs: [PySpark testing guide](https://spark.apache.org/docs/latest/api/python/getting_started/testing_pyspark.html) · `pyspark.testing` utilities that CI runs
- Docs: [Airflow: testing a DAG](https://airflow.apache.org/docs/apache-airflow/stable/best-practices.html#testing-a-dag) · loading DAGs in CI and unit-testing tasks
- Docs: [Kind: Kubernetes in Docker](https://kind.sigs.k8s.io/) · a throwaway cluster for integration tests in CI
- Docs: [ruff](https://docs.astral.sh/ruff/) · fast linter and formatter used in pull request checks
- Docs: [mypy](https://mypy.readthedocs.io/) · static typing for transforms and settings
- Book: [Continuous Delivery, Humble and Farley](https://continuousdelivery.com/) · the deployment pipeline and immutable artifacts
:::

### Orchestrating Spark with Apache Airflow

::: plain
Think of a conductor who does not play any instrument. The conductor tells each section when to start, waits for a section to finish before the next enters, and calls for a repeat of a bar when someone misses it. Airflow does not process data. It starts your Spark jobs in the right order at the right time for the right period, waits, retries failures, and keeps a record. The heavy lifting stays in Spark.
:::

[[fig:codeorg_orch]]

Airflow models a pipeline as a **DAG** (directed acyclic graph) of **tasks**. The **scheduler** creates a **DAG run** for each schedule interval, the run has a **logical date** (the period the run is responsible for, not the moment it happens to start), and an **executor** starts each task when its upstream tasks have succeeded. Task state is kept in a metadata database. Operators are task templates; for Spark there are three common choices.

| Operator | What it does | Fits |
| --- | --- | --- |
| `SparkSubmitOperator` (`apache-airflow-providers-apache-spark`) | Runs `spark-submit` on the worker with a connection, then polls until the application ends | YARN, standalone, Kubernetes in cluster mode; needs a Spark client on the worker |
| `SparkKubernetesOperator` (`apache-airflow-providers-cncf-kubernetes`) | Creates a Spark application custom resource for a Spark operator on Kubernetes from a YAML file and watches its status | Kubernetes clusters running a Spark operator; no Spark client on the worker |
| `KubernetesPodOperator` or `BashOperator` running `spark-submit` | Starts a pod or a command that submits the job | Full control over the image and environment; more to write |

A complete minimal task, using the Airflow 3 `airflow.sdk` import (in Airflow 2 the DAG class is imported from `airflow`):

```python
from airflow.sdk import DAG
from airflow.providers.apache.spark.operators.spark_submit import SparkSubmitOperator
from datetime import datetime, timedelta

with DAG("daily_orders", start_date=datetime(2026, 1, 1), schedule="0 2 * * *", catchup=False,
         max_active_runs=1, default_args={"retries": 2, "retry_delay": timedelta(minutes=10)}) as dag:
    SparkSubmitOperator(
        task_id="build_daily_orders", conn_id="spark_yarn", name="daily_orders_{{ ds }}",
        application="/opt/jobs/main.py", archives="hdfs:///envs/pyenv-3f9a.tar.gz#environment",
        application_args=["--env", "prod", "--date", "{{ ds }}"],
        conf={"spark.pyspark.python": "./environment/bin/python"})
```

The Spark connection (`spark_yarn`) holds the master, deploy mode and queue. The task passes **the logical date**, written `{{ ds }}`, as a job argument, so a run for 30 November always processes 30 November, whenever it executes. That is the foundation of reliable backfills.

**Idempotence and backfills.** A **backfill** re-runs past logical dates, for example after a bug fix. An orchestrator retry is the same thing for one date. Both are safe only if running the same date twice leaves the output as if it had run once. For date-partitioned tables, write with dynamic partition overwrite (`spark.sql.sources.partitionOverwriteMode=dynamic`, so only the partitions present in the result are replaced) or write with a MERGE on a business key. On Spark 4.3.0 a local check writes dates 1 and 2, then re-runs date 1, and the table ends with date 1 once and date 2 untouched. Appending to a table in a retryable task is the classic bug that duplicates rows.

**Catch-up.** `catchup` decides whether the scheduler, on first start or after a pause, creates runs for every missed interval since `start_date`. With `catchup=True` a DAG deployed with an old start date launches every interval at once, limited by `max_active_runs`, so a deliberate backfill should be an explicit action. With `catchup=False` only the latest interval runs.

**Executors.** The executor decides where a task runs.

| Executor | How tasks run | Use |
| --- | --- | --- |
| LocalExecutor | Processes on the scheduler machine | Small setups, development |
| CeleryExecutor | Tasks go through a broker (Redis, RabbitMQ) to a pool of long-lived workers | Many short tasks, steady load, low start latency |
| KubernetesExecutor | One pod per task | Isolation, per-task images and resources, higher start latency; scales to zero |

Whatever the executor, a Spark task occupies a worker slot while it waits for the cluster. Keep heavy data work in Spark and keep Airflow tasks thin. **Deferrable operators** hand the waiting to the triggerer process and free the slot while a long Spark application runs.

> **Pitfall:** Using `datetime.now()` or `date.today()` inside the job, or a relative "yesterday" computed in the DAG file, breaks re-runs: a retry the next day processes a different day. Pass the logical date in and derive everything from it.

> **Pitfall:** Putting heavy work in the DAG file's top level (reading a table, calling an API) runs it every time the scheduler parses the file, which is every few seconds. DAG files should only declare tasks.

> **Tip:** Use a `pool` for Spark tasks (for example `spark_prod`, five slots) so that a backfill of 200 dates cannot start 200 applications at once and starve the cluster queue.

::: deeper
**What `SparkSubmitOperator` actually does.** The hook assembles a `spark-submit` command line from the connection and the operator arguments (`conf`, `files`, `py_files`, `archives`, `jars`, `packages`, `application_args`, memory and executor settings) and runs it as a subprocess on the Airflow worker. In cluster deploy mode the subprocess is only a client, so the task polls the driver status (on YARN and standalone) until it ends. That requires a Spark distribution and the cluster's Hadoop configuration on every worker image and keeps one JVM client alive per task, which is the main reason many Kubernetes deployments use the operator-based approach instead.

**Spark on Kubernetes through an operator.** The Kubeflow Spark operator (earlier `spark-on-k8s-operator`) and the Apache Spark Kubernetes operator each define a custom resource for a Spark application. The orchestrator creates it, and the operator submits the driver pod, restarts it on failure according to the resource's policy and reports status. Airflow's job shrinks to creating the resource and watching it, and the resource YAML gets the same versioning treatment as code.

**Airflow 3.** Airflow 3.0 (April 2025) changed several things that matter to Spark teams; the release notes list the full set. Datasets were renamed **assets**, with asset-based scheduling extended so a DAG can run when upstream tables are updated, not only on a clock. **DAG versioning** keeps the structure that each run used, so changing a DAG does not rewrite the history of old runs. **Backfills** became first-class: they are scheduled as ordinary, tracked DAG runs and can be started from the UI or API, instead of a command-line process. Tasks now talk to an API server through a **Task Execution API** and the `airflow.sdk` package, instead of reading the metadata database directly, which isolates task code from the database and enables running tasks in other environments. **SLAs** and **SubDAGs** were removed. For catch-up semantics, check the default for `catchup` in the release notes of the version you run; setting it explicitly in every DAG removes the ambiguity.

**Choosing a different orchestrator.** Dagster models software-defined assets with typed IO managers and suits teams that think in tables; Prefect and Argo Workflows are other open options, and Argo suits Kubernetes-native shops. The reasoning above (logical date, idempotent outputs, versioned artifacts, thin tasks) holds for all of them. On Google Cloud the managed equivalents are Cloud Composer for Airflow and Dataproc for Spark clusters.

**Sensors versus dependencies.** Waiting for "the file to appear" is brittle: the file may arrive partially, late or twice. Prefer explicit dependency on the upstream task's success, or asset-based scheduling on a table update, or for lakehouse tables a check on a committed table version. Where a sensor is unavoidable, use a deferrable one with a timeout.

> **Interview:** *"How do you make a daily Spark job safe to retry and backfill?"* A good answer: "The job takes the logical date as an argument and never reads the clock. Its output is idempotent: dynamic partition overwrite for the date partitions or a MERGE on a key, so running a date twice gives the same table. Airflow retries failed tasks, and backfills re-run past dates through the same code path. A pool and `max_active_runs` limit concurrency so a backfill cannot flood the cluster. Downstream DAGs depend on task success or table updates, not on files appearing."
:::

::: check
?? Why pass `{{ ds }}` into the job instead of using today's date inside it?
The run is responsible for a logical date, not for the moment it executes. With the date passed in, retries and backfills reproduce exactly that period.

?? Which two output strategies make an orchestrator retry safe for a date-partitioned table?
Dynamic partition overwrite (only the partitions in the result are replaced) or MERGE on a business key. Plain append duplicates rows on retry.

?? What is the advantage of a Kubernetes operator-based Spark task over `SparkSubmitOperator`?
The Airflow worker does not need a Spark client and a long-lived JVM; it creates a Spark application resource and watches status, while the operator handles submission and driver restarts.
:::

::: resources
- Docs: [Apache Airflow documentation](https://airflow.apache.org/docs/) · DAGs, operators, executors, pools and scheduling
- Docs: [Airflow release notes](https://airflow.apache.org/docs/apache-airflow/stable/release_notes.html) · official; the Airflow 3 changes (assets, DAG versioning, backfills, Task Execution API, removals)
- Blog: [Airflow deep dive](https://datavidhya.com/learn/de-system-design/technology-deep-dives/airflow-deep-dive/) · DataVidhya, written for Airflow 2.x; scheduler, executors and metadata database internals
- Docs: [Airflow Apache Spark provider](https://airflow.apache.org/docs/apache-airflow-providers-apache-spark/stable/index.html) · `SparkSubmitOperator`, `SparkSqlOperator` and the Spark connection
- Docs: [Airflow executors](https://airflow.apache.org/docs/apache-airflow/stable/core-concepts/executor/index.html) · Local, Celery, Kubernetes and running several at once
- Repo: [apache/spark-kubernetes-operator](https://github.com/apache/spark-kubernetes-operator) · the Apache operator for Spark applications on Kubernetes
- Docs: [Orchestration in the Data Engineering course](index.html#orchestration) · orchestration concepts beyond Spark
:::

## Accountability

A job that runs correctly is not finished until someone can answer three questions about it: what does it touch, who owns it, and what does it cost. These questions are cheap to answer if the data is captured from the start and very hard to reconstruct during an incident or a budget review.

### Lineage, ownership and cost

::: plain
A food label lists ingredients, the maker and the price. Without it you cannot trace an allergy to its source, call the right person or judge whether the product is worth buying. Lineage is the ingredient list of a table (which jobs and tables it came from), ownership is the maker's name and phone number, and cost attribution is the price tag per team.
:::

**Lineage.** OpenLineage is an open standard for run events: when a job starts, completes or fails, it emits a JSON event naming the job, the run, and its input and output datasets, with optional **facets** (schema, data source, column-level lineage, SQL text, row counts). The Spark integration is a listener loaded into the application, so no job code changes. It inspects the logical plans Spark builds for each read and write and turns them into events. A backend such as Marquez, DataHub or OpenMetadata stores events and draws the graph.

```properties
spark.jars.packages=io.openlineage:openlineage-spark_2.13:<version>
spark.extraListeners=io.openlineage.spark.agent.OpenLineageSparkListener
spark.openlineage.transport.type=http
spark.openlineage.transport.url=http://marquez.internal:5000
spark.openlineage.namespace=prod-spark
```

(These properties need the OpenLineage package and a reachable backend, so they were not run in the offline check; choose the package version that matches the cluster's Scala and Spark versions from the integration docs.) With the Airflow OpenLineage provider enabled, the task also passes the parent job name and parent run id to Spark, so a Spark run is shown under its Airflow task and a backfill's runs stay distinguishable. A catalog with built-in lineage (Unity Catalog's open source version, DataHub, OpenMetadata) serves the same purpose for teams that standardise on it.

Lineage earns its keep in two moments. In **impact analysis**, before dropping or changing a column, the graph lists the downstream jobs and dashboards that read it. In **incident analysis**, when a table is wrong, the graph shows the upstream runs, their versions and their inputs, so the investigation walks upstream instead of guessing.

**Ownership.** Every table and every job needs an owning team, a service-level objective (for example "ready by 06:00 UTC, 99 percent of days") and an on-call route. Practical places to hold this: a `owner` and `tier` field in the DAG's `tags` and `default_args`, table properties in the catalog, and a `CODEOWNERS` file for the repository. Alerts (failure callbacks, freshness checks) go to the owner, not to a shared mailbox. A tiering rule such as "tier 1 pages someone at night, tier 3 waits until morning" keeps the on-call load honest.

**Cost attribution.** On a shared cluster the bill is mostly executor time, so the tools are whatever labels that time with a team.

| Platform | Attribution mechanism |
| --- | --- |
| YARN | Queues per team under the Capacity Scheduler (`spark.yarn.queue`); application tags with `spark.yarn.tags`; accounting from the ResourceManager's container-seconds |
| Kubernetes | One namespace per team with a `ResourceQuota`; labels and annotations on pods (`spark.kubernetes.driver.label.team=orders`, `spark.kubernetes.executor.label.team=orders`); cost tools such as OpenCost read these labels |
| Both | Application name conventions (`team.pipeline.version`), job descriptions, and the history server's executor run time per application |

The practical report is **cost per pipeline per day**: executor core-seconds multiplied by the internal rate for a core-hour, plus storage and shuffle-heavy outliers. Reviewing the top ten consumers monthly usually finds the same causes: a skewed join, too many small files, an over-provisioned executor count, a retry loop. These are the topics of the performance part of this course. On Google Cloud, labels on Dataproc clusters and billing export play the same role.

> **Pitfall:** Opening a ticket after a cost spike and finding that jobs share one queue, one service account and generic application names. Attribution cannot be added retroactively to runs that already happened; decide the labels before the first production run.

> **Tip:** Make the labels part of the shared submit wrapper or the DAG factory, not something each author remembers. A job without an owner tag should fail the CI check.

::: deeper
**How the Spark listener sees a query.** The OpenLineage integration implements `SparkListener` and a query execution listener. On each SQL execution end it takes the analysed and optimised plan, walks the leaf nodes to find input relations (tables, files, Kafka topics, JDBC sources) and the top command to find the output (an `InsertIntoHadoopFsRelationCommand`, a table write or a data source V2 write), then emits an event. Column-level lineage uses the expressions in the plan to map output columns to input columns. Because it reads plans, the quality of lineage depends on how much of the logic is expressed in DataFrame or SQL operations; logic hidden in a Python UDF is opaque, and a read through a custom data source may not be recognised.

**Event volume and failure modes.** A long streaming query emits events per micro-batch, so sampling and transport settings matter. If the backend is down, the HTTP transport can fail without failing the job in the default setup, but a misconfigured listener class on the classpath can fail application start-up, which is why the listener should be rolled out through staging first. Lineage emission must never be on the critical path of a production write.

**Dataset naming.** OpenLineage identifies a dataset by namespace and name (for example `hdfs://nn:8020` plus a path, or a catalog table). Two jobs agree on a dataset only if they produce the same pair, so naming conventions across Spark, Airflow, Flink and dbt need a short written standard. Inconsistent names are the most common reason a lineage graph has gaps.

**Cost at the Spark level.** For fine-grained attribution inside one application (one app running several teams' queries), the unit is the job or stage, labelled with `setJobGroup` or `setJobDescription`, and the numbers come from executor metrics and the event log (see [Metrics and the history server](#metrics)). Dynamic allocation reduces idle cost by releasing executors; the trade-offs are in [Running Spark](#deploy).

> **Interview:** *"How do you know what a column change will break?"* A good answer: "From lineage: the Spark OpenLineage listener and the Airflow provider send events to a backend, so I can query which jobs and datasets read the column, including column-level lineage where plans make it visible. I confirm with the owners recorded on those jobs, run the change in shadow mode and compare, and keep the old column during a deprecation window. Lineage gaps, usually from UDFs or inconsistent dataset names, I cover by code search and the contract tests."
:::

::: check
?? How does OpenLineage get information out of a Spark job without changing its code?
A Spark listener, loaded through `spark.extraListeners`, reads the query plans, finds input and output datasets and emits start, complete and fail events to a backend over a transport such as HTTP.

?? Why must cost labels exist before the first production run?
Attribution cannot be added to runs that already happened. Queues, namespaces, pod labels or application names are the only way to split shared cluster time by team afterwards.

?? Name three pieces of ownership metadata every production job should carry.
An owning team, a service-level objective or tier, and an on-call or alert route.
:::

::: resources
- Docs: [OpenLineage Spark integration](https://openlineage.io/docs/integrations/spark/) · listener setup, configuration and facets
- Docs: [OpenLineage specification](https://openlineage.io/docs/spec/object-model) · jobs, runs, datasets and facets
- Repo: [MarquezProject/marquez](https://github.com/MarquezProject/marquez) · open source lineage backend
- Docs: [Airflow OpenLineage provider](https://airflow.apache.org/docs/apache-airflow-providers-openlineage/stable/index.html) · parent run propagation to Spark
- Docs: [Running Spark on YARN](https://spark.apache.org/docs/latest/running-on-yarn.html) · `spark.yarn.queue` and `spark.yarn.tags`
- Docs: [OpenCost](https://www.opencost.io/docs/) · open source cost allocation for Kubernetes labels and namespaces
:::

## Wrap-up

### Cheat sheet

| Topic | Remember |
| --- | --- |
| Layout | Thin entry point, pure transforms, one I/O module, typed settings |
| Entry point | `spark-submit` needs one file; keep logic in the installed package |
| Settings | Structure in versioned files, run parameters on the command line, secrets from the environment |
| Resource settings | `spark.executor.memory` and similar go on submit, not `spark.conf.set` |
| Code shipping | Wheel for your code; `--py-files` only for pure-Python code |
| Dependencies | Packed environment with `--archives env.tar.gz#environment`, or a container image |
| Interpreter | Point `PYSPARK_PYTHON` or `spark.pyspark.python` into the unpacked environment; same Python minor version everywhere |
| Pinning | Lock file; do not make `pyspark` a runtime dependency |
| PR pipeline | Lint, types, local-mode unit tests, schema check; under ten minutes |
| Merge pipeline | Build once, integration on a small cluster, staging comparison, immutable publish |
| Deploy and rollback | Move a version pointer; roll back by moving it back |
| Airflow run | Logical date `{{ ds }}` passed as an argument, never the clock |
| Safe retries | Dynamic partition overwrite or MERGE; never plain append |
| Catch-up and backfill | Set `catchup` explicitly; limit with `max_active_runs` and a pool |
| Executors | Local (dev), Celery (workers and broker), Kubernetes (pod per task) |
| Airflow 3 | Assets, DAG versioning, tracked backfills, Task Execution API; SLAs and SubDAGs removed |
| Lineage | OpenLineage listener plus Airflow provider into a backend such as Marquez |
| Ownership and cost | Owner, SLO and on-call per job; queue or namespace and labels per team |

### Practice

::: try
**1. Settings loader.** Write a `load(env)` that merges `conf/base.toml` with `conf/<env>.toml`, returns a frozen dataclass and raises a clear error for an unknown environment. Add a test.
:::

?? A solution to 1
Read the base file, check that `conf/<env>.toml` exists and raise `ValueError(f"unknown environment {env!r}")` if not, merge one level deep with the environment values winning, and build the dataclass from the merged tables. The test writes two small TOML files into `tmp_path`, loads `"prod"` and asserts both the override and an inherited value, then asserts that `load("nope")` raises.

::: try
**2. Fix a ModuleNotFoundError.** A job using a `pandas_udf` fails on executors with `ModuleNotFoundError: pyarrow`, but passes on the driver. Describe the diagnosis and two durable fixes for a YARN cluster.
:::

?? Answer to 2
The driver has the package; executor Python workers do not. Verify by importing and printing `sys.executable` inside a `mapPartitions`. Fix one: build a locked environment in CI with `venv-pack`, store it in HDFS and submit with `--archives hdfs:///envs/pyenv-<hash>.tar.gz#environment` and `spark.pyspark.python=./environment/bin/python`. Fix two: have the platform team maintain a versioned environment on all nodes and select it with `spark.pyspark.python`. Prefer the first because the dependencies travel with the release.

::: try
**3. Idempotent daily job.** The job appends yesterday's orders to a table and Airflow retries it twice after a timeout, producing duplicates. Change the write and the DAG so retries and a backfill of the last 30 days are safe and cannot flood the cluster.
:::

?? A solution to 3
Pass `--date {{ ds }}`, filter the source on that date, and write with `spark.sql.sources.partitionOverwriteMode=dynamic` and `mode("overwrite")` partitioned by the date column, or MERGE on the order key if late updates arrive. In the DAG set `max_active_runs=2`, put the Spark task in a `pool` with a few slots, and trigger the backfill through the Airflow backfill command or UI. A re-run of a date then replaces that date's partition only.

::: try
**4. Interview: productionise a notebook.** A notebook reads two tables, joins, aggregates and writes a result. In two minutes, describe how you turn it into a production job on a shared on-prem cluster.
:::

?? Answer to 4
Split it into a package: pure transform functions, an I/O module, typed settings per environment and a thin entry point taking the logical date. Unit-test the transforms in local mode. CI lints, type-checks, builds a wheel and a packed environment once, runs an integration test on sample data, and publishes immutable versions. Airflow runs it with `SparkSubmitOperator`, passes `{{ ds }}`, uses dynamic partition overwrite so retries and backfills are safe, and limits concurrency with a pool. OpenLineage reports lineage, the DAG carries owner and tier tags, and the job is labelled with the team's queue so cost is attributable.

### What comes next

The next section, [MLlib and ML pipelines for data engineers](#mllib), moves from running data pipelines to preparing features and training models with Spark's machine learning library, where the same habits (versioned code, reproducible environments, idempotent runs) apply to model artifacts.
