This section is about where your data actually lives and what it takes for a write to survive a crash. You already work with files every day: Parquet on a data lake, Kafka log segments, a Postgres data directory, Spark shuffle files. What you may never have seen is the machinery underneath: how a name becomes a set of disk blocks, why a power cut in the middle of a write does not wreck the disk, why `write()` returning success does not mean your bytes are safe, and what a flash drive does behind your back. The section assumes the earlier ones: you can read small C programs, you know what a process and a file descriptor are, and you know how virtual memory and the page cache relate from the memory section. Treat the Mac as your editor and the Colima or Docker Linux VM as the place where Linux-only commands run.

**What you will be able to do afterwards**

- Explain what an inode is, what a directory really contains, and what happens, step by step, when you `open("/home/a.txt")`.
- Tell a hard link from a symbolic link, and explain why a deleted file can still fill a disk.
- Read an ext4 file system with `dumpe2fs` and `debugfs`: superblock, block groups, inodes and extents.
- Explain journaling and copy-on-write, and what `fsck` does when they are not enough.
- Choose between ext4, XFS, btrfs, ZFS, APFS and NTFS for a given job.
- Explain the page cache, dirty pages, write-back, `fsync`, `O_DIRECT`, and write a crash-safe file update.
- Describe how SSDs and NVMe drives work (the flash translation layer, TRIM, write amplification) and read latency against throughput.
- Compare RAID 0, 1, 5, 6 and 10, and explain why RAID is not a backup.
- Use partitions, LVM, `mount` and `/etc/fstab`, benchmark a disk with `fio`, and take and restore snapshots and backups.

**The big picture.** A file system is a data structure on a block device. The device only knows fixed-size blocks numbered from zero, and it can read or write one block at a time. The file system turns that into names, directories, sizes, permissions and files that grow. Between your program and the device sit three layers: the **virtual file system** (VFS), which gives every file system the same set of system calls; the **file system** itself (ext4, XFS, APFS), which decides where blocks go; and the **page cache**, RAM that holds recent file data so most reads and writes never touch the disk. Because the cache sits in the middle, "I wrote it" and "it is on the disk" are different facts, and a great deal of storage engineering is about the gap between them.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** Linux commands in this section were run on a Colima VM (Ubuntu 24.04, kernel 6.8, ext4 root). On the Mac, `colima ssh -- COMMAND` runs one command there. C programs were compiled on macOS with `clang -Wall`. Where Linux and macOS differ, the text says so. Kernel versions were checked on kernel.org on 1 January 2027: mainline was 7.4 (released 20 December 2026) and the longterm series included 6.18, 6.12, 6.6 and 6.1.

## File system concepts

A file system is the layer that makes a numbered array of blocks look like folders and files. This group starts with the objects every Unix file system shares (inodes, directories and links), then opens up ext4 to show a real layout on disk. After that it covers what makes a file system survive a crash (journaling and copy-on-write), a tour of the alternatives, and finally the page cache, where the most important durability lesson lives.

Read the group with one question in mind: at each step, where is the data right now, in RAM or on the device, and what happens to it if the power goes out this instant?

[[fig:fs_lookup]]

### The VFS layer, inodes, directories and links

::: plain
Think of a library. The books are the file contents. Each book has a catalogue card (the **inode**) that records its size, owner, dates and which shelves hold it, but the card does not carry the book's title. The title lives in a separate index (a **directory**) that maps a name to a card number. Two index entries can point to the same card (a hard link), or an entry can hold a note saying "look for the book called X" (a symbolic link). The **VFS** is the librarian's rulebook that makes every branch library, whatever its shelving system, answer the same requests.
:::

**Everything a path lookup does.** A path such as `/home/ana/a.txt` is just text. To open it, the kernel starts at the root directory's inode and walks one **component** at a time. For each component it reads the current directory's data blocks, looks for the name, and finds an inode number. Then it loads that inode and moves on. At the end it holds the inode of `a.txt`, checks permissions along the way (execute permission on each directory, the right bits on the file) and creates an **open file description** that the process reaches through a small integer, the file descriptor.

**The inode.** An inode (index node) is a fixed-size record in the file system. It holds the file type (regular, directory, symlink, device...), permissions, owner and group, size, timestamps, a **link count**, and the location of the data (a list of extents or block pointers). The inode does **not** hold the file name. That one fact explains hard links, renames, and why deleting a file is really "removing a name".

**The directory.** A directory is a file whose contents are a list of `(name, inode number)` pairs. `ls` reads it. `mkdir`, `rename` and `unlink` edit it. A rename inside one file system changes only directory entries, which is why it is fast and can be atomic no matter how large the file is.

**Links.**

| | Hard link | Symbolic (soft) link |
|---|---|---|
| What it is | Another directory entry for the same inode | A tiny file that stores a path as text |
| Inode | Same inode number | Its own inode |
| Survives deleting the original name | Yes, data stays until the link count is 0 | No, it dangles |
| Crosses file systems | No | Yes |
| Can point to a directory | Not allowed for users | Yes |

Here is a real run on the Linux VM (ext4):

```bash
mkdir demo && cd demo
echo hello > a.txt
ln a.txt hard.txt          # second name for the same inode
ln -s a.txt soft.txt       # a file that contains the text "a.txt"
ls -li
stat -c "%n inode=%i links=%h size=%s type=%F" a.txt hard.txt soft.txt
rm a.txt
cat hard.txt               # still works
cat soft.txt               # dangling
```

```text
262721 -rw-rw-r-- 2 you you    6 Jan  1 23:11 a.txt
262721 -rw-rw-r-- 2 you you    6 Jan  1 23:11 hard.txt
262722 lrwxrwxrwx 1 you you    5 Jan  1 23:11 soft.txt -> a.txt
a.txt inode=262721 links=2 size=6 type=regular file
hard.txt inode=262721 links=2 size=6 type=regular file
soft.txt inode=262722 links=1 size=5 type=symbolic link
hello
cat: soft.txt: No such file or directory
```

`a.txt` and `hard.txt` share inode 262721 and the link count is 2. The symlink has its own inode and its size, 5, is the length of the text `a.txt`. After `rm a.txt` the data is still reachable through `hard.txt`, and the symlink points at nothing.

The same idea from C, on macOS (compiled with `clang -Wall`; `readdir` returns names in no particular order):

```c
#include <dirent.h>
#include <stdio.h>
#include <sys/stat.h>
#include <unistd.h>
#include <fcntl.h>

int main(void) {
    mkdir("demo", 0755);
    int fd = open("demo/a.txt", O_WRONLY | O_CREAT | O_TRUNC, 0644);
    write(fd, "hello\n", 6);
    close(fd);
    link("demo/a.txt", "demo/b.txt");          /* second name, same inode */
    symlink("a.txt", "demo/c.txt");            /* a file whose content is a path */

    DIR *d = opendir("demo");
    struct dirent *e;
    while ((e = readdir(d)) != NULL) {
        struct stat st;
        char path[512];
        snprintf(path, sizeof path, "demo/%s", e->d_name);
        lstat(path, &st);                      /* lstat: do not follow symlinks */
        printf("%-6s inode=%llu links=%d size=%lld %s\n", e->d_name,
               (unsigned long long)e->d_ino, (int)st.st_nlink, (long long)st.st_size,
               S_ISLNK(st.st_mode) ? "symlink" : S_ISDIR(st.st_mode) ? "dir" : "file");
    }
    closedir(d);

    unlink("demo/a.txt");
    struct stat st;
    stat("demo/b.txt", &st);
    printf("after unlink(a.txt): b.txt links=%d\n", (int)st.st_nlink);
    printf("stat(c.txt) -> %s\n", stat("demo/c.txt", &st) ? "fails (dangling symlink)" : "ok");
    unlink("demo/b.txt"); unlink("demo/c.txt"); rmdir("demo");
    return 0;
}
```

```text
.      inode=14758295 links=5 size=160 dir
..     inode=14755866 links=10 size=320 dir
c.txt  inode=14758299 links=1 size=5 symlink
b.txt  inode=14758296 links=2 size=6 file
a.txt  inode=14758296 links=2 size=6 file
after unlink(a.txt): b.txt links=1
stat(c.txt) -> fails (dangling symlink)
```

`unlink` is the system call behind `rm`. It removes one name and decrements the link count. The kernel frees the inode and its blocks only when the link count is 0 **and** no process still has the file open.

**The VFS.** Linux supports dozens of file systems, yet `open`, `read`, `stat` and `rename` work the same on all of them. The VFS defines four main kernel objects: the **superblock** (one per mounted file system), the **inode**, the **dentry** (a cached path component linking a name to an inode) and the **file** (one open file description). Each file system fills in a table of function pointers (`read_iter`, `lookup`, `create`...) and the VFS calls through it. The **dentry cache** keeps recent name-to-inode answers in RAM, so most lookups never read a directory block.

> **Pitfall:** "Disk full" does not always mean many big files. Every file needs an inode, and ext4 fixes the number of inodes when the file system is created. Millions of tiny files can exhaust inodes while `df -h` shows free space. Check `df -i`.

> **Pitfall:** A deleted file that a process still holds open keeps using disk space. `du` walks directories and cannot see it; `df` asks the file system and counts it. This is the classic "df says full, du says half empty" puzzle.

Here it is reproduced on the VM, with a Python script that writes 200 MiB, unlinks the file while keeping it open, then closes it:

```python
import os

d = "/tmp/fs_demo"
def used_mib():
    s = os.statvfs(d)
    return (s.f_blocks - s.f_bfree) * s.f_frsize // 2**20

path = d + "/deleted.dat"
before = used_mib()
fd = os.open(path, os.O_RDWR | os.O_CREAT, 0o644)
os.write(fd, b"z" * (200 * 2**20))
os.fsync(fd)
print("after writing 200 MiB: df used grew by", used_mib() - before, "MiB")

os.unlink(path)
print("after unlink: name exists?", os.path.exists(path), "| df used grew by", used_mib() - before, "MiB")
print("open descriptor", fd, "->", os.readlink("/proc/self/fd/%d" % fd))

os.close(fd)
print("after close: df used grew by", used_mib() - before, "MiB")
```

```text
after writing 200 MiB: df used grew by 200 MiB
after unlink: name exists? False | df used grew by 200 MiB
open descriptor 3 -> /tmp/fs_demo/deleted.dat (deleted)
after close: df used grew by 0 MiB
```

The `(deleted)` suffix in `/proc/PID/fd` is how you find the culprit on a real server: `ls -l /proc/*/fd | grep deleted`, then restart or signal that process (a log file that was rotated by `rm` but never reopened is the usual cause). `/proc` is Linux-only; on macOS use `lsof +L1`.

> **Tip:** To empty a huge log that a process is still writing, truncate it (`: > app.log` or `truncate -s 0 app.log`) instead of deleting it. The inode and the open descriptor stay valid and the space is freed at once.

::: deeper
**Open file descriptions.** A descriptor is an index into a per-process table; each entry points to an open file description in the kernel that holds the file offset and flags; that points to the inode. `fork` and `dup` copy descriptors but share the description, so a parent and child writing to the same inherited descriptor share one offset. Two separate `open` calls on the same path get two descriptions with independent offsets. This is why concurrent appenders should use `O_APPEND`, which makes seek-and-write one atomic step.

**Sparse files.** A file can have a size larger than the blocks it owns. On the VM, `truncate -s 1G sparse.img` followed by `ls -ls sparse.img` showed `0` allocated blocks for a size of 1073741824 bytes, and `du` reported 0 while `du --apparent-size` reported 1.0G. Reading a hole returns zeros. Database files, VM images and some backups rely on this. A careless `cp` without sparse support, or a copy to a file system that lacks holes, fills the whole size.

**A quirk worth knowing.** `stat -f -c %T /tmp` on the ext4 VM printed `ext2/ext3`. ext2, ext3 and ext4 share one on-disk superblock magic number, so the tool cannot tell them apart by type alone. Use `findmnt -o SOURCE,FSTYPE /` or `lsblk -f` for the real answer.

**Other inode facts.** Inode numbers are reused after deletion. The directory entry `..` counts as a link, which is why a directory's link count is 2 plus its number of subdirectories on ext4 (macOS APFS counts differently, as the C output above shows). Permissions are checked on the inode and on each directory in the path; you need `x` on a directory to traverse it. `chmod` and `chown` change only the inode. Hard links to directories are forbidden because they could create loops that confuse `fsck` and tree walkers.

**Mounts.** A path can cross from one file system into another: a mount attaches a file system's root inode to a directory of another file system. The VFS tracks this in mount structures, and it is also how a bind mount or an overlay can show the same data at two paths, which is the basis of container images.

> **Interview:** "What is an inode and what does it not contain?" An inode is the on-disk record of one file: type, permissions, owner, size, timestamps, link count and the location of its data. It does not contain the file name; names live in directory entries that map a name to an inode number. That is why one file can have many names and why renaming never touches the data.

> **Interview:** "Hard link versus symlink?" A hard link is another directory entry pointing at the same inode, so it is indistinguishable from the original name, cannot cross file systems and cannot target directories. A symlink is a separate small file holding a path, so it can cross file systems, can target directories, and breaks if the target moves.

> **Interview:** "`df` shows 100% but `du` adds up to much less. Why?" The most likely cause is deleted-but-still-open files: the name is gone so `du` cannot see it, but the blocks are in use until the last descriptor closes. Find them with `lsof +L1` or `ls -l /proc/*/fd`. Other causes are files hidden under a mount point, reserved blocks (ext4 keeps 5% for root by default) and running out of inodes.
:::

::: check
?? What does a directory contain, and what does it not contain?
A directory contains a table of names and the inode numbers they refer to (plus `.` and `..`). It does not contain file data or metadata; those are in the inode and its blocks.

?? You run `rm big.log`, but `df` still shows the space as used. What happened, and how do you free it?
A process still has `big.log` open, so the inode and its blocks live on until the last descriptor closes. Find the process with `lsof +L1` or `/proc/PID/fd`, then restart it or have it reopen its log. Next time, truncate the file instead of deleting it.

?? Why is `mv` between two directories on the same disk instant, but `mv` across two disks slow?
Within one file system, rename only edits directory entries, so the size of the file is irrelevant. Across file systems the inode cannot move, so the tool copies all the data and then unlinks the original.
:::

::: resources
- Book: [OSTEP: Files and Directories](https://pages.cs.wisc.edu/~remzi/OSTEP/file-intro.pdf) · free chapter on the file API, links, inodes and mounting
- Book: [OSTEP: File System Implementation](https://pages.cs.wisc.edu/~remzi/OSTEP/file-implementation.pdf) · free chapter building the Very Simple File System, with inodes and directories
- Docs: [Overview of the Linux virtual file system](https://docs.kernel.org/filesystems/vfs.html) · kernel.org on superblock, inode, dentry and file objects
- Docs: [inode(7) man page](https://man7.org/linux/man-pages/man7/inode.7.html) · every field of the inode as seen through `stat`
- Video: [CS 134 OS, 13: the xv6 file system](https://www.youtube.com/watch?v=S1158OShz44) · Neil Rhodes walks through inodes, directories and block layout in a small teaching kernel
- Video: [CS162 Lecture 14: File Systems (Part 2)](https://www.youtube.com/watch?v=p-EjmGTohlo) · Berkeley lecture on directories, inodes and the Unix file system design
- Article: [Inode (Wikipedia)](https://en.wikipedia.org/wiki/Inode) · a compact reference on what inodes store and how file systems use them
:::

### Block allocation and the ext4 layout

::: plain
Picture a huge car park divided into zones. Each zone has its own small notice board listing which bays are free, and a row of filing cabinets (the inodes) for the cars parked in that zone. When a new car arrives, the attendant prefers a bay in the same zone as the owner's other cars, so everything stays close together. **ext4**, the default file system on most Linux distributions, works the same way: the disk is cut into **block groups**, each with its own bitmaps and inode table, and the allocator tries to keep a file, and the files of one directory, near each other.
:::

**Blocks, not bytes.** A disk is addressed in **sectors** (512 bytes, or 4096 on modern drives). A file system groups them into **blocks**, usually 4 KiB, which is also the page size, so one block fits one page of the page cache. Every file occupies a whole number of blocks: a 3-byte file uses a 4 KiB block. The waste in the last block is called **internal fragmentation**.

**The on-disk layout.** ext4 divides the partition into block groups. With 4 KiB blocks a group normally holds 32768 blocks (128 MiB). Every group has the same parts:

- **Superblock**: the file system's global facts (block size, counts, UUID, feature flags, state). Backups sit in some later groups, so a damaged superblock can be recovered.
- **Group descriptors**: where each group's bitmaps and inode table are, and how many blocks and inodes are free.
- **Block bitmap** and **inode bitmap**: one bit per block or inode, 1 for in use.
- **Inode table**: the inodes themselves, 256 bytes each on modern ext4.
- **Data blocks**: file contents and directory blocks.

With the `flex_bg` feature (on by default), ext4 packs the bitmaps and inode tables of several groups next to each other, which makes allocation and `fsck` faster.

[[fig:fs_ext4]]

**Look inside a real one.** You can build an ext4 image in an ordinary file and inspect it without mounting anything or needing root. These commands ran on the Linux VM with e2fsprogs 1.47.0:

```bash
truncate -s 64M ext4.img
mkfs.ext4 -q -F -L demo ext4.img
dumpe2fs -h ext4.img 2>/dev/null | grep -E "features|Inode count|Block count|Block size|Blocks per group|Inode size|Journal inode"
```

```text
Filesystem features:      has_journal ext_attr resize_inode dir_index filetype extent 64bit flex_bg sparse_super large_file huge_file dir_nlink extra_isize metadata_csum
Inode count:              16384
Block count:              16384
Block size:               4096
Blocks per group:         32768
Inode size:	          256
Journal inode:            8
```

For this small image `mke2fs` chose one inode for every 4 KiB (16384 inodes for 64 MiB), a denser ratio than for large disks. `has_journal` is the journal, `extent` means files use extents, and `metadata_csum` means metadata blocks carry checksums. Now the layout of group 0:

```bash
dumpe2fs ext4.img 2>/dev/null | sed -n '/^Group 0/,/^Group 1/p' | head -12
```

```text
Group 0: (Blocks 0-16383) csum 0x0946 [ITABLE_ZEROED]
  Primary superblock at 0, Group descriptors at 1-1
  Reserved GDT blocks at 2-8
  Block bitmap at 9 (+9), csum 0xcb5f3513
  Inode bitmap at 25 (+25), csum 0x85da0650
  Inode table at 41-1064 (+41)
  14319 free blocks, 16373 free inodes, 2 directories, 16373 unused inodes
  Free blocks: 2065-16383
  Free inodes: 12-16384
```

The file system is one group (16384 blocks is below the 32768 maximum). The inode table fills blocks 41 to 1064 (1024 blocks of 16 inodes each). Free space starts at block 2065; the blocks before it hold the file system's own structures. Inodes 1 to 10 are reserved (inode 2 is the root directory, inode 8 the journal) and 11 is `lost+found`, so the first free inode is 12.

Now put two files in the image with `debugfs` (it writes straight into the image) and read them back:

```bash
echo hi > small.txt
python3 -c 'open("big.bin","wb").write(b"x"*(10*1024*1024+123))'
debugfs -w -R "write small.txt small.txt" ext4.img
debugfs -w -R "write big.bin big.bin" ext4.img
debugfs -R "ls -l /" ext4.img
debugfs -R "stat small.txt" ext4.img | sed -n '1,7p;/EXTENTS/,$p'
debugfs -R "ex big.bin" ext4.img
```

```text
      2   40755 (2)      0      0    4096  1-Jan-2027 23:11 .
      2   40755 (2)      0      0    4096  1-Jan-2027 23:11 ..
     11   40700 (2)      0      0   16384  1-Jan-2027 23:11 lost+found
     12  100664 (1)      0      0       3  1-Jan-2027 23:11 small.txt
     13  100664 (1)      0      0   10485883  1-Jan-2027 23:11 big.bin
Inode: 12   Type: regular    Mode:  0664   Flags: 0x80000
Generation: 0    Version: 0x00000000:00000000
User:     0   Group:     0   Project:     0   Size: 3
File ACL: 0
Links: 1   Blockcount: 8
Fragment:  Address: 0    Number: 0    Size: 0
EXTENTS:
(0):2065
Level Entries       Logical      Physical Length Flags
 0/ 0   1/  1     0 -  2560  2066 -  4626   2561
```

Read this carefully. `small.txt` is 3 bytes, yet `Blockcount: 8`: the count is in 512-byte units, so 8 units is one 4 KiB block, block 2065, the first free block. `big.bin` is 10 MiB plus 123 bytes, which needs 2561 blocks, and a **single extent** describes it: logical blocks 0 to 2560 are physical blocks 2066 to 4626. The allocator found contiguous space, so the file is in one piece.

**Extents instead of block pointers.** ext2 and ext3 stored a file's layout as a tree of block pointers (12 direct, then indirect, double and triple indirect), one 4-byte pointer per block. A 1 GiB file needed 262144 pointers. An **extent** is `(logical start, physical start, length)`, so a contiguous file needs one entry. The inode has room for four extents; a more fragmented file grows an extent tree in extra blocks. The kernel docs put the longest initialised extent at 32768 blocks, which is 128 MiB with 4 KiB blocks.

**How the allocator decides.** It tries to keep a file near its inode and near its directory's other files, and it tries to allocate big runs. Three features matter:

- **Delayed allocation (`delalloc`)**: when you `write()`, ext4 only reserves space and puts data in the page cache. It picks real blocks later, at write-back, when it knows how much data there is, so it can pick one long run instead of many short ones.
- **Multiblock allocator (`mballoc`)**: allocates many blocks at a time.
- **Preallocation**: `fallocate(2)` reserves blocks without writing them. On the VM, `fallocate -l 100M prealloc.dat` gave `filefrag` the answer "1 extent found". Databases use it to avoid fragmentation and to fail early when the disk is full.

A fragmented file shows up in `filefrag -v`. The 256 MiB file from the page-cache demo on this VM had extents of 8192, 2048, 4096, 4096 and 18432 blocks and more: several pieces, but each piece is long, so sequential reads stay fast.

> **Pitfall:** `du` reports blocks actually allocated and `ls -l` reports the byte size. They differ for sparse files, for tiny files (always at least one block) and for files with preallocated but unwritten extents. Decide which number you want before you alert on disk usage.

> **Tip:** Create an image file and practise on that (as above) instead of experimenting on a real disk. `debugfs` opens images read-only unless you pass `-w`, so reading is always safe.

::: deeper
**Reserved blocks.** ext4 reserves 5% of blocks for root by default, so a full disk still lets system daemons write and keeps fragmentation down. On a large data disk that holds only data, `tune2fs -m 1 /dev/DEVICE` lowers it. On the image above it shows as `Reserved block count: 819`.

**Inode count is fixed.** The `mke2fs` option `-i` (bytes per inode) and `-N` (count) set the number of inodes at creation. You cannot add inodes later without recreating the file system. XFS and btrfs allocate inodes dynamically, which is one reason they are chosen for many-small-files workloads.

**Directory indexing.** Small directories are linear lists. With `dir_index` a large directory becomes a hashed B-tree (HTree) keyed on a hash of the name (`half_md4` in the output above), so lookup stays fast with millions of entries. Listing is then in hash order, not creation order.

**Limits.** The ext4 wiki lists 1 EiB as the file system size limit and 16 TiB as the file size limit with 4 KiB blocks, and 64000 subdirectories per directory without `dir_nlink`; the feature list above shows `dir_nlink`, which lifts that limit. Limits depend on block size and kernel, so read the current documentation before planning a very large volume.

**Checksums and new features.** `metadata_csum` protects metadata with CRC32C checksums; it does not checksum file data, so ext4 can detect corrupt metadata but not a flipped bit in your data. Fast commit (a lighter journal path for `fsync`-heavy workloads) and `bigalloc` (allocation in clusters) exist; check the kernel documentation for your version before relying on them.

**Growing and shrinking.** ext4 can grow online with `resize2fs` (the `resize_inode` feature reserved descriptor space for exactly this). It can shrink only when unmounted. XFS can grow online but cannot shrink at all.

> **Interview:** "How does ext4 find the data of a file?" The directory entry gives the inode number. The inode table of the right block group holds the inode, and the inode holds up to four extents directly (each is a logical block range mapped to a physical range) or points to an extent tree. The kernel maps the file offset to a logical block, finds the extent that covers it, and reads the physical block.

> **Interview:** "Why did ext4 replace block pointers with extents?" A pointer tree needs one entry per block and several extra metadata reads for big files, and deleting a large file means freeing every block individually. An extent describes a whole contiguous run in 12 bytes, so big files have small metadata, fewer reads and faster delete, and the allocator's bias toward contiguous runs makes that common.
:::

::: check
?? Where is a file's name stored, and where is its size stored?
The name is in a directory entry (name and inode number) in the parent directory's blocks. The size is in the inode.

?? A file is 10 MiB plus 123 bytes. With 4 KiB blocks, how many blocks does it use, and how many extents could describe it?
It needs 2561 blocks (10 MiB is 2560 blocks, and the extra 123 bytes need one more). If the space is contiguous, one extent describes all of it, as `debugfs ex` showed.

?? What is delayed allocation and what is the catch?
ext4 holds data in the page cache and chooses disk blocks only at write-back, which gives longer contiguous runs. The catch is that data is not on disk, and not even placed, until write-back or `fsync`, so a crash can lose recent writes that the application believed it had written.
:::

::: resources
- Docs: [ext4 Data Structures and Algorithms](https://docs.kernel.org/filesystems/ext4/index.html) · the kernel's own description of the on-disk format: superblock, groups, inodes, extents
- Docs: [ext4 General Information (admin guide)](https://docs.kernel.org/admin-guide/ext4.html) · mount options, features and defaults
- Book: [OSTEP: Fast File System (FFS)](https://pages.cs.wisc.edu/~remzi/OSTEP/file-ffs.pdf) · why block groups and locality exist, the design ext4 descends from
- Book: [OSTEP: File System Implementation](https://pages.cs.wisc.edu/~remzi/OSTEP/file-implementation.pdf) · bitmaps, inodes and allocation in a minimal file system
- Video: [EXT4: how does it work?](https://www.youtube.com/watch?v=4KaF2OXWfzg) · Maple Circuit walks through ext4's on-disk structures
- Video: [CS162 Lecture 20: Filesystem Design, Case Studies](https://www.youtube.com/watch?v=9UQza7XNt6M) · Kubiatowicz on FFS, inode layout and allocation
- Article: [ext4 Howto (kernel wiki)](https://ext4.wiki.kernel.org/index.php/Ext4_Howto) · bigger file limits, extents, delayed allocation and other features, in plain words
:::

### Journaling, copy-on-write and crash consistency

::: plain
Imagine moving house by writing on a checklist first: "move sofa, move bed, update address." If the movers are interrupted, the checklist tells you what was done and what to finish. That checklist is a **journal**: before changing the real data, the file system writes down what it is about to do. **Copy-on-write** takes a different route: never overwrite the old version at all. Write the new version somewhere else, then switch one pointer. Either way, a power cut leaves the file system in a state that can be recovered without scanning the entire disk.
:::

**The problem: one logical change, many blocks.** Appending a block to a file changes at least three things on disk: the data block, the inode (new size and extent) and a bitmap (block now in use). These are separate writes to separate places. If the power fails after some but not all, the file system is inconsistent: a bitmap says a block is used that no inode owns (a leak), or an inode owns a block the bitmap calls free (a future double allocation, data corruption). Before journaling, the only fix was `fsck`, which reads the whole disk after every unclean shutdown. On a multi-terabyte disk that took hours.

**Journaling (write-ahead logging).** The journal is a small circular log, 4 MiB in the ext4 image we built (`Total journal size: 4096k`). The steps for one **transaction**, which groups many changes:

[[fig:fs_journal]]

1. Write the new versions of the changed **metadata** blocks to the journal.
2. Flush, then write a **commit record**. This is the point of no return.
3. **Checkpoint**: copy the blocks to their real locations, at leisure.
4. Mark the journal space free.

If the machine crashes before step 2 completes, the transaction has no commit record and is ignored: the file system is exactly as it was. If it crashes after, recovery at the next mount **replays** the committed transactions. Recovery reads only the journal, so it takes a second or two, whatever the disk size. You can look at an idle journal:

```bash
debugfs -R "logdump" ext4.img
```

```text
Journal starts at block 0, transaction 1
```

Block 0 and transaction 1 mean nothing has been logged since `mkfs`.

**What is journaled: the three ext4 modes.** The journal guarantees the **file system structure** stays consistent. Whether your **data** is protected depends on the mode, set with the `data=` mount option:

| Mode | What goes in the journal | Guarantee |
|---|---|---|
| `data=writeback` | metadata only | Structure is safe. After a crash, a file may contain old or garbage data in blocks it just gained. Fastest. |
| `data=ordered` (default) | metadata only, but data blocks are written **before** the metadata that points to them commits | Structure is safe, and you never see stale data exposed in a new file. Overwrites of existing blocks are not atomic. |
| `data=journal` | metadata and data | Data is written twice, so it is slowest. The kernel documentation now marks this mode as deprecated, with removal planned for January 2028. |

`ordered` is the default for good reasons, but notice what it does **not** promise: an `ext4` journal does not make `write()` durable. Committed transactions happen about every 5 seconds (`commit=5` default, per the kernel docs; the cloud-image VM here mounts root with `commit=30`). Anything newer is lost on a crash unless the application called `fsync`. The journal protects the file system, not your last few seconds of writes.

**Copy-on-write (CoW) file systems.** btrfs, ZFS and APFS do not overwrite blocks in place. To change a block they write a new copy elsewhere, then write new parent pointers up the tree, and finally switch the root pointer in one atomic step. The on-disk tree is therefore always a complete, consistent snapshot: either the old root or the new one. No journal replay is needed, and keeping the old root gives you cheap **snapshots** and **clones**. You can see a clone on macOS (APFS). Copying a 512 MiB file with `cp -c` returned in 0.002 s, against 0.19 s for a plain `cp`, and the free space on the volume dropped by about 520 MiB after the plain copy and by essentially nothing after the clone. The two clone files are separate inodes that share data blocks until one is modified:

```bash
cp orig.bin plain.bin      # reads and writes 512 MiB
cp -c orig.bin clone.bin   # macOS APFS only: clone, no data copied
```

The costs of CoW: write amplification (a one-block change rewrites its path to the root), fragmentation for files updated in place such as databases, and more care around free space. btrfs and ZFS also checksum data and metadata, so silent corruption is detected on read.

**`fsck`: the repair tool.** Journaling and CoW handle the crash cases. `fsck` handles everything else: bad hardware, software bugs, a wrongly written block. `e2fsck` checks the file system in passes (inodes, directories, connectivity, reference counts, group summaries). Let us deliberately damage a copy of our image by zeroing its inode bitmap, then check it:

```bash
cp ext4.img bad.img
dd if=/dev/zero of=bad.img bs=4096 seek=25 count=1 conv=notrunc
e2fsck -fn bad.img      # -n: answer no to every question, change nothing
```

```text
Pass 1: Checking inodes, blocks, and sizes
Pass 2: Checking directory structure
Pass 3: Checking directory connectivity
Pass 4: Checking reference counts
Pass 5: Checking group summary information
Inode bitmap differences:  +(1--14)
Fix? no

Free inodes count wrong for group #0 (16370, counted=16384).
Fix? no
...
```

`-n` is a safe, read-only look. Running `e2fsck -fy bad.img` afterwards printed `FILE SYSTEM WAS MODIFIED`, and a second `e2fsck -fn` came back clean. Never run `fsck` on a mounted file system.

> **Pitfall:** "We have a journal, so `write()` is safe." No. The journal keeps the file system consistent. Your data is durable only after `fsync` returns (the last topic of this group covers how).

> **Tip:** Before running a repairing `fsck` on a damaged real disk, image it first with `dd` or `ddrescue`, and work on the copy. Repair can make things worse.

::: deeper
**Atomic rename and the zero-length file.** In 2009 a change to delayed allocation exposed applications that replaced files by write-to-temp and rename without `fsync`: after a crash, users found zero-length files. ext4 then added a heuristic (the `auto_da_alloc` option, on by default) that forces the new file's data out before a rename that replaces an existing file commits. LWN's "ext4 and data loss" describes the episode. The safe recipe is in the last topic of this group.

**Journal placement and barriers.** The commit record must not reach the disk before the journal blocks it protects. ext4 enforces the order with cache flush requests (historically "barriers"), which are on by default per the kernel documentation. Disabling them (`nobarrier`) is safe only with a battery-backed or capacitor-backed cache. A lying disk that acknowledges writes before they are stable breaks every journal.

**XFS and NTFS.** XFS journals metadata only, using a log; NTFS also journals metadata (its `$LogFile`). Neither protects file contents, exactly like `data=ordered` or `writeback`. ZFS uses CoW plus an **intent log** (ZIL) that records synchronous writes so `fsync` can return before the full transaction group commits.

**Soft updates and log-structured designs.** BSD's FFS used soft updates (careful ordering of writes) instead of a log. A log-structured file system (LFS) makes the entire disk a log; this idea comes back in flash file systems and in databases (LSM trees, Kafka logs).

**Fast `fsck` and online check.** Because the journal lets a clean mount skip `fsck`, ext4 runs a full check only if the journal says unclean or you force it. XFS offers online repair; btrfs has `scrub` (verifies checksums on a live system) and `btrfs check`; ZFS has `zpool scrub`.

> **Interview:** "How does journaling keep a file system consistent after a crash?" Before changing the real structures, ext4 writes the changes to a journal and then a commit record. On recovery it replays committed transactions and discards uncommitted ones, so each group of changes is applied all or nothing. It avoids scanning the whole disk, so recovery takes seconds. It protects the structure of the file system, not necessarily the latest data.

> **Interview:** "Journaling versus copy-on-write?" A journal writes each change twice (log, then home location) and updates in place. CoW never overwrites live data: it writes new blocks and atomically flips a root pointer, which gives snapshots and checksummed data for free at the cost of fragmentation and write amplification.
:::

::: check
?? What three writes does appending a block to a file need, and what can go wrong if only some reach the disk?
The data block, the inode (size and extent) and the block bitmap. If only some reach the disk, you get leaked blocks (bitmap set, no owner) or an inode pointing at a block the bitmap calls free, which can later be double-allocated.

?? A machine loses power at 10:00:02. The application called `write()` at 10:00:01 but never `fsync`. With ext4 `data=ordered` and the default commit interval, can the data be gone, and is the file system still consistent?
Yes, the data can be gone, because it may still have been in the page cache or in an uncommitted transaction. The file system is still consistent: it recovers to the last committed transaction by replaying the journal.

?? Why do CoW file systems not need a journal?
They never overwrite live data. Each commit writes new blocks and then atomically switches the root pointer, so the on-disk tree is always either the old consistent version or the new one.
:::

::: resources
- Book: [OSTEP: Crash Consistency: FSCK and Journaling](https://pages.cs.wisc.edu/~remzi/OSTEP/file-journaling.pdf) · free chapter; the clearest explanation of the three-write problem and journal protocols
- Book: [OSTEP: Log-structured File Systems](https://pages.cs.wisc.edu/~remzi/OSTEP/file-lfs.pdf) · the CoW ancestor, with garbage collection
- Docs: [ext4 journal data structures](https://docs.kernel.org/filesystems/ext4/journal.html) · the JBD2 on-disk format
- Docs: [ext4 admin guide: data= modes, commit=, barriers](https://docs.kernel.org/admin-guide/ext4.html) · the official mount option descriptions used above
- Video: [CS 134 OS, 15: Crash Recovery and Logging](https://www.youtube.com/watch?v=LfwdaodStxw) · Neil Rhodes on write-ahead logging with xv6
- Video: [CS162 Lecture 20: Filesystems, Reliability, Transactions](https://www.youtube.com/watch?v=a_h0AWNOqWU) · Kubiatowicz on journaling, copy-on-write and transactions
- Article: [ext4 and data loss (LWN)](https://lwn.net/Articles/322823/) · the 2009 zero-length file episode and what ext4 changed
:::

### Other file systems: XFS, btrfs, ZFS, APFS and NTFS compared

::: plain
Choosing a file system is like choosing a warehouse. One is a plain, very well-run depot that handles most goods (ext4). One is built for huge pallets moving in parallel (XFS). One keeps old versions of every shelf so you can rewind, and checks every box for damage (btrfs, ZFS). Two more belong to the operating systems that ship with them (APFS on Apple devices, NTFS on Windows). They all store files; they differ in how they cope with scale, with crashes, with copies and with change.
:::

**What to compare.** Six questions separate file systems in practice: how they stay consistent after a crash (journal or copy-on-write), whether they **checksum** data so corruption is noticed, whether they support **snapshots and clones**, how they scale (file size, directory size, parallel writers), whether you can **grow and shrink** them, and who supports them (mainline Linux, a separate module, or one vendor).

| | ext4 | XFS | btrfs | ZFS (OpenZFS) | APFS | NTFS |
|---|---|---|---|---|---|---|
| Home | Linux, in the kernel | Linux, in the kernel | Linux, in the kernel | Separate module on Linux, built into FreeBSD and illumos | macOS, iOS | Windows |
| Crash safety | Metadata journal | Metadata journal | Copy-on-write | Copy-on-write | Copy-on-write metadata | Metadata journal |
| Data checksums | No (metadata only) | Metadata only (on current formats) | Yes | Yes | Not for user data | No |
| Snapshots, clones | No (use LVM) | No (use LVM; reflink copies on recent formats) | Yes, built in | Yes, built in | Yes | Volume Shadow Copy |
| Grow online | Yes | Yes | Yes | Yes (add devices) | Volumes share one resizable container | Yes |
| Shrink | Offline only | No | Yes | Limited | Container resize | Yes |
| Multi-disk built in | No | No | Yes | Yes (pools, RAID-Z) | No | Dynamic disks only |
| Typical use | Default for general servers, laptops | Big files, high parallelism, RHEL default | Workstations, some distributions by default, snapshot-heavy setups | Storage servers, NAS, when integrity matters most | Every Mac | Every Windows PC |

Treat the table as a guide, not a specification: features change with versions, and the last rows depend on distribution. The projects' own documentation (linked below) is the source of truth.

**ext4** is the safe default: mature, fast repair tools, in every kernel, understood by every engineer. What it lacks is checksums on data, built-in snapshots and dynamic inodes.

**XFS** was built for large files and many parallel writers. It divides the disk into **allocation groups**, each with its own free-space and inode structures, so threads working in different groups do not contend. It allocates inodes dynamically, handles very large directories and files well, and can grow online but never shrink. Kafka's own operations documentation says XFS showed better performance than ext4 for its workload with no loss of stability, and names ext4 and XFS as the two most used file systems. Red Hat Enterprise Linux uses XFS as its default.

**btrfs** is a copy-on-write file system in the kernel with subvolumes, snapshots, checksums, transparent compression and built-in multi-device support. It is a strong fit for snapshot-based workflows. Its RAID 5 and 6 modes have a long history of caveats, so read the project's status page before using them for important data.

**ZFS** combines the volume manager and the file system in one: you add disks to a **pool** and create datasets inside it. Every block has a checksum stored in its parent, so ZFS detects and (with redundancy) repairs silent corruption. It has cheap snapshots, `send`/`receive` replication, compression, and an in-memory cache (ARC). OpenZFS is licensed under CDDL, which is incompatible with the GPL, so it is not in the mainline Linux kernel; you install it as a module. It is RAM-hungry, works best when given whole disks, and ECC memory is recommended.

**APFS** is Apple's file system for macOS and iOS devices. It is copy-on-write for metadata, supports space sharing between volumes in one **container**, snapshots, and instant file clones. You saw the clone in the previous topic. Confirm what your Mac uses:

```bash
mount | grep " on / "
diskutil info / | grep -E "File System Personality|Volume Name"
```

```text
/dev/disk3s1s1 on / (apfs, sealed, local, read-only, journaled)
   Volume Name:               Macintosh HD
   File System Personality:   APFS
```

The system volume is a read-only sealed snapshot; your files live on a separate Data volume mounted at `/System/Volumes/Data` in the same container. Note also that macOS is case-insensitive (but case-preserving) by default, which breaks builds that assume `README` and `readme` are different files.

**NTFS** is the Windows file system: a master file table (MFT) holding one record per file, a metadata journal, ACL-based permissions, compression and alternate data streams. Linux has read and write support, mainline since version 5.15 as the `ntfs3` driver (the kernel documentation has a page for it). For USB disks shared across systems people use **exFAT**, which has no journal and is easy to corrupt if you unplug it early.

**What your kernel already has.** `/proc/filesystems` lists the file systems the running kernel can mount. On the Colima VM it showed, among others:

```text
nodev sysfs   nodev tmpfs   nodev proc   nodev cgroup2   nodev devtmpfs
ext3   ext2   ext4   vfat   fuse   fusectl   virtiofs   iso9660   overlay
```

`nodev` means the file system does not need a block device: `proc`, `sysfs`, `tmpfs` (RAM), `overlay` (container layers) and `virtiofs` (the VM's view of the Mac's home directory) are **pseudo or virtual file systems**. In a container, `mount` shows `overlay on /`: the root file system is assembled from read-only image layers plus a writable layer, which is why writes inside containers are slower than on a volume and why databases in containers should use volumes.

> **Pitfall:** Do not run a database on a file system you do not understand the crash behaviour of. Copy-on-write file systems fragment files that are rewritten in the middle (database tables, VM images); btrfs offers `nodatacow` for such files, at the price of losing checksums for them.

> **Tip:** Default to ext4 or XFS for plain servers, follow your vendor's default for production (RHEL: XFS; Ubuntu: ext4), and pick ZFS or btrfs when you want snapshots and integrity checks built in. Consistency across the fleet matters more than a few percent of speed.

::: deeper
**Reflinks.** XFS and btrfs support **reflink** copies (`cp --reflink=auto` with GNU `cp`): a copy that shares blocks until one side changes, the same idea as the APFS clone. The copy is instant and uses no extra space. It works only within one file system and only if the file system supports it.

**Checksums and the write hole.** Checksums detect a bad block; only redundancy (mirror, parity) can repair it. ZFS's RAID-Z and btrfs's RAID1 can repair from the good copy when a checksum fails. Parity RAID without CoW can suffer the **write hole** (a crash between updating data and parity leaves a stripe inconsistent); RAID-Z avoids it with variable-width stripes and CoW.

**Compression and deduplication.** ZFS and btrfs can compress transparently (often a free win on text, logs and JSON). Deduplication is costly in RAM on ZFS and is rarely worth enabling.

**Case sensitivity and Unicode.** ext4 and XFS are case-sensitive; APFS and NTFS default to case-insensitive on macOS and Windows. macOS historically normalised file names in Unicode form, so the same name can be stored differently across systems. Data tools that sync between Mac and Linux need care here.

**Virtual and FUSE file systems.** FUSE lets user space implement a file system (sshfs, s3fs-style mounts, many cloud drives). It is flexible but each call crosses into a daemon, so latency and semantic quirks differ from local disks, which leads to the network file system topic later in this section.

> **Interview:** "ext4 versus XFS versus btrfs versus ZFS: when would you choose each?" ext4 for a boring, reliable default with a fast `fsck`. XFS for large files and high parallelism (databases, Kafka brokers, big data nodes). btrfs when you want snapshots, checksums and subvolumes on a single machine. ZFS for storage servers where integrity and snapshots are the point and you accept an out-of-tree module and higher RAM use.

> **Interview:** "Why would a checksumming file system detect something RAID cannot?" RAID only reacts when a disk reports an error. A disk that returns wrong data without an error (bit rot, a misdirected write) looks fine to RAID, and parity can even propagate the corruption. A per-block checksum verified on read catches it, and with a mirror the file system can fetch the good copy.
:::

::: check
?? Which of ext4, XFS, btrfs and ZFS verify file data with checksums on read?
btrfs and ZFS do. ext4 and XFS checksum their own metadata but not your data.

?? What is a reflink or clone copy and why is it instant?
The new file shares the same data blocks as the original (marked copy-on-write) and only gets its own blocks when either file changes, so nothing has to be copied up front. `cp -c` on APFS and `cp --reflink` on XFS and btrfs do this.

?? A container writes heavily to its root file system and is slow. What is the likely reason and the usual fix?
The root file system is an overlay (read-only image layers plus a copy-on-write upper layer), which adds overhead on write and on first modification of a lower-layer file. Put hot data such as database files on a volume or bind mount, which uses the host file system directly.
:::

::: resources
- Docs: [XFS documentation (kernel.org)](https://docs.kernel.org/filesystems/xfs/index.html) · allocation groups, log, reflinks and online repair
- Docs: [btrfs documentation](https://btrfs.readthedocs.io/en/latest/) · features, status tables, subvolumes and snapshots
- Docs: [OpenZFS documentation](https://openzfs.github.io/openzfs-docs/) · pools, datasets, snapshots, and install guides for each distribution
- Docs: [Kafka operations: hardware and OS](https://kafka.apache.org/41/operations/hardware-and-os/) · the file system selection notes for ext4 and XFS, and how Kafka treats flushing
- Video: [XFS versus ext4 and which file system you should actually use (Red Hat)](https://www.youtube.com/watch?v=KRvOTmAdDyg) · vendor view of when each fits
- Video: [Why ZFS copy-on-write is better than a journaling file system (Lawrence Systems)](https://www.youtube.com/watch?v=nlBXXdz0JKA) · the copy-on-write idea shown with ZFS
- Article: [Comparison of file systems (Wikipedia)](https://en.wikipedia.org/wiki/Comparison_of_file_systems) · a long feature table across dozens of file systems
:::

### The page cache, write-back and why fsync and durability matter

::: plain
When you "save" a note, you often just hand it to a clerk who puts it in an in-tray. The clerk says "got it" immediately, and files it properly later. That is fast, and it is fine unless the office burns down before the clerk files it. The Linux **page cache** is that in-tray, and the delay is **write-back**. `write()` means "the kernel has it". `fsync()` means "stop and only tell me when it is filed". Databases care about that difference more than anything else in the file system.
:::

**The page cache.** Linux keeps file data in spare RAM, in units of pages (4 KiB on most systems). A `read()` first looks in the cache; a miss reads from the device and keeps the pages. A `write()` copies your bytes into cache pages, marks them **dirty** and returns. This is why a second read of a file is fast and why `free` shows most memory as "buff/cache": the kernel uses idle RAM for files and gives it back when programs need it.

[[fig:fs_pagecache]]

Here is a real measurement on the Linux VM with a short Python script (the disk is a virtual one, so the numbers are small, but the shape is what matters):

```python
import os, time, mmap
p = "/tmp/fs_demo/cache.dat"
size = 256 * 1024 * 1024
chunk = b"a" * (1024 * 1024)

t = time.perf_counter()
fd = os.open(p, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o644)
for _ in range(size // len(chunk)):
    os.write(fd, chunk)
t_write = time.perf_counter() - t
t = time.perf_counter(); os.fsync(fd); t_sync = time.perf_counter() - t
os.close(fd)
print(f"write 256 MiB into page cache: {t_write:.3f}s, fsync after: {t_sync:.3f}s")

def read_all():
    t = time.perf_counter()
    fd = os.open(p, os.O_RDONLY)
    while os.read(fd, 1 << 20):
        pass
    os.close(fd)
    return time.perf_counter() - t

fd = os.open(p, os.O_RDONLY)
os.posix_fadvise(fd, 0, 0, os.POSIX_FADV_DONTNEED)   # drop clean cached pages
os.close(fd)
cold = read_all(); warm = read_all()
print(f"read after eviction: {cold:.3f}s, read again (cached): {warm:.3f}s")

# O_DIRECT read: bypasses the page cache; buffer and size must be aligned
fd = os.open(p, os.O_RDONLY | os.O_DIRECT)
buf = mmap.mmap(-1, 1 << 20)
t = time.perf_counter()
n = 0
while True:
    r = os.preadv(fd, [buf], n)
    if r <= 0: break
    n += r
print(f"O_DIRECT read of {n >> 20} MiB: {time.perf_counter()-t:.3f}s (repeatable, cache is not used)")
os.close(fd)
```

```text
write 256 MiB into page cache: 0.061s, fsync after: 0.143s
read after eviction: 0.043s, read again (cached): 0.013s
O_DIRECT read of 256 MiB: 0.028s (repeatable, cache is not used)
```

The write appeared to complete in 61 ms, but 143 ms more passed before the data was on the device. A cold read took three times as long as a cached read. `O_DIRECT` goes straight to the device, with buffers and offsets aligned to the block size, and is not affected by what is cached. (`O_DIRECT` and `posix_fadvise` are Linux calls; macOS has `F_NOCACHE` instead.)

**Dirty pages and write-back.** Dirty pages are written out by kernel flusher threads. The rules come from `/proc/sys/vm`. The values read on the VM were: `dirty_background_ratio` 10 (start flushing in the background when 10% of available memory is dirty), `dirty_ratio` 20 (above that, writers themselves are forced to wait), `dirty_expire_centisecs` 3000 (a page older than 30 seconds must be written) and `dirty_writeback_centisecs` 500 (the flusher wakes every 5 seconds). You can watch it with `grep -E "Dirty|Writeback" /proc/meminfo`. The throttling at `dirty_ratio` is why a big write job can suddenly stall: the cache is full of dirty data and the disk cannot keep up.

**`fsync`: the durability call.** `fsync(fd)` writes all dirty data and the needed metadata of that file to the device, asks the device to flush its own cache, and only then returns. `fdatasync` skips metadata that is not needed to read the data back (such as timestamps). `sync` does it for the whole system. Without it, the kernel gives no promise about when your bytes reach the disk.

Measure the cost. The Mac C program below appends 200 small records with three strategies:

```c
#include <fcntl.h>
#include <stdio.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

static double now(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return ts.tv_sec + ts.tv_nsec / 1e9;
}

int main(void) {
    const char *rec = "record\n";
    int n = 200;
    for (int mode = 0; mode < 3; mode++) {
        int fd = open("wal.tmp", O_WRONLY | O_CREAT | O_TRUNC, 0644);
        double t = now();
        for (int i = 0; i < n; i++) {
            if (write(fd, rec, strlen(rec)) < 0) { perror("write"); return 1; }
            if (mode == 1) fsync(fd);
#ifdef F_FULLFSYNC
            if (mode == 2) fcntl(fd, F_FULLFSYNC);
#else
            if (mode == 2) fdatasync(fd);
#endif
        }
        double dt = now() - t;
        const char *name[] = {"write only", "write + fsync", "write + F_FULLFSYNC"};
        printf("%-20s %d records: %.4f s  (%.1f us each)\n", name[mode], n, dt, dt / n * 1e6);
        close(fd);
    }
    unlink("wal.tmp");
    return 0;
}
```

```text
write only           200 records: 0.0022 s  (11.0 us each)
write + fsync        200 records: 0.0116 s  (57.9 us each)
write + F_FULLFSYNC  200 records: 0.3121 s  (1560.5 us each)
```

On a Mac, plain `fsync` only pushes data to the drive and does **not** force the drive to empty its own write cache; Apple's `F_FULLFSYNC` does. It cost about 27 times more here, which is the price of a real flush. On Linux, `fsync` does request a device cache flush. On the Linux VM, 1000 writes of 100 bytes with an `fsync` after each took 0.339 s, and the same writes with one `fsync` at the end took 0.001 s. The lesson for your own code: **batch** writes and sync once per group (this is **group commit**, which databases and Kafka use).

**A crash-safe file update.** To replace a file so that a crash leaves either the complete old version or the complete new one, write to a temp file, `fsync` it, `rename` it over the target, then `fsync` the directory so the rename itself is durable:

```c
#include <fcntl.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

/* Replace "config.json" so a crash leaves either the old or the new file, never half of each. */
static int durable_replace(const char *dir, const char *tmp, const char *final, const char *data) {
    int fd = open(tmp, O_WRONLY | O_CREAT | O_TRUNC, 0644);
    if (fd < 0) return -1;
    if (write(fd, data, strlen(data)) < 0) return -1;
    if (fsync(fd) < 0) return -1;              /* 1. new bytes are on disk */
    close(fd);
    if (rename(tmp, final) < 0) return -1;     /* 2. atomic switch of the name */
    int dfd = open(dir, O_RDONLY);
    if (dfd < 0) return -1;
    if (fsync(dfd) < 0) return -1;             /* 3. the directory entry is on disk */
    close(dfd);
    return 0;
}

int main(void) {
    int rc = durable_replace(".", "config.json.tmp", "config.json", "{\"version\": 2}\n");
    printf("durable_replace returned %d\n", rc);
    char buf[64] = {0};
    int fd = open("config.json", O_RDONLY);
    read(fd, buf, sizeof buf - 1);
    printf("config.json contains: %s", buf);
    unlink("config.json");
    return 0;
}
```

```text
durable_replace returned 0
config.json contains: {"version": 2}
```

It ran correctly on macOS; a crash cannot be shown in a demo, but the order of the three steps is the whole point. Skipping step 1 is the source of the classic "zero-length file after a crash" bug.

**Lost writes and what the error means.** Write-back happens after `write()` returned, so an I/O error (a failing disk, a full thin-provisioned volume) can only be reported later, at `fsync` or `close`. Checking only the return of `write()` is not enough. The PostgreSQL documentation for `data_sync_retry` explains the consequence: on some systems, after a failed write-back the kernel may forget the dirty pages, so a second `fsync` can return success though the data was lost. PostgreSQL therefore treats an `fsync` failure as fatal (PANIC) by default and recovers from its write-ahead log. Retrying `fsync` is not a fix.

> **Pitfall:** `kill -9` does not lose page-cache data: the kernel still owns the dirty pages and will write them. Only a kernel crash, power loss or device failure does. Tests that "kill the process" do not test durability.

> **Tip:** For each critical write path, decide explicitly: what may I lose (nothing, or the last second), where is the sync point, and what happens if `fsync` fails. Databases write a **write-ahead log** and `fsync` only that, in groups, then flush the data files lazily.

::: deeper
**Database consequences.** PostgreSQL, MySQL/InnoDB, SQLite and RocksDB all follow the same pattern: append to a log, `fsync` the log at commit, update data pages lazily, and replay the log after a crash. InnoDB can avoid double caching by opening files with `O_DIRECT` (`innodb_flush_method`), so the database's buffer pool is the only cache. PostgreSQL relies on the OS page cache. Kafka's documentation tells you the opposite choice: it recommends default flush settings that disable application `fsync`, because a failed broker recovers from its replicas. The trade is explicit: durability comes from replication, not from the disk of one machine.

**Device caches and `FUA`.** A disk or SSD has its own volatile write cache. `fsync` on Linux ends with a flush request to the device (or uses forced-unit-access writes). Enterprise SSDs with power-loss-protection capacitors can acknowledge writes from cache safely; consumer drives might not. The VM's virtual disk reported `write back` for `/sys/block/vda/queue/write_cache`, meaning the guest sends flushes.

**`sync_file_range`, `msync`, `mmap`.** For memory-mapped files the dirty pages belong to the mapping; `msync(MS_SYNC)` is the `fsync` equivalent. `sync_file_range` on Linux starts write-back for a range without the metadata guarantees, and is not a durability call on its own.

**Readahead and eviction.** Sequential reads trigger readahead (128 KiB by default here, `read_ahead_kb`), which is why streaming a big file is fast. Eviction takes clean pages first; dirty pages must be written before they can be dropped. Under memory pressure a large dirty cache makes reclaim slow. `posix_fadvise(DONTNEED)` is how a process tells the kernel it has finished with a range (used above for the cold read); `vmtouch` or `fincore` show what is cached.

**Not the same as "flush" in languages.** Python's `f.flush()` and Java's `OutputStream.flush()` push user-space buffers to the kernel. They do **not** call `fsync`. Use `os.fsync(f.fileno())` in Python or `FileChannel.force(true)` in Java.

> **Interview:** "What does `fsync` do and why is it slow?" It forces the file's dirty pages and required metadata to the device and waits for the device to confirm it has made them durable, including flushing the device's write cache. It is slow because it turns an in-memory copy into a real device write and waits for it, a round trip measured in tens of microseconds on NVMe and milliseconds on disks, and because it often forces a journal commit too.

> **Interview:** "How does a database get durability and still commit thousands of transactions per second?" It appends each transaction to a sequential write-ahead log and calls `fsync` on the log only, batching many commits into one sync (group commit). Data files are updated lazily and rebuilt from the log after a crash.

> **Interview:** "A process writes data and crashes. Is the data lost?" Not if the kernel survives: the dirty pages stay in the page cache and are written later. It is lost only if the whole machine crashes or loses power before write-back or `fsync`.
:::

::: check
?? `write()` returned the full byte count. Is the data safely on disk?
No. It is in the page cache and may be flushed seconds later. Only `fsync` (or `fdatasync`, or opening with `O_SYNC`/`O_DSYNC`) gives a durability guarantee, and only if its return value is checked.

?? Why does the safe file-replace pattern need `fsync` on the temp file **and** the directory?
The file `fsync` makes the new contents durable before the rename can make them visible, so a crash never exposes an empty or partial file. The directory `fsync` makes the rename (a directory change) durable, so the new name survives the crash.

?? Why did `F_FULLFSYNC` take far longer than `fsync` in the Mac experiment?
On macOS, `fsync` hands data to the drive but does not require the drive to flush its cache, while `F_FULLFSYNC` forces a flush to permanent storage. The flush waits on the physical device, so it costs far more.
:::

::: resources
- Article: [Ensuring data reaches disk (LWN)](https://lwn.net/Articles/457667/) · what `fsync`, `fdatasync`, barriers and device caches really guarantee
- Article: [Files are hard (Dan Luu)](https://danluu.com/file-consistency/) · how file systems and applications get crash consistency wrong
- Docs: [fsync(2) man page](https://man7.org/linux/man-pages/man2/fsync.2.html) · exact semantics, including directory fsync and error behaviour
- Docs: [PostgreSQL: WAL reliability](https://www.postgresql.org/docs/current/wal-reliability.html) · how a database thinks about disk caches and `fsync`
- Docs: [Linux sysctl vm: dirty settings](https://docs.kernel.org/admin-guide/sysctl/vm.html) · what `dirty_ratio` and friends control
- Video: [The page cache, explained (Kernel Kafe)](https://www.youtube.com/watch?v=8KjulRhYfdg) · short walk-through of cached and dirty pages
- Video: [Write-ahead logs, the secret to fast databases (Ben Dicken)](https://www.youtube.com/watch?v=s3hKYMOpp3E) · why logs plus `fsync` give durable commits
:::

## Storage devices and volumes

Everything above assumed a block device that reads and writes blocks. This group looks at the real devices behind it and at the layers that turn raw devices into usable volumes. It starts with how SSDs and hard disks actually behave, then RAID for surviving a dead disk, partitions and LVM for carving and resizing space, network and distributed file systems for when the disk is on another machine, the I/O schedulers and `fio` for measuring it all, and finally snapshots and backups for when something goes wrong anyway.

The data-engineering angle is constant: a Kafka broker, a Postgres volume or a Spark shuffle disk is one of these stacks, and knowing which layer adds the latency, the failure mode or the copy is what lets you debug storage instead of guessing.

### HDD, SSD and NVMe internals: the FTL, TRIM and wear levelling

::: plain
A hard disk is a record player: to read, an arm must move to the right track and wait for the right spot to spin past, so random access is slow and sequential access is fast. An SSD has no moving parts, but flash memory has an awkward rule: you can write only to empty cells, and you can only empty a **whole large block** at once. So the SSD's controller works like a busy librarian who never rewrites a page in place. It writes the new version on a fresh page, notes the new location in a big index (the **flash translation layer**), and tidies up old pages in the background.
:::

**Hard disks.** A spinning disk has platters and a head that must **seek** to a track (a few milliseconds) and wait for **rotational latency** (about 4 ms on average at 7200 rpm). A random read therefore costs roughly 5 to 10 ms, so one disk delivers on the order of 100 to 200 random operations per second, but around 100 to 250 MB/s sequentially. Everything in classic file system design (block groups, extents, readahead, I/O scheduling) exists to turn random access into sequential access.

**Flash: the three rules.** NAND flash stores bits in cells grouped into **pages** (typically 4 to 16 KiB) and **erase blocks** (hundreds of pages, so megabytes). The rules:

1. You **read** and **program** (write) whole pages.
2. You can program a page only if it is erased (empty).
3. You can **erase** only a whole erase block, and each block survives a limited number of program/erase cycles (thousands for TLC, fewer for QLC; the exact figure varies by chip and vendor).

So "overwrite 4 KiB in place" is impossible. The drive needs a layer that hides this from the operating system.

**The flash translation layer (FTL).** The controller keeps a **mapping table** from logical block addresses (what the OS sees) to physical pages. To overwrite logical block 100, it writes the new data to any free page, updates the map, and marks the old page **invalid**. Over time erase blocks contain a mix of valid and invalid pages. **Garbage collection** picks a block with few valid pages, copies the valid ones to fresh pages, then erases the whole block. **Wear levelling** spreads program/erase cycles across all blocks so none wears out early. Free space and the controller's hidden spare area, called **over-provisioning**, give garbage collection room to work.

**Write amplification.** The amount the flash really writes divided by what the host asked to write is the **write amplification factor** (WAF). If garbage collection must move valid pages to erase a block, the drive writes more than you sent, wearing out faster and using bandwidth. The fuller the drive and the more random the writes, the worse it gets. A toy simulation shows the effect. It models a log-structured FTL with greedy garbage collection (always clean the block with the fewest valid pages), 64 pages per erase block and uniform random overwrites of every logical page, which is a hard case; real drives, and workloads with hot and cold data, do better.

```python
import random
random.seed(1)

def run(op, logical=4096, ppb=64, writes=200000):
    """Toy flash translation layer: log-structured, greedy garbage collection."""
    blocks = int(logical * (1 + op) / ppb) + 2
    valid = [set() for _ in range(blocks)]      # logical pages valid in each erase block
    where = {}                                  # logical page -> block
    free = list(range(blocks)); cur = free.pop(); used = 0
    flash_writes = 0
    def place(lp):
        nonlocal cur, used, flash_writes
        if used == ppb:
            cur = free.pop(); used = 0
        valid[cur].add(lp); where[lp] = cur; used += 1; flash_writes += 1
    def gc():
        victim = min((b for b in range(blocks) if b != cur and b not in free), key=lambda b: len(valid[b]))
        moved = list(valid[victim]); valid[victim].clear(); free.append(victim)
        for lp in moved: place(lp)
    for lp in range(logical): place(lp)          # fill the drive once
    flash_writes = 0
    for _ in range(writes):
        lp = random.randrange(logical)
        valid[where[lp]].discard(lp)
        while len(free) < 2: gc()
        place(lp)
    return flash_writes / writes

for op in (0.07, 0.15, 0.28):
    print(f"over-provisioning {op:4.0%}: write amplification = {run(op):.2f}")
```

```text
over-provisioning   7%: write amplification = 7.80
over-provisioning  15%: write amplification = 4.04
over-provisioning  28%: write amplification = 2.50
```

More spare space gives garbage collection blocks that are mostly invalid, so less copying. That is why enterprise drives reserve 20 to 30% and why a consumer SSD that is 95% full gets slower and wears faster. It is a toy model, not a benchmark of any real drive.

**TRIM (discard).** A file system that deletes a file only updates its own bitmaps; the SSD still thinks those pages hold valid data and copies them during garbage collection. **TRIM** (ATA) or **deallocate** (NVMe) lets the OS say "these blocks are unused", so the FTL can drop them. There are two ways to send it. The `discard` mount option sends it as files are deleted; the kernel documents it as off by default for ext4. A periodic **`fstrim`** (normally a systemd timer, `fstrim.timer`) sends it for all free space in one batch, which is usually preferred. The Colima VM's root has `discard` in its mount options, and the virtual disk advertises discard support (`lsblk -D` shows a 512-byte granularity and a 20 GiB maximum), which lets the VM release space in its disk image.

**NVMe.** NVMe is a protocol designed for flash, used over PCIe. A SATA disk has a single command queue of 32 entries (AHCI). NVMe lets each CPU core have its own submission and completion queues, with thousands of commands in flight and no shared lock, which is what the Linux multi-queue block layer (`blk-mq`) was built for. Latency is tens of microseconds, and one drive can deliver hundreds of thousands to millions of IOPS if you keep many requests in flight.

**Latency versus throughput.** These are different things. **Latency** is how long one request takes; **throughput** (bandwidth) is bytes per second; **IOPS** is operations per second. With **queue depth** 1 (one request at a time) performance equals 1/latency. Flash gets its high numbers by parallelism inside the drive (many chips and channels), so you must send many requests at once to see them. Measure it with a simple program. This Python script issues 20000 random 4 KiB reads with `O_DIRECT` at queue depth 1 on the VM and reports percentiles:

```python
import os, mmap, random, time
fd = os.open("/tmp/fs_demo/cache.dat", os.O_RDONLY | os.O_DIRECT)
size = os.fstat(fd).st_size
buf = mmap.mmap(-1, 4096)
random.seed(7)
lat = []
t0 = time.perf_counter()
for _ in range(20000):
    off = random.randrange(size // 4096) * 4096
    t = time.perf_counter()
    os.preadv(fd, [buf], off)
    lat.append((time.perf_counter() - t) * 1e6)
total = time.perf_counter() - t0
lat.sort()
pct = lambda p: lat[int(len(lat) * p / 100) - 1]
print(f"IOPS (queue depth 1): {len(lat)/total:,.0f}")
print("latency us: p50=%.0f p99=%.0f p99.9=%.0f max=%.0f" % (pct(50), pct(99), pct(99.9), lat[-1]))
print("bandwidth MiB/s: %.0f" % (len(lat) * 4096 / total / 2**20))
```

```text
IOPS (queue depth 1): 26,509
latency us: p50=37 p99=54 p99.9=69 max=189
bandwidth MiB/s: 104
```

This was a virtual disk on a Mac SSD, with the host cache in between, so it shows the method, not the speed of any particular drive. The pattern holds on real hardware: at queue depth 1, 4 KiB reads give a modest bandwidth (104 MiB/s here) even though the same device streams sequential data much faster. Always report latency as **percentiles** (p50, p99, p99.9): the tail matters more than the average.

> **Pitfall:** `/sys/block/vda/queue/rotational` read `1` on the VM even though the host storage is flash. Virtual disks often lie. Do not decide "SSD or HDD" from that flag inside a VM or cloud instance; benchmark instead.

> **Pitfall:** Never fill an SSD to 100%. Keep 10 to 20% free, or leave part of the drive unpartitioned, so garbage collection has room and write amplification stays low.

> **Tip:** On Linux, `lsblk -d -o NAME,ROTA,DISC-GRAN,SIZE` and `cat /sys/block/DEVICE/queue/scheduler` are quick first looks at a device. `nvme list` and `smartctl -a` (from `nvme-cli` and `smartmontools`, not installed by default) report wear and errors.

::: deeper
**SLC, MLC, TLC, QLC.** These store 1, 2, 3 and 4 bits per cell. More bits per cell means more capacity per chip and lower cost, but slower writes, lower endurance and slower reads. Many drives use part of the flash as an **SLC cache** that absorbs bursts fast, then slow down when it is full, so sustained write speed can be far below the headline figure. Benchmark with long runs.

**DRAM and power loss.** Most drives cache the FTL mapping table in DRAM. A drive without power-loss protection can lose recent acknowledged writes or mapping updates on a sudden power cut, which is one reason the durability topic warned about lying write caches. Enterprise SSDs carry capacitors to flush on power loss.

**Endurance numbers.** Vendors quote **TBW** (terabytes written) or **DWPD** (drive writes per day over the warranty). These depend on WAF: a database with small random writes has a high WAF and uses up endurance faster than the host-write numbers suggest. Log-structured storage engines (LSM trees in RocksDB, Kafka segments) write sequentially, which keeps WAF low on flash.

**Zoned and ZNS drives.** Zoned Namespaces expose the erase-block structure to the host, which must write sequentially within zones and can run its own log-structured layout, removing most of the FTL's hidden write amplification. They are used by large cloud operators and supported in the kernel.

**The NVMe queue model.** The NVMe specification allows up to 65535 I/O queues, each up to 65536 entries deep, though real drives expose far fewer. Commands go into a submission queue in host memory, the drive is told through a "doorbell" register, and it posts results to a completion queue and raises an interrupt (often one per CPU core).

> **Interview:** "Why are SSD writes slower or less predictable as the drive fills up?" Flash cannot overwrite in place. The controller must garbage-collect: copy still-valid pages out of an erase block and erase it. When the drive is nearly full, blocks hold mostly valid data, so each erase requires a lot of copying. The extra internal writes are write amplification, which reduces throughput, adds latency spikes and wears the cells.

> **Interview:** "What does TRIM do and why does it matter?" It tells the SSD which logical blocks the file system no longer uses, so the FTL can treat those pages as invalid and skip copying them in garbage collection. That lowers write amplification and keeps write speed steady. On Linux, schedule `fstrim` weekly (the `fstrim.timer` unit) or use the `discard` mount option.
:::

::: check
?? Why can't an SSD overwrite a page in place, and what does the FTL do instead?
Flash pages can be programmed only when erased, and erasing works only on a whole erase block of many pages. The FTL writes the new data to a fresh page, updates its logical-to-physical map, marks the old page invalid, and later garbage-collects blocks.

?? What is write amplification, and which two things make it worse?
It is the ratio of data written to flash over data the host wrote. It grows when the drive is nearly full (little over-provisioning) and when writes are small and random, because garbage collection has to copy more valid pages.

?? A drive shows 30 µs latency at queue depth 1. Will it deliver 33,000 IOPS at most?
No, that is only what a single outstanding request gives. An NVMe drive has many flash channels and queues, so with more requests in flight (higher queue depth) it delivers many times that, until the device or the bus saturates.
:::

::: resources
- Book: [OSTEP: Flash-based SSDs](https://pages.cs.wisc.edu/~remzi/OSTEP/file-ssd.pdf) · free chapter covering flash, the FTL, garbage collection and wear levelling
- Book: [OSTEP: Hard Disk Drives](https://pages.cs.wisc.edu/~remzi/OSTEP/file-disks.pdf) · seek, rotation and why scheduling exists
- Article: [Coding for SSDs, Part 1](https://codecapsule.com/2014/02/12/coding-for-ssds-part-1-introduction-and-table-of-contents/) · a multi-part guide to flash internals for programmers
- Article: [Solid state drive (Arch Wiki)](https://wiki.archlinux.org/title/Solid_state_drive) · TRIM, `fstrim`, alignment and scheduler advice on Linux
- Article: [Write amplification (Wikipedia)](https://en.wikipedia.org/wiki/Write_amplification) · definitions and the effect of over-provisioning
- Video: [How an SSD controller works: FTL, TRIM and wear levelling (Drawn Out Tech)](https://www.youtube.com/watch?v=WOywt56IQMw) · ten-minute animated overview
- Video: [CS162 Lecture 13: Disks and SSDs, File Systems (Berkeley, 2013)](https://www.youtube.com/watch?v=1ADOHPV8mN4) · disks and SSD performance from a university course
:::

### RAID levels and their failure modes

::: plain
RAID is like deciding how to store important papers using several filing cabinets. You can split a document across cabinets to read it faster (striping), keep two identical copies (mirroring), or keep one extra sheet that lets you reconstruct any single missing page (parity). Each choice trades speed, spare capacity and how many cabinets you can lose. But no choice helps if someone shreds a paper on purpose: all the copies are shredded too. That last point is why RAID is not a backup.
:::

**RAID** (redundant array of independent disks) combines several disks into one logical device. Three building blocks:

- **Striping**: split data into **chunks** (for example 64 KiB) placed round-robin across disks. Many disks work in parallel, so throughput rises. No redundancy.
- **Mirroring**: write every block to two or more disks. Any surviving copy serves reads.
- **Parity**: store an extra block per **stripe** (one chunk from each disk) equal to the XOR of the data chunks. XOR has a useful property: if one value is missing, XOR of all the others gives it back.

**The levels.**

| Level | Layout | Usable capacity (n disks) | Survives | Good for | Weak point |
|---|---|---|---|---|---|
| RAID 0 | Stripe | n | Nothing: one failure loses everything | Scratch space, shuffle data you can rebuild | More disks means more chances of total loss |
| RAID 1 | Mirror | n/2 (two-way) | n-1 disks (all but one) in a full mirror | Boot disks, small critical volumes | Half the capacity |
| RAID 5 | Stripe, one parity rotating | n-1 | Any 1 disk | Read-heavy bulk storage on few disks | Slow small writes, risky rebuilds on big disks |
| RAID 6 | Stripe, two parities | n-2 | Any 2 disks | Large arrays of big disks | More write cost, at least 4 disks |
| RAID 10 | Stripe of mirrors | n/2 | One per mirror pair (at best n/2 disks) | Databases and latency-sensitive writes | Half the capacity |

The figure below shows the rotating parity of RAID 5: in stripe A the parity is on disk 4, in stripe B on disk 3, and so on. Rotating it spreads the parity-update load across all disks.

[[fig:fs_raid5]]

**Parity in code.** This Python program does what a RAID 5 controller does, for one byte per disk:

```python
from functools import reduce
from operator import xor

# RAID 5 with 4 disks: 3 data blocks + 1 parity block per stripe (one byte per block here)
stripe = [0x41, 0x42, 0x43]
parity = reduce(xor, stripe)
print("data:", [hex(b) for b in stripe], "parity:", hex(parity))

# disk 1 dies: rebuild its block by XOR of all the others
survivors = [stripe[0], stripe[2], parity]
print("rebuilt disk 1:", hex(reduce(xor, survivors)), "(was", hex(stripe[1]) + ")")

# small write: read old data + old parity, write new data + new parity (4 I/Os)
old, new = stripe[1], 0x5A
new_parity = parity ^ old ^ new
print("new parity via read-modify-write:", hex(new_parity),
      "check:", hex(reduce(xor, [stripe[0], new, stripe[2]])))

# rebuild exposure: chance of at least one unrecoverable read error while reading N TB
for tb in (4, 16):
    bits = tb * 1e12 * 8
    p = 1 - (1 - 1e-14) ** bits
    print(f"reading {tb} TB at 1 error per 1e14 bits: P(>=1 URE) = {p:.2f}")
print("rebuild time at 150 MB/s for 16 TB: %.1f hours" % (16e12 / 150e6 / 3600))
```

```text
data: ['0x41', '0x42', '0x43'] parity: 0x40
rebuilt disk 1: 0x42 (was 0x42)
new parity via read-modify-write: 0x58 check: 0x58
reading 4 TB at 1 error per 1e14 bits: P(>=1 URE) = 0.27
reading 16 TB at 1 error per 1e14 bits: P(>=1 URE) = 0.72
rebuild time at 150 MB/s for 16 TB: 29.6 hours
```

The second block is the **small-write penalty**. To change one chunk on RAID 5 the controller must read the old data and old parity and write the new data and new parity: **four I/Os for one logical write**. RAID 6 needs six. RAID 10 needs two writes. This is why RAID 10 is the usual choice for databases.

**Failure modes.**

1. **Rebuild exposure.** After a disk fails, a RAID 5 array is running with no redundancy and must read **every** sector of the surviving disks to rebuild. A **URE** (unrecoverable read error) during the rebuild loses data. Using the common consumer-disk specification of one error per 10^14 bits read (enterprise disks are often specified at 10^15), reading 16 TB has roughly a 72% chance of hitting at least one. The figure is a worst-case spec-sheet calculation, and real disks usually do much better, but it is the reason RAID 6 or mirrors are advised for large disks. Rebuild time also matters: 29.6 hours at 150 MB/s for 16 TB, longer if the array is serving traffic, during which a second disk can fail.
2. **Correlated failures.** Disks bought together, from the same batch, run in the same hot chassis, age together. The second failure often comes during the stress of rebuild.
3. **The write hole.** If power fails after the data chunk of a stripe is written but before the parity is, the stripe is inconsistent, and a later rebuild can produce **wrong data** silently. Solutions: a battery-backed write cache, a journal or write-intent log (Linux `md` supports a write journal), or ZFS's copy-on-write RAID-Z.
4. **Silent corruption.** A disk returns wrong data without an error. Plain RAID cannot tell which copy is right. Checksumming file systems can.
5. **Not a backup.** RAID protects against **disk failure** only. Deleting a file, a bug, ransomware, a bad deployment or a fire affects every disk at once, and RAID happily replicates the mistake.

**Hardware, software and the tools.** A **hardware RAID** card has its own processor and usually a battery- or flash-backed cache, and presents the array as one disk. **Software RAID** is done by the operating system: Linux `md` (managed with `mdadm`), ZFS's RAID-Z, btrfs profiles, LVM's own RAID modes. Modern practice favours software RAID, because it is visible, portable between machines and not tied to a card. A typical `mdadm` session looks like this (commands only: they need spare disks and root, and this VM has no `mdadm`, so they were not run here):

```bash
# create a 4-disk RAID 5, format it, check status, and replace a failed disk
sudo mdadm --create /dev/md0 --level=5 --raid-devices=4 /dev/sd[b-e]
sudo mkfs.ext4 /dev/md0
cat /proc/mdstat
sudo mdadm --detail /dev/md0
sudo mdadm /dev/md0 --fail /dev/sdc --remove /dev/sdc
sudo mdadm /dev/md0 --add /dev/sdf
```

`/proc/mdstat` shows the array state and rebuild progress. Configure email alerts (`MAILADDR` in `mdadm.conf`), or you will not notice a degraded array until the second disk fails. On cloud VMs, network block storage (EBS, persistent disks) is already replicated by the provider, so you rarely build RAID 5 there; you may stripe several volumes (RAID 0) for throughput and rely on snapshots for protection.

> **Pitfall:** RAID 0 of four disks fails about four times as often as one disk. It is only for data you can recreate.

> **Pitfall:** A hot spare and a green status light are not a tested recovery. Practise replacing a disk, and monitor SMART and array state.

> **Tip:** Think about the whole chain: RAID handles a dead disk; a file system with snapshots handles an accidental delete; a backup to another system and location handles everything else.

::: deeper
**RAID 10 versus 01.** RAID 10 (stripe of mirrors) survives one failure per mirror pair, and a rebuild only reads the mirror partner, so it is fast and low-risk. RAID 01 (mirror of stripes) loses a whole stripe set when one disk fails and is worse. Linux `md` also offers a "raid10" mode with flexible layouts on any number of disks.

**Chunk size and alignment.** A random small read touches one disk; a large sequential read spreads across all. Choose the chunk size to match the workload, and align the file system to the stripe (`mkfs.ext4 -E stride=...,stripe_width=...`, which the kernel docs mention for RAID 5/6 in the `stripe` mount option). XFS reads the geometry automatically from `md` and LVM in most cases.

**Erasure coding.** Distributed systems (HDFS erasure coding, Ceph, object stores) generalise parity: split data into k chunks plus m coded chunks across machines, tolerate any m losses, with lower space overhead than three-way replication. The cost is CPU and network traffic on reads of damaged data and on repair.

**SSD arrays.** Parity RAID on SSDs multiplies write amplification (four I/Os per small write, each with its own WAF). Many SSD arrays therefore use mirrors, or use log-structured and CoW designs that turn small writes into full-stripe writes.

**Scrubbing.** Regular scrubs read every block to find latent errors before a rebuild needs them: `echo check > /sys/block/md0/md/sync_action` for `md`, `zpool scrub` and `btrfs scrub` for those systems. Most distributions schedule a monthly check.

> **Interview:** "RAID 5 versus RAID 10?" RAID 5 gives n-1 capacity and survives one disk, but small writes cost four I/Os and rebuild reads all surviving disks, which is slow and risky on large drives. RAID 10 gives half the capacity but survives a failure in each mirror pair, writes cost two I/Os and rebuilds copy one disk. Use RAID 10 for write-heavy and latency-sensitive databases and RAID 6 for capacity-oriented bulk storage.

> **Interview:** "Why is RAID not a backup?" It protects against hardware failure of disks, not against deletion, corruption, bugs, ransomware or site loss, because every change is replicated instantly to all members. A backup is an independent, versioned copy, ideally off-site, that you have tested restoring.
:::

::: check
?? What is the XOR property that makes RAID 5 work?
A xor B xor C = P, so any one of A, B, C or P equals the XOR of the other three. If one disk is lost, XOR of the survivors recreates its content.

?? A four-disk RAID 5 of 4 TB disks has how much usable space, and how many disks can fail?
12 TB usable (three disks' worth, one is parity), and it survives any one failure. A second failure before the rebuild finishes loses the array.

?? Name two reasons a rebuild of a big RAID 5 is dangerous.
It takes many hours during which the array has no redundancy, and it must read every sector of all surviving disks, so any unrecoverable read error or second disk failure causes data loss. Disks from one batch also tend to fail together.
:::

::: resources
- Book: [OSTEP: Redundant Arrays of Inexpensive Disks (RAIDs)](https://pages.cs.wisc.edu/~remzi/OSTEP/file-raid.pdf) · free chapter on striping, mirroring, parity and the small-write problem
- Docs: [Linux software RAID: md driver](https://docs.kernel.org/admin-guide/md.html) · the kernel's description of `md` and its sysfs controls
- Article: [RAID (Arch Wiki)](https://wiki.archlinux.org/title/RAID) · practical `mdadm` setup, monitoring and recovery
- Article: [Standard RAID levels (Wikipedia)](https://en.wikipedia.org/wiki/Standard_RAID_levels) · diagrams and failure characteristics of each level
- Video: [Lec-126: What is RAID? Levels 0, 1, 4, 5, 6 and 10 (Gate Smashers)](https://www.youtube.com/watch?v=-6sA9nHlZDc) · exam-style walkthrough of each level
- Video: [What is RAID 0, 1, 5 and 10? (PowerCert)](https://www.youtube.com/watch?v=U-OCdTeZLac) · five-minute animated overview
- Video: [CS162 Lecture 13: Disks, SSDs, File Systems (Berkeley, 2013)](https://www.youtube.com/watch?v=1ADOHPV8mN4) · reliability and RAID from a university lecture
:::

### Partitions, LVM, mounting and /etc/fstab

::: plain
A new disk is an empty field. A **partition table** draws fences that divide it into plots. A **file system** is the building put on a plot. **Mounting** connects a building to the street map (the directory tree) so people can walk in. **LVM** (logical volume manager) adds a flexible layer in between: instead of fixed fenced plots, you pool the land from several fields and carve out plots that you can later widen, shrink or move without demolishing the building. `/etc/fstab` is the list that tells the system which buildings to reconnect at every boot.
:::

**Partitions.** A **partition table** at the start of a disk records where each partition starts and how long it is. Two formats matter: **MBR** (the old one: 4 primary partitions, disks up to 2 TiB) and **GPT** (the modern one: up to 128 partitions by default, huge disks, a backup copy of the table at the disk's end, and a unique ID per partition). UEFI systems boot from GPT. You can practise on a plain file, without touching a real disk:

```bash
truncate -s 100M disk.img
printf 'label: gpt\n,30M,L\n,40M,L\n,,L\n' | sfdisk disk.img
sfdisk -l disk.img
```

```text
Disklabel type: gpt
Disk identifier: CBA0A607-182A-4283-986C-513983114069

Device      Start    End Sectors Size Type
disk.img1    2048  63487   61440  30M Linux filesystem
disk.img2   63488 145407   81920  40M Linux filesystem
disk.img3  145408 202751   57344  28M Linux filesystem
```

The first partition starts at sector 2048 (1 MiB in): this **alignment** keeps partitions on physical block boundaries, which matters for SSDs and RAID. Tools: `fdisk`, `sfdisk`, `gdisk` and `parted` on Linux; `diskutil` on macOS. A cloud VM usually has one disk with a GPT and one root partition, plus a tiny boot partition.

**Seeing your devices.** On the Colima VM:

```bash
lsblk -o NAME,SIZE,TYPE,FSTYPE,MOUNTPOINTS
```

```text
NAME     SIZE TYPE FSTYPE  MOUNTPOINTS
vda       20G disk         
├─vda1    19G part ext4    /
├─vda15   99M part vfat    /boot/efi
└─vda16  923M part ext4    /boot
vdb       40G disk         
└─vdb1    40G part ext4    /var/lib/docker
vdc     20.2M disk iso9660 /mnt/lima-cidata
```

(The real output lists several mount points for `vdb1`; one is shown.) `vda` is the whole disk, `vda1` its root partition, `vda15` the EFI system partition and `vda16` the boot partition. The `vd` prefix means a virtio disk. Names like `sda` (SATA or SCSI) and `nvme0n1p1` (NVMe namespace 1, partition 1) follow the driver.

**Mounting.** `mount DEVICE DIRECTORY` attaches a file system to a directory; `umount` detaches it. What was in the directory before is hidden while the mount is on. `findmnt` shows the tree and `mount` with no arguments lists everything. On this VM the root is:

```text
TARGET SOURCE    FSTYPE OPTIONS
/      /dev/vda1 ext4   rw,relatime,discard,errors=remount-ro,commit=30
```

Common options: `ro` or `rw`; `noatime` (do not update access time on every read, a cheap speed-up; `relatime`, the default, updates it only when needed); `nosuid`, `noexec`, `nodev` (security hardening for data volumes); `discard` (send TRIM); `errors=remount-ro` (go read-only on errors). A **bind mount** (`mount --bind /a /b`) shows a directory at a second path; containers use this to mount volumes into themselves.

On a Mac, mounting goes through `diskutil` and `hdiutil`, which attach disk images. This command created and mounted a 20 MB APFS image, then detached it:

```bash
hdiutil create -size 20m -fs APFS -volname fsdemo demo.dmg
hdiutil attach demo.dmg -nobrowse
mount | grep fsdemo
diskutil eject /Volumes/fsdemo       # hdiutil detach also works but prints a deprecation note
```

```text
/dev/disk5s1 on /Volumes/fsdemo (apfs, local, nodev, nosuid, journaled, noowners, nobrowse, mounted by you)
```

**`/etc/fstab`: what mounts at boot.** Each line has six fields: device, mount point, type, options, `dump` (legacy, use 0) and `fsck` pass order (1 for root, 2 for others, 0 to skip). The VM's own file:

```text
LABEL=cloudimg-rootfs	/	 ext4	discard,commit=30,errors=remount-ro	0 1
LABEL=BOOT	/boot	ext4	defaults	0 2
LABEL=UEFI	/boot/efi	vfat	umask=0077	0 1
```

Always identify devices by **UUID** or **label**, not `/dev/sdb1`. Names are handed out in detection order, so adding a disk or a different boot order can change which disk is `sdb`, and an fstab entry or a `mkfs` command pointed at the wrong name can wipe the wrong disk. `blkid` lists UUIDs, and `/dev/disk/by-uuid/` holds symlinks:

```text
/dev/vda1: LABEL="cloudimg-rootfs" UUID="fa7c4d0c-8766-404e-88e9-d9385ac9734c" BLOCK_SIZE="4096" TYPE="ext4" PARTUUID="b42f7b28-0777-4823-9ec1-0098926cabac"
```

An entry for a new data disk would look like `UUID=... /data ext4 defaults,noatime,nofail 0 2`. The `nofail` option lets the machine boot even if that disk is missing; without it, a missing data disk can drop a server into emergency mode. Test before you reboot: `sudo mount -a` mounts everything in fstab, and `findmnt --verify` (util-linux) checks the file for mistakes (it needs root to probe the disks; run as an ordinary user on the VM it printed a permission warning and nothing else).

**LVM.** LVM adds three concepts between disks and file systems:

- **PV** (physical volume): a disk or partition given to LVM.
- **VG** (volume group): a pool made of one or more PVs.
- **LV** (logical volume): a slice of the pool that looks like a block device (`/dev/vg0/data`) and gets a file system.

The benefits: an LV can span several disks, **grow online**, shrink (with some file systems, offline), be **moved** between disks while in use, and be **snapshotted**. A typical sequence (commands only: this VM has no LVM tools, so it was not run here, and it needs spare disks and root):

```bash
sudo pvcreate /dev/sdb /dev/sdc               # give two disks to LVM
sudo vgcreate vg0 /dev/sdb /dev/sdc           # pool them
sudo lvcreate -n data -L 100G vg0             # carve a 100 GiB logical volume
sudo mkfs.xfs /dev/vg0/data                   # put a file system on it
sudo mount /dev/vg0/data /data

# later, the file system is filling up: add 50 GiB online
sudo lvextend -L +50G -r /dev/vg0/data        # -r also grows the file system
```

`-r` (`--resizefs`) runs `resize2fs` for ext4 or `xfs_growfs` for XFS after extending the LV. Growing ext4 and XFS works mounted; shrinking ext4 needs an unmount and XFS cannot shrink. Always grow the LV **first** and then the file system, and for shrinking the reverse (file system first, then LV), or you cut off live data.

> **Pitfall:** Formatting is destructive. Before `mkfs`, run `lsblk -f` and `blkid` and check the device is the empty disk you think it is. Many outages start with `mkfs` on the wrong name.

> **Pitfall:** A bad line in `/etc/fstab` can stop a reboot. Keep an out-of-band console, use `nofail` for non-root data disks, and run `mount -a` before restarting.

> **Tip:** On a cloud VM, growing storage is usually: resize the volume in the provider's console, then `growpart` (grow the partition), then `resize2fs` or `xfs_growfs` (grow the file system), with no reboot. Name the steps in that order in an interview.

::: deeper
**Device mapper.** LVM, `dm-crypt` (LUKS encryption), multipath and Docker's old devicemapper storage driver all sit on the kernel's **device mapper**, which creates virtual block devices that remap I/O to underlying ones. `dmsetup ls` lists them. You can stack them: LUKS on LVM on RAID on disks.

**Thin provisioning.** A thin pool promises more space than exists and allocates on write, which makes snapshots cheap and over-commits storage. If the pool fills, every thin volume can fail, so monitor `lvs` (data and metadata percent) and alert early.

**LVM snapshots.** A classic LVM snapshot uses copy-on-write: when a block in the origin changes, the old block is copied into the snapshot's area first. It gives a frozen view for a consistent backup, but every write to the origin is slowed while the snapshot exists, and a snapshot that fills up becomes invalid. Thin snapshots behave better.

**Mount propagation and namespaces.** Each mount namespace has its own mount table, which is how a container sees its own file system tree. Propagation flags (`shared`, `private`, `slave`) decide whether mounts made in one namespace appear in another. This matters when you mount volumes into containers.

**systemd mount units.** systemd turns fstab lines into `.mount` units and supports `x-systemd.automount` (mount on first access) and `x-systemd.device-timeout=`. Network mounts should use `_netdev` so they wait for the network.

**Swap.** A swap partition or file appears in fstab with type `swap`. The memory section covers swapping; here note that swap on a device obeys the same UUID rule.

> **Interview:** "How do you add space to a full logical volume without downtime?" Check free extents in the volume group (`vgs`). If there are none, add a disk: `pvcreate`, `vgextend`. Then `lvextend -r -L +SIZE /dev/VG/LV`, which extends the LV and grows the mounted ext4 or XFS file system online. Verify with `df -h`.

> **Interview:** "Why use UUIDs in fstab?" Device names like `/dev/sdb1` depend on detection order and can change across reboots or when disks are added, so a name can point to a different disk. A UUID is stored in the file system itself and identifies it regardless of where it is attached.
:::

::: check
?? What are the three LVM layers and what does each represent?
PV: a physical disk or partition given to LVM. VG: a pool of one or more PVs. LV: a logical block device carved from the VG, on which you create a file system.

?? Why is it risky to write `/dev/sdb1` in `/etc/fstab`?
The name depends on the order in which the kernel detects devices, which can change after adding disks or changing boot order, so the entry could mount or format a different disk. Use `UUID=` or `LABEL=`.

?? You extend an LV from 100 GiB to 150 GiB, but `df` still shows 100 GiB. What is missing?
The file system inside the LV has not been grown. Run `resize2fs /dev/VG/LV` for ext4 or `xfs_growfs /mountpoint` for XFS, or use `lvextend -r` to do both in one step.
:::

::: resources
- Article: [LVM (Arch Wiki)](https://wiki.archlinux.org/title/LVM) · thorough, hands-on guide to PVs, VGs, LVs, resizing and snapshots
- Article: [fstab (Arch Wiki)](https://wiki.archlinux.org/title/Fstab) · field by field, with UUIDs, labels and systemd options
- Docs: [fstab(5) man page](https://man7.org/linux/man-pages/man5/fstab.5.html) · the official definition of the six fields
- Docs: [mount(8) man page](https://man7.org/linux/man-pages/man8/mount.8.html) · options, bind mounts and propagation
- Video: [Linux Logical Volume Manager (LVM) deep dive tutorial (Learn Linux TV)](https://www.youtube.com/watch?v=MeltFN-bXrQ) · a full hands-on LVM walk-through
- Video: [Why you need UUIDs in fstab (Learn Linux TV)](https://www.youtube.com/watch?v=4gHjXV5vrn4) · the risks of device names, with a demo
- Docs: [lsblk(8) man page](https://man7.org/linux/man-pages/man8/lsblk.8.html) · every column you can list for disks, partitions and mounts
:::

### Network and distributed file systems: NFS, object stores and HDFS compared with POSIX

::: plain
A local file system is your own desk drawer: instant, and nobody else touches it. A network file system is a shared filing cabinet in another room. You still open a folder by name, but every request is a walk down the corridor, and two people may look at the same folder at once. Object stores like S3 and systems like HDFS are warehouses with a very different rule book: you hand over a whole box and get a ticket, and you cannot rearrange its contents in place.
:::

**What "POSIX semantics" promises.** On a local file system the rules most programs silently rely on are:

- **Read-after-write**: once `write()` returns, any `read()` from any process sees the new data.
- **Atomic `rename`**: replacing a file by renaming a temp file over it is all-or-nothing.
- **Append with `O_APPEND`** is atomic, and writes at any offset are allowed (random writes, truncate).
- **Directories** are real, listing is consistent, and renaming a directory is one cheap operation.
- **Locks** (`flock`, `fcntl`) work between processes.
- **Permissions and timestamps** are exact.

Every distributed system relaxes some of these, because keeping them across a network costs latency and availability.

**NFS.** The **Network File System** exports a directory from a server to clients that mount it (`mount -t nfs server:/export /mnt`). Clients use ordinary system calls; the kernel turns them into RPCs. NFS version 3 is stateless; version 4 (specified in RFC 7530 and later versions) adds state, locking and stronger security. Key differences from local disks:

- **Close-to-open consistency.** Clients cache data and attributes. The guarantee is only that after client A closes a file, client B that opens it afterwards sees A's changes. Between those points a reader can see stale data for seconds (attribute cache timeouts).
- **Locking and atomicity** depend on version and mount options; `rename` is atomic on the server, but many patterns that assume strict coherence break.
- **Failures.** If the server is unreachable, processes block in uninterruptible sleep (state `D`) on a `hard` mount, and `ls` or `df` can hang. A `soft` mount returns errors instead, which can corrupt applications that do not expect I/O errors.
- **`fsync` cost.** Durability means the server has committed to its own disk, so the client waits for a network round trip plus the server's flush.
- **Permissions** travel as numeric user and group IDs unless you configure ID mapping and Kerberos, so mismatched IDs between machines show up as files owned by strangers.

Because of these, running a database or Kafka's log directory on NFS is discouraged by most vendors. Use it for shared home directories, artefacts and read-mostly data.

**Object stores (S3, GCS, Azure Blob).** An object store is a key-value store of whole objects: `PUT key`, `GET key` (optionally a byte range), `DELETE`, `LIST prefix`. There are no real directories, only keys containing `/`. The differences that trip up data engineers:

| Operation | POSIX file system | Object store |
|---|---|---|
| Append to a file | Cheap | Not possible; rewrite the whole object (some stores add special append APIs) |
| Overwrite a byte range | Cheap | Not possible; replace the entire object |
| `rename` | Atomic, O(1) | Copy then delete, so O(size) and not atomic |
| Listing a "directory" | Consistent, cheap | A prefix scan over keys, paged, slower |
| Latency per request | Microseconds | Tens of milliseconds |
| Consistency | Read-after-write | S3 has offered strong read-after-write consistency for all operations since December 2020 (announced on 1 December 2020 in the AWS blog linked below); other stores and S3-compatible systems vary, so check each |
| Locks | Yes | No, conditional writes at most |

The consistency story changed in 2020: older advice about "eventual consistency" on S3 (list-after-write surprises) is obsolete for S3 itself. The real modern hazards are **non-atomic renames** (a job that "commits" output by renaming a temp directory is neither atomic nor fast on an object store) and slow listings. That is why table formats such as Delta Lake, Apache Iceberg and Hudi add a **transaction log** or manifest files on top of object storage: commit by writing one small metadata object instead of relying on rename. Spark's committers (for example the S3A "magic" and staging committers) exist for the same reason.

**HDFS.** The Hadoop Distributed File System is designed for very large files written once and read many times, on commodity machines. A **NameNode** keeps the namespace (directories, file-to-block map) in memory; **DataNodes** store large blocks (128 MB by default in current versions) and each block is replicated (three copies by default) across machines and racks. Compared with POSIX:

- Files are **write-once with append**: no random writes.
- Huge blocks favour sequential throughput over small random access; millions of tiny files overload the NameNode's memory.
- `rename` is a fast metadata operation on the NameNode (atomic), which is what Hadoop's classic output committers rely on. That is the guarantee that an object store lacks.
- It is not mounted like a local disk (though NFS gateways and FUSE exist); applications use its own API.
- Data locality: schedulers run tasks on the machines holding the blocks.

**How the three compare.**

| | Local (ext4/XFS) | NFS | HDFS | Object store |
|---|---|---|---|---|
| Interface | POSIX | POSIX over RPC | Own API (Hadoop FileSystem) | HTTP (S3 API) |
| Random writes | Yes | Yes | No | No |
| Atomic rename | Yes | Yes (server side) | Yes | No |
| Scale | One machine | One server | Thousands of nodes | Practically unlimited |
| Failure model | Disk fails | Server or network stalls clients | Replicas or erasure coding | Managed by the provider |
| Best for | Databases, logs | Shared files | Batch analytics on-premise | Data lakes, backups |

The crash-safe recipe from the page cache topic (write a temp file, then `rename` it over the target) relies on an atomic rename. An object store has no such call: a single `PUT` replaces one object atomically, but a set of objects never changes together.

> **Pitfall:** Code that works on a laptop may silently break on an object store: `os.rename`, `flock`, appending to a log, and reading a file while another job is still writing it. Test against the real store, and prefer table formats with a transaction log.

> **Tip:** Mounting a bucket with FUSE (s3fs, gcsfuse) gives a file-like view, but every semantic problem above remains and performance is poor for small files. Use a real client library and batch I/O in large objects, for example Parquet files of 128 MB to 1 GB.

::: deeper
**NFS cache knobs.** Mount options such as `actimeo`, `noac`, `lookupcache` and `sync` trade performance for coherence. `nfsstat` shows client statistics, and `mountstats` shows per-operation latency. For read-mostly shares, long attribute caching is a big win.

**Locking and leases.** NFSv4 has leases and delegations: the server can grant a client exclusive caching rights, and recalls them if someone else opens the file. This is why NFSv4 performs better than v3 for files used by one client at a time.

**Object-store consistency in detail.** S3 now provides strong consistency for reads after writes and for list operations within one region. It still offers no multi-object atomicity and, historically, no conditional writes; newer S3 features add conditional writes (`If-None-Match`, `If-Match`) that table formats use for safe commits. Check the provider's current documentation before designing around either.

**Small files and metadata servers.** HDFS NameNode memory is roughly proportional to the number of files and blocks; a very common data-lake problem is a "small files problem" (millions of 1 MB files). The same issue hits object stores as per-request latency and listing costs. Compact files periodically.

**Other distributed file systems.** Lustre and GPFS serve HPC clusters with parallel I/O; CephFS and GlusterFS provide POSIX on top of replicated storage; EFS and FSx offer managed NFS or Lustre on the cloud; Google's GFS (the paper that inspired HDFS) relaxed consistency in ways the paper describes openly.

> **Interview:** "Why can't Spark just `rename` its output directory on S3 to commit a job?" On S3 there is no rename: it is a copy of every object followed by a delete, so it is slow, not atomic, and a failure half-way leaves partial output visible. Spark therefore uses dedicated output committers, or a table format (Delta, Iceberg, Hudi) that commits by atomically publishing a small metadata or log file.

> **Interview:** "What does NFS close-to-open consistency mean?" Clients cache, so a change made by one client is guaranteed visible to another only after the writer closes the file and the reader opens it afterwards. In between, the reader may see stale data. Applications needing stricter sharing must use locks, a different protocol, or avoid sharing.
:::

::: check
?? Name three POSIX guarantees that an object store does not give you.
Atomic, cheap rename; appending or overwriting part of an object; file locks and real directories. (Atomic multi-object updates are missing too.)

?? What is close-to-open consistency?
Changes made by one NFS client are guaranteed visible to another client only if the writer has closed the file before the other opens it. Cached attributes can hide newer data in between.

?? Why does HDFS struggle with millions of small files while an object store does not have the same memory limit?
The HDFS NameNode keeps every file and block in memory, so memory grows with the number of objects. Object stores scale metadata in the provider's backend, but small files still cost per-request latency and listing time.
:::

::: resources
- Spec: [RFC 7530: NFS version 4 protocol](https://www.rfc-editor.org/rfc/rfc7530) · the protocol itself, including state, locking and caching rules
- Book: [OSTEP: Sun's Network File System (NFS)](https://pages.cs.wisc.edu/~remzi/OSTEP/dist-nfs.pdf) · free chapter on stateless protocols, caching and consistency
- Book: [OSTEP: The Andrew File System (AFS)](https://pages.cs.wisc.edu/~remzi/OSTEP/dist-afs.pdf) · whole-file caching and callbacks, the contrast with NFS
- Docs: [HDFS architecture](https://hadoop.apache.org/docs/stable/hadoop-project-dist/hadoop-hdfs/HdfsDesign.html) · NameNode, DataNodes, blocks, replication and the write-once model
- Blog: [Amazon S3 strong read-after-write consistency (AWS)](https://aws.amazon.com/blogs/aws/amazon-s3-update-strong-read-after-write-consistency/) · the announcement that ended S3's eventual consistency caveats
- Video: [CS162 Lecture 25: Distributed Storage, NFS and AFS, Key Value Stores](https://www.youtube.com/watch?v=ROq0rGmR3GE) · Kubiatowicz on remote file systems and their semantics
- Video: [MIT 6.824 Lecture 3: GFS](https://www.youtube.com/watch?v=EpIgvowZr00) · the Google File System design that HDFS follows
:::

### I/O schedulers and benchmarking with fio

::: plain
Think of a lift in a tall building with many people pressing buttons. Taking requests strictly in order wastes trips; a smart lift reorders stops so it moves efficiently but still makes sure nobody waits forever. An **I/O scheduler** does that for disk requests. **fio** is the tool you use to measure how the whole storage stack behaves under a load you describe: how many requests per second, how fast in bytes per second, and how long the slowest requests wait.
:::

**Where the scheduler sits.** A `read()` that misses the page cache becomes a **block I/O request** (a "bio") sent to the block layer. Before it reaches the driver, the block layer can **merge** adjacent requests, **sort** them, and **dispatch** them to the device queues. On Linux today this is the **multi-queue block layer** (`blk-mq`): each CPU has a software queue and requests are mapped to hardware queues, so fast NVMe devices are not slowed by one global lock.

**The schedulers.** You choose one per device; the kernel documentation lists `none`, `mq-deadline`, `bfq` and `kyber`:

| Scheduler | Idea | Good for |
|---|---|---|
| `none` | No reordering, just dispatch | NVMe and fast SSDs, where the device does its own scheduling; virtual disks whose host already schedules |
| `mq-deadline` | Sort by position, but give each request a deadline so reads and writes cannot starve | A sensible default for SATA SSDs, HDDs, and many VMs |
| `bfq` | Budget-fair queueing: share bandwidth fairly among processes and support I/O priorities | Desktops and HDDs where interactive latency matters; costs more CPU |
| `kyber` | Targets read and write latency with simple token-based throttling | Fast devices where you want latency targets |

See and read the current choice for a device:

```bash
cat /sys/block/vda/queue/scheduler
cat /sys/block/vda/queue/iosched/read_expire /sys/block/vda/queue/iosched/write_expire
```

```text
none [mq-deadline]
500
5000
```

On the Colima VM the active scheduler is `mq-deadline` (the brackets mark it), and its deadlines are 500 ms for reads and 5000 ms for writes: reads are preferred, but a write waits at most five seconds before being forced through. To switch for experiments, as root: `echo none > /sys/block/vda/queue/scheduler` (it does not persist across boots; use a udev rule or a kernel parameter for that, and I did not change it on the VM). Other queue settings worth knowing are `nr_requests` (256 here), `read_ahead_kb` (128 here), and `rotational` (which, as seen earlier, can be wrong in a VM).

Schedulers matter less than they used to. With fast NVMe drives, the device's own queues do the work and `none` is standard. With HDDs, ordering still matters, because seeks are expensive. The bigger effects usually come from the file system, the page cache and the queue depth your application keeps.

**First look while a job runs.** `vmstat 1` works everywhere on Linux. Its `bi` and `bo` columns are blocks read in and written out per second, and `wa` is the percentage of CPU time spent waiting for I/O:

```text
 r  b   swpd   free   buff  cache   si   so    bi    bo   in   cs us sy id wa st gu
 0  0      0 4557696  86180 1078596    0    0   313   922  541    2  1  1 98  0  0  0
```

`iostat -x 1` (from the `sysstat` package, not installed on the VM) goes deeper per device: read and write operations per second, throughput, the average time requests waited (`r_await`, `w_await`), the average queue depth (`aqu-sz`) and utilisation (`%util`). A `%util` near 100% on a spinning disk means it is saturated. On NVMe it is misleading, because a device serving many requests in parallel can show 100% busy and still have headroom. Look at latency and queue depth instead. The Linux-only `/proc/diskstats` and `/sys/block/DEV/stat` hold the raw counters.

**fio: benchmarking properly.** fio (the **f**lexible **I/O** tester) generates a workload you describe and reports IOPS, bandwidth and latency percentiles. It is not installed on the Mac, the Colima VM or the container image used to write this guide, so the following command was **not run here**. It is the standard 4 KiB random-read test:

```bash
fio --name=randread --filename=/data/fio.test --size=4G \
    --rw=randread --bs=4k --iodepth=32 --numjobs=1 \
    --ioengine=libaio --direct=1 \
    --runtime=60 --time_based --group_reporting
```

What each option does:

- `--rw`: the access pattern: `read`, `write` (sequential), `randread`, `randwrite`, `randrw` (mixed, with `--rwmixread=70` for 70% reads).
- `--bs`: block size per request. Use 4k for IOPS tests, 1M for throughput tests.
- `--iodepth`: requests in flight per job (the queue depth). It only takes effect with an asynchronous engine.
- `--ioengine`: how requests are issued: `libaio` or `io_uring` on Linux for true asynchronous I/O, `psync` for plain blocking calls, `posixaio` on macOS.
- `--direct=1`: bypass the page cache (`O_DIRECT`). Without it you measure RAM, not the disk.
- `--numjobs`: parallel workers. Total in-flight requests is roughly `iodepth x numjobs`.
- `--size`, `--runtime`, `--time_based`: how big the test file is and how long to run. Run for a minute or more, because SSD caches and SLC buffers hide steady-state behaviour in short tests.
- `--fsync=1`, `--fdatasync=1`: issue a sync after every write, to mimic a database commit. This shows the real cost of durability.

Read the output like this. The following block is not real output from a machine used here; it only shows what to look for and is labelled accordingly:

Typical output (illustrative, not captured on the author's machine):

```text
randread: (groupid=0, jobs=1): err= 0: pid=1234
  read: IOPS=95.2k, BW=372MiB/s (390MB/s)(21.8GiB/60001msec)
    slat (nsec): min=..., avg=...
    clat (usec): min=..., max=..., avg=..., stdev=...
     clat percentiles (usec):
      |  1.00th=[  ...], 50.00th=[  ...], 99.00th=[  ...], 99.90th=[  ...], 99.99th=[  ...]
  lat (usec): min=..., max=..., avg=...
```

`IOPS` and `BW` are the headline numbers. `clat` is completion latency (from submission to completion); `slat` is submission time. The percentile list shows the tail: compare `50th` with `99th` and `99.99th`. A drive can have a 100 µs median and a 20 ms 99.99th percentile, and the tail is what makes a database stall. Sanity rule: by **Little's law**, `IOPS = queue depth / latency`. At depth 32 and 300 µs average latency you expect about 107k IOPS; if fio reports far less, something upstream is limiting.

You can do a crude version of the same measurement without fio. The Python script from the SSD topic (`O_DIRECT`, random 4 KiB reads, queue depth 1) printed 26,509 IOPS with p50 37 µs and p99 54 µs. Note how it agrees with Little's law at depth 1: 1 / 37 µs is about 27,000 per second.

> **Pitfall:** Benchmarking a file on a loaded machine, without `--direct=1`, on a freshly created small file, or for 10 seconds. The result measures cache, and it will not repeat. Also, never point a write test at a raw device that holds data: `--filename=/dev/nvme0n1` with a write workload destroys it.

> **Pitfall:** Comparing IOPS at different block sizes or queue depths. State all of `bs`, `iodepth`, `numjobs`, pattern and read/write mix with every number.

> **Tip:** Benchmark the way your application uses storage. Postgres's WAL is sequential small writes with `fdatasync`; a Spark shuffle is a mix of large writes and many small reads; a Kafka broker is mostly sequential appends and reads that hit the page cache. Model that, not a generic "max IOPS" number.

::: deeper
**Little's law and saturation.** In steady state, requests in flight = throughput x latency. Once the device is saturated, more queue depth only raises latency without raising throughput. Plot IOPS and p99 latency against queue depth: the knee of the curve is the sweet spot, and it is the way to size a volume.

**Cloud volumes have limits.** Provisioned volumes (EBS gp3, io2 and their equivalents) cap IOPS and throughput, and instance types cap them again. The limiting factor may be the instance, not the disk. Check the provider's documentation for the numbers, and note burst credits that run out.

**io_uring.** Linux's `io_uring` interface (since kernel 5.1) lets an application submit and collect I/O through shared ring buffers with few or no system calls. It is available as an fio engine and is covered in the next section, on I/O and high-performance I/O.

**Scheduler and cgroups.** Control groups can limit or weight I/O per container (`io.max`, `io.weight`). `io.weight` needs a scheduler that supports it (`bfq` or the `io.cost` controller). This is how a noisy neighbour is contained.

**Readahead and merges.** Sequential reads are merged and prefetched, which is why a sequential benchmark on a cold file can look great and a random one terrible on the same device. Tune `read_ahead_kb` for workloads that scan large files (higher) or random-read databases (lower).

> **Interview:** "A disk shows 100% utilisation in `iostat`. Is it saturated?" On a spinning disk, probably yes. On an SSD or NVMe device, not necessarily: `%util` only says there was at least one request in flight, and flash serves many in parallel. Check the queue size and the latency (`aqu-sz`, `r_await`, `w_await`), and compare throughput with the device's known limit.

> **Interview:** "How would you benchmark a disk for a database?" Use fio with `--direct=1`, the database's real block size and read/write mix, `fsync` or `fdatasync` on writes if the database syncs, several queue depths, a run long enough to pass cache effects, and report IOPS, bandwidth and latency percentiles (p50, p99, p99.9), not averages.
:::

::: check
?? Which I/O scheduler would you expect on an NVMe drive, and why?
`none`. An NVMe device has many hardware queues and its own controller scheduling, so extra reordering in the kernel adds CPU cost without helping.

?? A fio run shows 100k IOPS at queue depth 32. Roughly what is the average latency?
By Little's law, latency = depth / IOPS = 32 / 100,000 = 320 µs.

?? Why should a storage benchmark set `direct=1`?
It opens the test file with `O_DIRECT`, bypassing the page cache. Otherwise most requests are served from RAM and you measure memory speed.
:::

::: resources
- Docs: [fio documentation](https://fio.readthedocs.io/en/latest/fio_doc.html) · every option, engine and output field
- Docs: [Switching I/O schedulers (kernel docs)](https://docs.kernel.org/block/switching-sched.html) · the schedulers available and how to set one
- Docs: [Multi-queue block I/O (blk-mq)](https://docs.kernel.org/block/blk-mq.html) · how requests flow to hardware queues
- Article: [Linux Performance (Brendan Gregg)](https://www.brendangregg.com/linuxperf.html) · the map of Linux observability tools, with the storage and I/O diagrams
- Article: [Little's law (Wikipedia)](https://en.wikipedia.org/wiki/Little%27s_law) · the relation between queue depth, throughput and latency used above
- Video: [Linux Storage Benchmarking With FIO (Lawrence Systems)](https://www.youtube.com/watch?v=TASYaWTkg0U) · running fio jobs and reading the results
- Video: [Storage performance in 5 minutes: IOPS, latency and throughput (Charles Chow)](https://www.youtube.com/watch?v=JUrU_DOq6YM) · the three measures explained briefly
:::

### Snapshots, backups and recovering deleted data

::: plain
A snapshot is like pressing "save a copy" on a document: quick and cheap, but it lives in the same drawer, so if the drawer burns, both are gone. A backup is a photocopy stored in a different building. You need both: snapshots to undo yesterday's mistake in seconds, backups to survive the disaster. And when you have neither, recovery means hoping the bytes of a deleted file have not yet been reused.
:::

**Snapshot versus backup.**

| | Snapshot | Backup |
|---|---|---|
| What it is | A point-in-time view kept by the same storage system | An independent copy on separate storage |
| Speed to create | Instant (metadata only) | Minutes to hours |
| Space | Only the changes since | Full first, then incremental |
| Protects against | Deleting a file, a bad deployment, ransomware that cannot reach the snapshots | Disk, server, site loss, and human error in the primary |
| Fails when | The pool or volume dies | The backup itself is corrupt or untested |

A common rule is **3-2-1**: at least three copies of the data, on two kinds of media, with one copy off-site. Add "and restore it regularly". A backup you have never restored is a hope.

**How snapshots work.** Copy-on-write file systems (ZFS, btrfs, APFS) keep the old root of the block tree, so a snapshot is a pointer and costs no space until blocks diverge. LVM uses a **copy-on-write snapshot volume**: when a block in the origin is about to change, the old content is copied into the snapshot area first. Typical commands (not run here, because the VM has no LVM, ZFS or btrfs tools):

```bash
# LVM: a 5 GiB area to hold the changes while the snapshot exists
sudo lvcreate --snapshot --size 5G --name data_snap /dev/vg0/data
sudo mount -o ro /dev/vg0/data_snap /mnt/snap      # consistent view to back up
sudo umount /mnt/snap && sudo lvremove /dev/vg0/data_snap

# ZFS: create, list, roll back, clone
sudo zfs snapshot tank/data@before-upgrade
zfs list -t snapshot
sudo zfs rollback tank/data@before-upgrade
```

A snapshot is **crash-consistent**: it equals the disk at one instant, as if the power had failed then. For a database that is usually recoverable (the log replays), but for an **application-consistent** snapshot you first flush or freeze the application (`fsfreeze`, `pg_backup_start`, a database's own backup API).

On a Mac, the APFS clone used earlier is a snapshot-like tool for files, and Time Machine builds on APFS snapshots (`tmutil listlocalsnapshots /` lists local ones).

**File-level backups with rsync.** `rsync` copies only what changed (by size and modification time by default, or by checksum with `-c`). A classic trick makes each daily copy look like a full backup while storing only the changes: `--link-dest` hard-links unchanged files to the previous copy. This is the real run on the VM (rsync 3.2.8):

```bash
mkdir -p src snap
head -c 2000000 /dev/urandom > src/big.dat; echo v1 > src/note.txt
rsync -a src/ snap/day1/
sleep 2; echo v2 > src/note.txt
rsync -a --link-dest=/tmp/fs_demo/snap/day1 src/ snap/day2/
ls -li snap/*/ | grep -v total
du -sh snap
cat snap/day1/note.txt snap/day2/note.txt
```

```text
snap/day1/:
262747 -rw-rw-r-- 2 you you 2000000 Jan  1 23:13 big.dat
262748 -rw-rw-r-- 1 you you       3 Jan  1 23:13 note.txt

snap/day2/:
262747 -rw-rw-r-- 2 you you 2000000 Jan  1 23:13 big.dat
262750 -rw-rw-r-- 1 you you       3 Jan  1 23:13 note.txt
2.0M	snap
v1
v2
```

`big.dat` has the same inode (262747) and a link count of 2 in both directories: stored once. `note.txt` changed, so day 2 got a new inode, and the old day 1 version is intact. Two days cost 2.0 MB, not 4.

One real trap turned up while testing this. In the first run I changed `note.txt` from `v1` to `v2` immediately (same size, same second) and `rsync` did not pick up the change: its default quick check compares size and modification time, and both looked the same. The `sleep 2` in the script above avoids that. In real use this is rare, but it is why backups of frequently rewritten files of fixed size (database files, small state files) should use `rsync -c` or a tool that hashes content.

Note `-a` (archive: recursive, keeps permissions, times, links), the **trailing slash** on `src/` (copy the contents, not the folder), and `--delete` (remove files from the target that vanished from the source: powerful, so test with `--dry-run` first).

**Modern backup tools.** Tools such as **restic** and **borg** do **deduplicated, encrypted, versioned** backups. They split files into content-defined chunks, store each unique chunk once (even across machines and days), encrypt with a key you hold, and can send the repository to local disks, SFTP or S3-style object storage. Every backup is a full snapshot view, but costs only the new chunks. A restic session looks like this (not run here; restic is not installed):

```bash
restic -r s3:s3.amazonaws.com/my-backups init
restic -r s3:s3.amazonaws.com/my-backups backup /data
restic -r s3:s3.amazonaws.com/my-backups snapshots
restic -r s3:s3.amazonaws.com/my-backups restore latest --target /restore
restic -r s3:s3.amazonaws.com/my-backups forget --keep-daily 7 --keep-weekly 4 --prune
```

Protect the repository password: without it the backups are unreadable. For databases, prefer the database's own tooling (`pg_basebackup` with WAL archiving for point-in-time recovery; `mysqldump` or Percona XtraBackup) over copying files of a running server.

**Recovering deleted data.** `rm` only removes a name; the inode and blocks are marked free, but the bytes remain until reused. The following was run on the ext4 test image. A file containing a marker string was written with `debugfs`, deleted, and then we looked at the image:

```bash
debugfs -w -R "rm secret.txt" ext4.img
debugfs -R "lsdel" ext4.img
grep -c SECRET-MARKER-12345 ext4.img
```

```text
 Inode  Owner  Mode    Size      Blocks   Time deleted
    15      0 100664     20      1/     1 Fri Jan  1 23:11:46 2027
1 deleted inodes found.
1
```

The directory entry was gone, yet the marker text was **still in the image**: `grep` found it. `debugfs lsdel` listed the deleted inode with its size and block. That is why deleted files can sometimes be carved back, and why deleting a file is **not** a secure erase. But recovery is unreliable on modern systems: ext4 clears the extent information when it frees an inode, SSDs with TRIM may zero the blocks, and every new write may overwrite them. Rules for a real incident:

1. **Stop writing** to the file system at once. Unmount it, or remount read-only.
2. Copy the device to an image (`dd` or `ddrescue`) and work on the copy.
3. Try the tools for your file system (`extundelete`, `ext4magic`, `testdisk`, and carving tools such as `photorec` that find files by signature and lose their names).
4. Restore from snapshots or backups: the only dependable way.

To make data **unrecoverable** on purpose you need encryption with a destroyed key, a vendor secure-erase command for SSDs, or physical destruction. `shred` is unreliable on CoW file systems, journaled file systems and SSDs.

> **Pitfall:** Snapshots stored on the same pool as the data are not backups. A dead pool, a destroyed account or a ransomware with admin rights can remove both. Copy to a separate system, with a separate credential that cannot delete.

> **Pitfall:** `rsync --delete` with a wrong trailing slash or an empty source (an unmounted disk) can wipe the destination. Use `--dry-run`, and guard scripts so that they abort if the source is empty.

> **Tip:** Test restores on a schedule: restore a random file and a full system to a scratch machine, and time it. Measure the recovery time and the recovery point (how much data you lose), and write them down.

::: deeper
**Crash consistency of backups.** Copying a live database directory file by file gives a torn, inconsistent copy. Either snapshot first (LVM, ZFS, EBS snapshots), or use the database's backup mode that also archives the log needed to make the copy consistent. Cloud block snapshots are crash-consistent unless the application was quiesced.

**Incremental levels and retention.** A **full** backup copies everything; an **incremental** copies changes since the last backup of any kind; a **differential** copies changes since the last full. Restoring from incrementals needs the whole chain, so the chain must be verified. Retention policies (`--keep-daily 7`...) trade cost against how far back you can go.

**Ransomware resilience.** Use **immutable** or object-lock storage (write-once for a retention period), a separate account, and offline copies. S3 Object Lock and restic with append-only repositories serve this purpose.

**ZFS send and receive, btrfs send.** Both stream the difference between two snapshots, which is a very efficient incremental replication to another machine: `zfs send -i tank/data@mon tank/data@tue | ssh backup zfs receive pool/data`.

**Deleted but open.** A file deleted while a process holds it open is not lost yet: on Linux, copy it from `/proc/PID/fd/N` (the `(deleted)` entry seen in the first topic) before the process exits: `cp /proc/1234/fd/3 /rescue/file`.

**Point-in-time recovery.** For databases, recovery means restoring a base backup and then replaying the archived log up to the chosen moment (PostgreSQL WAL archiving, MySQL binlogs). Retain the log continuously; a base backup alone restores only to the time it was taken.

> **Interview:** "Snapshot versus backup?" A snapshot is a cheap, instant point-in-time view held by the same storage, good for quick rollback but lost if the storage fails. A backup is an independent copy on other storage, ideally off-site, that protects against hardware loss, account compromise and site disasters. You want both, and you must test restores.

> **Interview:** "You deleted a production file by mistake. What do you do?" Stop writes to that file system first, because new writes overwrite freed blocks. Check snapshots and backups, which are reliable. If the file is still held open by a process, copy it from `/proc/PID/fd`. Otherwise image the device and try recovery tools on the copy.
:::

::: check
?? What does `rsync --link-dest=PREV` do and why is it useful for backups?
Files that are unchanged relative to the `PREV` directory are hard-linked instead of copied, so each backup directory looks like a complete copy but only changed files use new space.

?? Why are snapshots on the same pool not a substitute for backups?
They share the fate of the pool: hardware failure, pool corruption, an administrator or attacker deleting the pool, or a site disaster destroys data and snapshots together.

?? After `rm`, the text of a file was still found in the disk image. What does that tell you about deletion, and what should you do right away if you want the file back?
Deletion removes the name and frees the blocks, but does not erase the bytes until they are reused. Stop writing to the file system immediately, image it, and recover from the image (or better, from a snapshot or backup).
:::

::: resources
- Docs: [restic documentation](https://restic.readthedocs.io/en/stable/) · deduplicated, encrypted backups: install, backends, restore and retention
- Docs: [rsync man page](https://man7.org/linux/man-pages/man1/rsync.1.html) · every option including `--link-dest`, `--delete` and `--dry-run`
- Docs: [OpenZFS documentation](https://openzfs.github.io/openzfs-docs/) · snapshots, clones, send and receive
- Article: [LVM snapshots (Arch Wiki)](https://wiki.archlinux.org/title/LVM#Snapshots) · how LVM snapshots work and their limits
- Article: [Files are hard (Dan Luu)](https://danluu.com/file-consistency/) · why naive file copies and updates break under failure
- Video: [Using rsync for backups (Veronica Explains)](https://www.youtube.com/watch?v=QKCIi-NxJEo) · a practical walk-through of rsync-based backups
- Video: [ZFS snapshots explained (Lawrence Systems)](https://www.youtube.com/watch?v=3J-27jm8cU8) · taking, browsing and rolling back snapshots
:::

## Wrap-up

### Cheat sheet

| Task | Command or rule |
|---|---|
| Show inode numbers and link counts | `ls -li`, `stat FILE` (GNU: `stat -c "%i %h %s" FILE`) |
| Hard link, symlink | `ln target name`, `ln -s target name` |
| Disk space versus inodes | `df -h` for blocks, `df -i` for inodes |
| Find deleted-but-open files | `lsof +L1`, or `ls -l /proc/*/fd \| grep deleted` |
| Empty a log a process still writes | `truncate -s 0 app.log` (do not `rm` it) |
| Inspect an ext4 file system | `dumpe2fs -h DEV`, `debugfs -R "stat FILE" DEV` |
| See how fragmented a file is | `filefrag -v FILE` |
| Check a file system | `e2fsck -fn DEV` (read-only); never on a mounted file system |
| Crash-safe replace of a file | write temp, `fsync` it, `rename`, `fsync` the directory |
| Make a write durable | `fsync(fd)` or `fdatasync(fd)`; on macOS use `F_FULLFSYNC` for a drive flush |
| Bypass the page cache | `O_DIRECT` (Linux, aligned buffers), `F_NOCACHE` on macOS |
| Watch dirty data | `grep -E "Dirty\|Writeback" /proc/meminfo`, `vmstat 1` |
| Tell SSD from HDD | benchmark it; the `rotational` flag can lie in a VM |
| Keep SSDs healthy | leave 10 to 20% free, run `fstrim` weekly (`fstrim.timer`) |
| RAID capacity (n disks) | RAID 0: n, RAID 1: n/2, RAID 5: n-1, RAID 6: n-2, RAID 10: n/2 |
| RAID is not a backup | keep versioned copies off the array, and test restores |
| List devices and mounts | `lsblk -f`, `findmnt`, `blkid` |
| Mount at boot safely | `UUID=... /data ext4 defaults,nofail 0 2`, then `mount -a` to test |
| Grow an LV and its file system | `lvextend -r -L +50G /dev/VG/LV` |
| Benchmark a disk | `fio --direct=1 --rw=randread --bs=4k --iodepth=32 ...`, report p50, p99, p99.9 |
| Incremental backup with hard links | `rsync -a --link-dest=PREV src/ new/` |
| Object-store caveat | no atomic rename or append; commit with a manifest or table format |

### Practice

::: try
**1. Predict the output.** Work it out before you run it. It runs on Linux and macOS.

```python
import os, tempfile

os.chdir(tempfile.mkdtemp())
with open("a", "w") as f:
    f.write("one")
os.link("a", "b")
os.symlink("a", "c")
os.remove("a")

print(os.path.exists("b"), os.path.exists("c"), os.path.lexists("c"))
print(os.stat("b").st_nlink)
with open("a", "w") as f:           # the name "a" is created again
    f.write("two")
print(open("c").read(), open("b").read())
print(os.stat("a").st_ino == os.stat("b").st_ino)
```
:::

?? Answer to 1
The program prints `True False True`, then `1`, then `two one`, then `False`. After `os.remove("a")` the data survives under the name `b` (so `exists("b")` is true and its link count drops to 1), while the symlink `c` dangles: `exists` follows it and fails, `lexists` does not follow it. Creating `a` again makes a brand new inode, so the symlink `c` now resolves to the new file ("two"), `b` still holds the old one ("one"), and the inode numbers differ.

::: try
**2. Interview task: atomic file update.** Write `atomic_write(path, data)` in Python that replaces a file so that a crash leaves either the old contents or the new contents, never a mix or an empty file. Explain each `fsync`. Test that the directory holds no stray temp file afterwards.
:::

?? A solution to 2

```python
import os, tempfile

def atomic_write(path, data: bytes):
    directory = os.path.dirname(os.path.abspath(path))
    fd, tmp = tempfile.mkstemp(dir=directory, prefix=".tmp-")   # same file system as the target
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
            f.flush()                 # Python buffer -> kernel
            os.fsync(f.fileno())      # kernel -> device
        os.replace(tmp, path)         # atomic rename over the old file
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise
    dfd = os.open(directory, os.O_RDONLY)
    try:
        os.fsync(dfd)                 # make the rename itself durable
    finally:
        os.close(dfd)

d = tempfile.mkdtemp()
p = os.path.join(d, "state.json")
atomic_write(p, b'{"offset": 1}')
atomic_write(p, b'{"offset": 2}')
print(open(p).read())
print(sorted(os.listdir(d)))
# Output:
# {"offset": 2}
# ['state.json']
```

The temp file must be in the **same directory** (same file system), because `rename` is atomic only within one file system. The first `fsync` makes the new bytes durable before the rename can expose them, which prevents the zero-length-file bug. The second `fsync` on the directory makes the rename durable. `f.flush()` moves Python's buffer to the kernel; only `fsync` moves it to the device. (On macOS, `os.fsync` does not flush the drive cache; `fcntl.fcntl(fd, fcntl.F_FULLFSYNC)` does.)

::: try
**3. Size a RAID.** A storage server has 8 disks of 12 TB. Give the usable capacity under RAID 5, RAID 6 and RAID 10. Estimate the rebuild time of one disk at 150 MB/s, and the chance of hitting at least one unrecoverable read error while rebuilding a RAID 5, using 1 error per 10^14 bits and then 1 per 10^15. Which level do you pick for a data lake node, and why?
:::

?? Answer to 3
Usable: RAID 5 is 7 x 12 = 84 TB, RAID 6 is 6 x 12 = 72 TB, RAID 10 is 4 x 12 = 48 TB. Rebuild: 12 TB / 150 MB/s = 22.2 hours at full speed (longer under load). A RAID 5 rebuild reads the 7 surviving disks, 84 TB or 6.72 x 10^14 bits. With 1 error per 10^14 bits the chance of at least one error is essentially 100% (about 6.7 errors expected), and with 1 per 10^15 it is about 49%. (These are spec-sheet worst cases, not measured failure rates, but they explain the advice.) Pick RAID 6 for capacity-oriented bulk storage, because it survives a second failure or an unreadable sector during rebuild. Pick RAID 10 if the workload is write-heavy and random. With HDFS or object-store replication above it, many teams use RAID 0 or JBOD per disk and let the software replicate.

::: try
**4. Measure group commit.** Write a script that appends 2000 records of 100 bytes to a file and calls `fsync` (a) after every record, (b) every 10 records, (c) every 100 records, and prints records per second. Explain the trend, and say what you give up by syncing less often.
:::

?? A solution to 4

```python
import os, time, tempfile

N = 2000
path = os.path.join(tempfile.mkdtemp(), "wal.log")

def run(group):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_APPEND, 0o644)
    t = time.perf_counter()
    for i in range(N):
        os.write(fd, b"x" * 100 + b"\n")
        if (i + 1) % group == 0:
            os.fsync(fd)
    os.fsync(fd)
    dt = time.perf_counter() - t
    os.close(fd)
    return dt

for group in (1, 10, 100):
    dt = run(group)
    print(f"fsync every {group:>3} records: {N / dt:>10,.0f} records/s")
```

On the author's Mac this printed 31,514, 136,542 and 246,057 records per second. Your numbers will differ (on a Mac `fsync` is cheap because it does not flush the drive cache; on Linux with a real disk the gap between the first and last line is much larger). The trend is what matters: each `fsync` is a fixed cost, so syncing once per group amortises it across many records. What you give up is the **durability window**: with a group of 100, a crash can lose up to 99 records that the program believed were written, unless you acknowledge clients only after the group's `fsync` returns. That is exactly how group commit in databases works: many transactions wait, one `fsync` covers them all, then they are all acknowledged.

### What comes next

You now know how data is named, laid out, cached, made durable and protected, from the inode to the RAID array and the backup. The next section, **I/O, devices and high-performance I/O**, follows a request further down: how the CPU talks to devices through interrupts and DMA, how a server handles thousands of connections with `epoll` and `io_uring`, and how zero-copy techniques such as `sendfile` avoid the copies you saw between the page cache and user space. The page cache, `O_DIRECT` and queue depth from this section will all come back there.
