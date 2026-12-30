/* eventtime section diagrams */
Object.assign(FIGS, {
eventtime_axes: { t: "Event time against processing time", cap: "In a perfect world every event is processed the moment it happens and sits on the dashed diagonal. Real events arrive later, so they fall below it (the vertical gap is the skew). The watermark is a line that trails the newest data by the threshold; anything far below it may be dropped as late.",
  svg: S("evt1", 300, "Event time versus processing time with a watermark line",
    A("evt1", "M70 262 L70 24") + A("evt1", "M70 262 L720 262") +
    T(80, 22, "event time", "sm") + T(720, 282, "processing time (arrival)", "sm", "end") +
    '<path class="dash ln" d="M70 250 L700 50"/>' +
    T(470, 66, "ideal: zero delay", "sm") +
    (function(){ var s = "", pts = [[110,6],[150,18],[190,4],[230,40],[270,12],[310,26],[350,8],[390,52],[430,14],[470,30],[510,6],[550,44],[590,16],[630,24]];
      pts.forEach(function(p){ var y = 250 - 0.317 * (p[0] - 70) + p[1]; s += B(p[0] - 5, y - 5, 10, 10, "sp", [], false); }); return s; })() +
    '<path class="acc" d="M250 262 L700 119" fill="none"/>' +
    T(715, 236, "watermark = max event time - threshold", "b", "end") +
    A("evt1", "M392 152 L392 194", "dash") +
    T(402, 176, "skew of one late event", "sm") +
    T(262, 280, "below the line: may be dropped", "sm"))
},
eventtime_flow: { t: "What one micro-batch does with the watermark", cap: "Two different watermark values are in play. Late rows are filtered with the previous batch's value; state is evicted and finished windows are emitted with this batch's value, which came from the previous batch's data. This batch's maximum event time only sets the next value.",
  svg: S("evt2", 250, "Steps of a micro-batch relative to the watermark",
    B(10, 30, 140, 64, "box", ["1 Read", "new rows"]) + A("evt2", "M150 62 L166 62") +
    B(167, 30, 140, 64, "pr", ["2 Drop late", "ts below old WM"]) + A("evt2", "M307 62 L323 62") +
    B(324, 30, 140, 64, "sp", ["3 Aggregate", "update state"]) + A("evt2", "M464 62 L480 62") +
    B(481, 30, 140, 64, "fill", ["4 Evict", "emit (append)"]) + A("evt2", "M621 62 L637 62") +
    B(638, 30, 112, 64, "okf", ["5 Next WM", "max ts - delay"]) +
    T(237, 122, "old WM (previous batch)", "sm", "middle") +
    A("evt2", "M237 126 L237 98", "dash") +
    T(551, 122, "new WM (this batch)", "sm", "middle") +
    A("evt2", "M551 126 L551 98", "dash") +
    T(694, 122, "for next batch", "sm", "middle") +
    B(10, 150, 740, 78, "box", ["Why two values: a row is judged against what was already promised downstream.", "Rows that arrive in the batch that moves the watermark are still counted,", "and the finished windows are emitted straight away. Later batches drop them."], false))
},
eventtime_batches: { t: "A real run, batch by batch", cap: "Threshold 10 minutes, tumbling 5-minute windows, one file per batch. The 12:03 and 12:04 rows share the batch in which the watermark moves to 12:20, so they are still counted; the 12:02 row arrives one batch later and is dropped (numRowsDroppedByWatermark = 1).",
  svg: S("evt3", 330, "Five micro-batches with rows, watermarks and emitted windows",
    (function(){ var s = "", cols = [
      ["Batch 0", "12:07", "epoch", "epoch", "none", "0"],
      ["Batch 1", "12:30", "epoch", "11:57", "none", "0"],
      ["Batch 2", "12:03 12:04 12:29", "11:57", "12:20", "12:00 (2), 12:05 (1)", "0"],
      ["Batch 3", "12:40 12:02", "12:20", "12:20", "none", "1"],
      ["Batch 4", "no new data", "12:20", "12:30", "12:25 (1)", "0"]];
      var rows = ["rows read", "late filter WM", "evict WM", "emitted", "dropped"];
      cols.forEach(function(c, i){ var x = 100 + i * 132;
        s += B(x, 20, 124, 28, "pr", [c[0]], true);
        for (var r = 0; r < 5; r++) { s += B(x, 58 + r * 50, 124, 42, r === 3 && c[4] !== "none" ? "okf" : (r === 4 && c[5] !== "0" ? "st" : "box"), [c[r + 1]], false); } });
      rows.forEach(function(n, r){ s += T(6, 84 + r * 50, n, "sm"); });
      return s; })())
},
eventtime_session: { t: "Session windows grow and merge", cap: "With a 30-minute gap every event opens a provisional window from its time to its time plus 30 minutes. Overlapping windows of the same key merge into one session, so 12:00 and 12:10 become 12:00 to 12:40, while 13:00 starts a new session.",
  svg: S("evt4", 300, "Session windows built from events with a 30 minute gap",
    '<path class="ln" d="M60 262 L720 262"/>' +
    [["11:50", 60], ["12:00", 118], ["12:30", 293], ["12:40", 351], ["13:00", 467], ["13:30", 642]].map(function(t){ return T(t[1], 280, t[0], "sm", "middle") + '<path class="ln" d="M' + t[1] + ' 258 L' + t[1] + ' 266"/>'; }).join("") +
    B(118, 30, 175, 34, "fill", ["12:00 opens to 12:30"], false) +
    B(176, 74, 175, 34, "fill", ["12:10 opens to 12:40"], false) +
    B(467, 118, 175, 34, "fill", ["13:00 opens to 13:30"], false) +
    A("evt4", "M205 64 L205 74", "dash") +
    A("evt4", "M235 108 L235 180", "dash") +
    A("evt4", "M554 152 L554 180", "dash") +
    B(118, 182, 233, 40, "okf", ["session 12:00-12:40", "count 2"]) +
    B(467, 182, 175, 40, "okf", ["session 13:00-13:30", "count 1"]) +
    T(740, 214, "closes when WM", "sm", "end") + T(740, 228, "passes the end", "sm", "end"))
}
});
