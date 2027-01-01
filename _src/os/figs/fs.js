Object.assign(FIGS, {
fs_lookup:{ t:"Resolving a path to data", cap:"To open /home/a.txt the kernel reads the root inode, searches its directory blocks for home, reads that inode, searches again for a.txt, and only then reaches the inode that points at the file's data blocks. The dentry cache (dcache) skips most of this work.", svg:S("fs1", 250, "A path is resolved one component at a time through inodes and directory blocks until the file's inode and data blocks are reached",
  T(20, 28, "Each path component costs one inode read plus a search of that directory's blocks", "sm") +
  B(20, 50, 128, 56, "sp", ["inode 2", "/ (root dir)"]) +
  B(170, 50, 128, 56, "fill", ["dir block", "home = 101"]) +
  B(320, 50, 128, 56, "sp", ["inode 101", "/home (dir)"]) +
  B(470, 50, 128, 56, "fill", ["dir block", "a.txt = 202"]) +
  B(620, 50, 128, 56, "sp", ["inode 202", "a.txt (file)"]) +
  A("fs1", "M148 78 L168 78") + A("fs1", "M298 78 L318 78") + A("fs1", "M448 78 L468 78") + A("fs1", "M598 78 L618 78") +
  B(620, 160, 128, 56, "okf", ["data blocks", "file contents"]) +
  A("fs1", "M684 106 L684 158") +
  B(20, 160, 420, 56, "ka", ["dentry cache (dcache) in RAM", "recent name to inode answers: most opens never touch the disk"]) +
  T(470, 192, "extents or block pointers", "sm")) },

fs_ext4:{ t:"One ext4 block group and an inode's extent", cap:"A block group holds its own bitmaps, a slice of the inode table and data blocks. An inode with an extent says: logical blocks 0 to 2560 of this file live in physical blocks 2066 to 4626. That is the layout from the debugfs example.", svg:S("fs2", 250, "An ext4 block group with superblock, group descriptors, bitmaps, inode table and data blocks, and one inode pointing to an extent of data blocks",
  T(20, 28, "One block group (32768 blocks of 4 KiB = 128 MiB by default)", "sm") +
  B(20, 44, 90, 50, "sp", ["Superblock"]) +
  B(120, 44, 90, 50, "fill", ["Group", "descriptors"]) +
  B(220, 44, 90, 50, "fill", ["Block", "bitmap"]) +
  B(320, 44, 90, 50, "fill", ["Inode", "bitmap"]) +
  B(420, 44, 150, 50, "sp", ["Inode table", "256 bytes each"]) +
  B(580, 44, 160, 50, "okf", ["Data blocks"]) +
  B(360, 150, 240, 56, "ka", ["inode 13 (big.bin)", "extent: 0-2560 to 2066-4626"]) +
  A("fs2", "M495 94 L480 148") + A("fs2", "M600 178 L660 96") +
  T(20, 172, "Bitmaps say which inodes and", "sm") + T(20, 190, "blocks are free; the inode holds", "sm") + T(20, 208, "size, owner, times and extents", "sm")) },

fs_journal:{ t:"Write-ahead journaling", cap:"The journal records what is about to change, then a commit record, and only then are the real blocks updated. A crash before the commit record leaves the old state; a crash after it is repaired by replaying the journal.", svg:S("fs3", 260, "A journal transaction: write blocks to the journal, write the commit record, checkpoint to the real locations, free the journal space; crash before or after the commit record",
  B(20, 40, 150, 60, "sp", ["1. Journal the", "changed blocks"]) +
  B(210, 40, 150, 60, "st", ["2. Commit record", "(after a flush)"]) +
  B(400, 40, 150, 60, "fill", ["3. Checkpoint to", "real locations"]) +
  B(590, 40, 150, 60, "okf", ["4. Free the", "journal space"]) +
  A("fs3", "M170 70 L208 70") + A("fs3", "M360 70 L398 70") + A("fs3", "M550 70 L588 70") +
  B(20, 160, 320, 60, "pr", ["Crash before the commit record", "transaction ignored: old state"]) +
  B(420, 160, 320, 60, "okf", ["Crash after the commit record", "replayed on mount: new state"]) +
  A("fs3", "M95 100 L150 158", "dash") + A("fs3", "M360 100 L500 158", "dash")) },

fs_pagecache:{ t:"Where a write goes: page cache, then disk", cap:"write() copies data into the page cache and returns at once. The kernel flushes dirty pages later, or immediately when you call fsync(). O_DIRECT skips the cache, and the disk may still hold data in its own volatile cache until a flush.", svg:S("fs4", 230, "An application writes into the page cache in RAM, dirty pages are flushed later to the block device, and O_DIRECT bypasses the cache",
  B(20, 40, 140, 56, "fill", ["Application", "write(), fsync()"]) +
  B(250, 40, 210, 56, "sp", ["Page cache (RAM)", "clean and dirty pages"]) +
  B(550, 40, 190, 56, "st", ["Disk or SSD", "own write cache"]) +
  A("fs4", "M160 68 L248 68") + A("fs4", "M460 68 L548 68") +
  T(204, 58, "fast", "sm", "middle") + T(504, 58, "later", "sm", "middle") +
  T(504, 112, "or at fsync()", "sm", "middle") +
  A("fs4", "M90 96 L90 170 L640 170 L640 98", "dash") +
  T(365, 190, "O_DIRECT: skips the page cache (buffers must be aligned)", "sm", "middle")) },

fs_raid5:{ t:"RAID 5: striping with rotating parity", cap:"Each stripe has one parity block (P) that is the XOR of its data blocks, and the parity moves from disk to disk. Any single failed disk can be rebuilt from the others; two failures lose the array.", svg:S("fs5", 300, "Four disks with four stripes of RAID 5, with the parity block rotating across the disks",
  T(200, 30, "Disk 1", "b", "middle") + T(320, 30, "Disk 2", "b", "middle") + T(440, 30, "Disk 3", "b", "middle") + T(560, 30, "Disk 4", "b", "middle") +
  T(20, 70, "Stripe 1", "sm") + T(20, 116, "Stripe 2", "sm") + T(20, 162, "Stripe 3", "sm") + T(20, 208, "Stripe 4", "sm") +
  B(150, 42, 100, 36, "sp", ["A1"]) + B(270, 42, 100, 36, "sp", ["A2"]) + B(390, 42, 100, 36, "sp", ["A3"]) + B(510, 42, 100, 36, "pr", ["P(A)"]) +
  B(150, 88, 100, 36, "sp", ["B1"]) + B(270, 88, 100, 36, "sp", ["B2"]) + B(390, 88, 100, 36, "pr", ["P(B)"]) + B(510, 88, 100, 36, "sp", ["B3"]) +
  B(150, 134, 100, 36, "sp", ["C1"]) + B(270, 134, 100, 36, "pr", ["P(C)"]) + B(390, 134, 100, 36, "sp", ["C2"]) + B(510, 134, 100, 36, "sp", ["C3"]) +
  B(150, 180, 100, 36, "pr", ["P(D)"]) + B(270, 180, 100, 36, "sp", ["D1"]) + B(390, 180, 100, 36, "sp", ["D2"]) + B(510, 180, 100, 36, "sp", ["D3"]) +
  T(380, 252, "P(A) = A1 xor A2 xor A3. Lose one disk: xor the survivors to rebuild.", "sm", "middle") +
  T(380, 274, "Usable space: 3 of 4 disks. A small write costs 4 I/Os (read old data and parity, write both).", "sm", "middle")) },
});
