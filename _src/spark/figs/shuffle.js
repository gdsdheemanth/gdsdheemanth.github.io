/* shuffle section diagrams */
Object.assign(FIGS, {
shuffle_write: { t: "Inside one map task: sort, spill, merge", cap: "Each row gets a reduce partition id. Records are sorted by that id in memory; when memory runs out a sorted run is spilled to disk. At the end the runs are merged partition by partition into one data file, with an index of N + 1 offsets and a checksum per block.",
  svg: S("shw1", 300, "Map-side shuffle write with spills and merge",
    B(20, 50, 120, 54, "box", ["Map task", "input split"]) +
    A("shw1", "M140 77 L166 77") +
    B(168, 50, 160, 54, "sp", ["Partition id", "hash(key) pmod N"]) +
    A("shw1", "M328 77 L348 77") +
    B(350, 50, 180, 54, "sp", ["Sort by partition", "pages + pointers"]) +
    A("shw1", "M440 104 L440 134", "dash") +
    T(450, 124, "memory full: spill", "sm") +
    B(360, 136, 75, 30, "fill", ["spill 1"], false) +
    B(445, 136, 75, 30, "fill", ["spill 2"], false) +
    A("shw1", "M530 77 L568 77") +
    A("shw1", "M520 151 L610 151 L610 106", "dash") +
    B(570, 50, 170, 54, "sp", ["Merge runs", "partition by partition"]) +
    A("shw1", "M650 104 L650 182 L280 182 L280 202") +
    A("shw1", "M705 104 L705 198") +
    (function(){ var s = ""; for (var i = 0; i < 8; i++) { s += B(40 + i * 60, 204, 60, 40, "okf", ["P" + i], false); } return s; })() +
    T(280, 266, "shuffle_0_3_0.data: one segment per reduce partition", "sm", "middle") +
    B(545, 200, 195, 48, "box", ["shuffle_0_3_0.index", "0, 189, 404 ... 1390"]) +
    B(545, 256, 195, 30, "fill", ["checksum per block"], false)
  ) },

shuffle_fetch: { t: "The reduce-side fetch path", cap: "A reduce task asks the driver's MapOutputTracker where its blocks are, then reads local and host-local blocks straight from disk and requests remote blocks over Netty, keeping at most 48 MB in flight. Fetched buffers are decompressed and merged into one iterator for the aggregate or join.",
  svg: S("shf1", 310, "Reduce task fetching shuffle blocks",
    B(240, 16, 280, 50, "pr", ["Driver: MapOutputTrackerMaster", "MapStatus = location + block sizes"]) +
    A("shf1", "M260 66 L150 124", "dash") +
    T(150, 92, "1. where are my blocks?", "sm", "end") +
    B(20, 126, 200, 64, "sp", ["Reduce task r", "ShuffleBlockFetcherIterator"]) +
    B(480, 96, 260, 44, "fill", ["Local blocks", "same executor: read the file"]) +
    B(480, 150, 260, 44, "fill", ["Host-local blocks", "other executor, same host: read disk"]) +
    B(480, 204, 260, 44, "ka", ["Remote blocks", "executor or shuffle service, Netty"]) +
    A("shf1", "M478 118 L222 146") +
    A("shf1", "M478 172 L222 158") +
    A("shf1", "M478 226 L222 172") +
    T(350, 262, "2. fetch: 48m in flight,", "sm", "middle") +
    T(350, 278, "requests of 48m / 5", "sm", "middle") +
    T(610, 268, "blocks over 200m stream to disk", "sm", "middle") +
    A("shf1", "M120 190 L120 226") +
    B(20, 228, 200, 54, "okf", ["3. results queue", "decompress, merge, aggregate"])
  ) },

shuffle_fail: { t: "Fetch failure and stage retry", cap: "Network-level retries cover brief glitches. If the map output is really gone, the reduce task fails with FetchFailedException, the DAGScheduler unregisters the lost outputs, reruns only the missing map tasks and then retries the reduce stage. Four consecutive failed attempts abort the job.",
  svg: S("sfl1", 290, "Fetch failure handling sequence",
    B(20, 30, 220, 56, "sp", ["1. Executor lost", "OOM kill, node loss, preemption"]) +
    A("sfl1", "M240 58 L268 58") +
    B(270, 30, 220, 56, "fill", ["2. Fetch retried", "maxRetries 3, retryWait 5s"]) +
    A("sfl1", "M490 58 L518 58") +
    B(520, 30, 220, 56, "sp", ["3. FetchFailedException", "task fails, not counted"]) +
    A("sfl1", "M630 86 L630 128") +
    B(520, 130, 220, 56, "pr", ["4. DAGScheduler", "unregister outputs, epoch + 1"]) +
    A("sfl1", "M520 158 L492 158") +
    B(270, 130, 220, 56, "okf", ["5. Rerun lost map tasks", "missing partitions only"]) +
    A("sfl1", "M270 158 L242 158") +
    B(20, 130, 220, 56, "okf", ["6. Retry reduce stage", "unfinished tasks"]) +
    A("sfl1", "M130 130 L130 108 L380 108 L380 90", "dash") +
    T(140, 102, "fails again", "sm") +
    T(20, 230, "Each new failure starts another attempt of the stage, up to spark.stage.maxConsecutiveAttempts (4).", "sm") +
    T(20, 250, "After that the job aborts: \"has failed the maximum allowable number of times\".", "sm tR")
  ) },

shuffle_services: { t: "Where shuffle data lives", cap: "By default executors serve their own shuffle files, which die with them. The external shuffle service keeps serving files after an executor exits. Push-based shuffle also merges blocks into one file per reduce partition. A remote shuffle service stores all shuffle data on its own servers, so executors keep no state.",
  svg: S("ssv1", 270, "Four ways to store and serve shuffle data",
    (function(){
      var xs = [10, 197, 384, 571], w = 179, s = "";
      var titles = ["Executor-served", "External service", "Push-based", "Remote service"];
      var notes = [["default", "lost with executor"], ["YARN NodeManager", "survives executor"], ["Magnet, YARN", "few large reads"], ["Celeborn, Uniffle", "stateless executors"]];
      for (var i = 0; i < 4; i++) {
        s += '<rect class="fill" x="' + xs[i] + '" y="8" width="' + w + '" height="254" rx="10"/>';
        s += T(xs[i] + w / 2, 32, titles[i], "b tA", "middle");
        s += T(xs[i] + w / 2, 226, notes[i][0], "sm", "middle");
        s += T(xs[i] + w / 2, 244, notes[i][1], "b", "middle");
      }
      return s;
    })() +
    B(30, 50, 139, 40, "sp", ["Executor"]) +
    B(30, 110, 139, 34, "box", ["shuffle files"], false) +
    A("ssv1", "M99 90 L99 108") +
    A("ssv1", "M99 144 L99 190") + T(108, 178, "reducers", "sm") +
    B(217, 50, 139, 40, "sp", ["Executor"]) +
    B(217, 110, 139, 34, "box", ["shuffle files"], false) +
    B(217, 160, 139, 34, "ka", ["shuffle service"]) +
    A("ssv1", "M286 90 L286 108") + A("ssv1", "M286 144 L286 158") +
    B(394, 50, 75, 36, "sp", ["map 1"], false) +
    B(479, 50, 75, 36, "sp", ["map 2"], false) +
    A("ssv1", "M431 86 L455 122") + A("ssv1", "M516 86 L490 122") +
    B(404, 124, 139, 64, "ka", ["Merger (ESS)", "1 file per partition"]) +
    B(581, 50, 75, 36, "sp", ["exec"], false) +
    B(666, 50, 75, 36, "sp", ["exec"], false) +
    A("ssv1", "M618 86 L642 122") + A("ssv1", "M703 86 L679 122") +
    B(591, 124, 139, 64, "ka", ["Shuffle cluster", "push, replicate"])
  ) },

shuffle_sizing: { t: "Sizing shuffle partitions", cap: "Partition size is shuffle bytes divided by partition count. Below a few MB, scheduling and per-block overhead dominate; above about 1 GB, tasks spill and risk OOM. Aim for 100 to 200 MB, or start high and let AQE coalesce small partitions after the map stage.",
  svg: S("ssz1", 270, "Partition size zones on a log scale",
    T(20, 22, "Data per shuffle partition (log scale)", "b") +
    '<rect class="pr" x="40" y="52" width="227" height="36" rx="4"/>' +
    '<rect class="okf" x="380" y="52" width="34" height="36" rx="4"/>' +
    '<rect class="sp" x="493" y="52" width="227" height="36" rx="4"/>' +
    T(153, 75, "overhead dominates", "sm", "middle") +
    T(420, 104, "target", "sm b") +
    T(606, 75, "spill, OOM, stragglers", "sm", "middle") +
    (function(){ var l = ["100 KB", "1 MB", "10 MB", "100 MB", "1 GB", "10 GB", "100 GB"], s = "";
      for (var i = 0; i < 7; i++) { var x = 40 + i * 113.3; s += '<path class="ln" d="M' + x + ' 46 L' + x + ' 52"/>' + T(x, 42, l[i], "sm", "middle"); } return s; })() +
    A("ssz1", "M85 150 L85 92", "acc") +
    T(85, 166, "50 MB / 200", "sm", "middle") + T(85, 180, "= 250 KB", "sm", "middle") +
    A("ssz1", "M400 150 L400 92", "acc") +
    T(400, 166, "2 TB / 13,000", "sm", "middle") + T(400, 180, "= about 150 MB", "sm", "middle") +
    A("ssz1", "M607 150 L607 92", "acc") +
    T(607, 166, "2 TB / 200", "sm", "middle") + T(607, 180, "= 10 GB", "sm", "middle") +
    B(40, 206, 200, 44, "box", ["Plan high", "e.g. 2,000 partitions"]) +
    A("ssz1", "M240 228 L278 228") +
    B(280, 206, 200, 44, "box", ["Map stage runs", "MapStatus sizes known"]) +
    A("ssz1", "M480 228 L518 228") +
    B(520, 206, 200, 44, "okf", ["AQE coalesces", "to about 64 MB each"])
  ) }
});
