This section is for engineers who write DataFrame jobs and read physical plans, and who now want to know why those jobs are fast (or, occasionally, unexpectedly slow) at the level of bytes and generated code. It assumes [Catalyst optimizer and query planning](#catalyst) (the plan that Tungsten executes) and [Execution model and scheduling](#sched) (tasks, stages and partitions). Senior interviews use this material to separate people who tune by folklore from people who can explain what the CPU is actually doing.

**What you will be able to do afterwards**

- Draw the `UnsafeRow` layout for a given row, compute its size, and explain why it beats a tree of JVM objects for memory, garbage collection, hashing, sorting and shuffling.
- Explain how execution memory, off-heap pages, the pointer-plus-prefix sorter and the binary hash map fit together, and size `spark.memory.offHeap.size` without getting the container killed.
- Describe the Volcano iterator model, how whole-stage code generation replaces it, and recognise fused stages (`*(n)`) in an `explain()` plan.
- Name what breaks a codegen stage (Exchange, Python UDFs, unsupported operators, wide schemas, oversized methods), read the generated Java with `explain("codegen")`, and use the internal settings for diagnosis.
- Explain vectorized readers, `ColumnarBatch`, `ColumnarToRow`, and what native engines (Photon, Gluten with Velox, DataFusion Comet, RAPIDS) change, including how they fall back.

**The mental model.** Tungsten is one idea applied three times: make the JVM behave like a systems language. Data is stored as raw bytes in memory Spark manages itself (the row format and page allocator), the per-row work is compiled into one tight loop instead of interpreted through a tree of operators (code generation), and where the data source is columnar, whole batches of values are processed at once instead of one row at a time (vectorization). Each step removes a different cost: object overhead and garbage collection, virtual calls and memory traffic between operators, and per-row decoding overhead.

[[fig:unsafeRow]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Memory and data layout

Early Spark processed data as ordinary JVM objects. A row with four fields became a `Row` object plus four boxed values, each with an object header, spread across the heap. Memory was several times larger than the raw data, the garbage collector had to trace and clean all of it, and every comparison chased pointers. **Project Tungsten** (introduced between Spark 1.4 and 2.0) attacked this by taking control of memory. The two topics below cover the layout (what a row looks like in memory, and how objects are converted to it) and the machinery built on top of it (pages, off-heap allocation, the sorter and the hash map).

### UnsafeRow, binary rows and encoders

::: plain
Think of a spreadsheet printed on one long strip of paper with fixed-width columns, versus a pile of index cards, each in its own envelope with its own label. The strip is compact, you can jump to column three by arithmetic, and you can compare two strips byte by byte. The envelopes need a filing system and a cleaner to tidy up afterwards. `UnsafeRow` is the strip; JVM objects are the envelopes.
:::

**What it is.** Inside the engine, a DataFrame row is an `UnsafeRow` (class `org.apache.spark.sql.catalyst.expressions.UnsafeRow`): one contiguous block of bytes, addressed by a base object and an offset so it can live on the heap or off-heap. The block has three regions:

1. **Null bitmap.** One bit per field, rounded up to whole 8-byte words. A null is a set bit; the slot value is ignored.
2. **Fixed-length region.** One 8-byte slot per field. Fixed-width types (boolean, byte, short, int, long, float, double, date, timestamp, small decimals) store the value directly in the slot. Variable-width types store an **offset and a length** packed into the 8 bytes (offset in the high 32 bits, length in the low 32 bits), pointing into the third region.
3. **Variable-length region.** Strings, binaries, large decimals, arrays, maps and nested structs, each padded to a multiple of 8 bytes.

**Worked example.** A row `(id: long, name: string = "ab", score: double)` has 3 fields: bitmap 8 bytes, three slots 24 bytes, and the string `"ab"` padded to 8 bytes in the variable region. Total: **40 bytes**, in one block, with no pointers inside it. The same row as a JVM `Row` holding a boxed `Long`, a `String` (object plus a `byte[]`) and a boxed `Double` spans about five separate objects, each with a 12 to 16 byte header, so it is several times larger and spread over five places in memory.

**Why this layout wins.**

| Property | JVM objects | UnsafeRow |
|---|---|---|
| Memory per row | Headers, padding, references per field | Bitmap plus 8 bytes per field plus data |
| Garbage collection | Many small objects to trace and free | One byte block; none inside it |
| Field access | Pointer chase per field | Offset arithmetic: base + 8 * ordinal |
| Equality and hashing | Call `equals` and `hashCode` per field | Compare or hash the raw bytes of the block |
| Shuffle and spill | Serialize and deserialize every object | Copy the bytes; no per-field conversion |
| Cache locality | Fields scattered across the heap | Row is contiguous in memory |

Fixed 8-byte slots also mean the layout of a row is known from the schema alone, so the generated code (next group) can read field 3 with a single memory load. This is why DataFrame caches (`df.cache()`) and shuffle files are much smaller than caches of RDDs of Python or Java objects.

> **Pitfall:** The fixed-slot design makes very wide schemas costly in a different way. A table with 2,000 columns has a 16 KB fixed region per row even if most values are null, and generated code that touches many fields grows large (see the next group). Select only the columns you need as early as possible.

**Encoders: the bridge from objects to bytes.** DataFrames work on `UnsafeRow`s directly, so there is no conversion at all. The typed **Dataset API** (Scala and Java: `Dataset[Person]`, `ds.map(p => ...)`) lets you write lambdas over real objects, so Spark needs a way to convert between `Person` and `UnsafeRow`. That is the job of an **`Encoder[T]`**: a pair of serializer and deserializer expressions, built by Catalyst as an `ExpressionEncoder` and compiled into generated code. `Encoders.product`, `Encoders.bean` and the implicit encoders for case classes derive them from the class structure and the schema; `Encoders.kryo` and `Encoders.javaSerialization` store an opaque binary blob when no structured encoder exists, which gives up the optimizations (no column pruning, no predicate pushdown, no field access).

The cost model follows: a typed lambda forces Spark to deserialize each row into an object, run your function, and serialize the result back, so the optimizer cannot see inside it. Untyped column expressions (`col("amount") > 100`) stay in binary form and are optimized. PySpark has no typed Dataset API, so Python code always uses DataFrames; the equivalent cost there is the Python UDF boundary, covered later in this section.

::: deeper
**Inside the code.** `UnsafeRowWriter` and `BufferHolder` write rows during generated code: the writer reserves the fixed region, then appends variable-length data and patches the offset and length into the slot. `UnsafeProjection` converts any `InternalRow` into an `UnsafeRow`. When you see `UnsafeRowWriter` in `explain("codegen")` output, that is this layout being produced. `GenericInternalRow` and `SpecificInternalRow` are the heap-object variants used by some interpreted paths.

**Why "unsafe".** The class uses `sun.misc.Unsafe`-style raw memory access (wrapped in Spark's `Platform` class) with no bounds checks. Correctness comes from the generated code and the schema, not from the runtime. A bug in a custom `Encoder` or hand-written expression can corrupt memory or crash the JVM rather than throw an exception. This is also why you should never implement `UnsafeRow`-level operators casually.

**Complex types.** Arrays use an `UnsafeArrayData` layout (element count, null bitmap, fixed-width element slots, then variable data) and maps are two arrays, keys and values. Nested structs are stored as an embedded `UnsafeRow` in the variable region. This is why wide nested structs (many nested fields) hit the `spark.sql.codegen.maxFields` limit counted over all nested fields, not just top-level ones.

**Decimals.** Decimals with precision of at most 18 are stored as a scaled long directly in the slot; larger precisions go to the variable region as bytes. Keeping money columns at `decimal(18, x)` or below keeps arithmetic on the fast path.

**Kryo versus product encoders.** A `Dataset[(Int, String)]` with the default product encoder has a two-column schema Catalyst can optimize. The same data with `Encoders.kryo` has a single `value: binary` column, so a filter on the first element cannot be pushed down and the whole object must be deserialized. A common production regression is adding one field of an unsupported type and silently switching a class to kryo.

> **Interview:** "Why is the DataFrame API faster than RDDs of objects in Spark?" A strong answer: "Three reasons. The schema is known, so Catalyst can optimize the plan, prune columns and push predicates. Rows are stored as `UnsafeRow`: contiguous bytes with a null bitmap, fixed 8-byte slots and a variable region, so there are no per-field objects, no garbage collector pressure, hashing and sorting work on raw bytes, and shuffles copy bytes instead of serializing objects. And the per-row work is compiled by whole-stage code generation into a single loop. A typed Dataset lambda or a Python UDF forces conversion to objects and breaks the fast path."
:::

::: check
?? Why is an UnsafeRow faster to work with than a JVM object row?
It is one contiguous byte block with fixed slots and no per-field objects, so it uses less memory, avoids GC pressure, and can be hashed, compared and serialized as raw bytes.

?? Compute the size of an UnsafeRow with fields (int, string "hello", long).
Bitmap 8 bytes, three slots 24 bytes, and the 5-byte string padded to 8 bytes: 40 bytes.

?? Why does the typed Dataset API need Encoders, and why does the DataFrame API not?
Typed lambdas operate on JVM objects, so Spark needs an encoder to convert objects to and from `UnsafeRow`. DataFrames operate on `UnsafeRow`s directly through Catalyst expressions, so no conversion is needed.
:::

::: resources
- Blog: [Project Tungsten](https://www.databricks.com/blog/2015/04/28/project-tungsten-bringing-spark-closer-to-bare-metal.html) · the original announcement: binary format, cache-aware algorithms and code generation
- Blog: [Spark Internals stories: Tungsten](https://vinodkc.github.io/sparklearning/tungsten/tungsten_and_binary_rows.html) · Vinod KC's walk through binary rows
- Repo: [UnsafeRow.java](https://github.com/apache/spark/blob/master/sql/catalyst/src/main/java/org/apache/spark/sql/catalyst/expressions/UnsafeRow.java) · the layout documented in the class comment
- Paper: [Spark SQL: Relational Data Processing in Spark](https://people.csail.mit.edu/matei/papers/2015/sigmod_spark_sql.pdf) · SIGMOD 2015, DataFrames, Catalyst and the Tungsten motivation
- Docs: [The Internals of Spark SQL: Encoders](https://books.japila.pl/spark-sql-internals/Encoder/) · ExpressionEncoder and encoder kinds
:::

### Managed memory, off-heap pages, cache-aware sorting and hashing

::: plain
A warehouse manager who lets every shelf be rented out by individual workers ends up with chaos and a cleaner always sweeping. Tungsten instead rents out whole aisles: Spark asks for big blocks of memory called pages, hands pieces to tasks, and keeps the ledger itself. And when sorting thousands of parcels, it sorts the small index cards (address plus first letters of the label), not the parcels themselves.
:::

**Execution memory and pages.** Spark's unified memory manager (`UnifiedMemoryManager`) divides the JVM heap between **execution** (shuffles, sorts, joins, aggregations) and **storage** (cached data, broadcast variables) with a soft boundary. `spark.memory.fraction` (default 0.6) is the share of heap (minus a 300 MB reserve) used for both together, and `spark.memory.storageFraction` (default 0.5) is the part of it protected for storage. Inside the engine, a `TaskMemoryManager` hands each task **pages** from a `MemoryAllocator`. A page is a large contiguous block, either a `long[]` on the heap or a chunk of raw native memory. Operators that need large buffers (the sorter, the hash map, the shuffle writer) request pages from it and track record locations as a 64-bit address made of a page number and an offset within the page.

**On-heap versus off-heap.** Heap pages are huge arrays, so the garbage collector sees a few big objects, not millions of small ones: that alone removes most GC cost. **Off-heap** pages go further: the memory is allocated outside the JVM with `Unsafe.allocateMemory`, so the collector never scans or moves it at all.

```properties
spark.memory.offHeap.enabled   true
spark.memory.offHeap.size      4g
```

Both settings are real and default to `false` and `0`, and `offHeap.size` must be positive when enabled. When enabled, Spark's execution and storage memory pools are larger by that amount, and the execution pages come from native memory. The trade-offs:

| | On-heap pages | Off-heap pages |
|---|---|---|
| GC visibility | Big arrays, modest scanning | Invisible to the collector |
| Sizing | Part of `spark.executor.memory` | Separate; you must size it |
| Container limit | Inside heap limit | Added to the container request |
| Failure mode | `OutOfMemoryError`, long GC pauses | Container kill (YARN or Kubernetes) if sizing is wrong |

> **Pitfall:** Off-heap size is memory the container needs on top of the heap and `spark.executor.memoryOverhead`. On YARN and Kubernetes Spark adds it to the container request, but native libraries, Python workers and Netty buffers also live outside the heap. Oversizing off-heap without raising the overhead produces `Container killed by YARN for exceeding memory limits` or an `OOMKilled` pod, not a Java exception.

> **Tip:** Turn off-heap on when long garbage collection pauses show up in the Spark UI (GC Time in the executor tab above roughly 10 percent of task time) on large aggregations and sorts, and the heap is already sized sensibly. For small executors or modest data it rarely pays for the extra sizing work. A related, separate setting, `spark.sql.columnVector.offheap.enabled` (internal; it defaults to the value of `spark.memory.offHeap.enabled`, so `false` unless you enabled off-heap memory), controls whether the vectorized readers allocate their column vectors off-heap.

[[fig:tungsten_sort]]

**Cache-aware sorting.** A naive sort moves rows or compares them through pointers, and each comparison may miss the CPU cache. Tungsten's `UnsafeInMemorySorter` keeps an array of 16-byte entries: an 8-byte **record pointer** and an 8-byte **key prefix** (the first bytes of the key, encoded so that an unsigned numeric comparison matches the sort order). It sorts only this compact array. Most comparisons are decided by the prefix without touching the record; only when prefixes are equal does the comparator follow the pointers and compare the full keys. Records are never moved. `UnsafeExternalSorter` wraps it: when memory runs out it spills the sorted run to disk and later merges the runs, which is the engine behind map-side shuffle sorting and sort-merge joins.

**Cache-aware hashing.** Aggregation and hash joins use `BytesToBytesMap`, an open-addressing hash table whose keys and values are `UnsafeRow` bytes stored in pages, with a compact pointer array for probing. Probing touches a small array and then one contiguous record. For `HashAggregateExec` the generated code can also use a small fast first-level map (`spark.sql.codegen.aggregate.map.twolevel.enabled`, default `true`), falling back to the general map when it fills, and ultimately to sort-based aggregation if memory runs out.

::: deeper
**Memory accounting.** Each task has a share of execution memory between 1/(2N) and 1/N of the pool, where N is the number of active tasks on the executor, so tasks cannot starve one another. Consumers (`MemoryConsumer` subclasses such as the sorter) call `acquireExecutionMemory`; if the pool cannot satisfy it, the manager asks other consumers to **spill** (`spill()`), and if nothing can be freed the task fails with `SparkOutOfMemoryError: Unable to acquire N bytes of memory`. In the UI this shows as non-zero Spill (Memory) and Spill (Disk) columns; spills are slow but safe, OOM is not.

**Page size.** The page size defaults to a value derived from executor memory and cores (`spark.buffer.pageSize`, unset by default). A single record larger than the maximum page size fails with an error that points at the record size, which usually means a pathological row (a huge string, array or map column).

**Why the prefix trick has limits.** Prefix comparison is exact for numerics and short strings, but for long strings with a common prefix (URLs, paths with the same directory) every prefix ties and Spark falls back to full comparisons, losing the cache benefit. Sorting by a hashed or truncated key, or by a surrogate integer, helps for such data.

**Off-heap in practice.** Because off-heap pages are not scanned by the collector, a leak or a mis-sized setting shows up as slowly growing RSS, not heap growth. Check the process RSS (`ps`, container metrics) alongside GC logs; heap dumps will not show off-heap contents. Spark UI's Executors tab shows off-heap storage and execution memory usage columns when enabled.

> **Interview:** "When would you enable off-heap memory and what does it cost?" A good answer: "When large sorts, aggregations or caches cause long GC pauses even with a tuned heap: pages allocated off-heap are invisible to the collector. I set `spark.memory.offHeap.enabled=true` and a size, and I add that size to the container's memory because it is on top of heap and overhead; otherwise the resource manager kills the container. The cost is explicit sizing and harder debugging, since heap dumps do not show it. For small workloads or when G1 already behaves, I leave it off."
:::

::: check
?? What is the trade-off of off-heap memory?
No GC overhead for that data, but it must be sized explicitly and is added to the container's memory, so misconfiguration causes container kills.

?? Why does Tungsten sort a pointer-plus-prefix array instead of sorting the rows?
The 16-byte entries stream through the CPU cache and most comparisons are decided by the 8-byte prefix, so the large records are rarely touched or moved.

?? A task fails with `Unable to acquire memory`. What does that mean?
The task could not get a page from the execution pool even after other consumers spilled, so it cannot proceed. Reduce per-task memory pressure (more partitions, fewer cores per executor) or raise executor memory.
:::

::: resources
- Docs: [Tuning Spark: memory management](https://spark.apache.org/docs/latest/tuning.html#memory-management-overview) · unified memory, storage fraction, GC tuning
- Docs: [Spark configuration: memory](https://spark.apache.org/docs/latest/configuration.html#memory-management) · `spark.memory.*` and off-heap settings
- Repo: [UnsafeInMemorySorter.java](https://github.com/apache/spark/blob/master/core/src/main/java/org/apache/spark/util/collection/unsafe/sort/UnsafeInMemorySorter.java) · the pointer and prefix array
- Repo: [BytesToBytesMap.java](https://github.com/apache/spark/blob/master/core/src/main/java/org/apache/spark/unsafe/map/BytesToBytesMap.java) · the binary hash table
- Blog: [The Internals of Spark SQL: Tungsten](https://books.japila.pl/spark-sql-internals/tungsten/) · memory manager and pages
:::

## Generated code

Compact bytes remove the memory cost. The next cost is CPU time spent in the interpreter that walks the plan. A query like `scan → filter → project → aggregate` is a few lines of logic, but a generic engine executes it through layers of abstraction. The two topics below explain the classic model and the fix (whole-stage code generation), then the practical side: what ends a fused stage, which settings control it, how fallback works, and how to read the generated Java.

### From the Volcano model to whole-stage code generation

::: plain
Imagine an assembly line where, for every single item, a manager walks to each station, asks "have you got the next one?", and walks back. That is the iterator model: the walking costs more than the work. Whole-stage code generation tears down the stations and writes one worker's recipe that does filter, project and add-to-total in a single pass over the item.
:::

**The Volcano model.** The classic query-execution design (Graefe's Volcano) has every operator implement `next()`. The root calls `next()` on its child, which calls `next()` on its child, down to the scan; rows flow up one at a time. It is simple and composable, but for each row and each operator it costs a virtual method call (the CPU cannot predict or inline the target), and every operator writes its output row to memory for the parent to read. For cheap per-row work such as `amount > 100`, this overhead dominates: CPU time goes to control flow, not computation.

[[fig:tungsten_volcano]]

**Whole-stage code generation (Spark 2.0).** `WholeStageCodegenExec` fuses a chain of operators into one generated Java class. The idea is the produce/consume protocol of `CodegenSupport`. Each supporting operator can generate code for two things: `doProduce` (how to emit its input loop) and `doConsume` (what to do with each row the child hands up). The scan's `doProduce` writes the `while` loop; the filter's `doConsume` writes `if (!cond) continue;` and then calls the parent's consume; the aggregate's consume writes the update to the hash map. The result is the loop an experienced programmer would write by hand: the row is a set of local variables, values stay in registers, there are no virtual calls between operators, and the JIT compiler sees one hot loop it can optimize and vectorize.

**How a plan becomes a fused stage, step by step:**

1. Planning produces the physical plan (`SparkPlan` tree).
2. The `CollapseCodegenStages` preparation rule walks the tree and wraps each maximal run of operators that support codegen in a `WholeStageCodegenExec`, assigning it a stage number. A node that does not support codegen ends the run; its input is bridged with an `InputAdapter`.
3. At execution, `WholeStageCodegenExec.doExecute` generates Java source for the whole subtree (operators call each other's `doConsume` while the source is built) and compiles it with **Janino**, an in-process Java compiler, into a class extending `BufferedRowIterator`.
4. Each task instantiates the class for its partition and calls its `processNext()` loop; compiled code is cached per plan.
5. The generated source embeds the logic of every Catalyst expression through expression-level codegen (`Expression.genCode`), so an expression like `(id % 300) > 100` becomes a few lines of Java arithmetic.

In text plans, operators sharing the same `*(n)` prefix are in codegen stage n. Plans are shown without stars when [adaptive execution](#aqe) has not yet run the stage; on Spark 4.3.0 with `spark.sql.adaptive.enabled=false` for readability:

```text
df.filter("amount > 100").groupBy("country").agg(F.sum("amount")).explain()

*(2) HashAggregate(keys=[country], functions=[sum(amount)])
+- Exchange hashpartitioning(country, 200), ENSURE_REQUIREMENTS, [plan_id=23]
   +- *(1) HashAggregate(keys=[country], functions=[partial_sum(amount)])
      +- *(1) Project [cast((id % 5) as string) AS country, (id % 300) AS amount]
         +- *(1) Filter ((id % 300) > 100)
            +- *(1) Range (0, 1000000, step=1, splits=4)
```

Stage 1 fuses range, filter, project and partial aggregation into one loop; the `Exchange` ends it (a shuffle boundary is always a codegen boundary), and stage 2 is the final aggregate. With AQE enabled (the default) the printed pre-execution plan shows `AdaptiveSparkPlan isFinalPlan=false` and no stars, because the stages are still being decided; look at the final plan in the SQL tab of the UI or after the query ran. Note also that code generation counts one stage per task pipeline, not per Spark stage: the plan above is two codegen stages and two Spark stages here, but a plan with a broadcast join can have several codegen stages inside one Spark stage.

::: deeper
**Why not just rely on the JIT?** The JVM JIT can inline virtual calls only when the call site is monomorphic, and a generic `next()` call site in a shared operator class sees many receiver types across queries, so it stays megamorphic. Generated code creates a fresh class per stage whose call sites are static, so the JIT sees straight-line code. The Databricks post "Apache Spark as a Compiler" quantifies this, and the design follows Thomas Neumann's HyPer paper *Efficiently Compiling Efficient Query Plans for Modern Hardware* (VLDB 2011), which fuses pipelines between materialization points.

**Which operators participate.** Operators that extend `CodegenSupport` include range and (columnar) scans via `ColumnarToRow`, `ProjectExec`, `FilterExec`, `HashAggregateExec`, `SortExec`, `BroadcastHashJoinExec`, `SortMergeJoinExec` and `ShuffledHashJoinExec`, `ExpandExec`, `SampleExec`, `GenerateExec` for some generators, and `UnionExec` in the recent versions (next topic). `Exchange` operators, window functions (`WindowExec`) and Python evaluation operators do not fuse. Join codegen has two sides: the probe side is fused into the stage, while the build side is a separate stage that materializes a hash relation first.

**The produce/consume callbacks and method splitting.** Because every operator inlines its logic into one method, a deep plan could exceed the JVM's 64 KB bytecode limit per method. `CodeGenerator` splits big expression trees and the per-operator consume code into helper methods (`spark.sql.codegen.splitConsumeFuncByOperator`, default `true`) to stay under it, and the JIT itself refuses to compile methods over 8,000 bytes of bytecode (`-XX:HugeMethodLimit`), so very large generated methods run interpreted by the JVM, which is why the Spark setting for this limit exists (next topic).

**Metrics.** In the SQL tab of the UI, each codegen stage shows as a `WholeStageCodegen (n)` box with the total duration of the whole fused pipeline, not per operator, because the operators no longer exist as separate steps. This is the reason per-operator timing for fused operators is unavailable, and why a "Filter" box has no time of its own.

> **Interview:** "What is whole-stage code generation?" A strong answer: "It replaces Volcano-style execution, where each operator pulls rows through a virtual `next()` call, with one generated Java loop per stage. `CollapseCodegenStages` wraps supporting operators in `WholeStageCodegenExec`; each operator contributes code through `doProduce` and `doConsume`; Janino compiles it. Rows live in local variables and registers, there are no virtual calls or intermediate row buffers, and the JIT optimizes one tight loop. In `explain()` the fused operators share a `*(n)` prefix. Exchanges, Python UDF evaluation and unsupported operators end a stage."
:::

::: check
?? What does whole-stage code generation replace, and why is it faster?
It replaces the iterator model's per-operator `next()` calls with one fused generated loop per stage, keeping values in registers and avoiding virtual calls and intermediate materialization.

?? In an `explain()` plan, what do the `*(1)` and `*(2)` prefixes mean and what ends a stage?
Operators with the same number are compiled into one generated class. A node that does not support codegen (Exchange, Python UDF evaluation, some others) ends a stage.

?? Which Java compiler does Spark use for generated code and which rule decides the stage boundaries?
Janino compiles the generated source; the `CollapseCodegenStages` rule wraps supported operators in `WholeStageCodegenExec`.
:::

::: resources
- Blog: [Apache Spark as a Compiler](https://www.databricks.com/blog/2016/05/23/apache-spark-as-a-compiler-joining-a-billion-rows-per-second-on-a-laptop.html) · the whole-stage codegen announcement and benchmark
- Docs: [The Internals of Spark SQL: Whole-stage code generation](https://books.japila.pl/spark-sql-internals/whole-stage-code-generation/) · CodegenSupport, produce and consume, stage boundaries
- Blog: [Spark Internals stories: Expressions all the way down](https://vinodkc.github.io/sparklearning/catalyst/expression_tree.html) · how Catalyst expressions generate Java
- Repo: [WholeStageCodegenExec.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/WholeStageCodegenExec.scala) · `CollapseCodegenStages` and the stage class
- Paper: [Efficiently Compiling Efficient Query Plans for Modern Hardware](https://www.vldb.org/pvldb/vol4/p539-neumann.pdf) · Neumann, VLDB 2011, the idea Spark follows
- Docs: [SPARK-12795 Whole stage codegen](https://issues.apache.org/jira/browse/SPARK-12795) · the umbrella JIRA
:::

### What breaks codegen, the settings, and reading the generated code

::: plain
A recipe card has a fixed size. If a dish needs too many steps to fit on one card, the cook falls back to reading the long cookbook page by page, slower but it works. Codegen has the same arrangement: the fused loop is a size-limited card, and anything that cannot be written onto it is cooked the slow way.
:::

**What breaks or limits a codegen stage.**

| Cause | What happens | How to see it |
|---|---|---|
| Exchange (shuffle, broadcast exchange) | Always a stage boundary | `Exchange` between `*(n)` groups |
| Python UDF or other Python evaluation | Runs in a Python worker outside the JVM loop; the stage splits around `ArrowEvalPython` or `BatchEvalPython` | Operator without a star between starred ones |
| Operator without `CodegenSupport` (for example windows) | Runs through the iterator interface, `InputAdapter` bridges it | Unstarred node in the plan |
| Too many fields | Beyond `spark.sql.codegen.maxFields` (default 100, counted over nested fields too) a subtree is not fused | Unstarred operator with a wide output |
| Generated method too large | Above `spark.sql.codegen.hugeMethodLimit` (default 65535 bytes) the stage is deactivated for that subtree | Missing star; log message about the method size |
| Compilation failure | `spark.sql.codegen.fallback` (default `true`) falls back to the interpreted path | Warning in the executor log with the generated source |

On Spark 4.3.0 a Python UDF in the middle of a pipeline looks like this (Arrow-based evaluation node, and the filter on the UDF result lives in a different stage than the scan):

```text
*(2) Project [pythonUDF0#40L AS a#38L]
+- ArrowEvalPython [f(id#28L)#37L], [pythonUDF0#40L], 101
   +- *(1) Project [id#28L]
      +- *(1) Filter (pythonUDF0#39L > 2)
         +- ArrowEvalPython [f(id#28L)#37L], [pythonUDF0#39L], 101
            +- FileScan parquet [id#28L] ...
```

The scan, UDF and filter cannot be fused into one loop, and rows must be copied to the Python worker and back as Arrow batches. See [User-defined functions](#udf) for the cost model and alternatives.

**The internal settings.** These are internal (not in the public configuration docs and not listed by `SET -v`), but they exist on Spark 4.3.0 and are read with `spark.conf.get`:

| Setting | Default | Use |
|---|---|---|
| `spark.sql.codegen.wholeStage` | `true` | Turn fusion off to prove or rule out a codegen bug |
| `spark.sql.codegen.hugeMethodLimit` | `65535` | Bytecode limit per generated method before the subtree is deactivated |
| `spark.sql.codegen.maxFields` | `100` | Maximum fields (including nested) before fusion is skipped |
| `spark.sql.codegen.fallback` | `true` | Fall back to interpreted evaluation when compilation fails |
| `spark.sql.codegen.factoryMode` | `FALLBACK` | `CODEGEN_ONLY` or `NO_CODEGEN` for expression-level codegen, mainly for testing |
| `spark.sql.codegen.comments` | `false` | Put comments in the generated source, useful when reading it (static: set at startup) |

> **Pitfall:** Falling back is silent. A query with hundreds of computed columns can lose fusion without any error and run several times slower; the only signs are unstarred operators in `explain()` and a lack of fused stage boxes in the UI. If a wide `select` or many `withColumn` calls make a job slow, check for stars, then split the work into several smaller projections (or select the columns first) rather than raising `hugeMethodLimit`, which exists because the JVM's own compilation limits apply.

**Union is fused on Spark 4.3.0.** Earlier versions ended a codegen stage at `Union`, with each child compiled separately and the union as a boundary. On 4.3.0 an eligible `UnionExec` takes part in whole-stage codegen when `spark.sql.codegen.wholeStage.union.enabled` (default `true`) is on; each child becomes a helper method, and `spark.sql.codegen.wholeStage.union.maxChildren` (default `64`) bounds how many children a fused union may have, since every child adds bytecode and constant-pool cost; larger unions fall back to per-child stages. The plan with the setting on versus off (two parquet scans unioned, then filtered):

```text
-- union.enabled = true                    -- union.enabled = false
*(1) Union                                 Union
:- *(1) Filter ...                         :- *(1) Filter ...
:  +- *(1) ColumnarToRow                   :  +- *(1) ColumnarToRow
:     +- FileScan parquet ...              :     +- FileScan parquet ...
+- *(1) Filter ...                         +- *(2) Filter ...
   +- *(1) ColumnarToRow                      +- *(2) ColumnarToRow
      +- FileScan parquet ...                    +- FileScan parquet ...
```

With the setting off the children are separate stages (`*(1)` and `*(2)`) and `Union` is an unstarred node; with it on, one fused stage covers the union and both children.

**Reading the generated code.** `df.explain("codegen")` prints each fused subtree and the Java source for it, with a header such as `Found 1 WholeStageCodegen subtrees` and `Subtree 1 / 1 (maxMethodCodeSize:288; maxConstantPoolSize:202(0.31% used); numInnerClasses:0)`. `maxMethodCodeSize` is the number to compare against the limit above. For `spark.range(10).selectExpr("id", "id*2 d").filter("d>4")` the key fragment of the source is:

```text
/* 006 */ final class GeneratedIteratorForCodegenStage1 extends BufferedRowIterator {
/* 115 */   filter_value_1 = MathUtils.multiplyExact(range_value_0, 2L, ...);
/* 118 */   filter_value_0 = filter_value_1 > 4L;
/* 119 */   if (!filter_value_0) continue;
/* 123 */   project_doConsume_0(range_value_0);
```

The scan loop (`range_*` variables), the filter (an `if ... continue`) and the projection (`project_doConsume_0`, which writes the output with an `UnsafeRowWriter`) sit in one class. Setting `spark.sql.codegen.comments=true` adds comments that name the operators; it is a static configuration, so it must be set when the session is created (for example `--conf`), not with `spark.conf.set`. Reading this is how you confirm that a filter is really fused and where the `UnsafeRow` is built.

::: deeper
**Failure modes in logs.** A compile failure logs `Failed to compile the generated Java code` (or a Janino `CompileException`) together with the full source, then falls back if `fallback` is true. Repeated warnings on every task point to an expression pattern the generator mishandles, typically very large `CASE WHEN` chains, huge `IN` lists or deeply nested expressions. `hugeMethodLimit` triggers a plan-time warning rather than a failure.

**Large literals and constant pool.** The class file constant pool is capped at 65,535 entries. Thousands of distinct literals or very wide schemas can hit it even when methods are small. That is why `explain("codegen")` prints `maxConstantPoolSize` as a percentage; values near 100 percent predict failure.

**Cost of compilation.** Compiling Java takes milliseconds to tens of milliseconds per stage and is repeated per query (generated classes are cached by source text). For very short queries (small interactive lookups, streaming micro-batches of a few rows) the compile time can exceed the run time, which is one reason `spark.sql.codegen.wholeStage=false` is sometimes tested for tiny workloads. Do not turn it off globally for production batch jobs.

**Version notes.** Whole-stage codegen arrived in Spark 2.0 and has been on by default since. Union fusion arrived in 4.2 and is on by default in 4.3.0, with the two settings above. The Janino compiler is configurable with `spark.sql.codegen.compiler` in recent versions; leave the default.

> **Interview:** "A job with a very wide projection got slower after you added more columns. How do you investigate?" A good answer: "First check `explain()` for missing `*(n)` stars: if the project is unfused, codegen fell back, either because the schema exceeds `spark.sql.codegen.maxFields` or because the generated method exceeded `hugeMethodLimit`. `explain("codegen")` shows `maxMethodCodeSize` and the source. The fix is structural: select only the needed columns early, split the transformation into stages (for instance by materializing an intermediate result), or reduce nested fields, not raising the limits. I confirm by comparing run time with `spark.sql.codegen.wholeStage` on and off as a diagnostic only."
:::

::: check
?? A wide query with hundreds of computed columns is suddenly slow and logs mention codegen falling back. What happened?
A generated method exceeded the size limit (or the field count exceeded `maxFields`) and Spark switched to interpreted execution; split the computation into smaller steps.

?? Why does a Python UDF slow a query that is otherwise fully fused?
It cannot be compiled into the JVM loop: the stage is split around `ArrowEvalPython` or `BatchEvalPython`, and rows are copied to a Python worker and back.

?? What does `spark.sql.codegen.wholeStage.union.enabled` do on Spark 4.3.0?
It lets an eligible `Union` join a whole-stage codegen stage (default `true`), bounded by `spark.sql.codegen.wholeStage.union.maxChildren` (default 64).
:::

::: resources
- Docs: [Performance tuning (SQL)](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · public SQL tuning settings (the codegen ones above are internal)
- Repo: [CodeGenerator.scala](https://github.com/apache/spark/blob/master/sql/catalyst/src/main/scala/org/apache/spark/sql/catalyst/expressions/codegen/CodeGenerator.scala) · Janino compilation, method splitting, the size limits
- Docs: [The Internals of Spark SQL: CodegenSupport](https://books.japila.pl/spark-sql-internals/physical-operators/CodegenSupport/) · produce and consume contract
- Docs: [The Internals of Spark SQL: Debugging codegen](https://books.japila.pl/spark-sql-internals/debugging-query-execution/) · `debugCodegen` and `explain("codegen")`
- Docs: [SQL reference: EXPLAIN](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-explain.html) · modes including `codegen`
:::

## Columnar and vectorized execution

Generated code removes interpretation overhead, but a row-at-a-time loop still decodes and processes one value at a time. Columnar formats (Parquet, ORC, Arrow) store each column contiguously, which allows decoding thousands of values with one tight loop, using SIMD instructions and avoiding per-row branches. The topic below covers what Spark itself does and where its columnar region ends, then the native engines that extend it.

### Vectorized readers, ColumnarToRow and native engines

::: plain
Picking apples one at a time while walking through the orchard is the row model. Vectorized execution is a harvester that sweeps a whole row of trees in one pass. It is fast as long as the next step also takes crates, not single apples; the moment a step wants one apple at a time, someone has to unpack the crate. That unpacking step is `ColumnarToRow`.
:::

**Vectorized readers and `ColumnarBatch`.** The Parquet and ORC readers do not decode row by row. `VectorizedParquetRecordReader` reads a **batch** of rows (default 4,096: `spark.sql.parquet.columnarReaderBatchSize`, and `spark.sql.orc.columnarReaderBatchSize` for ORC) and decodes each column of the batch into a `ColumnVector`. The batch is a `ColumnarBatch`: an array of column vectors plus a row count. Vector implementations are `OnHeapColumnVector` (Java arrays) and `OffHeapColumnVector` (native memory; chosen with `spark.sql.columnVector.offheap.enabled`, which follows `spark.memory.offHeap.enabled` and is therefore `false` by default). Decoding a column of ints into an `int[]` is a tight loop the JIT can turn into SIMD instructions, which is much faster than reading one value per row through a generic reader. The switches `spark.sql.parquet.enableVectorizedReader` and `spark.sql.orc.enableVectorizedReader` (default `true`), and the nested-column variants (`spark.sql.parquet.enableNestedColumnVectorizedReader`, `spark.sql.orc.enableNestedColumnVectorizedReader`, also `true` on Spark 4.3.0), turn it off if a reader bug or an unsupported type forces it. In the plan a vectorized scan prints `FileScan parquet ... Batched: true`.

**`ColumnarToRow` transitions.** Spark's operators mostly consume rows, so right after a vectorized scan the plan contains `ColumnarToRow` (`ColumnarToRowExec`), which iterates the batch and presents each row to the next operator. It is itself part of the codegen stage (the plans in the previous topic show `*(1) ColumnarToRow` fused with the filter above it), and the generated code reads values straight from the column vectors, so the cost is small. The mirror node, `RowToColumnarExec`, converts rows into batches when a parent needs columnar input. These two nodes mark the boundary of the columnar region. Seeing a `ColumnarToRow` directly under a `Filter` is normal; seeing many of them, or `RowToColumnar` in a plan that uses a native engine, means conversions are happening in the middle of the plan and cost CPU.

The columnar idea appears elsewhere in Spark too:

- **In-memory cache.** `df.cache()` stores `CachedBatch`es in a columnar, compressed form (`spark.sql.inMemoryColumnarStorage.compressed`, default `true`, `batchSize` default `10000`, `enableVectorizedReader` default `true`).
- **Arrow in PySpark.** Pandas UDFs, Arrow-optimized Python UDFs and `toPandas()` move data between the JVM and Python as Arrow record batches, a columnar format, rather than pickled rows. That is why the Python UDF plan shows `ArrowEvalPython` on Spark 4.3.0; see [Python runtime](#pyruntime).
- **Extension point.** `SparkSessionExtensions.injectColumnar` lets a plugin supply a `ColumnarRule` that replaces row-based operators with columnar ones in the physical plan (`preColumnarTransitions`, `postColumnarTransitions`); operators declare `supportsColumnar` and implement `doExecuteColumnar`. This is the hook native engines use.

[[fig:tungsten_columnar]]

**Native engines on Spark.** The JVM has limits that Tungsten cannot remove: bytecode generation is bounded by the JIT, SIMD use is up to the compiler, and object-based abstractions persist. **Native execution engines** replace Spark's JVM operators with vectorized C++, Rust or GPU kernels while keeping Spark's APIs, Catalyst, scheduler and shuffle service.

| Engine | Language and backend | Licence and ownership | Notes |
|---|---|---|---|
| **Photon** | C++ vectorized engine | Proprietary, Databricks only | Replaces supported operators in the Databricks Runtime; described in a SIGMOD 2022 paper |
| **Apache Gluten** | Offloads Spark plans to native backends, mainly **Velox** (C++) and ClickHouse | Open source, Apache incubating project | Plugs in through Spark's plugin and extension APIs; Substrait is used as the plan format passed to the backend |
| **Apache DataFusion Comet** | Rust, built on Apache DataFusion | Open source, Apache project | Accelerates Parquet scan and many expressions and operators; designed as a drop-in plugin |
| **RAPIDS Accelerator for Apache Spark** | CUDA kernels via cuDF | Open source, NVIDIA | Runs supported SQL operators on GPUs, with row and columnar transitions at the boundaries |

All four share a pattern. At planning time a rule inspects the physical plan; operators the engine supports are replaced by native equivalents that produce and consume columnar batches (Arrow-like layouts), and everything unsupported stays in Spark, with transition nodes inserted at the boundary. The gain comes from several sources together: no JVM object or garbage collection overhead, SIMD-friendly loops written in native languages, columnar data flowing through several operators without conversion, and often native shuffle and Parquet readers. The main risks are coverage (every unsupported expression or operator is a fallback and a row/columnar conversion), semantic differences (null handling, overflow, ANSI mode, timestamp or decimal edge cases must match Spark's), and operational complexity (native library versions, memory accounting outside the heap, so off-heap sizing matters again).

> **Tip:** Check whether a native engine is helping by reading the plan, not by trusting the setting. The engine's operators appear under their own names, and the fraction of the plan that stays on Spark operators (plus the `ColumnarToRow` and `RowToColumnar` nodes around it) tells you the coverage. Most engines also log or expose per-query fallback reasons.

::: deeper
**Why batch size matters.** A batch of 4,096 rows times a few columns fits in the L1 and L2 caches, so each pass over a column stays cache-resident. Much larger batches spill out of the cache and raise memory use per task; much smaller ones lose the amortization of per-batch overhead. Tuning `spark.sql.parquet.columnarReaderBatchSize` helps only in rare cases (very wide schemas with large strings, where a batch can grow to many megabytes).

**What the vectorized reader cannot do.** Some types and encodings were historically excluded from the batched path; the nested-column settings above cover complex types on 4.3.0. If a plan shows `Batched: false`, Spark is using the row-based Parquet reader (parquet-mr) for that scan. Typical causes are an unsupported type combination, schema evolution with incompatible types across files, or the vectorized setting turned off. The row path is noticeably slower, so check this first when a Parquet scan is surprisingly slow.

**Vectorization in Python.** Pandas UDFs and Arrow-optimized UDFs are the Python analogue: values travel as Arrow batches and the function receives a whole `pd.Series` per column, so Python's per-call overhead is paid per batch. The setting `spark.sql.execution.arrow.pythonUDF.columnarInput.enabled` (added in 4.2.0, default `false` because the extra conversions can cost more than they save) lets Arrow-based Python UDFs accept columnar input directly from upstream operators.

**Why native engines are not free in a lakehouse.** Table formats (Iceberg, Delta) add their own metadata, deletion vectors and column mapping on top of Parquet. Engines have to support each feature natively or fall back to the Spark reader for those files; check the engine's support matrix for the format version you use. See the [lakehouse section of the Data Engineering course](index.html#lakehouse) for the formats.

**Failure modes.** A native engine that runs out of its own memory pool fails with an out-of-memory error from the native allocator rather than from the JVM; the JVM heap looks fine. Native crashes (segmentation faults) kill the executor, so they surface as lost executors and task retries. Always measure with the same data, cluster and plan with the engine on and off, and compare results as well as time.

> **Interview:** "What do Photon, Gluten, Comet and RAPIDS have in common, and what would make you hesitate to adopt one?" A strong answer: "All four keep Spark's API, Catalyst and scheduler but swap the JVM execution of supported operators for vectorized native or GPU code operating on columnar batches. That removes JVM object and GC overhead, uses SIMD, and avoids row conversions. Photon is proprietary and Databricks-only; Gluten with Velox, Comet on DataFusion and RAPIDS on GPUs are open source. I would hesitate over operator and expression coverage (each fallback adds a columnar-to-row conversion), semantic differences from Spark, support for my table format, and native memory sizing. I would benchmark a representative workload and compare both results and plans."
:::

::: check
?? What do native engines such as Gluten or Comet change?
They execute supported operators with vectorized native code on columnar data, avoiding JVM row conversions and GC, and fall back to Spark for unsupported parts.

?? What does a `ColumnarToRow` node in a plan tell you?
That a vectorized scan produced `ColumnarBatch`es and the operators above need rows; it marks the boundary between columnar and row execution, and it is normally cheap because it is fused into the codegen stage.

?? A Parquet scan is slow and the plan shows `Batched: false`. What does it mean?
The vectorized reader is not being used, so Spark falls back to the row-based reader; check the vectorized-reader settings and the column types.
:::

::: resources
- Docs: [Apache DataFusion Comet](https://datafusion.apache.org/comet/) · Rust-based Spark accelerator, plan rewrite and fallback behaviour
- Docs: [Apache Gluten](https://gluten.apache.org/) · offloads Spark SQL execution to native backends such as Velox
- Docs: [Velox](https://velox-lib.io/) · the C++ execution library behind Gluten
- Paper: [Photon: A Fast Query Engine for Lakehouse Systems](https://people.eecs.berkeley.edu/~matei/papers/2022/sigmod_photon.pdf) · SIGMOD 2022
- Docs: [RAPIDS Accelerator for Apache Spark](https://docs.nvidia.com/spark-rapids/user-guide/latest/index.html) · GPU execution
- Paper: [MonetDB/X100: Hyper-Pipelining Query Execution](https://www.cidrdb.org/cidr2005/papers/P19.pdf) · the vectorized execution idea (CIDR 2005)
:::

## Wrap-up

### Cheat sheet

| Topic | Remember |
|---|---|
| UnsafeRow | Null bitmap, one 8-byte slot per field, variable-length region at the end; offset and length packed in the slot |
| Why binary rows | Less memory, no per-field objects, no GC pressure, hash, compare and shuffle as raw bytes |
| Encoders | Convert JVM objects to and from UnsafeRow for the typed Dataset API (Scala and Java); kryo encoders lose optimization |
| Memory pages | `TaskMemoryManager` hands out pages; heap or off-heap; execution and storage share a unified pool |
| Off-heap | `spark.memory.offHeap.enabled` (false) and `.size` (0); invisible to GC; add to the container |
| Sorting | 16-byte entries of pointer and 8-byte prefix; records never move; spill and merge |
| Hashing | `BytesToBytesMap`, open addressing, plus a fast first-level map for aggregates |
| Volcano model | One virtual `next()` per row per operator; intermediate rows in memory |
| Whole-stage codegen | `CollapseCodegenStages` wraps operators in `WholeStageCodegenExec`; Janino compiles; `*(n)` in plans |
| What ends a stage | Exchange, Python UDF evaluation, unsupported operators such as windows, too many fields |
| Fallback | `hugeMethodLimit` 65535, `maxFields` 100, `spark.sql.codegen.fallback` true; silent slowdown |
| Union (4.3.0) | `spark.sql.codegen.wholeStage.union.enabled` true; `maxChildren` 64 |
| Reading the code | `df.explain("codegen")`; compare `maxMethodCodeSize` with the limit |
| Vectorized readers | `ColumnarBatch` of 4,096 rows by default; `Batched: true` in `FileScan` |
| ColumnarToRow | Boundary where columnar batches become rows; mirror is `RowToColumnar` |
| Native engines | Photon, Gluten with Velox, DataFusion Comet, RAPIDS; replace supported operators, fall back for the rest |

### Practice

::: try
**1. Compute and compare.** An `UnsafeRow` holds `(a: int, b: string "spark", c: double, d: boolean)`. Compute its size in bytes. Then explain what changes if `b` becomes null.
:::

?? Answer to 1
Bitmap 8 bytes (4 fields fit in one word), four slots 32 bytes, and the 5-byte string padded to 8 bytes: 48 bytes. If `b` is null its bit is set and its slot is ignored, so the variable region is empty and the row is 40 bytes.

::: try
**2. Read a plan.** On any local DataFrame, build a `range`, filter, project and `groupBy` aggregate, disable AQE (`spark.sql.adaptive.enabled=false`) and call `explain()`. Which operators share a star number, and where does the number change? Then set `spark.sql.codegen.wholeStage` to `false` and compare.
:::

?? A solution to 2
The scan, filter, project and partial aggregate share `*(1)`; the final aggregate after the `Exchange` is `*(2)`, so the number changes at the shuffle. With `wholeStage` set to `false` the stars disappear and the operators run through the iterator interface.

::: try
**3. Find the break.** A job reads Parquet, applies a Python UDF, filters on its result and writes. The same job without the UDF is three times faster. Explain, using the plan, why, and give two ways to remove the cost.
:::

?? Answer to 3
The plan has an `ArrowEvalPython` (or `BatchEvalPython`) node, so the pipeline splits at the UDF and rows travel to a Python worker and back as Arrow batches. Replace the UDF with built-in functions or SQL expressions (which fuse into the loop), or use a vectorized pandas UDF to pay the Python cost per batch rather than per row.

::: try
**4. Production task.** After a schema change a nightly job that projects 400 derived columns slows from 12 minutes to 45 minutes with no errors. What do you check and what do you change?
:::

?? Answer to 4
Check `explain()` for missing `*(n)` stars on the wide `Project` (output wider than `spark.sql.codegen.maxFields`, or a generated method over `hugeMethodLimit`) and run `explain("codegen")` for `maxMethodCodeSize`. Confirm by comparing with `spark.sql.codegen.wholeStage` on and off in a test. Fix by selecting only needed columns, splitting the derivation into several smaller projections, and flattening deeply nested structs, not by raising the limits.

::: try
**5. Interview.** Explain to a colleague, in under two minutes, why Spark does not just rely on the JVM to be fast and what Tungsten changes.
:::

?? Answer to 5
"The JVM stores each row as many small objects, which wastes memory, loads the garbage collector and scatters data. Tungsten stores rows as contiguous bytes, manages memory in pages (optionally off-heap), sorts and hashes on compact binary structures, compiles each stage into one generated loop so there are no virtual calls between operators, and reads columnar files in batches. Native engines go one step further and replace the JVM execution entirely for supported operators."

### What comes next

Tungsten explains how a stage runs fast once the plan is fixed. The plan itself can still be wrong when statistics are missing or skewed, so the next section, [Adaptive Query Execution (AQE)](#aqe), covers how Spark re-plans at shuffle boundaries using real runtime statistics: coalescing partitions, switching join strategies and splitting skewed partitions.
