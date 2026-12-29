This section is for engineers who write DataFrame jobs every day and now want to know what Spark actually executes underneath. It assumes [Spark architecture and application lifecycle](#arch) (driver, executors, jobs, stages and tasks) and a working feel for the DataFrame API. It is also the base for [PySpark runtime and environment](#pyruntime), the next section, because the Python worker machinery hangs off the RDD layer.

**What you will be able to do afterwards**

- Name the five properties that define an RDD and explain how lineage lets Spark rebuild a lost partition without replicas.
- Tell narrow from wide dependencies on sight, predict where a stage boundary falls, and read `toDebugString()` output.
- Choose between `groupByKey`, `reduceByKey`, `aggregateByKey` and `combineByKey`, and between `repartition`, `coalesce` and `partitionBy`, and say what each costs.
- Use broadcast variables and accumulators correctly, and fix `Task not serializable` and `PicklingError` at the root instead of by trial and error.
- Pick a storage level, know when `cache` hurts, and choose between `checkpoint` and `localCheckpoint` to cut a long lineage.
- Give an honest answer to "would you ever use RDDs today?".

**The mental model.** An RDD is a *recipe*, not a container. It is a list of partitions plus a function that can produce any one of them from its parents. Nothing is computed when you build the recipe (transformations are lazy). When you call an action, the scheduler walks the recipe backwards, cuts it into stages wherever data has to move between partitions (wide dependencies), and runs one task per partition. If a partition is lost, the same recipe is replayed for just that partition. The DataFrame and SQL engines sit on top: Catalyst and Tungsten produce an optimized physical plan, and that plan finally executes as RDDs of rows. So every question about stages, shuffles, retries and caching is, underneath, a question about this model.

[[fig:rdd_lineage]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** Run the short examples in a local `pyspark` shell. `sc.parallelize(range(10), 4)` and `rdd.glom().collect()` (which shows the rows of every partition as a list) make partitions concrete faster than any diagram.

## The RDD model

The first group builds the abstraction from the ground up. First comes the definition and what makes an RDD fault tolerant, then the dependency types that decide stage boundaries and shuffles, and finally the everyday transformations, where most interview questions on this topic are actually asked.

The order matters. Dependencies only make sense once you accept that an RDD is a recipe with partitions, and the choice between `reduceByKey` and `groupByKey` only makes sense once you know what a shuffle dependency is.

### What an RDD is: five properties, lineage and laziness

::: plain
Think of a chain of kitchens that each cook one dish from the same recipe card. A **Resilient Distributed Dataset** is that recipe card plus a list of which kitchen cooks which portion. You never keep a spare copy of every dish. If one kitchen burns down, you take the card, find where the raw ingredients are, and cook that one portion again. Nothing is cooked at all until a customer actually orders (an action).
:::

An RDD is described completely by five things. In the Scala source (`org.apache.spark.rdd.RDD`) they are the abstract or overridable members of the class:

| Property | Scala member | What it answers |
|---|---|---|
| List of partitions | `getPartitions` | How is the data split? |
| Compute function | `compute(split, context)` | How do I produce the rows of partition *i*? |
| Dependencies | `getDependencies` | Which parent partitions does it need? |
| Partitioner (optional) | `partitioner` | For key-value RDDs, which key lives in which partition? |
| Preferred locations (optional) | `getPreferredLocations(split)` | Which hosts hold the input, so tasks can run next to it? |

A `HadoopRDD` takes its partitions from input splits, computes a partition by reading that split, has no parents, and reports the HDFS block hosts as preferred locations. A `MapPartitionsRDD` (what `map` and `filter` produce) has one parent, one-to-one partitions, and a compute function that applies your function to the parent's iterator. A `ShuffledRDD` has a shuffle dependency on its parent and a partitioner. Everything else is a combination of those.

**Lineage** is the graph of RDDs linked by their dependencies. It is what makes the RDD "resilient". The RDD paper (Zaharia et al., NSDI 2012) argues for *coarse-grained* transformations: one function applied to every record. Because the log of those functions is tiny, Spark can keep it instead of replicating data, and rebuild a lost partition by replaying only the slice of the graph that leads to it. Fine-grained shared-state systems cannot do that cheaply.

You can print the lineage with `toDebugString()` (it returns bytes in PySpark, hence `.decode()`):

```python
c = (sc.parallelize(["a b", "b c", "a a"] * 4, 4)
       .flatMap(str.split).map(lambda w: (w, 1)).reduceByKey(lambda a, b: a + b))
print(c.toDebugString().decode())
```

```text
(4) PythonRDD[5] at RDD at PythonRDD.scala:59 []
 |  MapPartitionsRDD[4] at mapPartitions at PythonRDD.scala:197 []
 |  ShuffledRDD[3] at partitionBy at ...
 +-(4) PairwiseRDD[2] at reduceByKey at ...
    |  PythonRDD[1] at reduceByKey at ...
    |  ParallelCollectionRDD[0] at readRDDFromFile at PythonRDD.scala:326 []
```

Read it from the bottom up. The number in parentheses is the partition count. The `+-` marks a shuffle dependency: everything below it is the previous stage. Notice that the `flatMap` and `map` have been fused into the single `PythonRDD[1]`: PySpark pipelines consecutive Python functions into one function call chain, so 30 chained `map` calls still show as one RDD.

**Transformations and actions.** A *transformation* (`map`, `filter`, `reduceByKey`, `join`) only creates a new RDD node. An *action* (`count`, `collect`, `take`, `reduce`, `saveAsTextFile`, `foreach`) calls `SparkContext.runJob`, which hands the final RDD to the `DAGScheduler`. Laziness is not an optimization detail: it is what allows Spark to see the whole chain before running it, pipeline narrow steps, and know the exact lineage to replay on failure. The cost is that errors surface late, in the first action, and that every action re-runs the whole chain unless you persist something (see the last topic of this section).

> **Pitfall:** Because evaluation is lazy, a `filter` or `map` that raises an exception on one bad row does not fail where you wrote it but at the next action, with a stack trace pointing into Spark internals. When debugging, force evaluation early with `rdd.take(1)` or `rdd.count()` after each suspect step.

**How a partition is really computed.** When a task runs, it calls `rdd.iterator(split, context)` on the last RDD. That method first checks whether the partition is persisted (`getOrCompute` via the BlockManager), then whether a checkpoint exists, and only otherwise calls `compute`. `compute` pulls rows from the parent's `iterator`, and so on down the chain. It is a chain of lazy iterators, so a row flows through the whole narrow pipeline before the next row is read, and no intermediate collection is built.

::: deeper
**Recomputation is selective, and its limits are real.** When an executor is lost, the scheduler does not rerun the job. Task results for finished partitions of *result* stages are already at the driver. For *shuffle map* stages, the map output files lived on the lost executor's disk, so those map outputs are marked missing (the `MapOutputTracker` removes them) and, when a reduce task reports a `FetchFailedException`, the scheduler resubmits only the missing map tasks. See [Shuffle internals](#shuffle) for the details. A cached partition that was only in memory on the dead executor is recomputed on demand from its parents.

**Where lineage is expensive.** Recovery cost is the cost of the slice of the graph back to the nearest available data. For an iterative algorithm that updates an RDD 100 times, each round adds a node and, if it includes a shuffle, a shuffle dependency. A failure late in the loop can replay every shuffle from the start. A very deep graph also costs on the driver: serializing the closure of a deeply nested RDD chain recurses and can throw `StackOverflowError`. Checkpointing (see the last topic) cuts the graph.

**Non-deterministic functions.** Replay only gives the same rows if the lineage is deterministic. A `map` that calls `random.random()` or reads the clock returns different values when a partition is recomputed. Spark marks RDDs whose output order or content can change on recompute as *indeterminate* (`DeterministicLevel`; the related incorrect-answer bug for shuffle plus repartition is SPARK-23207), for example `repartition` after a shuffle, which places rows round-robin starting at a random position. When a fetch failure forces part of such a stage to rerun, Spark must rerun all downstream stages that consumed it, not just the lost piece.

**Why the paper matters.** The paper compares RDDs with distributed shared memory systems that must checkpoint or replicate state, and reports iterative workloads running up to 20 times faster than Hadoop because the working set stays in memory. The "narrow" and "wide" dependency terms and the idea that the scheduler cuts stages at wide dependencies are introduced there.

> **Interview:** "How is Spark fault tolerant without replicating data?" A strong answer: "Each RDD records its parents and the function applied, which together form the lineage. Because transformations are coarse-grained and deterministic, a lost partition can be recomputed from its parents by replaying only that slice of the graph. Input data lives in reliable storage like HDFS or object storage, so the recipe always bottoms out in something durable. Shuffle outputs are kept on local disks, so after an executor loss Spark reruns only the missing map tasks. The weak spots are very long lineages, where recovery is slow, which I cut with a checkpoint, and non-deterministic functions, where replay might not reproduce the same rows."
:::

::: check
?? What five properties define an RDD?
Partitions, a compute function per partition, dependencies on parent RDDs, an optional partitioner, and optional preferred locations.

?? How does Spark recover a lost partition, and when can this be slow?
It recomputes only the lost partitions by replaying the lineage from the nearest available data. It is slow when the lineage is long or includes expensive shuffles; checkpointing cuts it.

?? Why does `rdd.map(f)` do no work on the line where you write it?
`map` is a transformation: it only creates a new RDD node whose compute function wraps `f`. Work starts when an action calls `runJob`.
:::

::: resources
- Paper: [Resilient Distributed Datasets](https://www.usenix.org/system/files/conference/nsdi12/nsdi12-final138.pdf) · NSDI 2012, the original definition of RDDs, lineage and narrow versus wide dependencies
- Docs: [RDD Programming Guide](https://spark.apache.org/docs/latest/rdd-programming-guide.html) · official guide to creating RDDs, transformations and actions
- Book: [The Internals of Spark Core: RDD](https://books.japila.pl/apache-spark-internals/rdd/) · the RDD contract class by class
- Repo: [RDD.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/rdd/RDD.scala) · the five members, `iterator` and `getOrCompute`
- Article: [SPARK-23207: shuffle+repartition on a DataFrame could lead to incorrect answers](https://issues.apache.org/jira/browse/SPARK-23207) · why indeterminate RDDs force larger reruns
:::

### Dependencies, stages and partitioning

::: plain
Imagine a post office sorting mail. Stamping every letter in your own pile is a **narrow** job: nobody needs anything from anyone else. Sorting letters into one bin per city is a **wide** job: every sorter hands pieces to every city bin, and no city bin can be closed until all sorters have finished. Spark's stage boundary is the moment where all the sorting must finish before the next step starts.
:::

[[fig:narrowWide]]

Dependencies are the second property of an RDD and the one the scheduler cares most about. There are two families, defined in `Dependency.scala`:

- **Narrow dependencies** (`NarrowDependency`): each child partition reads from a small, known set of parent partitions. `OneToOneDependency` (`map`, `filter`, `flatMap`, `mapPartitions`, `mapValues`), `RangeDependency` (`union`) and a many-to-one grouping (`coalesce` without shuffle, and the join of two RDDs that already share a partitioner). All narrow steps of a chain run in **one task per partition**, pipelined, with no data written between them.
- **Wide (shuffle) dependencies** (`ShuffleDependency`): a child partition may need rows from every parent partition. `groupByKey`, `reduceByKey`, `aggregateByKey`, `sortByKey`, `distinct`, `repartition`, and `join` or `cogroup` of RDDs that are not co-partitioned.

The scheduler (`DAGScheduler`) walks the lineage backwards from the action. At every `ShuffleDependency` it creates a `ShuffleMapStage` for the parent side, and the rest becomes a `ResultStage`. A stage boundary therefore means: the parent stage must finish writing all its shuffle files before the child stage starts reading. Number of tasks in a stage equals the partitions of its last RDD. That is why a job with two shuffles has three stages and why a single skewed shuffle partition can make a whole stage wait on one task.

**Where the partition count comes from.** It is easy to get wrong in interviews, so be precise:

| Source | Number of partitions |
|---|---|
| `sc.parallelize(data)` | `numSlices` if given, otherwise `spark.default.parallelism` |
| `sc.textFile(path)` | One per input split (about one per HDFS block, 128 MB), at least `minPartitions`, which defaults to `min(defaultParallelism, 2)` |
| `reduceByKey`, `groupByKey`, `join` with no count given | `spark.default.parallelism` if you set it, otherwise the largest partition count among the parents |
| `spark.default.parallelism` default | Total cores across executors (at least 2); cores of the machine in local mode |
| DataFrame shuffles | `spark.sql.shuffle.partitions` (200), a separate setting |

On PySpark 4.3.0 in local mode, `sc.textFile("/etc/hosts").getNumPartitions()` returns 2, which is the `minPartitions` rule at work.

**Choosing the number of partitions.** `repartition(n)` always shuffles. It can raise or lower the count and spreads rows round-robin, so partitions end up even. `coalesce(n)` by default does not shuffle, so it can only lower the count: it glues neighbouring partitions together, preferring ones on the same host. It is cheap, but the output can be uneven.

> **Pitfall:** A drastic `coalesce` removes parallelism from the *upstream* work too. `rdd.map(expensive).coalesce(1)` has no shuffle, so `map` and the merge run in one task. Checking with the status tracker, `coalesce(3)` on an 8-partition RDD ran its whole stage as 3 tasks, while `repartition(1)` ran 8 tasks and then 1. Use `repartition` (or `coalesce(n, shuffle=True)`, the same thing) when the work before it is heavy.

**Partitioners.** A pair RDD can carry a `Partitioner` that fixes which partition each key belongs to. `partitionBy(n)` shuffles once and attaches it. `HashPartitioner` assigns `hash(key) mod n` (non-negative); PySpark uses `portable_hash` so the same key lands in the same place in every Python worker. `RangePartitioner` is used by `sortByKey`: it samples the keys to choose boundaries so partitions hold contiguous key ranges. A known partitioner is valuable because operations that preserve it (`mapValues`, `filter`, `reduceByKey` with the same partitioner) can later join without another shuffle:

```python
a = pairs_a.partitionBy(4); b = pairs_b.partitionBy(4)   # two shuffles, once
a.mapValues(f).partitioner == a.partitioner              # True: keys unchanged
a.map(lambda kv: kv).partitioner                         # None: Spark cannot know keys are unchanged
a.join(b)                                                # no new shuffle: same partitioner
```

`map` drops the partitioner because the function could change the key. When you know it does not, `mapPartitions(f, preservesPartitioning=True)` keeps it. Joining two RDDs that were both `partitionBy(4)` produced a `PartitionerAwareUnionRDD` and no extra `ShuffledRDD`, while joining two non-partitioned RDDs added a shuffle.

**Preferred locations and locality.** For each task the scheduler tries the best locality level it can get: `PROCESS_LOCAL` (data cached in the same executor JVM), `NODE_LOCAL` (data on the same host, for example an HDFS block), `NO_PREF`, `RACK_LOCAL`, then `ANY`. It waits `spark.locality.wait` (3s) at each level before dropping to the next. On object storage there is no host affinity, so tasks are `ANY` and waiting only adds latency.

::: deeper
**How a shuffle dependency is represented.** `ShuffleDependency` holds the parent RDD, the `Partitioner`, a serializer, an optional `Aggregator` (the map-side combine functions) and a flag `mapSideCombine`. At creation it registers a shuffle id with the `ShuffleManager`. `reduceByKey` is `combineByKey` with `mapSideCombine = true`; `groupByKey` is the same with `mapSideCombine = false`. Details of what the writer does with it are in [Shuffle internals](#shuffle).

**Narrow does not mean "one parent".** `coalesce` produces a `CoalescedRDD` whose `PartitionCoalescer` groups parent partitions, balancing by size and locality. A child partition depends on several parents but still reads them inside one task. What makes it narrow is that each parent partition is consumed by at most one child partition and no data moves between hosts for the sake of regrouping.

**Skew and RDD joins.** Because a hash partitioner puts all rows of a key in one partition, one hot key means one huge task. RDDs have no adaptive query execution: AQE only re-plans SQL queries, so the skew fixes in [Adaptive Query Execution (AQE)](#aqe) do not apply to RDD code. The standard RDD fixes are salting the key (append a random suffix, aggregate twice) and broadcasting the small side.

**Reading the UI.** In the Stages tab the task count of a stage should equal the partitions of its last RDD. A stage of 1 task with a huge duration after a `coalesce(1)` is the symptom of the pitfall above. A stage with 200 tasks of a few KB each is the default `spark.default.parallelism`/shuffle partition count applied to tiny data; see [Partitioning and data layout](#partition).

> **Interview:** "Why do wide dependencies create stage boundaries, and how many stages does this job have: textFile, map, reduceByKey, map, sortByKey, collect?" Model answer: "A wide dependency means each child partition needs rows from many parents, so the child cannot start until every parent task has written its shuffle output. There are two shuffles, reduceByKey and sortByKey, so three stages: the read and first map, the stage after reduceByKey, and the stage after sortByKey that produces the result. sortByKey also runs a small sampling job first, to choose range boundaries, so the UI shows more than one job for that action."
:::

::: check
?? Why does a wide dependency create a new stage?
Each child partition needs data from many parent partitions, so all parent tasks must finish writing their shuffle output before any child task can read it.

?? Why does `map` drop the partitioner while `mapValues` keeps it?
`map` may change the key, so Spark cannot promise the old key-to-partition mapping still holds. `mapValues` cannot touch the key, so the partitioner stays valid.

?? When is `coalesce` the wrong choice compared with `repartition`?
When the work before it is heavy and you want to keep its parallelism: `coalesce` without shuffle also shrinks the upstream stage to the new, smaller number of tasks. It is also the wrong choice when you need evenly sized partitions.
:::

::: resources
- Book: [SparkInternals ch. 2: Job logical plan](https://github.com/JerryLead/SparkInternals/blob/master/markdown/english/2-JobLogicalPlan.md) · JerryLead, written for Spark 1.0.2: ideas hold, some details changed
- Book: [Spark Succinctly ch. 4: Spark Internals](https://www.syncfusion.com/succinctly-free-ebooks/spark/spark-internals) · 2015, pre-Spark 2: dependencies and partitioning in plain language
- Repo: [Dependency.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/Dependency.scala) · `NarrowDependency`, `OneToOneDependency` and `ShuffleDependency`
- Repo: [Partitioner.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/Partitioner.scala) · `HashPartitioner`, `RangePartitioner` and `defaultPartitioner`
- Docs: [Spark configuration: scheduling](https://spark.apache.org/docs/latest/configuration.html#scheduling) · `spark.locality.wait` and `spark.default.parallelism`
:::

### Transformations and pair RDD operations

::: plain
Most RDD work is a handful of moves: change each item, change many items at once, keep some, and combine by key. The only question that really matters is the last one. Counting votes by having each polling station add up its own ballots and phone in totals (**reduceByKey**) is far cheaper than posting every single ballot to head office (**groupByKey**).
:::

**Element-wise transformations.**

| Function | Shape | Notes |
|---|---|---|
| `map(f)` | one row in, one row out | Narrow, pipelined. |
| `flatMap(f)` | one row in, zero or more out | `f` returns an iterable; used to split lines into words. |
| `filter(p)` | keeps rows where `p` is true | Keeps the partitioner, since keys are untouched. |
| `mapPartitions(f)` | `f` gets an iterator for a whole partition and returns an iterator | Pay setup once per partition. |
| `mapPartitionsWithIndex(f)` | same, plus the partition number | Handy for debugging which partition holds what. |

`mapPartitions` is the tool for expensive setup: open a database connection, load a model or a lookup file once per partition instead of once per row. In a test, a function that stood for "open a connection" ran 4 times for 4 partitions and 1,000 rows. The iterator is lazy; if you build a full list inside the function you hold the whole partition in memory, so `yield` rows instead.

```python
def per_partition(it):
    conn = open_connection()        # once per partition
    try:
        for row in it: yield conn.lookup(row)
    finally:
        conn.close()                # runs when the iterator is exhausted
```

> **Pitfall:** Do not close a resource before the returned iterator is fully consumed. Returning a lazy generator and closing the connection in the same function body, outside the generator, closes it before any row is read. Doing it in the generator's `finally`, as above, is safe.

**Aggregating by key.** The four functions form a family. All of them are `combineByKey` in different clothes.

| Function | Map-side combine | Result type | Typical use |
|---|---|---|---|
| `groupByKey()` | No | `(K, Iterable[V])` | When you really need all the values together. |
| `reduceByKey(f)` | Yes | `(K, V)` | Sum, min, max, anything associative. |
| `foldByKey(zero, f)` | Yes | `(K, V)` | Like `reduceByKey` with a starting value. |
| `aggregateByKey(zero, seqOp, combOp)` | Yes | `(K, U)`, any type | Averages, sets, sketches. |
| `combineByKey(create, merge, mergeCombiners)` | Yes | `(K, C)`, any type | The general form; first value builds the accumulator. |

`reduceByKey` first merges values inside each map partition (map-side combine), then shuffles one partial result per key per partition, then merges the partials on the reduce side. The function must be **associative and commutative**, because Spark may apply it in any grouping and order. `groupByKey` ships every record and builds the value list in memory on the reducer, so a hot key can exhaust executor memory.

[[fig:rdd_aggregate]]

When the result type differs from the value type, use `aggregateByKey`. The average of values per key:

```python
p = sc.parallelize([("a", 1), ("a", 3), ("b", 5)], 2)
p.aggregateByKey((0, 0), lambda acc, v: (acc[0] + v, acc[1] + 1),
                          lambda x, y: (x[0] + y[0], x[1] + y[1])) \
 .mapValues(lambda s: s[0] / s[1]).collect()          # [('b', 5.0), ('a', 2.0)]
```

The zero value is the empty accumulator; `seqOp` folds one value into it inside a partition; `combOp` merges two accumulators across partitions. `combineByKey` does the same with `createCombiner` (turn the first value into an accumulator) in place of the zero. Computing an average with `reduceByKey` on the values alone is a classic bug, since averaging averages of unequal groups is wrong. Carry (sum, count).

**Other pair operations.** `mapValues` keeps the partitioner. `sortByKey` range-partitions then sorts within each partition. `countByKey` is an *action* that returns a map to the driver, so only use it when the number of distinct keys is small; to count by key at scale use `map(lambda kv: (kv[0], 1)).reduceByKey(add)`. `join`, `leftOuterJoin` and friends are built on `cogroup`, which gathers the values from several RDDs for each key: `cogroup` of `[(1,'a'),(2,'b')]` with `[(1,'x'),(1,'y')]` gave `(1, (['a'], ['x','y']))` and `(2, (['b'], []))` on PySpark 4.3.0.

**Miscellaneous.** `distinct` is `map(x -> (x, None))`, `reduceByKey` and `map` back: it shuffles. `sample(withReplacement, fraction, seed)` keeps each row independently with that probability, so the result size is *about* `fraction * count` (12 rows out of 1,000 at 0.01 in a local test); use `takeSample` for an exact count on the driver. `cartesian` produces every pair and has M times N partitions, so sizes explode. `zipWithIndex` gives consecutive indexes and must first count every partition to know the starting offset, so it launches an extra job (a local check showed 2 jobs against 1 for a plain `map().count()`), while `zipWithUniqueId` skips that job by using `k * numPartitions + partitionIndex`, giving unique but not consecutive ids.

> **Tip:** In PySpark, `join` and `cogroup` choose the output partition count differently from Scala. Joining two 4-partition RDDs with no count given produced 8 partitions on PySpark 4.3.0, because PySpark unions the inputs first. Pass `numPartitions` explicitly.

::: deeper
**What `reduceByKey` does inside.** On the map side, an `ExternalSorter` or (in Python) an `ExternalMerger` holds a hash map of partial combiners and spills to disk when it grows too large, so even the combine step is memory bounded. In Python `spark.python.worker.memory` (512m) is the per-worker threshold before it spills during aggregation. `groupByKey` in PySpark also spills (`ExternalGroupBy`), but the values of one key still have to be materialised for you in the end.

**Why associativity is mandatory.** Map-side combine applies `f` to partial subsets in an arbitrary grouping, and the reduce side merges partials in an arbitrary order that depends on which fetches finish first. A non-associative function like subtraction or "average of averages" gives different answers from run to run. Floating point addition is only approximately associative, so sums of doubles can differ in the last digits between runs.

**Cost of `groupByKey` in numbers.** For 3,000,000 `(key, 1)` records over 2 keys in 8 partitions, `groupByKey` shuffles 3,000,000 records; `reduceByKey` shuffles at most 2 keys times 8 partitions = 16 partial sums. Same answer, five orders of magnitude fewer shuffled records. When keys are nearly unique (every key appears once), map-side combine has nothing to combine and the two cost about the same.

**`sortByKey` runs more than one job.** The `RangePartitioner` first samples every parent partition to estimate key boundaries. In PySpark 4.3.0 the UI showed 3 jobs for one `sortByKey().count()`: a count to size the sample, a sample collect, and the sorting job itself. If you see surprising extra jobs in the UI before a sort, that is why. See also [Shuffle internals](#shuffle) for how the actual sort reaches the files.

**The DataFrame equivalents.** `groupBy().agg(sum(...))` gets the map-side partial aggregation automatically (`HashAggregate` partial and final), so the `groupByKey` trap mostly disappears in DataFrames. The `groupByKey` pitfall survives in `Dataset.groupByKey(...).mapGroups(...)` and in `groupBy().applyInPandas`, where all rows of a group are handed to your function at once.

> **Interview:** "reduceByKey versus groupByKey, and when would you use aggregateByKey?" Model answer: "Both shuffle by key, but reduceByKey merges inside each map partition first, so at most one partial per key per partition crosses the network, and no task holds all the values of a key. groupByKey ships every record and builds the full list on the reducer, which is slow and can run out of memory on a hot key. reduceByKey needs an associative, commutative function and its output type equals the input value type. When the accumulator type is different, for example (sum, count) for an average, or a set of distinct values, I use aggregateByKey with a zero value, a function to fold a value into the accumulator inside a partition, and one to merge accumulators across partitions. In a DataFrame I would not think about this at all, since the partial aggregation is automatic."
:::

::: check
?? Why is `reduceByKey` usually better than `groupByKey`?
It combines values on the map side before shuffling, so far less data crosses the network and no task has to hold every value of a hot key in memory.

?? How would you compute the mean per key on a pair RDD?
Use `aggregateByKey` or `combineByKey` with a (sum, count) accumulator, then `mapValues(sum / count)`. Do not average partial averages.

?? Why does `zipWithIndex` trigger a job but `zipWithUniqueId` does not?
`zipWithIndex` needs the size of every earlier partition to compute consecutive starting offsets, so it counts partitions first. `zipWithUniqueId` computes ids as `k * numPartitions + partitionIndex` locally.
:::

::: resources
- Docs: [RDD Programming Guide: transformations](https://spark.apache.org/docs/latest/rdd-programming-guide.html#transformations) · the full list of transformations and actions with semantics
- Repo: [PairRDDFunctions.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/rdd/PairRDDFunctions.scala) · `combineByKeyWithClassTag`, with `reduceByKey` and `groupByKey` built on it
- Docs: [PySpark RDD API reference](https://spark.apache.org/docs/latest/api/python/reference/pyspark.html#rdd) · signatures of every RDD method in Python
- Book: [The Internals of Spark Core: ShuffledRDD](https://books.japila.pl/apache-spark-internals/rdd/ShuffledRDD/) · the RDD that implements the reduce side
- Blog: [Avoid GroupByKey](https://databricks.gitbooks.io/databricks-spark-knowledge-base/content/best_practices/prefer_reducebykey_over_groupbykey.html) · the Databricks knowledge base page on the same trade-off
:::

## Shared variables and closures

Normally every task works on its own private copy of whatever variables your function mentions. That is safe, and it is also the source of two classic problems: a big read-only value is shipped again and again, and a counter updated inside a task is invisible to the driver. Spark answers with two special variable types, and a third topic, serialization failures, comes from the same mechanism.

### Closures, broadcast variables and accumulators

::: plain
A function you pass to `map` is like a note you hand to a hundred couriers. If the note says "use the price list on page 3", you have to staple a copy of that price list to every note. A **broadcast variable** is the price list pinned once in each office. An **accumulator** is a tally box: every courier drops a mark in, only the manager reads the total, and the couriers cannot see each other's marks.
:::

**Closures.** The function you pass to a transformation, together with every variable it references from the enclosing scope, is serialized by the driver and sent to executors inside the task. In Scala this is Java serialization (after `ClosureCleaner` has nulled out outer references the function does not use); in PySpark it is `cloudpickle`, which pickles the function by value, including referenced globals. Each executor deserializes its own copy, so a task cannot change a driver variable.

```python
total = 0
def add(x):
    global total; total += x
rdd.foreach(add)      # runs on executors; the driver's `total` is still 0
```

In local mode this can appear to work, then break on a cluster. That is a classic review comment: never use plain variables to carry results out of a task.

**`Task not serializable`.** If something the closure references cannot be serialized, the job fails before any task runs. In Scala you get `org.apache.spark.SparkException: Task not serializable`, naming the class. In PySpark the same failure shows up as `PicklingError: Could not serialize object: TypeError: cannot pickle '_thread.lock' object`; a test that captured an object holding a `threading.Lock` through `self`. Typical causes and fixes:

| Cause | Fix |
|---|---|
| Closure uses `self.field` in a method, so `self` is captured whole | Copy the field to a local variable first: `k = self.k; rdd.map(lambda x: x * k)` |
| Connection, client, lock, `SparkContext` or `SparkSession` captured | Create the object inside `mapPartitions` or `foreachPartition` |
| Large lookup table captured | Broadcast it |
| Scala: a non-serializable class referenced inside a closure | Make it `Serializable`, mark the field `@transient lazy val`, or move the function to a standalone `object` |

> **Pitfall:** A task whose serialized closure is large is slow in a quiet way. Spark logs `Stage N contains a task of very large size (X KiB). The maximum recommended task size is 1000 KiB.` That warning means you captured something that should have been broadcast.

**Broadcast variables.** `sc.broadcast(value)` ships a read-only value to each executor once, not once per task. Tasks read it with `.value`.

```python
lookup = sc.broadcast({"US": "United States", "IN": "India"})
named = rdd.map(lambda r: (lookup.value.get(r[0]), r[1]))
lookup.unpersist()      # drop executor copies; they are re-fetched if used again
lookup.destroy()        # drop everywhere; using it afterwards fails
```

[[fig:rdd_broadcast]]

The default implementation is `TorrentBroadcast`. On the driver the value is serialized, compressed (`spark.broadcast.compress`, true) and cut into blocks of `spark.broadcast.blockSize` (4m), which are stored in the driver's `BlockManager` as `BroadcastBlockId` pieces. A task that calls `.value` on an executor that has no copy asks for the blocks in random order, from the driver or from any executor that already holds them, and stores each block it gets so others can fetch it from there. Then it assembles the value once; every other task on that executor reuses the same object. This spreads the load: the driver sends each block a small number of times instead of one full copy per executor. Checksums on pieces (`spark.broadcast.checksum`, true) catch corruption.

Spark SQL does the same thing for broadcast joins (`spark.sql.autoBroadcastJoinThreshold`, 10 MB); see [Join strategies in the physical plan](#joinphys). In PySpark, the value is pickled on the driver and written to a local file, the JVM broadcasts that file, and each Python worker loads it lazily on first use, so a broadcast of large Python objects costs deserialization time in every Python worker process.

> **Tip:** Broadcast only if it is used many times or is bigger than a few hundred KB. A 20-row dict is fine in a closure. A 200 MB model must be broadcast, and also check that it fits in executor memory once per executor (or per Python worker).

**Accumulators.** An accumulator is a variable that tasks may add to and only the driver may read. In Python: `acc = sc.accumulator(0)`, `acc.add(1)` in tasks, `acc.value` on the driver. In Scala, `AccumulatorV2` subclasses (`LongAccumulator`, `DoubleAccumulator`, `CollectionAccumulator`) can be named and then show up in the Spark UI Stages tab, which is why they are good for counting bad records. Each task keeps a local copy and sends its updates back with the task result, and the driver merges them.

The guarantee is narrow and must be stated exactly. Updates made inside **actions** (like `foreach`) are applied **once per task**, even if the task is retried. Updates made inside **transformations** may be applied more than once, when a task is retried, when a stage is resubmitted after a fetch failure, or when the RDD is evaluated more than once because it was not cached. In a local test, an accumulator incremented in a `map` over 100 rows read **200** after two `count()` calls, **100** when the RDD was cached first, and **100** when the same increment ran inside `foreach`.

::: deeper
**The driver-side merge.** When a task finishes, its `TaskResult` carries the task's accumulator updates. `DAGScheduler.updateAccumulators` merges them in the driver only for tasks counted as successful. For a result stage, a partition's update is applied for the first successful attempt only. Speculative duplicates and retried attempts do not double-count in actions. For a map stage that is resubmitted, the map tasks run again and their accumulator updates are merged again, which is the source of double counting inside transformations.

**Broadcast lifecycle.** `unpersist` removes cached blocks from executors (and optionally blocks until done) but keeps the driver's copy, so the variable can be used again and will be re-fetched. `destroy` also removes it from the driver and makes any later use an error (on PySpark 4.3.0, a closure using a destroyed variable failed with `Task not serializable`, wrapping the "Attempted to use Broadcast after it was destroyed" internal error). The `ContextCleaner` removes broadcasts automatically once the driver object is garbage collected (`spark.cleaner.referenceTracking`, true), but on a driver with lots of free heap that can take long, so long-running applications that create a broadcast per iteration should call `unpersist` or `destroy` themselves, or executor memory fills with dead values.

**Closure cleaning and the Scala trap.** In Scala, an anonymous function defined inside a class carries a reference to `this`, so a field access inside `rdd.map` serializes the whole enclosing object and everything it points to. The cleaner removes unused outer references but cannot remove `this` if the function really uses a field. Copying to a local `val` is the standard fix.

**Python worker reuse.** With `spark.python.worker.reuse` (true), Python worker processes live across tasks. A module-level cache or a loaded model therefore survives between tasks on the same worker, which is a useful trick for expensive initialization and a hazard for state that leaks between tasks. See [PySpark runtime and environment](#pyruntime).

**Alternatives.** For read-only data you control, shipping a file with `--files` or `spark.files` and loading it per executor, or reading a small table into a DataFrame and broadcast-joining it, are often cleaner than a Python-level broadcast. For metrics, prefer named accumulators in Scala or the observation API (`DataFrame.observe`) in SQL, which counts exactly once per query.

> **Interview:** "A counter you updated inside `map` shows a different value every run. Why, and what do you do?" Model answer: "Accumulator updates in transformations are only reliable if each task runs exactly once. A retried task, a recomputed stage after a lost shuffle output, a speculative copy, or a second action on an uncached RDD can apply the update again. Spark guarantees once-only updates only inside actions like foreach. So I either move the counting into an action, cache the RDD before the second use so nothing is recomputed, treat the number as approximate (it is fine for monitoring, not for business logic), or compute the quantity as a real aggregation that Spark merges correctly."
:::

::: check
?? Why can an accumulator count the same record twice?
Updates inside transformations are re-applied if the task is retried or the RDD is recomputed; only updates inside actions are guaranteed once per task.

?? Where do broadcast blocks come from, and why is it cheaper than sending the value in each task?
The driver splits the serialized value into blocks (4 MB by default) stored in its BlockManager. Executors fetch blocks from the driver or from other executors that already have them, and keep one copy for all their tasks, instead of receiving a full copy per task.

?? Your PySpark job fails with `PicklingError: ... cannot pickle '_thread.lock' object`. Where do you look?
At what the function passed to `map` or `foreach` captures: usually a client, lock or session held in `self` or a global. Create it inside `mapPartitions` or copy only the plain values you need into local variables.
:::

::: resources
- Docs: [RDD guide: shared variables](https://spark.apache.org/docs/latest/rdd-programming-guide.html#shared-variables) · official semantics of broadcast variables and accumulators
- Book: [SparkInternals ch. 7: Broadcast](https://github.com/JerryLead/SparkInternals/blob/master/markdown/english/7-Broadcast.md) · JerryLead, written for Spark 1.0.2: ideas hold, some details changed
- Book: [The Internals of Spark Core: TorrentBroadcast](https://books.japila.pl/apache-spark-internals/broadcast-variables/TorrentBroadcast/) · block splitting, fetching and assembling
- Blog: [Spark Internals stories: Broadcast variables and accumulators](https://vinodkc.github.io/sparklearning/broadcast/broadcast_variables_and_accumulators.html) · Vinod KC
- Repo: [TorrentBroadcast.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/broadcast/TorrentBroadcast.scala) · `writeBlocks`, `readBlocks` and the block size
- Docs: [Spark configuration: compression and serialization](https://spark.apache.org/docs/latest/configuration.html#compression-and-serialization) · `spark.broadcast.*` settings
:::

## Persistence, checkpointing and the case for RDDs today

The last group is about not recomputing, and about when the RDD layer is the right tool at all. Caching and checkpointing are the two ways to stop a long recipe from being replayed, and they answer different questions: one is about speed, the other about reliability.

### Persistence, checkpointing and the case for RDDs today

::: plain
Cooking the same sauce for every dish is wasteful, so you make a pot and keep it on the stove: that is **cache**. If the stove might break and re-making the sauce takes three hours, you also freeze a batch in the cellar: that is **checkpoint**. The frozen batch lets you throw away the recipe history, but it costs a trip to the cellar to write it.
:::

[[fig:rdd_persist]]

**Cache and persist.** `rdd.cache()` is `persist()` with the default level. `persist(level)` chooses where partitions live and in what form. The first action that computes the RDD stores each partition as it is produced; later actions read the stored blocks (through `getOrCompute` in `rdd.iterator`) instead of replaying the lineage. Nothing is stored at the time you call `cache()`: it only marks the RDD.

| Storage level | Where | Form | Notes |
|---|---|---|---|
| `MEMORY_ONLY` | Heap | Deserialized objects (Scala), pickled bytes (PySpark) | Default for RDDs. A partition that does not fit is not stored and is recomputed on use. |
| `MEMORY_ONLY_SER` (Scala, Java) | Heap | Serialized bytes | Smaller, costs CPU to read. |
| `MEMORY_AND_DISK` | Heap, spills to disk | Deserialized, written to disk serialized | Evicted partitions go to local disk, not lost. |
| `DISK_ONLY` | Local disk | Serialized | Slow, but never recomputes. |
| `*_2` (e.g. `MEMORY_AND_DISK_2`) | As above | As above | Second replica on another executor. |
| `OFF_HEAP` | Off-heap memory | Serialized | Needs `spark.memory.offHeap.enabled` and `spark.memory.offHeap.size`. |

Two checked facts about defaults: in PySpark an RDD's `cache()` reported `Memory Serialized 1x Replicated`, because data in Python workers is pickled bytes anyway, and PySpark has no separate `_SER` levels. A DataFrame's `cache()` reported `Disk Memory Deserialized 1x Replicated` (`MEMORY_AND_DISK_DESER`), a different default from the RDD one. The `_SER` levels use less memory, but each read deserializes. With Kryo (`spark.serializer`) they are usually much smaller than Java-serialized objects. `spark.rdd.compress` (false) can shrink serialized partitions further at CPU cost.

**Eviction and memory.** Cached blocks live in *storage memory*, which shares the unified region with execution memory (`spark.memory.fraction` 0.6; see [Memory management and tuning](#memory)). Execution can evict cached blocks, but only down to `spark.memory.storageFraction` (0.5) of that region; storage can never push out running execution. Eviction is LRU, and Spark will not evict another partition of the *same* RDD to make room for one more. With `MEMORY_ONLY`, an evicted partition is dropped and recomputed on the next use; with `MEMORY_AND_DISK` it is written to disk. Check the **Storage** tab of the UI: *Fraction Cached* below 100% means the data does not fit.

**When caching hurts.** Cache only RDDs that are used more than once and are expensive to rebuild. Caching something used once wastes memory and serialization time. Many big caches evict each other and starve execution memory, causing spills and GC pressure; a cached RDD that is bigger than storage memory with `MEMORY_ONLY` is recomputed on every use and pays the caching cost on top. Always `unpersist()` when done, since otherwise blocks only go away under memory pressure or when the object is garbage collected on the driver.

> **Pitfall:** `rdd.take(5)` or `first()` after `cache()` materializes only the partitions it touched, so the cache is partly filled. To populate all of it, run a full action such as `count()`.

**Checkpointing.** Caching keeps the lineage, so it speeds up reuse but does not shorten recovery or bound the lineage's size. A checkpoint does both by writing the data out and replacing the lineage with a read of it.

- `sc.setCheckpointDir(path)` then `rdd.checkpoint()` marks the RDD. After the first action that computes it, Spark runs a **second job** that writes every partition to the directory (HDFS, or any S3-compatible store such as MinIO) and rewires the RDD to a `ReliableCheckpointRDD`. The lineage is gone: on PySpark 4.3.0 `toDebugString()` after the checkpoint showed two lines, the `PythonRDD` over a `ReliableCheckpointRDD`.
- `rdd.localCheckpoint()` skips the reliable directory and keeps the data in executor storage, using memory and disk (`MEMORY_AND_DISK`). It is much faster to write, but if an executor is lost the data is gone and the job fails, as the lineage no longer exists to recompute from. The documentation also warns that it is not safe with dynamic allocation, where executors disappear by design.

> **Pitfall:** `checkpoint()` runs a separate job after your action, which **recomputes the RDD** unless it is cached. In a local test, an accumulator in the `map` read 200 for `checkpoint()` alone and 100 when `cache()` came first. Always `rdd.cache(); rdd.checkpoint()` together.

Use a checkpoint for iterative algorithms (graph and ML loops that update an RDD every round, usually every 10 to 50 rounds), for the output of a very expensive stage you do not want to repeat after any failure, and to bound the driver's planning cost. DataFrames have `df.checkpoint(eager=True)` and `df.localCheckpoint()`, with the same trade-offs, and are a common fix for a query plan that grows with every loop iteration. Checkpoint files are not deleted when the application ends unless `spark.cleaner.referenceTracking.cleanCheckpoints` is set to true (default false), so clean the directory yourself.

::: deeper
**What happens inside.** `RDD.persist` registers the RDD's `StorageLevel` with the `SparkContext`. On compute, `getOrCompute` asks the executor's `BlockManager.getOrElseUpdate` for an `RDDBlockId(rddId, partition)`; on a miss it computes the iterator, stores the block through `MemoryStore` (or `DiskStore`) and returns it. The driver's `BlockManagerMaster` tracks which executor holds which block and feeds `preferredLocations`, which is how a later job gets `PROCESS_LOCAL` tasks next to the cached data. `RDDCheckpointData` has two implementations, `ReliableRDDCheckpointData` (writes files with a `ReliableCheckpointRDD`) and `LocalRDDCheckpointData` (forces a disk-using persist level and relies on the block manager).

**Cache and lost executors.** A cached partition on a lost executor is a plain cache miss: it is recomputed from lineage (or, with `_2`, read from the replica). This costs nothing extra when it works, but a long lineage turns the recompute into a minutes-long stall. That is when a reliable checkpoint pays off. Note that with dynamic allocation, executors holding cached blocks are not removed until `spark.dynamicAllocation.cachedExecutorIdleTimeout` (infinite by default) expires, so cached data can pin executors.

**Spark Connect and the future of RDDs.** The Spark Connect client (the thin client used with a remote Spark server) has no `SparkContext` and no RDD API: `df.rdd` and `sparkContext` are not available. Code that must run both ways has to stay in the DataFrame API. See [Spark Connect](#connect).

**When RDDs are still the right tool.** The DataFrame engine adds Catalyst, Tungsten's compact binary rows and AQE, none of which understand opaque RDD lambdas. The reasons left to use RDDs are narrow: custom partitioners and very low-level control over placement; data with no tabular shape (a stream of arbitrary objects, binary blobs processed by library code); **barrier execution mode** (`rdd.barrier()`, SPARK-24374) for gang-scheduled distributed training; **stage-level scheduling** with `ResourceProfile` (SPARK-27495) to give different stages different executor resources; and small utility jobs where `mapPartitions` is the simplest way to run a function everywhere. For per-batch custom Python logic over structured data, `mapInPandas` and `mapInArrow` on a DataFrame keep Catalyst, columnar Arrow batches and AQE in the plan, and are usually both faster and shorter.

**Cost of dropping down.** `df.rdd` converts every row from Spark's internal binary format into JVM `Row` objects, and for PySpark pickles them to Python workers (`javaToPython`, visible in `df.rdd.toDebugString()` as a stack of `MapPartitionsRDD`s). Optimizations like column pruning, predicate pushdown and codegen stop at that boundary.

> **Interview:** "When would you checkpoint, and what is the difference from cache?" Model answer: "Cache stores computed partitions on the executors to avoid recomputation, but the lineage stays, so a lost executor means recomputing from the source. Checkpoint writes the data to reliable storage and truncates the lineage, so recovery is a file read and the graph stays small. I use it for iterative jobs with a lineage that grows every round, and after very expensive shuffles. Because the checkpoint runs as a second job, I cache the RDD first so it is not computed twice. localCheckpoint is faster because it writes only to executor disks, but it is not fault tolerant, so I would avoid it with dynamic allocation or on spot-like hardware."
:::

::: check
?? What is the difference between `cache` and `checkpoint`?
Cache keeps data in memory or disk but keeps lineage for recovery; checkpoint writes to reliable storage and truncates the lineage.

?? Why should you call `cache()` before `checkpoint()`?
The checkpoint is written by a separate job run after your first action. Without a cache that job recomputes the whole RDD, so the work is done twice.

?? Give two situations where `MEMORY_ONLY` caching hurts.
When the data is used only once (pure overhead) and when it is bigger than the available storage memory: the partitions that do not fit are recomputed on every use, and the cache also squeezes execution memory.
:::

::: resources
- Docs: [RDD persistence](https://spark.apache.org/docs/latest/rdd-programming-guide.html#rdd-persistence) · official storage levels and how to choose one
- Book: [SparkInternals ch. 6: Cache and checkpoint](https://github.com/JerryLead/SparkInternals/blob/master/markdown/english/6-CacheAndCheckpoint.md) · JerryLead, written for Spark 1.0.2: ideas hold, some details changed
- Blog: [Spark Internals stories: Cache wisely](https://vinodkc.github.io/sparklearning/memory/caching_strategy.html) · Vinod KC
- Repo: [ReliableCheckpointRDD.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/rdd/ReliableCheckpointRDD.scala) · how checkpoint files are written and read back
- Article: [SPARK-27495: stage level scheduling](https://issues.apache.org/jira/browse/SPARK-27495) · the SPIP for per-stage resources on the RDD API
- Article: [SPARK-24374: barrier execution mode](https://issues.apache.org/jira/browse/SPARK-24374) · the SPIP for gang-scheduled distributed training
:::

## Wrap-up

### Cheat sheet

| Question | Answer |
|---|---|
| Five RDD properties | Partitions, `compute`, dependencies, optional partitioner, optional preferred locations |
| Narrow dependencies | `map`, `filter`, `flatMap`, `mapPartitions`, `mapValues`, `union`, `coalesce`, co-partitioned `join`: pipelined in one task |
| Wide dependencies | `groupByKey`, `reduceByKey`, `sortByKey`, `distinct`, `repartition`, non-co-partitioned `join`: shuffle and new stage |
| Reading `toDebugString` | Number in parentheses is partitions; `+-` marks a shuffle (stage) boundary |
| Default partitions | `parallelize`: `spark.default.parallelism`; `textFile`: one per split, `minPartitions` `min(defaultParallelism, 2)` |
| `repartition` vs `coalesce` | `repartition` always shuffles and balances; `coalesce` merges without shuffle and also shrinks upstream parallelism |
| Partitioner kept by | `mapValues`, `filter`, `mapPartitions(..., preservesPartitioning=True)`; dropped by `map` |
| Key aggregation | `reduceByKey` (map-side combine, associative function); `aggregateByKey` / `combineByKey` for a different result type; `groupByKey` only when all values are needed |
| Extra jobs | `zipWithIndex` (counts partitions), `sortByKey` (samples for range boundaries); `zipWithUniqueId` needs none |
| Broadcast | `TorrentBroadcast`, `spark.broadcast.blockSize` 4m, `spark.broadcast.compress` true; `unpersist` frees executors, `destroy` frees all |
| Accumulator guarantee | Exactly once only inside actions; transformations may re-apply on retry or recompute |
| Task not serializable | Closure captured `self`, a connection, a lock or the context; copy values to locals or build inside `mapPartitions` |
| Closure size warning | Task larger than about 1000 KiB: broadcast the captured data |
| Default storage level | RDD `cache()`: `MEMORY_ONLY` (pickled in PySpark); DataFrame `cache()`: `MEMORY_AND_DISK_DESER` |
| Eviction | LRU in storage memory; execution can evict storage down to `spark.memory.storageFraction` (0.5) |
| `checkpoint` | Second job writes to reliable dir, lineage cut; `cache()` first or the RDD is computed twice |
| `localCheckpoint` | Executor storage, fast, not fault tolerant, unsafe with dynamic allocation |
| RDDs under Spark Connect | Not available (no `SparkContext`); stay on DataFrames and `mapInPandas` |
| Valid reasons to use RDDs | Barrier mode, stage-level scheduling, custom partitioning, non-tabular data |

### Practice

::: try
**1. Read a lineage.** For `sc.parallelize(range(100), 6).map(f).filter(g).reduceByKey(h, 3)` (assume `f` returns pairs) predict the partition counts, the number of stages, and where `toDebugString()` shows the stage boundary. Then run it and compare.
:::

?? Answer to 1
Six partitions up to and including the filter, one stage of 6 tasks (map and filter pipelined), then a shuffle into 3 partitions and a second stage of 3 tasks: two stages in total. The `+-(6)` line sits below the `ShuffledRDD` with 3 partitions, marking everything under it as the previous stage. In PySpark the map and filter appear fused into one `PythonRDD`.

::: try
**2. Average per key.** Given a pair RDD of (user, amount), write the code that returns the average amount per user with one shuffle and no `groupByKey`, and say why `reduceByKey(lambda a, b: (a + b) / 2)` is wrong.
:::

?? A solution to 2
Carry a (sum, count) accumulator and divide at the end:

```python
avg = (pairs.aggregateByKey((0, 0), lambda a, v: (a[0] + v, a[1] + 1),
                                    lambda x, y: (x[0] + y[0], x[1] + y[1]))
            .mapValues(lambda s: s[0] / s[1]))
```

The pairwise average is not associative: Spark merges partials in arbitrary grouping, so the result changes with partitioning and ordering, and it weights groups of different sizes equally.

::: try
**3. Co-partitioned join.** Two large pair RDDs are joined every hour in a loop and each join shuffles both sides. Redesign it so the repeated joins avoid the shuffle, and say what you must not do between partitioning and joining.
:::

?? Answer to 3
Call `partitionBy(n)` with the same partitioner and count on both RDDs once, `cache()` them, then join inside the loop: matching partitions are read in the same task, no new shuffle. Between partitioning and joining use only partitioner-preserving operations (`mapValues`, `filter`, `mapPartitions` with `preservesPartitioning=True`). A plain `map` or `keyBy` drops the partitioner and brings the shuffle back. If the loop changes the data, repartition only the changed side.

::: try
**4. Production incident.** An iterative PySpark job (graph propagation) runs 60 rounds. Round 1 to 20 are fast, then each round gets slower, the driver CPU is high, and on one night an executor loss makes the job restart nearly from the beginning. Explain the cause and the fix, and list the three settings or calls you would add.
:::

?? A solution to 4
The lineage grows by a few RDDs, including shuffles, every round, so planning and serialization on the driver cost more each round, and an executor loss triggers recomputation of shuffle outputs back through all earlier rounds. Fix by truncating lineage every N rounds (N around 10):

```python
sc.setCheckpointDir("hdfs:///checkpoints/job42")
if i % 10 == 0:
    ranks.cache(); ranks.checkpoint(); ranks.count()
```

Also `unpersist` the previous round's RDD after the new one is materialized, set a cleanup policy for the checkpoint directory (`spark.cleaner.referenceTracking.cleanCheckpoints` or a scheduled delete), and if the job is DataFrame based use `df.checkpoint()` instead. Use `localCheckpoint` only if executors are stable and dynamic allocation is off.

::: try
**5. Counter drift.** A job counts malformed rows with an accumulator incremented inside a `map`, then calls `count()` and `saveAsTextFile` on the same uncached RDD. The counter is about double the real number. Explain, and give two fixes.
:::

?? Answer to 5
Two actions on an uncached RDD evaluate the `map` twice, so each bad row is counted twice (a retried task would also add again). Fix 1: cache the RDD before the first action. Fix 2: move the counting into an action (`foreach`) or compute it as a real aggregation, for example `filter(is_bad).count()`. Treat transformation-side accumulators as approximate.

### What comes next

You now have the engine's lowest layer: recipes, partitions, dependencies, closures and caches. [PySpark runtime and environment](#pyruntime) takes this into Python: how the JVM and the Python worker processes talk to each other, how cloudpickle and Arrow move data, and how to ship a Python environment to executors, which is where the RDD ideas of this section (serialization, worker reuse, broadcast) meet everyday PySpark problems.
