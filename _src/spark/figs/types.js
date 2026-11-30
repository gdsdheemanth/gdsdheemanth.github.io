/* types section diagrams */
Object.assign(FIGS, {
types_time: { t: "One string, three readings", cap: "The string 2026-11-13 10:00:00 has no zone. Cast to TIMESTAMP it is read in the session time zone, so two sessions store two different instants (5.5 hours or 8 hours away from the UTC reading). Cast to TIMESTAMP_NTZ it is stored as written and never moves.",
  svg: S("tt1", 290, "Same string parsed under different time zones",
    B(20, 100, 150, 60, "pr", ["Input string", "'2026-11-13 10:00:00'"]) +
    A("tt1", "M170 118 L226 52") + A("tt1", "M170 130 L226 130") + A("tt1", "M170 142 L226 208") +
    B(228, 24, 210, 56, "sp", ["TIMESTAMP, session UTC", "instant 10:00 UTC"]) +
    B(228, 102, 210, 56, "sp", ["TIMESTAMP, session Kolkata", "instant 04:30 UTC"]) +
    B(228, 180, 210, 56, "sp", ["TIMESTAMP, session LA", "instant 18:00 UTC"]) +
    A("tt1", "M438 52 L492 52") + A("tt1", "M438 130 L492 130") + A("tt1", "M438 208 L492 208") +
    B(494, 24, 246, 56, "fill", ["Stored: UTC micros", "unix_timestamp 1794564000"]) +
    B(494, 102, 246, 56, "fill", ["Stored: UTC micros", "unix_timestamp 1794544200"]) +
    B(494, 180, 246, 56, "fill", ["Stored: UTC micros", "unix_timestamp 1794592800"]) +
    B(228, 248, 512, 34, "okf", ["TIMESTAMP_NTZ: stored as 10:00 wall clock, no zone, no shift"], false)
  ) },

types_variant: { t: "JSON string versus VARIANT", cap: "A JSON string column is parsed again by every get_json_object call. VARIANT is parsed once on ingest into a binary value plus a metadata dictionary; later reads walk offsets. Shredding goes further and stores hot paths as ordinary typed Parquet columns.",
  svg: S("tv1", 300, "JSON string column compared with VARIANT column",
    T(20, 22, "JSON in a STRING column", "b") +
    B(20, 34, 150, 50, "box", ["payload STRING", "text bytes on disk"]) +
    A("tv1", "M170 59 L210 59") +
    B(212, 34, 170, 50, "pr", ["get_json_object", "parse whole text"]) +
    A("tv1", "M382 59 L422 59") +
    B(424, 34, 150, 50, "fill", ["one path as", "STRING"]) +
    T(590, 52, "repeated on every", "sm") + T(590, 68, "call and every row", "sm") +
    T(20, 128, "VARIANT column", "b") +
    B(20, 140, 150, 50, "box", ["parse_json once", "at ingest"]) +
    A("tv1", "M170 165 L210 165") +
    B(212, 140, 170, 50, "sp", ["value bytes", "typed, offset based"]) +
    B(212, 196, 170, 40, "fill", ["metadata: key names"], false) +
    A("tv1", "M382 165 L422 165") +
    B(424, 140, 150, 50, "sp", ["payload:a.b::int", "walk offsets"]) +
    T(590, 158, "no text parsing", "sm") + T(590, 174, "on read", "sm") +
    B(20, 252, 720, 38, "okf", ["Shredded: hot paths such as payload.os also stored as typed columns in Parquet, with min/max stats"], false)
  ) },

types_ansi: { t: "What happens to one bad value", cap: "The same CAST('12a' AS INT) takes three paths. With ANSI on (the default since 4.0) it fails with a named error condition. try_cast, written explicitly, returns NULL. With ANSI off the job quietly produces NULL and the bad data travels downstream.",
  svg: S("ta1", 300, "Bad value under ANSI on, try_cast and ANSI off",
    B(20, 112, 160, 56, "pr", ["CAST('12a' AS INT)", "malformed input"]) +
    A("ta1", "M180 128 L246 56") + A("ta1", "M180 140 L246 140") + A("ta1", "M180 152 L246 224") +
    B(248, 28, 210, 56, "sp", ["ANSI on (default)", "raise error"]) +
    B(248, 112, 210, 56, "okf", ["try_cast written", "returns NULL on purpose"]) +
    B(248, 196, 210, 56, "box", ["ANSI off (legacy)", "returns NULL silently"]) +
    A("ta1", "M458 56 L512 56") + A("ta1", "M458 140 L512 140") + A("ta1", "M458 224 L512 224") +
    B(514, 28, 226, 56, "fill", ["CAST_INVALID_INPUT", "job fails, names expression"]) +
    B(514, 112, 226, 56, "fill", ["You decide:", "clean, quarantine or keep NULL"]) +
    B(514, 196, 226, 56, "fill", ["Bad data hides", "in a NULL column"]) +
    T(20, 284, "Same idea for overflow, divide by zero, bad dates and out-of-range array indexes.", "sm")
  ) },

types_generate: { t: "A generator multiplies rows", cap: "explode turns one input row into one output row per array element, copying the other columns. explode drops rows whose array is null or empty; explode_outer keeps them with a null. posexplode adds the position; inline expands an array of structs into columns.",
  svg: S("tg1", 290, "explode and explode_outer on arrays",
    B(20, 36, 230, 30, "fill", ["id, tags"], false) +
    B(20, 70, 230, 34, "box", ["1    [a, b]"], false) +
    B(20, 108, 230, 34, "box", ["2    []"], false) +
    B(20, 146, 230, 34, "box", ["3    NULL"], false) +
    T(20, 26, "Input", "b") +
    A("tg1", "M250 88 L330 62") + A("tg1", "M250 126 L330 190") + A("tg1", "M250 164 L330 196", "dash") +
    B(332, 36, 190, 34, "sp", ["Generate explode(tags)"], true) +
    B(332, 164, 190, 34, "sp", ["Generate explode_outer(tags)"], true) +
    T(332, 26, "Operator in the plan", "b") +
    A("tg1", "M522 53 L552 53") + A("tg1", "M522 181 L552 181") +
    T(554, 26, "Output", "b") +
    B(554, 30, 186, 66, "okf", ["id, tag", "1, a", "1, b"], false) +
    B(554, 130, 186, 100, "okf", ["id, tag", "1, a", "1, b", "2, NULL", "3, NULL"], false) +
    T(20, 252, "explode: rows 2 and 3 vanish. explode_outer: they survive with NULL.", "sm") +
    T(20, 272, "A UDF-free alternative to explode-then-regroup: transform, filter, aggregate work inside each array.", "sm")
  ) }
});
