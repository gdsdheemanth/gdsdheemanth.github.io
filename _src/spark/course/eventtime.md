This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### The problem watermarks solve

::: plain
You want clicks per page per 5-minute window, by **event time**. Events arrive late and out of order: a phone was offline, a producer retried, a partition lagged. Two questions follow:
:::

1. How long should Spark keep a window open for late events?
2. When can it forget a window's state, so memory does not grow forever?

A **watermark** answers both with one rule.

### Windows

[[fig:ssWindow]]

```python
F.window("ts", "10 minutes")                  # tumbling: 12:00-12:10, 12:10-12:20, ...
F.window("ts", "10 minutes", "5 minutes")     # sliding: 12:00-12:10, 12:05-12:15, ... (each event in 2 windows)
F.session_window("ts", "30 minutes")          # session: closes after 30 minutes without events (3.2+)
```

Tumbling windows partition time; sliding windows overlap, so an event counts in several; session windows have variable length per key and close after a gap of inactivity.

### Late data without a watermark

[[fig:ssLate]]

Because aggregation is by event time, an event generated at 12:04 that arrives at 12:11 still updates the 12:00-12:10 window, as long as that window's state still exists. Without a watermark Spark must keep every window's state forever, because any old event might still arrive.

### The watermark rule

```python
counts = (clicks.withWatermark("ts", "10 minutes")
                .groupBy(F.window("ts", "5 minutes"), "page").count())
```

At the end of each micro-batch Spark computes:

```text
watermark = (maximum event time seen so far) − 10 minutes
```

The watermark only moves forward. It means: "I assume no more data older than this will arrive." Consequences:

- A window whose **end** is before the watermark is **finalized**: in append mode it is emitted now, and its state is dropped.
- A record whose event time is older than the watermark is **late**; stateful operators drop it (Spark only guarantees to process data within the threshold, and may drop anything older). Dropped rows are counted in `numRowsDroppedByWatermark`.

#### Worked timeline

Threshold 10 minutes, tumbling 5-minute windows:

| Batch | Max event time seen | Watermark after batch | Effect |
|---|---|---|---|
| 1 | 12:07 | 11:57 | Nothing finalized |
| 2 | 12:16 | 12:06 | Windows ending ≤ 12:05 (11:55-12:00, 12:00-12:05) finalized and emitted (append) |
| 3 | 12:16 (only late events arrived, e.g. 12:03) | 12:06 | The 12:03 event is older than the watermark, so it is dropped |
| 4 | 12:24 | 12:14 | Window 12:05-12:10 finalized |

[[fig:ssWmUpdate]]

[[fig:ssWmAppend]]

### Output modes with watermarks

- **Update** emits a window's current count every time it changes, so dashboards see early results that may later be revised; state is still dropped once the watermark passes.
- **Append** emits each window exactly once, after the watermark passes its end, so results are final but delayed by the window length plus the threshold.

### Choosing the threshold

The threshold is a trade-off between **completeness** and **latency and state size**. Measure actual lateness first (for example the distribution of `processing_time - event_time`) and pick a threshold that covers, say, the 99.9th percentile. Then monitor `numRowsDroppedByWatermark`. If business needs every late event, keep the streaming result approximate and run a later batch correction job.

### Multiple inputs and chained operators

With several input streams (for example a union or a join), each has its own watermark. The global watermark is the **minimum** of them by default, which is safe but means the slowest stream holds everyone back; `spark.sql.streaming.multipleWatermarkPolicy=max` moves faster but may drop more data. Since Spark 3.4, watermarks propagate correctly through chains of stateful operators (for example a windowed aggregation followed by another aggregation), which made such pipelines possible in append mode.

### The theory behind it

The Google **Dataflow model** (the basis of Apache Beam and influential everywhere) frames streaming as four questions: **what** is computed (aggregations), **where** in event time (windows), **when** in processing time results are emitted (triggers and watermarks), and **how** later refinements relate to earlier results (accumulation). Spark's output modes and watermarks are one concrete answer to those questions.

> **Interview:** Explain watermarks with the timeline: watermark = max event time − threshold; windows ending before it are final and their state is dropped; records older than it are dropped. Then name the trade-off: completeness versus latency and state size.

### Check yourself

::: check
?? Define a watermark precisely.
The maximum event time seen so far minus the configured delay threshold; it never moves backwards, and data older than it is considered late.

?? Max event time seen is 10:42 with a 15-minute threshold. Will an event from 10:20 be counted?
The watermark is 10:27, so 10:20 is older than the watermark and stateful operators drop it.

?? Why do append-mode results appear later than update-mode results?
Append emits a window only once the watermark passes its end, so it waits for the window length plus the threshold; update emits changes immediately.

?? What happens to state without a watermark in a windowed aggregation?
It grows forever, because Spark can never know a window is complete.

?? How do you choose the watermark threshold?
Measure lateness in your data, choose a value covering nearly all of it, monitor dropped rows, and use a batch correction path if every late event matters.

?? Two streams with watermarks 12:00 and 12:20 are unioned. What is the global watermark by default?
12:00, the minimum, unless the policy is set to max.
:::

## Windows

The essentials of this area, one topic at a time.

### Event-time windows: tumbling, sliding, session (`session_window`, 3.2)

Tumbling windows are fixed and non-overlapping; sliding windows overlap so one event belongs to several; session windows close after a gap of inactivity and vary in length.

## Watermarks

The essentials of this area, one topic at a time.

### Watermark definition: max event time seen minus delay threshold

`withWatermark('ts', '10 minutes')` tells Spark that data more than 10 minutes older than the latest event time seen can be considered late.

### How watermarks bound state and decide when windows close

Once the watermark passes a window's end, Spark can finalize that window and drop its state, so state does not grow forever.

### Late data: dropped once past the watermark, and how to measure it

Records older than the watermark are not guaranteed to be processed and are dropped by stateful operators; `numRowsDroppedByWatermark` in progress metrics counts them.

### Multiple watermarks and `spark.sql.streaming.multipleWatermarkPolicy` (min vs max)

With several input streams, the global watermark is the minimum by default (safe, slower) or the maximum (faster, may drop more data).

### Watermark propagation through multiple stateful operators (3.4+)

Chained stateful operators each receive a correctly advanced watermark, which made chained aggregations and joins possible.

### Output mode interaction: append emits only after watermark passes, update emits every change

Append mode gives final results late; update mode gives early, changing results.

### The Dataflow model: what, where, when, how

What results are computed, where in event time (windows), when in processing time they are emitted (triggers, watermarks), and how refinements relate (accumulation).

### Several watermarks: `spark.sql.streaming.multipleWatermarkPolicy`

When a query has several watermarked inputs (a union or a stream-stream join), Spark uses the minimum of their watermarks by default (`min`), so the slowest stream holds back state cleanup. `max` advances with the fastest stream but treats more of the slower stream's data as late.
