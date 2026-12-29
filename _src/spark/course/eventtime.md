This section is for engineers who can already run a Structured Streaming query and who now need to reason precisely about time. It assumes [Streaming fundamentals](#ssbasics) (micro-batches, triggers, output modes, checkpoints and the idea that a streaming query is an incremental query over an unbounded table). It sets up [Stateful processing](#stateful), where the same watermark decides when join and `mapGroupsWithState` state can be dropped.

**What you will be able to do afterwards**

- Explain the difference between event time and processing time, and say why aggregating by event time forces a streaming engine to keep state.
- Choose between tumbling, sliding and session windows, write each, and state the restrictions of session windows.
- Define the watermark exactly, run a worked timeline by hand, and predict which rows are counted, which are dropped and when a window is emitted.
- Read the watermark and `numRowsDroppedByWatermark` in the progress report, and pick a delay threshold from measured lateness.
- Describe how several watermarks combine (`spark.sql.streaming.multipleWatermarkPolicy`), how chained aggregations work with `window_time`, and how the Dataflow model's four questions map onto Spark's knobs.

**The mental model.** Every event carries a timestamp that says when it *happened* (event time). The engine sees it later, at *processing time*, after network delays, retries and offline devices. To count "clicks per 5 minutes" by event time, Spark keeps one running counter per window, and it must keep a counter alive as long as an old event might still arrive. Forever is not affordable, so a **watermark** is a promise the query makes to itself: "the newest event time I have seen, minus a delay threshold, is the oldest time I still care about". Windows that end before that line are finished, so Spark emits them (in append mode) and deletes their state; rows older than the line are late and are dropped. Everything else in this section is a detail of that one rule.

[[fig:eventtime_axes]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Time, windows and the watermark rule

The first group builds the vocabulary and the rule. Windows decide *which counter* an event updates; the watermark decides *how long a counter lives*. They are separate features that are almost always used together, and most interview mistakes come from mixing them up: a window is a grouping key, a watermark is a retention policy.

The two topics go from the shape of a window to the exact arithmetic of the watermark, including what happens to state when you leave the watermark out.

### Event time and the three kinds of window

::: plain
Think of a postal sorting office that wants to count letters by the date on the postmark, not by the day they reach the desk. A letter postmarked Monday can show up on Thursday. The office keeps a tally sheet for Monday open until it is sure no more Monday letters will come. A window is one tally sheet; its size and overlap are your choice.
:::

**Event time versus processing time.** Event time is a column in the data (`ts`, `event_time`). Processing time is the clock of the machine that handles the row. Aggregating by processing time is trivial (nothing arrives late by definition) but wrong for analytics: a mobile app that was offline during a flight reports all its taps at landing. Structured Streaming treats event time as just another column, so a windowed aggregation is an ordinary `groupBy` whose key is a computed time bucket. That is the design choice behind the whole section: because the window is a key, late data for an old window simply updates that old key's state, which is why state must exist until Spark can prove the window is done.

**The `window` column.** `F.window(ts, windowDuration, slideDuration, startTime)` returns a struct column with `start` and `end` (end exclusive). Windows are aligned to the Unix epoch, so a 10-minute window always starts at :00, :10, :20 and so on, independent of when the query started. The optional `startTime` shifts the alignment: a daily window with `startTime="6 hours"` runs from 06:00 to 06:00 the next day. Windows are in the session time zone, which matters for daily windows; pin `spark.sql.session.timeZone` explicitly.

| Kind | Definition | One event belongs to | Typical use |
|---|---|---|---|
| Tumbling | Fixed size, no overlap (`window("ts", "10 minutes")`) | Exactly one window | Counts per interval, billing periods |
| Sliding | Fixed size, advances by a smaller step (`window("ts", "10 minutes", "5 minutes")`) | `size / slide` windows | Moving averages, "last 10 minutes, refreshed every 5" |
| Session | Variable size per key, closes after a gap with no events (`session_window("ts", "30 minutes")`) | One session of its key | User sessions, device activity bursts |

```python
F.window("ts", "10 minutes")                 # tumbling: 12:00-12:10, 12:10-12:20, ...
F.window("ts", "10 minutes", "5 minutes")    # sliding: 12:00-12:10, 12:05-12:15, ...
F.session_window("ts", "30 minutes")         # session: ends 30 minutes after the last event
```

On Spark 4.3.0 an event at 12:00, one at 12:10 and one at 13:00 with a 30-minute session gap produce two sessions: 12:00 to 12:40 with count 2, and 13:00 to 13:30 with count 1. With a 10-minute sliding window over the same three events each event lands in two windows (for example 11:55-12:05 and 12:00-12:10 for the first), so the total of the counts is doubled. A sliding window multiplies both the output volume and the per-event state updates by `size / slide`, so choose the slide no finer than you need.

**How session windows differ internally.** A tumbling or sliding window can be computed from the timestamp alone, so Spark does a normal partial aggregation, shuffles by the window key and merges. A session window depends on its neighbours: each event first becomes a provisional window `[t, t + gap)`, and overlapping provisional windows of the same key are merged into one. That needs the events of one key sorted by time inside a partition, so in a streaming query the guide says Spark does not run a partial aggregation for session windows by default; it shuffles raw rows and merges per key.

[[fig:eventtime_session]]

The gap can also be dynamic: `session_window("ts", F.when(F.col("tier") == "free", "5 minutes").otherwise("1 hour"))` gives each row its own gap, and a session ends at the latest of its events' own time plus gap.

Restrictions you must know, all enforced by the analyzer on 4.3.0: in a streaming query a session window needs at least one more grouping column besides the session window (a global session over the whole stream is only allowed in batch), and `update` output mode is not supported. Starting a query in update mode fails with `This output mode is not supported for session window streaming aggregations`.

> **Pitfall:** `window` and `session_window` produce a struct. To use it as a timestamp downstream (to join, to order, to feed a second window) select `F.window_time("window")`, which returns the last instant inside the window (end minus one microsecond), not `window.end`. Using `window.end` as an event time would put the row in the next bucket.

::: deeper
**Where the time comes from.** `window` is an expression, not an operator. The analyzer rewrites `TimeWindow` into an `Expand` for sliding windows (one copy of the row per overlapping window) and into a simple projection for tumbling ones. You can see it in `explain()` as a `named_struct(start, ..., end, ...)` projection under the partial `HashAggregate`. For session windows the analyzer instead produces `SessionWindow` and the physical plan shows a `Sort` and a `MergingSessions` node feeding a `SortAggregate` instead of a plain hash aggregate. That is why session windows cost more CPU per row and why the sliding window's cost grows with `size / slide`.

**State shape.** For tumbling and sliding windows the state key is the `window` struct plus other grouping keys, so state size is active windows times distinct keys times buffer size. Dropping a needless key such as `user_id` usually helps more than tuning the store.

**Event-time column rules.** The time column must be a `timestamp` (or a window struct). It must not be null: Spark filters rows with a null event time out of the watermarked stream (you can see `Filter isnotnull(ts)` under `EventTimeWatermark` in the plan), so a bad parse silently deletes data. If the source gives you epoch milliseconds or strings, convert with `to_timestamp` before the watermark and count the rows that fail to parse in a side branch.

**Version notes.** Session windows (SPARK-10816, fixed in 3.2.0) and `window_time` exist on the installed 4.3.0 as `F.session_window` and `F.window_time`.

> **Interview:** "Why can a tumbling window be pre-aggregated but a session window cannot?" A tumbling window id is a pure function of the timestamp, so partial aggregation by `window` is correct. A session boundary depends on neighbouring events of the same key, so rows must be sorted and merged per key first; Spark therefore skips the partial aggregation for sessions, which is cheaper only when there are few rows per key per partition.
:::

::: check
?? A 1-hour window with a 15-minute slide: how many windows does one event update?
Four (60 / 15). State updates and output rows grow by that factor.

?? Why does `session_window` fail in update mode, and what other restriction applies in a streaming query?
Sessions can merge, so an earlier emitted row can disappear and be replaced by a merged one, which update mode cannot express. A streaming session aggregation also needs another grouping column besides the session window.

?? You use `window.end` as the event time of a windowed result and aggregate again. What goes wrong?
The end is exclusive, so the row falls in the next bucket. Use `window_time("window")`, which is the last instant inside the window.
:::

::: resources
- Docs: [Window operations on event time](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#window-operations-on-event-time) · official guide: tumbling, sliding, session windows and `window_time`
- Docs: [Structured Streaming Programming Guide](https://spark.apache.org/docs/latest/streaming/index.html) · overview of the model, output modes and sinks
- Docs: [pyspark.sql.functions.session_window](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/api/pyspark.sql.functions.session_window.html) · signature and dynamic gap
- Blog: [Event-time aggregation and watermarking](https://www.databricks.com/blog/2017/05/08/event-time-aggregation-watermarking-apache-sparks-structured-streaming.html) · Databricks, the original walkthrough with the window and late-data pictures
- Article: [SPARK-10816: EventTime based sessionization](https://issues.apache.org/jira/browse/SPARK-10816) · JIRA discussion of session windows
:::

### The watermark rule and the state it bounds

::: plain
You run a tally desk and tell your team: "Monday's sheet closes once the newest postmark I have seen is more than two days past Monday." That is the watermark: the newest postmark minus a grace period. When the sheet closes you read out the total and throw the sheet away. A Monday letter that turns up after that is put in the bin.
:::

[[fig:ssWindow]]

**Late data without a watermark.** Because aggregation is by event time, an event generated at 12:04 that arrives at 12:11 still updates the 12:00-12:10 window, as long as that window's state still exists. Without a watermark Spark must keep every window's state forever, because any old event might still arrive. State grows without bound, checkpoints grow, batches slow down, and eventually the executors run out of memory or the state store becomes unusably large. Spark also refuses `append` output mode for such a query: on 4.3.0 it raises `This output mode is not supported for streaming aggregations without watermark`, because a window could never be declared final.

[[fig:ssLate]]

**The rule.** You declare the watermark on the event-time column, *before* the aggregation:

```python
counts = (src.withWatermark("ts", "10 minutes")
             .groupBy(F.window("ts", "5 minutes")).count())
```

At the end of every micro-batch Spark computes `watermark = max(event time seen so far) - 10 minutes`. The value never moves backwards, even if a later batch contains only older data. Two consequences follow:

- A window whose **end** is at or before the watermark is *finished*. In append mode it is emitted now and its state is deleted; in update mode its state is deleted without further output.
- A row whose event time is below the watermark is *late*. Stateful operators may drop it, and the number dropped is reported as `numRowsDroppedByWatermark`.

The watermark is a *global, data-driven* value. It is the maximum over every row of every partition of the source in that batch (a lagging Kafka partition does not get its own, slower watermark), and it only moves when new data with newer timestamps arrives. It does not follow the wall clock. If the source goes quiet, the watermark stalls and the last windows stay open.

**What the guarantee says.** The Spark guide states it carefully: a delay of 2 hours guarantees that the engine never drops data that is less than 2 hours delayed relative to the newest data processed; data delayed by more than 2 hours is not guaranteed to be dropped, it may or may not be aggregated. The guarantee is strict in one direction only. The next group shows with a real run why the second half is fuzzy.

**Conditions for the watermark to bound state.** The query must be in append or update mode (complete mode keeps all aggregates, so it never uses the watermark to delete); `withWatermark` must be called on the same column that the window uses; and it must be called before the aggregation. `df.groupBy("time").count().withWatermark("time", "1 min")` is invalid in append mode because the watermark comes too late to be seen by the aggregation. Calling `withWatermark` on a batch DataFrame is a no-op.

> **Pitfall:** one bad timestamp can wreck a query. A device with a wrong clock sends an event dated next year, the maximum jumps, the watermark jumps with it, and every honest event is suddenly late and silently dropped. Filter implausible times (for example `ts > current_timestamp() + interval 5 minutes`) *before* `withWatermark`, and send the rejects to a dead-letter path.

::: deeper
**Where the watermark lives in the plan.** `withWatermark` adds a logical `EventTimeWatermark` node that tags the column with metadata (the delay in milliseconds, visible in the plan as `ts#0-T600000ms`). Its physical form, `EventTimeWatermarkExec`, keeps an accumulator of the maximum event time seen by each task. After a batch the driver's `WatermarkTracker` reads those values, applies the delay, and combines the results of all watermark operators with the multiple-watermark policy (next group). The new value is written to the offset log of the *next* batch as `batchWatermarkMs`, so a restart reuses exactly the same watermark and replays the same decisions. Stateful operators (`StateStoreSaveExec` for aggregation, the join and `flatMapGroupsWithState` execs) receive the watermark in their `OffsetSeqMetadata`.

**Two watermarks per batch.** A stateful operator uses the watermark twice: to drop late input rows and to evict old state. These use different values, which the next group shows with a real run. State eviction uses the newly calculated value; input filtering uses the value from the previous batch. One consequence is that a row's fate depends on the watermark that was already recorded when the batch started, not on the batch's own contents.

**State clean-up.** Eviction happens at commit time in `StateStoreSaveExec`: it removes keys whose window end is at or below the watermark and, in append mode, emits them. State size is visible as `numRowsTotal`, `memoryUsedBytes` and `numRowsRemoved` under `stateOperators` (see [State store internals](#statestore)).

> **Interview:** "Define a watermark and what it buys you." The maximum event time seen so far minus the delay threshold; monotonic, data-driven. It buys two things: a point after which a window is final, so append mode can emit it, and a point after which state can be deleted, so memory is bounded. It costs two things: late rows beyond the threshold are dropped, and results in append mode are delayed by window length plus threshold.
:::

::: check
?? Define a watermark precisely, and say whether it can move backwards.
The maximum event time seen so far minus the configured delay. It never moves backwards, even if a batch contains only old data.

?? Max event time seen is 10:42 and the threshold is 15 minutes. Is an event stamped 10:20 aggregated?
The watermark is 10:27 and 10:20 is below it, so the event is late and is normally dropped (the exact batch behaviour is covered in the next group).

?? Why is `groupBy(...).count().withWatermark(...)` wrong?
The watermark must be declared before the aggregation, on the column the aggregation groups by, or the aggregation cannot use it to bound state.

?? A source goes silent for an hour. What happens to open windows?
Nothing: the watermark is driven by data, not the clock, so the last windows stay open until a newer event arrives.
:::

::: resources
- Blog: [Event-time aggregation and watermarking](https://www.databricks.com/blog/2017/05/08/event-time-aggregation-watermarking-apache-sparks-structured-streaming.html) · Databricks: why the watermark exists, with the update and append pictures
- Book: [The Internals of Spark Structured Streaming: watermark](https://books.japila.pl/spark-structured-streaming-internals/watermark/) · Jacek Laskowski, `EventTimeWatermark` and `WatermarkTracker`
- Article: [Spark Internals stories: Watermarks and late data](https://vinodkc.github.io/sparklearning/ss/watermarks_and_late_data.html) · Vinod KC, a code-level walk through the late-data behaviour
- Docs: [Handling late data and watermarking](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#handling-late-data-and-watermarking) · the official guarantee and the conditions for state clean-up
- Docs: [Conditions for watermarking to clean aggregation state](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#conditions-for-watermarking-to-clean-aggregation-state) · exact rules for append and update mode
:::

## Late data, output modes and multiple watermarks

With the rule in hand, the second group looks at what a real query does with it: the exact order of steps inside a micro-batch, how late rows are counted and measured, and how the choice of output mode changes what the downstream system sees. These are the questions interviewers actually ask, because the textbook "late data is dropped" is only approximately true.

The third topic then covers pipelines with several watermarks, and aggregations chained one after another.

### What a micro-batch does with late data

::: plain
Back at the tally desk, the rule for today's late letters is written down at the start of the day, based on what was known yesterday evening. Letters arriving in the morning are judged against yesterday's cut-off. Only after the day's post is counted does the desk work out a new cut-off for tomorrow, and close the sheets that fell behind it. So a letter that is a little late, arriving the same morning the cut-off moves, still gets counted.
:::

**The sequence inside one batch.** Each micro-batch runs five steps, and the order is what explains the behaviour:

1. Read the new rows from the source (a Kafka offset range, new files).
2. Drop rows that are late: event time below the late-filter watermark, which is the eviction watermark of the previous batch.
3. Aggregate the survivors into the state store.
4. Evict windows whose end is at or below this batch's watermark (the value computed from the previous batch's data and written to the offsets log when this batch was planned); in append mode, emit them.
5. After the batch, take the maximum event time seen, subtract the delay and compute the watermark for the next batch (never lower than the old one).

[[fig:eventtime_flow]]

**A real run.** Threshold 10 minutes, 5-minute tumbling windows, append mode, one input file per batch. On Spark 4.3.0 the progress reports show this sequence (times are event times; `epoch` means no watermark yet):

[[fig:eventtime_batches]]

Read the figure from left to right. Batch 1 sees 12:30, so the new watermark becomes 12:20 and is applied in batch 2. In batch 2 the rows 12:03 and 12:04 are already below 12:20, yet they are *counted*, because the late filter still uses the previous value, 11:57. In the same batch the windows ending at or before 12:20 are evicted and emitted, and the 12:00 window leaves with a count of 2. In batch 3 a row stamped 12:02 arrives; now the late filter uses 12:20, so it is dropped and `numRowsDroppedByWatermark` reports 1. Batch 4 has no input at all: Spark runs an extra batch because the watermark moved (`spark.sql.streaming.noDataMicroBatches.enabled`, default `true`), which is what lets the 12:25 window be emitted without waiting for new data.

The same two events, 12:03 and 12:02, are equally late by the clock, and one is counted while the other is dropped. That is exactly what the guide means by "data delayed by more than the threshold may or may not be aggregated". Never design a pipeline that depends on late rows being dropped; design it to tolerate them being counted.

**Reading the numbers.** Each progress report has an `eventTime` object (`min`, `avg`, `max` of event times in the batch, and `watermark`) and per-operator state metrics:

```python
for p in q.recentProgress:
    s = p["stateOperators"][0]
    print(p["batchId"], p["eventTime"]["watermark"], s["numRowsDroppedByWatermark"], s["numRowsTotal"])
# 3 2026-01-01T12:20:00.000Z 1 3        <- the 12:02 row was dropped in batch 3
```

The same counters feed the Structured Streaming tab of the Spark UI. `max - watermark` in each report is your actual lag behind the newest event; a watermark that does not advance while `max` grows means the delay is larger than the time span of the data you are testing with.

> **Tip:** to make a dropped row visible in a demo or test, make sure the late row arrives at least one batch after the batch that moved the watermark. Putting both in the same batch (or the same input file) proves nothing.

**Choosing the threshold.** The threshold trades completeness for latency and state size. Do not guess it: measure the real lateness, the distribution of `arrival_time - event_time` (arrival from a Kafka timestamp or an ingestion column), and pick a value that covers the 99.9th percentile or whatever the business accepts. Then alert on `numRowsDroppedByWatermark`, because lateness changes when an upstream system is slow or a mobile release changes batching. If the business needs *every* event, make the streaming result the fast, approximate view and add a periodic batch job that recomputes closed windows from the raw data; this is the lambda-style correction path, and with Iceberg or Delta tables (see the lakehouse section of the [Data Engineering course](index.html#lakehouse)) the correction is an overwrite of a few partitions.

::: deeper
**Why the late filter is one batch behind.** In `MicroBatchExecution`, the watermark for the *next* batch is computed in `WatermarkTracker.updateWatermark` after batch N finishes and is stored in `OffsetSeqMetadata` when batch N+1 is planned. A stateful operator then holds two values: one for dropping late input rows and one for removing state. Both come from the same tracker; they differ by one batch. The effect, visible in the run above, is that a late row has to be late relative to a watermark that had already been announced for a whole batch before it is dropped. Documentation and Jira discussions of the chained-operator fix (see the resources) refer to this as separate watermarks for late events and for eviction.

**Skewed sources.** The watermark takes the maximum over all partitions of the batch. A Kafka partition that is hours behind (a stuck producer, a replay) is judged against the fast partitions' watermark, so its rows are dropped; Spark has no per-partition watermark. Raise the threshold, or backfill in a separate job.

> **Interview:** "A row arrives 25 minutes late with a 10-minute watermark. Is it always dropped?" No. Spark guarantees only that data within the threshold is aggregated; data beyond it may or may not be. The late filter uses the watermark announced for the previous batch, so a row that arrives in the batch that moves the watermark is still counted, and a later one is dropped. I would not rely on either outcome; I would size the threshold from measured lateness and monitor `numRowsDroppedByWatermark`.
:::

::: check
?? Rows stamped 12:03 and 12:02 are both older than the watermark 12:20, yet only one is dropped. Why?
The late filter uses the watermark from the previous batch. The 12:03 row arrived in the batch that moved the watermark, when the filter still said 11:57; the 12:02 row arrived one batch later, when the filter said 12:20.

?? Where do you see how many rows were dropped for lateness?
In `stateOperators[].numRowsDroppedByWatermark` of each progress report (and the streaming tab of the Spark UI); sum over all stateful operators.

?? Why does Spark run a batch with no input rows?
When the watermark moved, windows may have become final. With `spark.sql.streaming.noDataMicroBatches.enabled` (default true) Spark runs an extra batch so they are evicted and emitted without waiting for new data.
:::

::: resources
- Book: [The Internals of Spark Structured Streaming: watermark](https://books.japila.pl/spark-structured-streaming-internals/watermark/) · Jacek Laskowski, how the watermark is tracked per batch
- Article: [Spark Internals stories: Watermarks and late data](https://vinodkc.github.io/sparklearning/ss/watermarks_and_late_data.html) · Vinod KC, late-record handling traced through the code
- Article: [SPARK-42376: Introduce watermark propagation among operators](https://issues.apache.org/jira/browse/SPARK-42376) · JIRA design discussion for several watermarks in one query
- Docs: [Monitoring Structured Streaming queries](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#monitoring-streaming-queries) · `lastProgress`, `recentProgress` and the progress fields
- Docs: [Handling late data and watermarking](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#handling-late-data-and-watermarking) · the official statement of the guarantee
:::

### Output modes with watermarks

::: plain
A newsroom can either print a live scoreboard that is rewritten every few minutes (update) or publish the final score once, after the match is certainly over (append). Fans get early but changing numbers from the scoreboard; the archive gets final numbers, but only after the final whistle plus some grace.
:::

**Three modes, one query.** The same watermarked aggregation behaves differently by output mode:

| Mode | What is written each batch | Result delay | State cleanup | Sink requirement |
|---|---|---|---|---|
| Update | Rows whose value changed in this batch | Immediate, may be revised | By watermark | Sink that can upsert or tolerate repeated keys |
| Append | Each window once, after it is final | Window length + threshold | By watermark | Any sink, including files |
| Complete | The whole result table every batch | Immediate | None: all state is kept | Small results only |

[[fig:ssWmUpdate]]

[[fig:ssWmAppend]]

**Update.** After every batch the changed windows are emitted with their current counts, so a dashboard sees a window grow from 1 to 4 to 9 and then stay at 9 once the watermark passes its end. The watermark here only drives state deletion. A late row that is still inside the threshold produces a corrected row for an old window, so the sink must treat the window as a key and overwrite (a key-value store, a Delta or Iceberg table with `MERGE` in `foreachBatch`; see [Streaming fundamentals](#ssbasics) for idempotent writers). Plain file sinks do not support update mode.

**Append.** A window is emitted once, only after the watermark passes its end. The worked arithmetic is: the window `[12:00, 12:05)` with a 10-minute threshold becomes final when the maximum event time reaches 12:15, and that is seen at the end of that batch, so the row is written by the following batch (the extra no-data batch, if no new input arrives). The output is final and can go to any sink, but the delay is the window length plus the threshold, and it needs *event data to keep flowing*, because only data moves the watermark.

**Complete.** All aggregates are kept and rewritten, the watermark is ignored for cleanup, and state grows with the number of windows. It is only suitable for tiny, bounded results (a count by country).

**Which mode when.** For a user-facing live dashboard use update and accept revisions. For a table downstream jobs read, use append with the threshold sized to the lateness you can tolerate. If you need both, write update to a serving store and append to the lake. Operators whose earlier output rows can be replaced by merging (session windows) cannot run in update mode at all.

> **Pitfall:** choosing append and then wondering why "nothing is written". With a 1-hour window and a 2-hour threshold, the first row only appears 3 hours of event time after the window opens, and only if events with newer timestamps keep arriving.

::: deeper
**What the sink sees.** In append mode each emitted window is written exactly once per successful batch commit, so a replay after a failure rewrites the same rows for the same batch id; combine this with an idempotent sink or `foreachBatch` keyed by `batchId`. In update mode the same key can appear in many batches, so the sink must be a keyed overwrite. A `foreachBatch` that does `MERGE INTO` is the common production pattern.

**Eviction versus emission.** In append mode `StateStoreSaveExec` emits and removes in the same step, so a window is never left in the store after its row has been written. In update mode, evicted windows produce no output row at all, because their last value was already written in some earlier batch. That asymmetry is why watermarks in update mode are purely a memory feature.

**Latency arithmetic you can quote.** Append latency in event time = window length + threshold (worst case, for the first row of a window), and in processing time it additionally includes the wait for the next batch that carries a newer event time. In update mode the time to the first (possibly incomplete) result is one batch.

> **Interview:** "Why do append results lag behind update results, and can you remove the lag?" Append waits for the watermark to pass a window's end, so it costs window length plus threshold. You can shrink the threshold (and accept more dropped rows) or shorten the window, or switch to update and let the consumer treat results as provisional. You cannot get final results earlier without declaring more late data acceptable.
:::

::: check
?? Why can a plain Parquet file sink not take update mode?
Update mode rewrites earlier keys, and a file sink can only append new files.

?? With a 5-minute window and a 10-minute threshold, when is the `[12:00, 12:05)` window emitted in append mode?
Once the watermark reaches 12:05, that is, after an event stamped 12:15 or later has been seen; the row is written in the batch after the one that saw that event.

?? Does a watermark limit state in complete mode?
No. Complete mode keeps every window and rewrites the whole result each batch.
:::

::: resources
- Docs: [Output modes](https://spark.apache.org/docs/latest/streaming/getting-started.html#output-modes) · what each mode writes and which sinks support it
- Blog: [Event-time aggregation and watermarking](https://www.databricks.com/blog/2017/05/08/event-time-aggregation-watermarking-apache-sparks-structured-streaming.html) · the update and append illustrations in context
- Docs: [Conditions for watermarking to clean aggregation state](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#conditions-for-watermarking-to-clean-aggregation-state) · exactly when append and update clean state
- Book: [The Internals of Spark Structured Streaming: StateStoreSaveExec](https://books.japila.pl/spark-structured-streaming-internals/physical-operators/StateStoreSaveExec/) · how each output mode evicts and emits
:::

## Several watermarks, chained operators and the theory

Real pipelines rarely have one stream and one aggregation. A union of two sources, a stream-stream join, or an aggregation feeding another aggregation each raise the question: whose watermark applies, and what does the downstream operator consider "late"? The last group answers that, and ends with the model the whole design comes from.

### Several watermarks and chained stateful operators

::: plain
Two post offices feed one sorting desk. One is always a few hours behind. If the desk closes a day's sheets as soon as the *fast* office moves on, letters from the slow office are thrown away; if it waits for the *slow* office, the desk is safe but holds its sheets open longer. A chain is the same desk handing its finished tallies to a second desk, which needs its own cut-off for the tallies it receives.
:::

**When a query has several watermarks.** Every `withWatermark` call defines one. A query gets several when it unions two watermarked streams or when a stream-stream join has a watermark on each side (details of join state are in [Stateful processing](#stateful)). The engine needs one global value for state clean-up, and `spark.sql.streaming.multipleWatermarkPolicy` chooses how to derive it:

| Policy | Global watermark | Effect on state | Effect on data |
|---|---|---|---|
| `min` (default) | The smallest of the individual watermarks | Cleaned at the pace of the slowest stream; more state kept | Safe: no stream's rows are judged against a watermark ahead of its own |
| `max` | The largest | Cleaned at the pace of the fastest stream; less state | Rows from slower streams are dropped aggressively |

On Spark 4.3.0 the configuration lists the default as `min`. The Spark guide calls `max` something to use judiciously, because the side effect is silent data loss from the slower stream. Use `min` unless you have measured that a stream is permanently and harmlessly slower, and say so in the design doc.

Example: streams with watermarks 12:00 and 12:20. Under `min` the operator evicts state at 12:00; under `max` it evicts at 12:20 and any row from the first stream stamped between 12:00 and 12:20 is now late.

**Chained stateful operators.** The first aggregation in a pipeline compares rows against a watermark on its input column. Its *output* is a table of finished windows, so what should a second aggregation, join or dedup downstream treat as its event time and its lateness? The output of a windowed aggregation carries the `window` struct, and the watermark metadata is propagated to it, so a later operator can group by a window of that struct (via `window_time`) and still bound its own state. Each stateful operator has its own watermark value derived from the one upstream, rather than all of them sharing one. Before this propagation existed, a second stateful operator after a watermarked aggregation could not be used in append mode, which blocked patterns such as "5-minute aggregates rolled up to 1 hour". On the installed 4.3.0 it works:

```python
a1 = (src.withWatermark("ts", "10 minutes").groupBy(F.window("ts", "5 minutes")).count()
         .select(F.window_time("window").alias("t"), "count"))
a2 = a1.groupBy(F.window("t", "10 minutes")).agg(F.sum("count").alias("n"))
# append mode: the 12:00-12:10 window is emitted with n = 2 once both 5-minute windows are final
```

A rolled-up window is final only after its last inner window is final, so the second stage is delayed by an extra window length. The total latency of a chain is the sum of the delays, which is why deep chains are slow in append mode; consider computing the coarse aggregate directly from the raw events instead of from the fine aggregate when latency matters, and reserve chaining for when the fine aggregate is needed anyway.

> **Pitfall:** the default policy `min` combined with a stream that never receives data (an idle source) freezes the global watermark. State from the busy stream then grows without bound and append windows never emit. Idle partitions and idle sources are the usual cause of "state keeps growing although I set a watermark".

::: deeper
**Where the policy is applied.** `WatermarkTracker` records the watermark of each `EventTimeWatermarkExec` by operator id. At the end of a batch it combines the per-operator values with the configured policy (`min` or `max`). With a single watermark the policy is irrelevant. The result goes into the offset log for the next batch.

**Per-operator watermarks.** With propagation (SPARK-42376, see the resources) each stateful operator in a chain works from a watermark derived from the operator below it, so late rows are judged at every stage. A row that is on time for stage 1 can still be dropped at stage 2 if stage 1 emits it after stage 2's watermark has moved on.

**Stream-stream join and the policy.** In a join each side has its own watermark and its own state. `min` means the join retains rows long enough for either side's late partner to arrive. `max` shortens the retention to the faster side's clock and drops matches that would have happened. For outer joins the null-extended rows are emitted only when the global watermark passes the time condition, so `min` also delays those results.

> **Interview:** "You union two watermarked streams and one source is intermittent. What do you see and what do you do?" The default `min` policy follows the slow stream, so the watermark stalls, state grows and append output stops; with `max` the watermark advances but data from the slow source is dropped. I would fix the source (heartbeat events or a separate query per source) rather than change the policy, and set the policy deliberately in the config and in the runbook.
:::

::: check
?? Two streams have watermarks 12:00 and 12:20 and are unioned. What is the global watermark?
12:00 under the default `min`; 12:20 under `max`, which then treats slower-stream rows between 12:00 and 12:20 as late.

?? Why was a second aggregation after a windowed aggregation a problem, and what do you select to feed it?
The downstream operator needs event time with watermark information. The window struct carries the watermark metadata, and `window_time("window")` gives the timestamp for the next `window()` call.

?? A pipeline has a 10-minute threshold and a chained 1-hour rollup. When does the first hourly row appear in append mode?
After the last 5-minute window inside the hour is final and the rollup stage's own watermark passes the hour's end; delays of the stages add up.
:::

::: resources
- Docs: [Policy for handling multiple watermarks](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#policy-for-handling-multiple-watermarks) · the official statement of `min` and `max`
- Book: [The Internals of Spark Structured Streaming: watermark](https://books.japila.pl/spark-structured-streaming-internals/watermark/) · `WatermarkTracker` and the global watermark
- Article: [SPARK-42376: Introduce watermark propagation among operators](https://issues.apache.org/jira/browse/SPARK-42376) · JIRA, chained stateful operators
- Article: [Spark Internals stories: Watermarks and late data](https://vinodkc.github.io/sparklearning/ss/watermarks_and_late_data.html) · Vinod KC, multiple watermarks in practice
- Docs: [Chained time window aggregations](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#window-operations-on-event-time) · `window_time` in the official guide
:::

### The Dataflow model: what, where, when, how

::: plain
Every news bulletin answers four questions: what are we reporting (the totals), over which period (this match), when do we read the result out (at the whistle or every ten minutes), and how do later corrections relate to what was already said (replace it or add to it). The Dataflow model says every streaming engine answers those four questions, whether it says so or not.
:::

**The four questions.** Akidau and colleagues at Google formalised streaming as four questions, in the Dataflow Model paper (VLDB 2015) and the "Streaming 101" article:

| Question | Meaning | In Spark Structured Streaming |
|---|---|---|
| **What** results are computed | The transformation: sums, counts, joins | The DataFrame query, the aggregate functions |
| **Where** in event time | Windowing | `window`, `session_window` |
| **When** in processing time are results materialised | Triggers and watermarks | Trigger interval and output mode; the watermark decides when a window is complete |
| **How** do refinements relate | Accumulation: discarding, accumulating, retracting | Update mode overwrites by key, append emits once; no retraction stream |

**Event time, processing time and the skew between them.** The paper's central picture is the one at the top of this section: the diagonal of perfect processing, the real arrivals below it, and a *watermark* as the engine's estimate of event-time completeness. It is a heuristic, not a guarantee: a *perfect* watermark would never see late data, a *heuristic* watermark (Spark's, which is the maximum seen minus a fixed delay) can be wrong in either direction. Data behind the watermark is *late*. A watermark that is too fast loses data; one that is too slow delays results and keeps state.

**Where Spark differs from the model.** The model separates triggers (when to emit, possibly several times per window) from the watermark and allows early, on-time and late panes with several firings. Spark has one trigger for the query as a whole, and the output mode is the nearest thing to an accumulation policy. Spark's late handling is *drop beyond the threshold*; Beam or Flink can instead keep a window alive for "allowed lateness" and fire again for each late element, or send late data to a side output. In Spark the equivalent of a side output is to read the raw stream twice: once for the real-time aggregate, once to a table with no watermark for a batch correction. Spark also has no retraction mode; downstream sinks must handle replacement by key.

**Design checklist from the four questions.** Write down for every streaming metric: what (the aggregate), where (the window and which timestamp: event, ingestion or processing time), when (trigger and output mode, and the freshness the user actually needs), how (does the sink overwrite, append or need exactly-once idempotent writes), and what happens to the very late tail (drop, count, or batch-correct). A pipeline that answers all five is easy to review; one that does not usually fails on the late tail.

::: deeper
**Reprocessing.** A watermarked query is repeatable over a replay only if the rows fall into the same batches, because the watermark depends on batch boundaries. For backfills use `trigger(availableNow=True)` with `maxOffsetsPerTrigger` and treat results near the threshold as approximate.

**Relation to the papers.** "The Dataflow Model" (Akidau et al., VLDB 2015) defines windowing, triggers and accumulation; Structured Streaming ("Structured Streaming: A Declarative API for Real-Time Applications in Apache Spark", SIGMOD 2018) states event time, watermark and the incremental model in Spark's terms and explains why the output modes were chosen instead of triggers. Reading both takes under two hours and answers most "why does Spark behave like this" questions.

> **Interview:** "Explain the Dataflow model's four questions and map them to Spark." What is the aggregation, where is the window in event time, when are results emitted (watermark, trigger and output mode), and how do refinements relate (update overwrites, append emits once, no retraction). Then the one trade-off: Spark drops data beyond the threshold, so the late tail must be handled by a separate batch correction.
:::

::: check
?? Name the four questions of the Dataflow model and where each lives in a Spark query.
What: the aggregation. Where: `window`/`session_window`. When: trigger, watermark and output mode. How: update or append semantics (no retraction).

?? Is Spark's watermark perfect or heuristic?
Heuristic: the maximum event time seen minus a fixed delay. Data can still arrive after it, and Spark may drop it.

?? Beam can fire a window again for each late element. What is the Spark equivalent?
There is none in one query. Use update mode within the threshold and a batch correction job for later data.
:::

::: resources
- Paper: [The Dataflow Model](https://www.vldb.org/pvldb/vol8/p1792-Akidau.pdf) · VLDB 2015, the what, where, when, how framework
- Article: [Streaming 101](https://www.oreilly.com/radar/the-world-beyond-batch-streaming-101/) · Tyler Akidau, event time versus processing time and the watermark picture
- Paper: [Structured Streaming: A Declarative API for Real-Time Applications in Apache Spark](https://dl.acm.org/doi/10.1145/3183713.3190664) · SIGMOD 2018
- Article: [Streaming 102](https://www.oreilly.com/radar/the-world-beyond-batch-streaming-102/) · Tyler Akidau, triggers, watermarks and accumulation modes
- Book: [The Internals of Spark Structured Streaming: watermark](https://books.japila.pl/spark-structured-streaming-internals/watermark/) · Jacek Laskowski, the implementation of the ideas above
:::

## Wrap-up

### Cheat sheet

| Question | Answer |
|---|---|
| Watermark formula | `max(event time seen) - delay`; recalculated after each batch; never decreases |
| Declare it | `df.withWatermark("ts", "10 minutes")` before the aggregation, on the window's column |
| Tumbling window | `F.window("ts", "10 minutes")`; one window per event |
| Sliding window | `F.window("ts", "10 minutes", "5 minutes")`; `size / slide` windows per event |
| Session window | `F.session_window("ts", "30 minutes")`; needs another grouping column, no update mode, gap can be an expression |
| Window alignment | Epoch-aligned; shift with `startTime`; set `spark.sql.session.timeZone` |
| Window as timestamp | `F.window_time("window")` (last instant), never `window.end` |
| No watermark | State grows forever; append mode is rejected for aggregations |
| Window finished | Window end at or below the watermark: state removed, emitted in append mode |
| Late row | Below the watermark of the previous batch: dropped, not guaranteed either way |
| Guarantee | Data within the delay is always aggregated; older data may or may not be |
| Dropped rows metric | `stateOperators[].numRowsDroppedByWatermark` in progress |
| No-data batch | Extra batch when the watermark moved: `spark.sql.streaming.noDataMicroBatches.enabled` (true) |
| Append latency | Window length + delay, and needs newer events to arrive |
| Update mode | Emits every changed window; revised results; keyed sinks |
| Complete mode | Keeps all state; ignores the watermark |
| Several watermarks | `spark.sql.streaming.multipleWatermarkPolicy`: `min` (default) or `max` |
| Chained aggregations | Select `window_time("window")`, then `window()` again; delays add up |
| Dataflow model | What, where, when, how: aggregate, window, trigger and watermark, accumulation |

### Practice

::: try
**1. Hand timeline.** Delay 10 minutes, 5-minute tumbling windows, append mode, one event per batch, in this order: 12:07, 12:30, 12:04, 12:45, 12:03. For each batch give the watermark applied to late filtering, the new watermark, and which windows are emitted. Which events are dropped?
:::

?? A solution to 1
Late-filter watermark per batch: epoch, epoch, 11:57, 12:20, 12:20. New (eviction) watermark: epoch, 11:57, 12:20, 12:20, 12:35. 12:04 arrives in batch 3 while the filter is still 11:57, so it is counted; the windows 12:00 and 12:05 are emitted in that batch. 12:45 in batch 4 passes and emits nothing new. 12:03 in batch 5 meets the filter 12:20 and is dropped; the 12:30 window is emitted. Only 12:03 is dropped.

::: try
**2. Choose the window.** For each case choose tumbling, sliding or session and justify: (a) hourly revenue; (b) a dashboard of the last 15 minutes of errors refreshed every minute; (c) page views per visit where a visit ends after 20 idle minutes; (d) daily active users in the Indian time zone.
:::

?? Answer to 2
(a) Tumbling, 1 hour. (b) Sliding, size 15 minutes and slide 1 minute (15 windows per event, so watch the state). (c) Session window with a 20-minute gap and a user key (append mode only). (d) Tumbling, 1 day, with `startTime` set to align with local midnight and `spark.sql.session.timeZone` set to `Asia/Kolkata`.

::: try
**3. Pick a threshold.** The mobile team says "events are usually a few seconds late". You must publish hourly counts with at most 1 percent loss to the business. How do you choose the delay, and what do you monitor?
:::

?? A solution to 3
Measure the lag between arrival and event time on a day of data (include a weekend and a release day), and read the tail percentile; `p99` or higher decides the threshold, not "usually".

```python
lag = F.col("arrival").cast("long") - F.col("ts").cast("long")
df.select(F.percentile_approx(lag, [0.5, 0.99, 0.999]).alias("lag_s")).show(truncate=False)
```

Set the delay to cover the percentile that keeps loss under 1 percent, add a margin, and alert on `numRowsDroppedByWatermark` as a share of input rows. Add a nightly batch recomputation of closed hours for the tail, and check `max - watermark` in progress to confirm the stream is keeping up.

::: try
**4. Production incident.** After a mobile release the dashboard undercounts by 8 percent for 3 hours, then recovers. State size is normal. Nothing failed. What do you check first, and what do you change?
:::

?? A solution to 4
Suspect lateness or a watermark jump. Check `numRowsDroppedByWatermark` for the period: a spike means events arrived later than the threshold, for example the new release batches events offline. Also check the progress `eventTime.max` for a jump (a bad timestamp from a device with a wrong clock moves the watermark ahead and makes honest rows late). Fix the first with a larger threshold or recompute the affected windows from the raw table; fix the second by filtering implausible timestamps before `withWatermark`. Then add an alert on dropped rows and on `max` minus wall clock.

### What comes next

You now have the rule that bounds streaming state and decides when a result is final. [Stateful processing](#stateful) takes the same watermark into the operators that keep their own state: deduplication, stream-stream joins and arbitrary stateful operators such as `mapGroupsWithState`, including how each one uses the watermark to expire keys.
