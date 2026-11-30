/* kstorage section diagrams */
Object.assign(FIGS, {
kstorage_lookup: { t: "Reading by offset: three small steps", cap: "A fetch at offset 5,300,120 picks the segment by file name, jumps through the sparse index to a nearby byte position, and scans forward a few kilobytes in the log. No full-file scan is ever needed.",
  svg: S("ksl1", 190, "Offset lookup through segment names, sparse index and log",
    B(20, 40, 130, 70, "pr", ["Fetch request", "offset 5300120"]) +
    B(190, 30, 170, 90, "fill", ["1. Segment names", "00000000.log", "05242880.log  chosen", "09437184.log"]) +
    B(400, 30, 160, 90, "ka", ["2. Sparse .index", "5300000 -> 41982", "5300480 -> 45870", "nearest below wins"]) +
    B(600, 30, 140, 90, "st", ["3. Scan the .log", "start at byte 41982", "read forward to", "offset 5300120"]) +
    A("ksl1", "M152 75 L188 75") + A("ksl1", "M362 75 L398 75") + A("ksl1", "M562 75 L598 75") +
    T(380, 160, "one index entry roughly every index.interval.bytes (4096) of appended data", "sm", "middle")
  ) },
kstorage_compact: { t: "Compaction keeps the latest value per key", cap: "The cleaner rewrites closed segments. Offsets 0 to 2 disappear because later records exist for the same keys; offsets of the survivors do not change, so the log has gaps. The tombstone at offset 4 stays for delete.retention.ms.",
  svg: S("ksc1", 250, "Log before and after compaction",
    T(20, 24, "Before compaction (offset, key=value)", "b") +
    B(20, 36, 108, 46, "box", ["0", "A=1"]) + B(140, 36, 108, 46, "box", ["1", "B=1"]) + B(260, 36, 108, 46, "box", ["2", "A=2"]) +
    B(380, 36, 108, 46, "box", ["3", "C=1"]) + B(500, 36, 108, 46, "box", ["4", "B=null"]) + B(620, 36, 108, 46, "box", ["5", "A=3"]) +
    T(20, 128, "After compaction", "b") +
    B(20, 140, 108, 46, "box", ["0", "removed"]) + B(140, 140, 108, 46, "box", ["1", "removed"]) + B(260, 140, 108, 46, "box", ["2", "removed"]) +
    B(380, 140, 108, 46, "okf", ["3", "C=1"]) + B(500, 140, 108, 46, "st", ["4", "B=null"]) + B(620, 140, 108, 46, "okf", ["5", "A=3"]) +
    A("ksc1", "M434 84 L434 138") + A("ksc1", "M554 84 L554 138") + A("ksc1", "M674 84 L674 138") +
    T(380, 220, "survivors keep their original offsets; B=null is a tombstone kept until delete.retention.ms passes", "sm", "middle")
  ) },
kstorage_zerocopy: { t: "Zero-copy fetch versus TLS", cap: "Plaintext: the kernel moves bytes from the page cache to the network card with sendfile and the JVM never touches them. TLS: the broker must read the bytes into the JVM, encrypt them, and write them back out.",
  svg: S("ksz1", 240, "Plaintext sendfile path compared with TLS path",
    T(20, 22, "Plaintext listener", "b") +
    B(20, 34, 150, 50, "fill", ["Page cache", "(kernel)"]) + B(300, 34, 170, 50, "okf", ["sendfile()", "kernel to socket"]) + B(600, 34, 140, 50, "pr", ["NIC / consumer"]) +
    A("ksz1", "M172 59 L298 59") + A("ksz1", "M472 59 L598 59") +
    T(20, 126, "TLS listener", "b") +
    B(20, 138, 130, 50, "fill", ["Page cache", "(kernel)"]) + B(190, 138, 130, 50, "ka", ["JVM heap", "copy in"]) + B(360, 138, 130, 50, "st", ["TLS engine", "encrypt (CPU)"]) + B(530, 138, 100, 50, "box", ["Socket", "buffer"]) + B(660, 138, 80, 50, "pr", ["NIC"]) +
    A("ksz1", "M152 163 L188 163") + A("ksz1", "M322 163 L358 163") + A("ksz1", "M492 163 L528 163") + A("ksz1", "M632 163 L658 163") +
    T(380, 222, "extra copies and CPU work per byte are the price of encryption in user space", "sm", "middle")
  ) },
kstorage_request: { t: "The broker request path", cap: "Network threads parse requests and queue them; I/O threads do the work. A produce with acks=all or a fetch with too little data parks in purgatory and is completed later by a replication or append event.",
  svg: S("ksr1", 270, "Broker threads, request queue, purgatory and response queue",
    B(20, 50, 90, 56, "pr", ["Clients"]) +
    B(150, 40, 150, 76, "fill", ["Network threads", "num.network.threads", "default 3"]) +
    B(340, 50, 110, 56, "box", ["Request queue", "queued.max", ".requests 500"]) +
    B(490, 40, 130, 76, "ka", ["I/O threads", "num.io.threads", "default 8"]) +
    B(650, 50, 90, 56, "st", ["Log", "ReplicaMgr"]) +
    B(150, 180, 150, 56, "box", ["Response queue", "per network thread"]) +
    B(490, 180, 130, 56, "sp", ["Purgatory", "waits for event"]) +
    A("ksr1", "M112 78 L148 78") + A("ksr1", "M302 78 L338 78") + A("ksr1", "M452 78 L488 78") + A("ksr1", "M622 78 L648 78") +
    A("ksr1", "M555 118 L555 178", "dash") + A("ksr1", "M488 208 L302 208") + A("ksr1", "M225 178 L225 118") +
    T(570, 150, "delayed", "sm") + T(390, 200, "response", "sm", "middle")
  ) },
});
