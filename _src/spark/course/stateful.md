This section is for engineers who can already write a Structured Streaming query and know why a watermark exists. It assumes [Streaming fundamentals](#ssbasics) (micro-batches, triggers, output modes, checkpoints) and [Event time, watermarks and windows](#eventtime) (event time, the watermark, late data). Here the question is what a streaming query has to remember between micro-batches, and how Spark lets you bound that memory.

**What you will be able to do afterwards**

- Name, for any stateful operator, the state it keeps per key, the event that emits output and the rule that removes state.
- Choose between `dropDuplicates` and `dropDuplicatesWithinWatermark`, and explain why one of them can leak state.
- Write a stream-static and a stream-stream join, and explain why an outer join result appears late.
- Explain why a stream-stream join needs watermarks on both sides plus a time-range condition.
- Pick between `applyInPandasWithState` and `transformWithState`, and write a processor with state variables and a timer.
- Reason about timers, TTL, initial state and schema evolution, and about what happens when a key is silent for a long time.

**The big picture**

A stateless query treats each record alone: parse, filter, project, enrich from a static table. Nothing is remembered, so it can run forever on constant memory. A **stateful** query remembers something about earlier records: a running count, the ids already seen, rows waiting for a join partner, a user's open session. That memory is the **state**. Spark keeps it in the state store, partitioned by key like a shuffle, versioned by micro-batch and checkpointed (the storage side is covered in [State store internals](#statestore)). Every stateful design question has the same three parts:

1. **What is stored** per key?
2. **What emits output**: a new row, a timeout, a watermark passing?
3. **What removes the state?** State that is never removed is a slow outage: the query works for weeks and then the state store, checkpoint and batch time grow until it fails.

The first group covers the operators Spark gives you (aggregations, deduplication, joins), where eviction is derived from the watermark. The second group covers the operators where you write the logic and therefore also write the eviction rule.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Built-in stateful operators

These operators keep state for you, and Spark decides when to drop it. Your job is to give Spark the information it needs to decide: a watermark, an event-time column in the key, or a time-range condition. Without it, the operator still works, which is what makes the failure quiet.

[[fig:stateful_ops]]

The figure compares the operators of both groups. Read the right-hand column first: it is the one that decides whether the query can run for a year.

### Streaming aggregations and deduplication

::: plain
A running total on a till display is state: the till remembers the sum so far. If every customer gets their own total that is kept forever, the till eventually runs out of paper. A watermark is the shop saying "after closing time plus an hour, the day's receipts are final; throw the scratch paper away". Deduplication is a doorman with a guest list: it must remember every name it has let in, and either forgets names at some point or the list grows without end.
:::

**Aggregations.** A streaming `groupBy().agg()` keeps one aggregation buffer per group key (a sum, a count, a `(sum, count)` pair for an average). In the physical plan this is a `StateStoreRestoreExec` that reads the previous buffer, a partial update, and a `StateStoreSaveExec` that writes the new buffer and decides what to emit. What happens next depends on the output mode:

| Output mode | Emits | State eviction |
|---|---|---|
| Complete | the whole result table every batch | none: every group is kept, always |
| Update | only groups changed in this batch | only with a watermark on a windowed aggregation |
| Append | a group once, when it is final | needs a watermark; the group is emitted when the watermark passes its window end |

For a windowed aggregation with a watermark, the key is the group columns plus the window. Once the watermark passes a window's end, that window is final: in append mode it is emitted then, and in every mode its state is removed. A **non-windowed** aggregation such as `groupBy("country").count()` has no event time in its key, so nothing can ever be declared final; the state holds every country ever seen. That is fine for a small closed set of keys and a bug for `user_id`.

> **Pitfall:** A watermark on the input does not by itself bound a `groupBy("user_id")`. The watermark only helps when an event-time column is part of the grouping key (a `window()`), because that is what lets Spark say "this group can no longer change".

**Deduplication.** `dropDuplicates(["event_id"])` stores each id the first time it appears and drops later rows with the same id. With only the id as the key, there is no event time to compare against the watermark, so no key is ever evicted. If the event-time column is part of the key and a watermark is set (`dropDuplicates(["event_id", "ts"])`), Spark can evict entries whose event time has fallen behind the watermark. This bounds state but changes the meaning: two events with the same id and different timestamps are no longer duplicates.

`dropDuplicatesWithinWatermark(["event_id"])` solves exactly that. It needs a watermark, treats rows with the same id as duplicates when they arrive within the watermark delay of the first one, and evicts the key once the watermark has passed that first event time plus the delay. Producer retries that re-stamp the event are caught, and state is bounded.

```python
ev = spark.readStream.schema("id string, ts timestamp").json(path)
d = ev.withWatermark("ts", "10 minutes").dropDuplicatesWithinWatermark(["id"])
# input: x@10:00:00, x@10:00:20, y@10:01:00, x@10:05:00  (one file)
# result: x@10:00:00 and y@10:01:00; the other two x rows are dropped
```

On Spark 4.3.0 this ran with the file source and the `memory` sink, returned exactly those two rows, and reported two rows in the dedup operator's state. A duplicate that arrives later than the delay after the first row is not guaranteed to be removed, because the key may already have been evicted. Choose the delay from how late producer retries really arrive, not from the lateness of normal data.

> **Tip:** Put the number of state rows (`stateOperators[].numRowsTotal` in `lastProgress`) on a dashboard for every stateful query. A line that only goes up is the earliest warning of a missing eviction rule.

::: deeper
**Plan nodes.** In the physical plan the operators appear as `StateStoreRestoreExec` / `StateStoreSaveExec` (aggregation), `StreamingDeduplicateExec` and `StreamingDeduplicateWithinWatermarkExec` (deduplication). Each runs inside a `StateStoreRDD`, which opens the state store for its partition id and the batch version, so a task for partition 7 always finds partition 7's state. This is why `spark.sql.shuffle.partitions` is fixed by the first run of a checkpointed stateful query: changing it later would send keys to partitions that do not hold their state. Spark therefore reuses the value recorded in the checkpoint and ignores a new setting; the way to change the partition count is a new checkpoint, or the state data source covered in [State store internals](#statestore).

**Update mode versus append mode.** Update mode emits a group's updated row on every batch where it changed, so downstream sees partial results that later change; append mode delays one row per window until it is final. The price of append is latency of window length plus watermark delay. If a dashboard wants early numbers and a table wants final numbers, run the same aggregation to two sinks.

**Late rows inside the watermark.** A row older than the current watermark can still be applied to a window that has not been evicted yet. A row for an already evicted window is dropped silently, because there is no state left to update. Spark's metric for this is `numRowsDroppedByWatermark` on the state operator; a non-zero value means your delay is shorter than your real lateness.

**Why dedup state is smaller than it looks.** The dedup operator stores the key columns and little else, so a billion distinct ids at 16 bytes each is already 16 GB before RocksDB or HDFS-backed store overhead. If the id space is enormous, deduplicate in the sink instead (an upsert keyed by id into [Iceberg or Delta](index.html#lakehouse)), which moves the memory problem to storage built for it.

> **Interview:** "How do you deduplicate a Kafka stream with at-least-once producers?" A good answer: watermark on event time, `dropDuplicatesWithinWatermark` on the business id so retried events with a new timestamp still match, delay set to the producer's maximum retry window, state rows monitored, and an idempotent sink as the second line of defence because the watermark guarantees only a window, not global uniqueness.
:::

::: check
?? A query runs `groupBy("user_id").count()` in update mode with a 10-minute watermark. Why does state still grow?
The key has no event-time column, so Spark can never decide a user's group is final. The watermark only evicts windowed groups.

?? How does `dropDuplicatesWithinWatermark(["id"])` differ from `dropDuplicates(["id", "ts"])` with a watermark?
The second treats rows with the same id and different `ts` as distinct. The first treats them as duplicates when they arrive within the watermark delay of the first row, and also evicts the state.
:::

::: resources
- Docs: [Structured Streaming programming guide: aggregations, watermarking and deduplication](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#streaming-deduplication) · the official semantics for each operator
- Docs: [Spark 4.0.0 release notes](https://spark.apache.org/releases/spark-release-4-0-0.html) · lists the `transformWithState` operator work and a `dropDuplicatesWithinWatermark` change (that operator itself arrived in Spark 3.5.0)
- Blog: [Spark Internals stories: Keeping score across micro-batches](https://vinodkc.github.io/sparklearning/ss/stateful_operations.html) · a walk through how stateful operators keep state across batches
- Book: [The Internals of Spark Structured Streaming](https://books.japila.pl/spark-structured-streaming-internals/) · plan nodes and the state store, operator by operator
- Repo: [StateStoreSaveExec and friends on GitHub](https://github.com/apache/spark/tree/master/sql/core/src/main/scala/org/apache/spark/sql/execution/streaming/operators/stateful) · the physical operators
:::

### Stream-static and stream-stream joins

::: plain
Joining a stream to a static table is a waiter checking each order against the printed menu: the menu does not change while the order is read, and nothing needs remembering. Joining two streams is a matchmaker with two queues of people: each arrival waits for a match who may not have arrived yet, and the matchmaker has to decide when to send an unmatched person home. Without a rule such as "nobody waits more than an hour", the queues grow for ever.
:::

**Stream-static joins** keep no state. Each micro-batch's rows are joined with the static side, usually by broadcasting it. Inner joins and left outer joins with the stream on the left are supported; a right outer or full outer join with the static side preserved is not, because the static rows would have to be "emitted when the stream ends", and a stream never ends.

What "static" means matters in practice. The static DataFrame is part of the logical plan, and its scan is planned again for every micro-batch. For a Delta or Iceberg table, each batch therefore reads the table's current snapshot, so dimension updates show up without a restart. If you `cache()` the static DataFrame, or read a file source without a table format, you freeze it at the first read (or whatever files the listing sees) and updates are invisible. When the dimension is large and changes slowly, either let each batch scan the table and accept the cost, or use `foreachBatch` and manage a refresh yourself.

> **Pitfall:** A stream-static join is not a point-in-time join. Each batch sees the dimension as it is when that batch is planned. If an order is reprocessed after a restart, it can pick up a newer dimension row than the first time. Where history matters, join on a slowly-changing-dimension table with validity ranges.

**Stream-stream joins.** Both sides are streams, so an event on one side may meet its partner minutes later. Spark buffers rows from both sides in state and, for each new row, probes the other side's buffer.

[[fig:streamJoin]]

To let Spark ever forget a buffered row you must give it two things:

1. a **watermark on both inputs**, and
2. a **time-range condition** in the join, which says how far apart matching events can be.

```python
imps = impressions.withWatermark("imp_ts", "10 minutes")
clks = clicks.withWatermark("click_ts", "10 minutes")
j = imps.join(clks, F.expr("""click_ad = imp_ad AND
        click_ts >= imp_ts AND click_ts <= imp_ts + INTERVAL 1 HOUR"""), "leftOuter")
```

Without the range condition, any buffered impression might still match a click arriving next year, so nothing can be dropped. Without the watermarks, Spark does not know how late a row may be, so it cannot know whether a partner is still coming. Both together let Spark compute, for each buffered row, the moment after which no future row can match it.

[[fig:stateful_joinwin]]

A worked run (file source, one file per side, `leftOuter`, append mode, watermarks of 10 minutes) makes the timing concrete. Impressions: a1 at 10:00:00, a2 at 10:00:10, a3 at 11:30:00. Clicks: a1 at 10:20:00 and a9 at 12:00:00. The result on 4.3.0 was two rows: a1 matched with its click, and a2 with null click columns. The newest impression is 11:30 and the newest click 12:00, so the per-side watermarks are 11:20 and 11:50, and the global watermark is the minimum, 11:20. A2's last possible match is 11:00:10, already behind the watermark, so it was emitted with nulls and dropped. A3 can still match clicks until 12:30:00, so it stayed in state and was not emitted. The a1 match was emitted as soon as it was found, because inner matches need no waiting.

That last point is the main behavioural difference. Matches appear immediately; **unmatched rows of an outer join appear only when the watermark proves no partner can arrive**, so they are late by the time-range plus the watermark delay. Supported join types are inner, left outer, right outer, full outer and left semi, with different constraints on which side's watermark and range are required for outer rows to be emitted.

> **Tip:** Choose the time-range from business facts (a click happens within an hour of an impression), the watermark delay from measured lateness per input, and then compute the worst-case wait for outer results: roughly range plus delay. If that wait is too long for the product, shorten the range, not the delay.

**Chaining operators.** A single query can contain several stateful operators, for example a windowed aggregation whose output feeds a join, or a deduplication followed by a second aggregation, in append mode. Each operator needs its own eviction watermark. When a query has several input watermarks, Spark combines them with `spark.sql.streaming.multipleWatermarkPolicy`, whose default is `min` (the slowest input decides, so nothing is dropped early). The setting `max` lets the fastest input decide, which cleans state faster but drops late data from slower inputs without warning.

::: deeper
**Symmetric hash join.** The physical operator is `StreamingSymmetricHashJoinExec`. For each side it keeps a `SymmetricHashJoinStateManager` backed by two state stores, visible in the progress metrics as `left-keyToNumValues`, `left-keyWithIndexToValue`, `right-keyToNumValues` and `right-keyWithIndexToValue`. `keyToNumValues` maps a join key to how many rows are buffered for it; `keyWithIndexToValue` maps `(key, index)` to the row. Storing rows by index lets Spark append to a key with many rows without rewriting a list, and lets cleanup remove expired rows one by one.

**Per batch, in order.** (1) New rows of each side are joined with the other side's state as it was before this batch. (2) The new rows are added to their own side's state. (3) Rows whose cleanup condition is met under the new watermark are removed, and for outer joins unmatched removed rows are emitted padded with nulls. Because a row is added to state after being probed, a pair is never produced twice.

**Where state goes wrong.** A skewed join key (one ad id with millions of impressions) puts all of its buffered rows in one partition, and one task holds huge state; the symptom is one slow task in the state-heavy stage and a RocksDB size on one partition far above the others. A time range that is too wide, or a watermark delay that is too long, multiplies state linearly. A missing range condition gives a query that runs but whose state never shrinks.

**Version notes.** The Spark 4.2.0 release notes list two changes to this operator: stream-stream non-outer joins are now supported in update mode, and join state format V4 is integrated. Existing checkpoints keep their format version, so a new state format does not take effect on a running query without a new checkpoint. The Spark 4.3.0 notes add stateful queries (aggregation, `dropDuplicates`, `transformWithState`) to Real-Time Mode; see [Real-Time Mode](#rtm).

> **Interview:** "Why do outer stream-stream joins need watermarks, and what is the latency cost?" A senior answer: an outer row can only be declared unmatched once no partner can arrive. The watermark gives a bound on lateness and the time-range condition gives a bound on how far apart partners are, so the earliest safe moment is when the watermark passes the row's time plus the range. The cost is that unmatched rows are delayed by about that much, and the other cost is state: both sides are buffered for that long, sized by arrival rate times the wait.
:::

::: check
?? A stream-static join does not see updates to the dimension. What are the two usual causes?
The static side was cached, or it is a plain file source whose files were listed once; reading a table format (Delta, Iceberg) without caching makes every batch read the current snapshot.

?? Which rows of a left outer stream-stream join are emitted immediately and which late?
Matches are emitted as soon as a partner arrives; unmatched left rows are emitted with nulls only after the watermark passes the end of their possible match window.

?? What does `multipleWatermarkPolicy=min` mean for a join of a fast and a slow stream?
The query watermark follows the slow input, so nothing is dropped early, but state from the fast side is kept longer.
:::

::: resources
- Docs: [Join operations](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#join-operations) · supported join types and the watermark plus range rules
- Blog: [Introducing stream-stream joins](https://www.databricks.com/blog/2018/03/13/introducing-stream-stream-joins-in-apache-spark-2-3.html) · the design and the ad impression example
- Book: [The Internals of Spark Structured Streaming: streaming join](https://books.japila.pl/spark-structured-streaming-internals/join/) · `StreamingSymmetricHashJoinExec` and its state manager
- Docs: [Spark 4.2.0 release notes](https://spark.apache.org/releases/spark-release-4-2-0.html) · update-mode non-outer joins and join state format V4
- Repo: [SymmetricHashJoinStateManager on GitHub](https://github.com/apache/spark/tree/master/sql/core/src/main/scala/org/apache/spark/sql/execution/streaming/operators/stateful/join) · the two-store layout per side
:::

## Arbitrary stateful processing

Built-in operators cover counting, deduplicating and joining. They do not cover "close a session after 30 minutes of silence and emit its length", "alert when three failed logins arrive within five minutes, then stay quiet for an hour", or "keep the last 100 events per device for a rule". For these you write a function that receives a key, its new rows and its state, and you decide what to store, what to emit and when to forget. Spark offers two generations of this API. The older one stores a single state object per key. The newer `transformWithState` stores several named variables per key and adds timers, TTL, schema evolution and initial state. The cost of freedom is that Spark can no longer derive an eviction rule, so you must write one.

### Legacy APIs: `mapGroupsWithState`, `flatMapGroupsWithState` and `applyInPandasWithState`

::: plain
Think of a filing cabinet with one folder per customer. Each time a batch of mail arrives, the clerk takes out the customer's folder, reads the new letters, rewrites the folder and puts it back. The clerk can also set an alarm clock on a folder ("if nothing arrives for two hours, call me"). That is the legacy API: one folder (state object) per key, one alarm per folder.
:::

`mapGroupsWithState` and `flatMapGroupsWithState` are the Scala and Java APIs. `mapGroupsWithState` returns exactly one output row per key per call; `flatMapGroupsWithState` returns zero or more and allows the Append output mode as well as Update. Python gets the same model through `applyInPandasWithState`, whose signature on the installed 4.3.0 is `(func, outputStructType, stateStructType, outputMode, timeoutConf)`. Your function receives the key, an iterator of pandas DataFrames with the key's new rows, and a `GroupState` object.

The `GroupState` methods cover the whole contract: `exists`, `get`, `update` and `remove` for the state value, `hasTimedOut` for timeouts, `setTimeoutDuration` and `setTimeoutTimestamp` for scheduling, and `getCurrentWatermarkMs` and `getCurrentProcessingTimeMs` for the clocks. The state is one value whose schema you declare as `stateStructType`.

**Timeouts.** The `timeoutConf` argument picks one of three modes:

| Mode | When the timeout fires | Set with | Needs |
|---|---|---|---|
| `NoTimeout` | never | n/a | n/a |
| `ProcessingTimeTimeout` | wall-clock duration after you set it | `setTimeoutDuration(ms)` | nothing |
| `EventTimeTimeout` | when the watermark passes a timestamp | `setTimeoutTimestamp(ms)` | a watermark on the input |

When a key's timeout expires, Spark calls your function for that key with an empty iterator and `state.hasTimedOut` set to true. Two details catch people. First, the timeout is cleared each time the function runs for the key, so you must set it again on every call, otherwise a key that received data loses its timeout. Second, expiry is checked at micro-batch boundaries, not at the exact instant, and for event time it needs the watermark to advance, which needs new data on some key. An idle stream does not move event-time timeouts.

```python
def f(key, pdfs, state):          # pdfs: iterator of pandas DataFrames for this key
    if state.hasTimedOut:         # called with no rows after 2 s of silence
        n = state.get[0]; state.remove()
        yield pd.DataFrame({"user": [key[0]], "events": [n], "timedOut": [True]}); return
    n = (state.get[0] if state.exists else 0) + sum(len(p) for p in pdfs)
    state.update((n,)); state.setTimeoutDuration(2000)      # re-arm on every call
    yield pd.DataFrame({"user": [key[0]], "events": [n], "timedOut": [False]})

out = df.groupBy("user").applyInPandasWithState(f, "user long, events long, timedOut boolean",
          "n long", "update", GroupStateTimeout.ProcessingTimeTimeout)
```

On 4.3.0, with the `rate` source limited to 30 rows and two users, each user's count rose to 15 and then, about two seconds after the data stopped, one extra row per user arrived with `timedOut = true`. Note that `state.get` is a property returning a tuple, not a method.

The legacy model has real limits, which is why a replacement exists. The state is one object, so a per-key list of 1,000 events is read and written as a whole every time the key is touched. There is one timeout per key, so two independent deadlines (session gap and a daily cap) need hand-built bookkeeping. There is no per-entry expiry, no supported way to change the state schema between runs, and Python's state is a tuple matching a declared schema.

::: deeper
**Where it runs.** In Scala the operator is `FlatMapGroupsWithStateExec`; for Python it is the pandas variant that streams key groups to a Python worker and keeps the state in the JVM, serialised with your `stateStructType`. State is stored as one row per key in the state store. The timeout timestamp is stored beside the value, and on each batch the operator scans for keys whose timeout is due and invokes your function for them, which is why a very large number of keys with timeouts has a cost proportional to the number of keys, not the number of expired ones.

**Event-time timeouts and the watermark.** The watermark used is the one from the previous batch, so a timeout can fire one batch later than the arithmetic suggests. The timestamp you set must be later than the current watermark, or Spark raises an error. This is a common source of "works in a test, fails in production" when the first event of a key is already late.

**Output mode choice.** With `mapGroupsWithState` you are limited to Update mode. `flatMapGroupsWithState` in Append mode requires an event-time watermark and delays output until the watermark passes, because Spark must be sure no more rows for the same key will come; Update mode emits rows when your function returns them.

**Versions.** The release history of this API is `applyInPandasWithState` from 3.4 (the `versionadded` note in PySpark says 3.4.0, with a change in 3.5.0), and `transformWithState` in 4.0. The legacy APIs are still supported in 4.3; new designs should use `transformWithState` unless they must run on an older cluster.

> **Interview:** "What is the difference between `mapGroupsWithState` and `flatMapGroupsWithState`?" Model answer: the first returns exactly one row per key per invocation and works only in Update mode; the second returns an iterator, so zero, one or many rows, and supports Append (with a watermark) as well as Update. Both keep one state object per key with one timeout, and both require you to write eviction yourself, either through `remove()` or a timeout.
:::

::: check
?? A key with an event-time timeout never times out even though the stream has stopped. Why?
Event-time timeouts fire when the watermark passes the timestamp, and the watermark advances only when new data arrives in a later batch. Without new events on some key, the watermark stays still.

?? After handling new rows, why must the function call `setTimeoutDuration` again?
Spark clears the timeout whenever the function runs for the key, so a key that does not re-arm it loses its timeout.
:::

::: resources
- Book: [The Internals of Spark Structured Streaming: arbitrary stateful aggregation](https://books.japila.pl/spark-structured-streaming-internals/arbitrary-stateful-streaming-aggregation/) · `FlatMapGroupsWithStateExec`, timeouts and state handling
- Docs: [Arbitrary stateful operations in the programming guide](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#arbitrary-stateful-operations) · the legacy API contract
- Docs: [PySpark applyInPandasWithState reference](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/api/pyspark.sql.GroupedData.applyInPandasWithState.html) · signature and the `GroupState` semantics
- Book: [The Internals of Spark Structured Streaming](https://books.japila.pl/spark-structured-streaming-internals/) · the wider operator catalogue
:::

### `transformWithState`: processors and state variables

::: plain
Instead of one folder per customer, the clerk now has a small labelled drawer per customer: one slot for a single note ("current balance"), one tray for a list ("last ten orders"), one index for key-value cards ("preferences"). Each drawer can have its own shredder timer, and the clerk can also set several alarm clocks. That is `transformWithState`: you write a processor class and Spark gives it named, typed state variables.
:::

[[fig:stateful_tws]]

You implement a `StatefulProcessor` with these methods (verified on 4.3.0):

- `init(handle)`: called once per task to declare the state variables. `handle.getValueState(name, schema, ttlDurationMs=None)`, `handle.getListState(...)` and `handle.getMapState(name, userKeySchema, valueSchema, ttlDurationMs=None)` create them. The handle also has `registerTimer(expiryTimestampMs)`, `deleteTimer`, `listTimers` and `deleteIfExists`.
- `handleInputRows(key, rows, timerValues)`: called per grouping key with that key's rows in the micro-batch, returning an iterator of output.
- `handleExpiredTimer(key, timerValues, expiredTimerInfo)`: called for a key whose timer expired, with no input rows.
- `handleInitialState(...)` for seeding state, and `close()`.

Three variable types cover most designs: `ValueState` (a single value, with `exists`, `get`, `update`, `clear`), `ListState` (an ordered list of values per key) and `MapState` (a map per key). Each variable has its own schema and its own optional TTL, so one processor can keep a counter, a list of recent events and a map of per-device counters under the same key without packing them into one blob. Because variables are stored separately, appending to a `ListState` does not rewrite the whole list, which is the structural improvement over the legacy single-object state.

There are two Python entry points. `transformWithStateInPandas` (added in 4.0) passes each key's rows as an iterator of pandas DataFrames and expects pandas DataFrames back. `transformWithState` on `GroupedData` (added in 4.1, per its PySpark `versionadded` note) is row based: rows come in as `Row` objects and you return `Row` objects. Both take `(statefulProcessor, outputStructType, outputMode, timeMode, initialState=None, eventTimeColumnName="")`. The `timeMode` is `"None"`, `"ProcessingTime"` or `"EventTime"`, and `outputMode` is `"Append"` or `"Update"`.

```python
class Sess(StatefulProcessor):
    def init(self, handle):
        self.h = handle
        self.cnt = handle.getValueState("count", "c long")
    def handleInputRows(self, key, rows, timerValues):
        first = not self.cnt.exists()
        n = (0 if first else self.cnt.get()[0]) + sum(1 for _ in rows)
        self.cnt.update((n,))
        if first: self.h.registerTimer(timerValues.getCurrentProcessingTimeInMs() + 2000)
        return iter([])
    def handleExpiredTimer(self, key, timerValues, expiredTimerInfo):
        n = self.cnt.get()[0]; self.cnt.clear()
        yield Row(user=key[0], events=n)
    def close(self): pass

out = df.groupBy("user").transformWithState(Sess(), "user long, events long",
          outputMode="Append", timeMode="ProcessingTime")
```

On Spark 4.3.0 with the `rate` source and the `memory` sink this emitted one `(user, events)` row per user whenever a key's timer fired, and the counts depended on timing. Two requirements surfaced when running it. The state store must be RocksDB: with the default `HDFSBackedStateStoreProvider` the query fails with `STORE_BACKEND_NOT_SUPPORTED_FOR_TWS`, so set `spark.sql.streaming.stateStore.providerClass` to `org.apache.spark.sql.execution.streaming.state.RocksDBStateStoreProvider`. And the Python framework calls your methods with keyword arguments, so the parameters must be named exactly `timerValues` and `expiredTimerInfo`; a different name fails with a `TypeError`. The key arrives as a tuple, which is why the code uses `key[0]`.

> **Pitfall:** The processor object is created per task and its instance fields are not state. Anything you keep in `self` beyond the state-variable handles is lost on a restart and is not shared between keys correctly. Everything that must survive goes into a state variable.

> **Tip:** `TwsTester` in `pyspark.sql.streaming.tws_tester` runs a processor in memory without a cluster. You can call `test(key, rows)`, `setProcessingTime`, `setWatermark`, `peekValueState` and `updateValueState`, which makes the processor's logic unit-testable with ordinary test code.

::: deeper
**Execution.** The operators are `TransformWithStateExec` (Scala) and `TransformWithStateInPySparkExec` (Python, which appears in the stack trace of the error above). The Python worker does not hold state itself: it calls a state server in the JVM over a local socket, and each `get` or `update` is a round trip, so a processor that touches many variables per row pays for it. Batch the work per key rather than per row, and read each variable once per `handleInputRows` call.

**Why RocksDB is required.** Each state variable is stored under its own column family inside the single store of the operator, with the variable name as the family name (the 4.0 release notes list "Virtual Column Family for RocksDB (arbitrary stateful API v2)"). The default store provider has no column families, so the operator rejects it. The consequences, and how RocksDB changelog checkpointing and memory work, are in [State store internals](#statestore).

**Chaining.** The 4.0 notes list "Allow chaining other stateful operators after transformWithState", so a processor's output can feed a windowed aggregation or a join. The processor's output needs an event-time column for the downstream watermark; pass `eventTimeColumnName` in `EventTime` mode so Spark knows which output column carries it.

**Row versus pandas.** The pandas API gives you vectorised access to many rows of a key at once, which wins when a key has many rows per batch and you do vector math. The row API avoids pandas conversion when a key has few rows per batch (the typical case for per-user state) and is simpler for per-event rules.

> **Interview:** "Why was `transformWithState` introduced?" A good answer: the legacy API gives one state object and one timeout per key, so large or composite state is rewritten whole on every call, timeouts cannot be independent, there is no per-entry expiry, schema changes break the checkpoint, and there is no initial state in Python. `transformWithState` stores several typed variables per key under separate column families, supports multiple timers, TTL per variable, schema evolution and initial state, and requires RocksDB to do so.
:::

::: check
?? Why must a `transformWithState` query use the RocksDB state store provider?
Each state variable lives in its own column family inside the operator's store; the HDFS-backed provider has none, and the query fails with a `STORE_BACKEND_NOT_SUPPORTED_FOR_TWS` error.

?? What is the structural advantage of `ListState` over a list stored inside a legacy state object?
Appending to a `ListState` does not read and rewrite the whole list, so cost per update does not grow with the list size.

?? What does the row-based API change relative to `transformWithStateInPandas`?
Input and output are `Row` iterators instead of pandas DataFrames, which avoids pandas conversion for keys with few rows per batch.
:::

::: resources
- Docs: [transformWithState guide](https://spark.apache.org/docs/latest/streaming/structured-streaming-transform-with-state.html) · processor API, state variables, timers, TTL and the supported schema changes
- Book: [The Internals of Spark Structured Streaming](https://books.japila.pl/spark-structured-streaming-internals/) · `TransformWithStateExec` and the state types
- Repo: [PySpark StatefulProcessor source](https://github.com/apache/spark/blob/master/python/pyspark/sql/streaming/stateful_processor.py) · methods and signatures
- Docs: [Spark 4.0.0 release notes](https://spark.apache.org/releases/spark-release-4-0-0.html) · the `transformWithState` items, timers, TTL and schema evolution
- Repo: [PySpark group_ops: transformWithState and transformWithStateInPandas](https://github.com/apache/spark/blob/master/python/pyspark/sql/pandas/group_ops.py) · the row-based API
:::

### Timers, TTL, schema evolution and initial state

::: plain
The processor's drawers need housekeeping. A **timer** is an alarm that wakes the clerk for a customer even if no mail arrives. **TTL** is a self-shredding label: a drawer entry that has not been touched for a given time is discarded automatically. **Initial state** is moving into a new cabinet with the folders already filled from the old one. **Schema evolution** is relabelling drawers while the cabinet is still in use.
:::

**Timers.** `registerTimer(expiryTimestampMs)` schedules a callback for the current key. In `ProcessingTime` mode the timestamp is wall-clock milliseconds (`timerValues.getCurrentProcessingTimeInMs()` gives the batch's clock), and the callback runs in the first micro-batch that starts after the expiry. In `EventTime` mode the timestamp is event time, the callback runs when the watermark passes it, and the query needs a watermark and an `eventTimeColumnName`. Both modes only fire at batch boundaries. A timer is identified by key and expiry timestamp: you can have several for one key, and `deleteTimer` and `listTimers` let you cancel or inspect them.

The standard trap is the **session gap** pattern, "emit when the user has been silent for 30 minutes". If every event registers a new timer for `now + 30 min` and nothing deletes the old one, the earliest timer fires 30 minutes after the first event, closing a session that is still active. The fix is to delete the previous timer (kept in a `ValueState`) before registering the next, or to check in `handleExpiredTimer` whether the last-seen time really is older than the gap and, if not, re-register for the remaining time. The second variant is cheaper because it avoids a timer write per event.

| Need | Mechanism | Fires when |
|---|---|---|
| Emit a result after silence | processing-time timer | first batch after wall-clock expiry |
| Emit a result when event time is complete | event-time timer | watermark passes the timestamp |
| Drop idle state without output | TTL on the variable | entry not updated within the TTL |
| Drop state when a business event happens | `clear()` in your code | in `handleInputRows` |

**TTL.** Each variable takes `ttlDurationMs` when created. State entries not updated within that period expire and are removed, without any callback and without any output, so TTL suits "forget idle keys", not "emit when idle". Choose TTL for cleanup and a timer when something must be emitted. A processor typically sets both: a timer for the business event and a TTL as a safety net so that a bug that leaves a key without any timer does not leak state forever.

**Initial state.** The `initialState` argument takes a grouped DataFrame (grouped by the same key) whose rows seed the state before the first batch, and `handleInitialState` is the processor method that receives each key's initial rows. This is how you migrate from the legacy API, replay history into a new query, or bootstrap a model's per-key parameters without replaying the whole stream.

**Schema evolution.** State outlives code, so a new version of the processor will meet checkpoints written by an old one. The 4.0 release notes list "Adding State Schema ID to State Rows for schema evolution", and the programming guide states which changes (such as adding a field) a restarted query accepts. Changes outside that list need a new checkpoint, so decide schemas with care, and prefer adding optional fields over changing existing ones.

**Use cases.** The same three questions map onto the common designs.

| Use case | State per key | Emits | Removes state |
|---|---|---|---|
| Sessionization | start, last seen, count | session summary on gap timer | `clear()` after emit |
| Fraud rule (3 failures in 5 min) | `ListState` of failure times | alert when the rule matches | drop times older than 5 min; TTL as safety net |
| Alert with cooldown | last alert time | alert if outside cooldown | TTL equal to the cooldown |
| Dedup with custom logic | last seen version | row if new or newer | TTL equal to the duplicate window |

::: deeper
**State size and the hot key.** All variables of a key live in one partition. A key whose `ListState` grows without bound (every event of a bot appended) makes one partition's RocksDB far larger than the rest, and the micro-batch is held up by one task. Cap lists in code (drop the oldest entry on append) and watch the per-partition state metrics in the query progress and the Structured Streaming tab of the UI.

**Timers at scale.** Each registered timer is a row in the state store. Registering a timer per event for a key with a million events a day writes a million timer rows, most of them redundant. Prefer one timer per key that you re-register lazily from the callback.

**Silent keys under event time.** If a key stops receiving data, nothing changes for it until the watermark moves, and the watermark moves only through other keys' data. For a low-volume stream, an event-time timer can fire far later than the wall clock suggests. If wall-clock behaviour is required, use processing time and accept that it is not replayable: reprocessing the same input later produces different timer behaviour.

**Backfills.** Processing-time logic is not deterministic across replays: reading a month of history in an hour fires 30-minute timers every few seconds of replay. For code that must also run as a backfill, use event time.

**Real-Time Mode.** The 4.3.0 release notes state that Real-Time Mode now supports stateful queries including `transformWithState`; the latency trade-offs are covered in [Real-Time Mode](#rtm).

> **Interview:** "Design sessionization for a clickstream with a 30-minute gap, at 50,000 events per second." A strong answer starts with the three questions: state per user is `(session_start, last_seen, count)` in a `ValueState`; output is the session summary, emitted when the gap timer fires; state is removed with `clear()` at emit, with TTL as a safety net. It chooses event time with a watermark if late data matters and sessions must be reproducible, or processing time if latency matters more. It notes the delete-or-recheck timer trap, a hot user as the main skew risk, RocksDB as a requirement, and a checkpoint plan for schema changes.
:::

::: check
?? Why does registering a timer on every event break session-gap logic?
The old timers stay registered and the earliest one fires 30 minutes after the first event, even though the user has been active. Delete the old timer or re-check the last-seen time in the callback.

?? When do you use a TTL instead of a timer?
When idle keys should just be forgotten without output. A timer is for emitting something when the key goes quiet; TTL only removes state silently.

?? Why can an event-time timer fire much later than expected on a quiet stream?
It fires when the watermark passes the timestamp, and the watermark advances only when new data arrives.
:::

::: resources
- Docs: [transformWithState guide: timers, TTL and initial state](https://spark.apache.org/docs/latest/streaming/structured-streaming-transform-with-state.html) · reference for the time modes and state options
- Docs: [Spark 4.3.0 release notes](https://spark.apache.org/releases/spark-release-4-3-0.html) · stateful queries in Real-Time Mode
- Book: [The Internals of Spark Structured Streaming: arbitrary stateful aggregation](https://books.japila.pl/spark-structured-streaming-internals/arbitrary-stateful-streaming-aggregation/) · timeout and state handling in the operator
- Paper: [Structured Streaming: A Declarative API for Real-Time Applications in Apache Spark](https://cs.stanford.edu/~matei/papers/2018/sigmod_structured_streaming.pdf) · the design behind stateful operators and watermarks
:::

## Wrap-up

### Cheat sheet

| Topic | Remember |
|---|---|
| Three design questions | State per key, what emits output, what removes state |
| Windowed aggregation | State per (group, window); evicted when the watermark passes the window end |
| Non-windowed `groupBy` | No eviction; state grows with distinct keys |
| `dropDuplicates(["id"])` | Keeps every id forever, unless event time and a watermark are in the key |
| `dropDuplicatesWithinWatermark` | Removes duplicates within the watermark delay, even with different timestamps; bounded state |
| Stream-static join | No state; plan re-scanned each batch; a cached or file-listed static side goes stale |
| Stream-stream join needs | Watermarks on both inputs plus a time-range condition |
| Outer join output | Matches immediately; unmatched rows late, after watermark passes the match window |
| Multiple watermarks | `multipleWatermarkPolicy=min` by default: the slowest input decides |
| Join state layout | Per side `keyToNumValues` and `keyWithIndexToValue` stores |
| Update-mode non-outer joins, join state V4 | Listed in the Spark 4.2.0 release notes |
| Legacy arbitrary state | One state object and one timeout per key; re-arm the timeout each call |
| Timeout modes | `NoTimeout`, `ProcessingTimeTimeout`, `EventTimeTimeout` (needs a watermark) |
| `transformWithState` | Several state variables (Value, List, Map), timers, TTL, initial state; needs RocksDB |
| Python TWS callbacks | Parameters named `timerValues` and `expiredTimerInfo`; key is a tuple |
| Row-based TWS | `GroupedData.transformWithState`, added in 4.1 |
| Timers | Fire at batch boundaries; event-time timers need watermark progress |
| TTL | Silent cleanup of idle entries; no callback |
| Monitoring | `stateOperators[].numRowsTotal` and `numRowsDroppedByWatermark` |

### Practice

::: try
**1. Sessionization design.** A clickstream has `user_id` and event time. A session ends after 30 minutes without an event. Which operator do you use, and what are the three answers?
:::
?? Answer to 1
Use `transformWithState`, as no built-in operator ends a session on silence. State per user: session start, last seen and count in a `ValueState`. Output: one session row from `handleExpiredTimer` when the gap timer fires, in event time with a watermark if sessions must be reproducible. Removal: `clear()` on emit, with a TTL longer than the gap as a safety net. The timer is either deleted and re-registered on each event, or re-checked against the last-seen time in the callback.

::: try
**2. Production incident.** A deduplication query has run for six weeks. Batch time rose from 4 to 40 seconds and the checkpoint grew from 2 GB to 90 GB. The code is `events.dropDuplicates(["event_id"])`. Diagnose and fix.
:::
?? Answer to 2
The key is only `event_id` and there is no event-time column in it, so no key is ever evicted; `numRowsTotal` for the dedup operator climbs steadily. Fix: add a watermark and use `dropDuplicatesWithinWatermark(["event_id"])` with a delay equal to the longest realistic retry window. The old state cannot shrink in place, so start the new version on a fresh checkpoint and bridge the overlap, for example by replaying from Kafka offsets slightly before the old query's position, with an idempotent sink as protection against duplicates in the overlap.

::: try
**3. Join sizing.** Impressions arrive at 5,000 per second, each buffered row is about 200 bytes, the time range is 1 hour and the watermark delay is 10 minutes. Estimate the impression-side state.
:::
?? Answer to 3
A row is kept from arrival until the watermark passes its last possible match, about the range plus the delay, 70 minutes or 4,200 seconds. That is 5,000 x 4,200 = 21 million rows, and at 200 bytes about 4.2 GB, before store overhead and the per-key index. Halving the range to 30 minutes cuts it to about 2.4 GB (40 minutes, 12 million rows), and the cost is that clicks later than 30 minutes no longer match.

::: try
**4. Unit-test a processor.** Test a per-key counter processor without a cluster and check its stored state.
:::
?? A solution to 4

```python
from pyspark.sql import Row
from pyspark.sql.streaming import StatefulProcessor
from pyspark.sql.streaming.tws_tester import TwsTester

class Cnt(StatefulProcessor):
    def init(self, handle): self.c = handle.getValueState("count", "c long")
    def handleInputRows(self, key, rows, timerValues):
        n = (self.c.get()[0] if self.c.exists() else 0) + sum(1 for _ in rows)
        self.c.update((n,)); yield Row(user=key[0], events=n)
    def close(self): pass

t = TwsTester(Cnt())
t.test("k", [Row(a=1), Row(a=2)])   # [Row(user='k', events=2)]
t.test("k", [Row(a=3)])             # [Row(user='k', events=3)]
t.peekValueState("count", "k")      # (3,)
```

### What comes next

You now know what each stateful operator remembers and how it forgets. The next section, [State store internals](#statestore), looks underneath: how state is stored per partition and per batch, the HDFS-backed and RocksDB providers, changelog checkpointing, how to inspect and repair state, and how to size it.
