This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### The problem Tungsten solved

::: plain
Early Spark processed data as ordinary JVM objects. A row with four fields might become a Row object, four boxed values and their headers: dozens of bytes of overhead per field, scattered across the heap, and all of it garbage the collector must later clean up. CPU time went into pointer chasing, virtual method calls and GC instead of computation. **Project Tungsten** (Spark 1.4 to 2.0) attacked this in three ways: a compact binary memory format, explicit memory management, and runtime code generation.
:::



### UnsafeRow: rows as bytes

[[fig:unsafeRow]]

Inside the engine, DataFrame rows are stored as **UnsafeRow**: a contiguous block of bytes containing

1. a **null bitmap** (one bit per field);
2. a fixed 8-byte **slot per field**, holding the value directly for fixed-width types (int, long, double, date, timestamp) or an offset and length for variable-width ones;
3. a **variable-length region** at the end holding strings, binaries and nested data.

This layout is compact, has no per-field objects, can be compared and hashed as raw bytes, and can be written to shuffle files or off-heap memory without conversion. It is also why DataFrame caches and shuffles are much smaller than RDDs of Python or Java objects.

### Explicit memory management

Tungsten allocates memory in **pages** that Spark tracks itself, either on the JVM heap (as large byte arrays) or **off-heap** (`spark.memory.offHeap.enabled=true` with `spark.memory.offHeap.size`). Off-heap memory is invisible to the garbage collector, so large aggregation hash maps or sort buffers there cause no GC pauses. The cost: you must size it explicitly, and it counts toward the container's memory limit.

Sorting stores an 8-byte key prefix next to each record pointer, so most comparisons happen on the prefix within CPU cache without touching the full record. Hash maps for aggregation use the same binary layout.

### Whole-stage code generation

The classic **Volcano** (iterator) model executes a plan as a tree of operators, each calling `next()` on its child for every row. For `scan → filter → project → aggregate` that is several virtual function calls per row, with intermediate values written to memory between operators.

**Whole-stage code generation** (Spark 2.0) fuses a chain of operators into a single generated Java function per stage, essentially the loop a person would write by hand:

```text
for each row in batch:
    if (row.amount > 100):            # filter
        key = row.country             # project
        hashMap[key] += row.amount    # partial aggregate
```

Values stay in CPU registers, there are no virtual calls between operators, and the JIT compiler can optimize the loop. In text plans, operators prefixed with the same `*(n)` belong to codegen stage n:

```python
df.groupBy("country").agg(F.sum("amount")).explain()
#  *(2) HashAggregate(keys=[country], functions=[sum(amount)])
#  +- Exchange hashpartitioning(country, 200)
#     +- *(1) HashAggregate(keys=[country], functions=[partial_sum(amount)])
#        +- *(1) Filter ...
#           +- *(1) ColumnarToRow
#              +- FileScan parquet ...
df.groupBy("country").agg(F.sum("amount")).explain("codegen")   # prints the generated Java
```

#### What breaks codegen

- **Python UDFs** and some generators run outside generated code, splitting the pipeline.
- **Very wide schemas or huge expressions**: if a generated method grows beyond the JIT's limit (`spark.sql.codegen.hugeMethodLimit`, an internal setting), Spark falls back to interpreted execution for that stage, which can be several times slower. Splitting a query with hundreds of complex columns into steps can help.
- A small number of operators simply do not support codegen.

Spark 4.3 enables codegen through `Union` by default, which removes a common break point.

### Vectorized and columnar execution

File formats like Parquet and ORC are columnar, so Spark's **vectorized readers** decode a batch of a few thousand values per column at a time into a `ColumnarBatch`, which is far faster than decoding row by row. Most of Spark's operators then work on rows, so you will see a `ColumnarToRow` node right after the scan.

Native execution engines push this further by keeping data columnar through the whole plan and running C++ or Rust vectorized code instead of JVM code: **Photon** (Databricks, proprietary), **Apache Gluten** with the Velox engine, **Apache DataFusion Comet**, and **RAPIDS** for GPUs. They plug into Spark's planner and replace supported operators, falling back to Spark for the rest. Interviewers at large companies increasingly ask what these do and why they help: fewer conversions, SIMD instructions, and no JVM object or GC overhead.

### Check yourself

::: check
?? Why is an UnsafeRow faster to work with than a JVM object row?
It is one contiguous byte block with fixed slots and no per-field objects, so it uses less memory, avoids GC pressure, and can be hashed, compared and serialized as raw bytes.

?? What does whole-stage code generation replace, and why is it faster?
It replaces the iterator model's per-operator `next()` calls with one fused generated loop per stage, keeping values in registers and avoiding virtual calls and intermediate materialization.

?? A wide query with hundreds of computed columns is suddenly slow and logs mention codegen falling back. What happened?
A generated method exceeded the size limit and Spark switched to interpreted execution; split the computation into smaller steps.

?? What is the trade-off of off-heap memory?
No GC overhead for that data, but it must be sized explicitly and is added to the container's memory, so misconfiguration causes container kills.

?? What do native engines such as Gluten or Comet change?
They execute supported operators with vectorized native code on columnar data, avoiding JVM row conversions and GC, and fall back to Spark for unsupported parts.
:::

## Tungsten

The essentials of this area, one topic at a time.

### `UnsafeRow` binary format and why it avoids JVM object overhead

Rows are stored as contiguous bytes with a null bitmap, fixed-length slots and offsets to variable-length data. No per-field Java objects means far less memory and garbage collection.

### Off-heap memory and `spark.memory.offHeap.enabled`

Tungsten can allocate execution memory outside the JVM heap, avoiding GC entirely for that data. You must also set `spark.memory.offHeap.size` and account for it in container size.

### Cache-aware sorting and hashing

Sorts store a key prefix next to a pointer so most comparisons stay in CPU cache; hash maps use compact binary layouts.

### Encoders and why the Dataset API needs them (Scala/Java)

Encoders convert JVM objects to and from UnsafeRow with generated code; DataFrames skip this by working on rows directly.

## Code generation

The essentials of this area, one topic at a time.

### Volcano iterator model vs whole-stage code generation

In the iterator model each operator calls `next()` on its child per row, with virtual calls and no fusion. Whole-stage codegen fuses a pipeline of operators into one tight loop, keeping data in registers.

### Which operators support codegen and what breaks it (Python UDFs, too many fields)

Scans, filters, projections, hash aggregates and joins support it. Python UDFs, some generators and very wide schemas fall back to the iterator model.

### Internal configs `spark.sql.codegen.wholeStage` and `spark.sql.codegen.hugeMethodLimit`, and fallback to interpreted execution

If generated methods exceed the JIT's size limit, Spark falls back to slower execution for that stage. These are internal settings, mainly for debugging.

### Whole-stage codegen for Union (default in 4.3)

Spark 4.3 enables codegen through Union operators by default.

### Reading generated code with `explain('codegen')`

Prints the Java source generated for each codegen stage, useful for checking that a stage is actually fused.

## Columnar and vectorized execution

The essentials of this area, one topic at a time.

### Vectorized readers and `ColumnarBatch`

Parquet and ORC readers decode thousands of values per column at once into ColumnarBatch, which downstream operators convert to rows.

### Columnar to row transitions in plans

`ColumnarToRow` nodes show where columnar data becomes rows; native engines try to avoid these transitions.

### Native engines on Spark: Photon (Databricks), Apache Gluten with Velox, Apache DataFusion Comet, RAPIDS for GPUs

These replace parts of Spark's JVM execution with vectorized native (C++ or Rust) or GPU code while keeping Spark's APIs and planner.
