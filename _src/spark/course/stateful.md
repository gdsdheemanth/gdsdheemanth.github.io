This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### What "state" means

::: plain
A stateless streaming query (parse, filter, project, enrich with a static table) treats each record independently. A **stateful** query must remember something across micro-batches: running counts, which ids it has already seen, rows waiting for a join partner, a user's current session. That memory lives in the **state store**, partitioned by key, and every stateful design question comes down to: *what is stored, and when is it removed?*
:::



### Streaming aggregation

```python
counts = (events.withWatermark("ts", "10 minutes")
                .groupBy(F.window("ts", "5 minutes"), "country").count())
```

State: one running aggregate per (window, country). Removed: when the watermark passes the window end. Without the watermark (or with a non-windowed aggregation such as a plain `groupBy("country")` in update or complete mode), state is kept for every key forever, which is acceptable only for small, bounded key sets.

### Deduplication

```python
# Keeps every id seen, forever, unless the event-time column is part of the key with a watermark
dedup = events.dropDuplicates(["event_id"])

# Bounded: duplicates arriving within the watermark delay are removed, state expires
dedup = (events.withWatermark("ts", "1 hour")
               .dropDuplicatesWithinWatermark(["event_id"]))   # Spark 3.5+
```

`dropDuplicatesWithinWatermark` removes duplicates that arrive within the delay even when their timestamps differ slightly (for example producer retries that re-stamp events), which plain `dropDuplicates(["event_id", "ts"])` would treat as different. Spark 4.3 adds incremental cleanup of dedup state.

### Stream-static joins

```python
enriched = events.join(spark.table("dim.products"), "product_id", "left")
```

No streaming state: each micro-batch joins with the static side. If the static side is a Delta or Iceberg table, each batch reads its latest version; if you cache it, updates are not seen. Inner and left outer joins (stream on the left) are supported.

### Stream-stream joins

[[fig:streamJoin]]

Both sides are streams, so a row arriving on one side may meet its partner minutes later. Spark buffers rows from both sides in state. To let it ever forget a row, you give:

1. a **watermark on both sides**, and
2. a **time-range condition** that bounds how far apart matching events can be.

```python
imps = impressions.withWatermark("imp_ts", "2 hours")
clks = clicks.withWatermark("click_ts", "3 hours")
attributed = imps.join(clks, F.expr("""
    click_ad_id = imp_ad_id AND
    click_ts >= imp_ts AND click_ts <= imp_ts + INTERVAL 1 HOUR"""), "leftOuter")
```

With these, Spark can compute when no future click can match a given impression and drop it from state. For **outer** joins, that is also the moment the unmatched impression is emitted with nulls, so outer results are delayed by the watermark plus the time range. Spark 4.2 adds a new state format for these joins and allows non-outer stream-stream joins in update mode.

### Arbitrary stateful processing

When built-in operators are not enough (sessionization with custom rules, fraud patterns, alerts with cooldowns), you write the state logic yourself.

**Legacy APIs**: `mapGroupsWithState` / `flatMapGroupsWithState` (Scala/Java) and `applyInPandasWithState` (Python, 3.4): one state object per key, optional timeouts.

**`transformWithState`** (Spark 4.0): a `StatefulProcessor` class that can keep **several named state variables** per key (`ValueState`, `ListState`, `MapState`), register **timers** in processing time or event time, set **TTL** per variable, evolve state schemas, and start from an initial state. Spark 4.1 added a row-based Python API.

```python
from pyspark.sql.streaming import StatefulProcessor, StatefulProcessorHandle
from pyspark.sql.types import StructType, StructField, LongType
import pandas as pd

class SessionCounter(StatefulProcessor):
    def init(self, handle: StatefulProcessorHandle):
        self.handle = handle
        self.count = handle.getValueState("count", StructType([StructField("c", LongType())]))

    def handleInputRows(self, key, rows, timerValues):
        total = self.count.get()[0] if self.count.exists() else 0
        for pdf in rows:
            total += len(pdf)
        self.count.update((total,))
        # close the session 30 minutes after the latest activity seen
        self.handle.registerTimer(timerValues.getCurrentProcessingTimeInMs() + 30 * 60 * 1000)
        return iter([])

    def handleExpiredTimer(self, key, timerValues, expiredTimerInfo):
        total = self.count.get()[0] if self.count.exists() else 0
        self.count.clear()
        yield pd.DataFrame({"user_id": [key[0]], "events": [total]})

    def close(self): pass

sessions = (events.groupBy("user_id")
  .transformWithStateInPandas(SessionCounter(), "user_id STRING, events LONG",
                              outputMode="Update", timeMode="ProcessingTime"))
```

(A production version would delete the previous timer before registering a new one, so that only the latest timer per key fires.) The design questions are always the same: what goes in state, what triggers output, and what removes state (timer, TTL or watermark).

### Chaining stateful operators

Since 3.4, several stateful operators can be chained in one query, for example a windowed aggregation feeding a second aggregation, with watermarks propagated between them.

> **Interview:** For any stateful design, state the three answers: the state per key, the event that emits output, and the rule that evicts state. An answer without eviction is the most common design flaw.

### Check yourself

::: check
?? Why does a stream-stream join need watermarks on both sides and a time-range condition?
Without them, any buffered row might still match a future row on the other side, so state could never be dropped; the bounds let Spark compute when a row can no longer match.

?? When are unmatched rows of a left outer stream-stream join emitted?
Only after the watermark shows that no matching row can arrive anymore, so outer results are delayed.

?? What is the difference between `dropDuplicates(["id"])` and `dropDuplicatesWithinWatermark(["id"])`?
The first keeps every id seen forever (unless an event-time column with a watermark is in the key); the second removes duplicates arriving within the watermark delay and expires state.

?? What does `transformWithState` add over `flatMapGroupsWithState`?
Multiple typed state variables per key (value, list, map), timers, per-variable TTL, schema evolution and initial state.

?? A stream-static join does not see updates to the dimension table. Why?
The static side was cached or read once; read a table format so each batch sees the latest version, and do not cache it.
:::

## Built-in stateful operators

The essentials of this area, one topic at a time.

### Streaming aggregations and their state

State holds the running aggregate per group (and window). Without a watermark on a windowed aggregation, the state grows forever.

### `dropDuplicates` vs `dropDuplicatesWithinWatermark` (3.5)

`dropDuplicates` keeps every key seen unless the event-time column is part of the key with a watermark. `dropDuplicatesWithinWatermark` removes duplicates that arrive within the watermark delay even if their timestamps differ.

### Stream-static joins (no state) and refreshing the static side

Each micro-batch joins with the static DataFrame. If the static side is a table format, new versions are picked up per batch; a cached static DataFrame is not.

### Stream-stream joins: inner and outer, watermark plus time-range condition required for cleanup

Both sides are buffered in state. Watermarks on both sides and a time-range condition tell Spark when a row can no longer match, so it can be dropped (and, for outer joins, emitted with nulls).

### Stream-stream join state format v4 and update-mode non-outer joins (4.2)

Spark 4.2 adds a new join state format and allows non-outer stream-stream joins in update mode.

### Chaining multiple stateful operators (3.4+)

For example a windowed aggregation followed by another aggregation, in append mode with correct watermark propagation.

## Arbitrary stateful processing

The essentials of this area, one topic at a time.

### Legacy `mapGroupsWithState` / `flatMapGroupsWithState` and `applyInPandasWithState`

The older APIs: one state object per key with optional timeouts. `applyInPandasWithState` (3.4) brought this to Python.

### `transformWithState` (4.0): StatefulProcessor, ValueState, ListState, MapState

The new API: a StatefulProcessor class can keep several named state variables per key, of different types.

### Timers: processing-time and event-time

Register timers per key; `handleExpiredTimer` fires when the processing time or watermark passes, for example to close a session.

### State TTL

Each state variable can expire automatically after a duration, bounding state without custom code.

### State schema evolution and initial state

State schemas can evolve between runs, and a query can start from an initial state DataFrame.

### Row-based Python `transformWithState` API (4.1)

A Python API that works on rows instead of pandas DataFrames.

### Use cases: sessionization, fraud rules, alerting, deduplication with custom logic

Anything that needs per-key memory across events with custom rules.

### Timeouts in `mapGroupsWithState` and `applyInPandasWithState`

Choose `ProcessingTimeTimeout` or `EventTimeTimeout` (which needs a watermark). When a key's timeout expires, Spark calls your function for that key with no new rows and `state.hasTimedOut` set to true; set the next deadline with `setTimeoutDuration` or `setTimeoutTimestamp`. Expiry is checked at micro-batch boundaries, not at the exact instant.
