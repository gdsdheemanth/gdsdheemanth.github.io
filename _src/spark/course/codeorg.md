This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### From notebook to product

::: plain
Notebook code that "works" is usually one long cell with hard-coded paths, no tests and manual reruns. A production Spark job is a small software product: versioned, configurable, tested, scheduled, observable and safe to re-run. Interviewers probe this to see whether you have operated pipelines, not just written them.
:::



### Project layout

```text
orders_pipeline/
  pyproject.toml            # package metadata and pinned dependencies
  src/orders_pipeline/
    jobs/daily_orders.py    # thin entry point: parse args, build session, call transforms, write
    transforms/orders.py    # pure DataFrame-in, DataFrame-out functions
    io/tables.py            # readers and writers for catalogs and paths
    config.py               # per-environment settings
  tests/                    # unit and integration tests
  conf/dev.yaml  conf/prod.yaml
```

- **Entry points** stay thin: argument parsing, configuration, wiring.
- **Transforms** hold the logic and are unit-tested.
- **Configuration** (table names, paths, sizes, feature flags) lives per environment, not in code.
- **Dependencies** are pinned and match the cluster's Spark, Scala and Python versions. Ship the code as a wheel (plus a packed environment where needed).

### CI/CD

1. On each pull request: lint and format checks, type checks, unit tests in local mode.
2. On merge: build the wheel or image, run integration tests on sample data in a staging environment, publish the artifact.
3. Deploy by updating the orchestrator's job definition to the new version; keep the previous version for rollback.
4. For large logic changes, run the new version in **shadow mode** (writing to a separate table) and compare outputs before switching.

### Orchestration

An orchestrator (Apache Airflow, Dagster, Databricks Workflows, cloud schedulers) handles schedules, dependencies, retries, backfills and alerting.

```python
from airflow import DAG
from airflow.providers.apache.spark.operators.spark_submit import SparkSubmitOperator
from datetime import datetime, timedelta

with DAG("daily_orders", start_date=datetime(2026, 1, 1), schedule="0 2 * * *",
         catchup=False, default_args={"retries": 2, "retry_delay": timedelta(minutes=10)}) as dag:
    build = SparkSubmitOperator(
        task_id="build_daily_orders",
        application="/opt/jobs/daily_orders.py",
        application_args=["--date", "{{ ds }}"],      # the logical date of this run
        conf={"spark.sql.sources.partitionOverwriteMode": "dynamic"})
```

Key ideas:

- Jobs take the **logical date** as a parameter (`{{ ds }}`), never "today", so any date can be re-run.
- Outputs are **idempotent** (dynamic partition overwrite or MERGE), so orchestrator retries and **backfills** are safe.
- `catchup` controls whether missed intervals run automatically.
- Downstream jobs depend on upstream **task success** (or table versions), not on files appearing.

### Lineage, ownership and cost

- **Lineage**: OpenLineage (with its Spark listener) and catalogs such as Unity Catalog record which jobs read and write which tables, enabling impact analysis ("what breaks if I change this column?").
- **Ownership**: every table and job has an owning team, an SLA and an on-call path.
- **Cost attribution**: tag clusters and jobs by team and pipeline; review the most expensive jobs regularly.

### Check yourself

::: check
?? Why should Spark jobs take the logical run date as a parameter?
So any period can be re-run or backfilled deterministically, instead of depending on the current date.

?? What makes orchestrator retries safe?
Idempotent outputs: re-running a date overwrites exactly that date's partitions or merges by key.

?? What is shadow mode and when do you use it?
Running a new version alongside the old one, writing to a separate output, and comparing results before switching; used for risky logic or engine upgrades.

?? What belongs in configuration rather than code?
Environment-specific table names, paths, resource sizes and feature flags.

?? Why track lineage?
To know which downstream tables and jobs are affected by a change or a data incident, and to debug where bad data came from.
:::

## Topics

The essentials of this area, one topic at a time.

### Project layout: jobs, transformations, IO, config

Separate thin job entry points from reusable transformation modules and I/O adapters.

### Config management per environment

Keep paths, table names and sizes in per-environment config, not in code.

### Packaging wheels and dependency pinning

Build a wheel for your code and pin dependency versions to match the cluster.

### CI: lint, type-check, unit tests, small-data integration tests

Run on every change; integration tests use small sample data in local mode.

### Orchestration: Airflow (SparkSubmitOperator, Databricks/EMR operators), Dagster, Databricks Workflows

Schedulers handle dependencies, retries, backfills and alerting.

### Backfills, catchup and idempotent date-partitioned jobs

Jobs parameterized by date and writing with partition overwrite can be backfilled safely.

### Lineage and catalogs: OpenLineage, Unity Catalog

Capture which jobs read and write which tables for impact analysis and debugging.

### Cost attribution and tagging

Tag clusters and jobs by team and pipeline to track and control spending.

### Airflow 3 (April 2025): what changed

Datasets were renamed assets and asset-based scheduling was extended; DAG versioning records each DAG's structure over time; backfills run as regular, tracked DAG runs; tasks talk to an API server through a Task Execution API instead of the metadata database; SLAs and SubDAGs were removed. Deferrable operators, run by the triggerer, free worker slots while a task waits on a long Spark or EMR job.

### Airflow executors: Local, Celery, Kubernetes

LocalExecutor runs tasks as processes on one machine; CeleryExecutor sends tasks through a broker to a pool of workers; KubernetesExecutor starts a pod per task (strong isolation, slower start). Whatever the executor, keep heavy data work in Spark and use Airflow only to orchestrate it.
