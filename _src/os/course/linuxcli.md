This section is the daily toolkit. You met the big ideas in the previous section (a kernel, processes, files, system calls); here you learn to drive a Linux machine from a terminal, because almost every server, container, CI job and data platform you will touch is driven that way. You are a data engineer, so you already think in pipelines and filters from SQL, Python and Spark. The shell is the same idea applied to text and files: small programs, each doing one job, joined together. No Linux experience is assumed, but you should be comfortable opening a terminal on your Mac.

**What you will be able to do afterwards**

- Explain what the shell does to a command line before a program runs (quoting, expansion, globbing), and predict what `rm *.log "$dir"/*` really executes.
- Move around the Linux directory tree, know what lives in `/etc`, `/var`, `/proc` and `/dev`, and work with files, hard links, symbolic links and `find`.
- Read and set permissions (`chmod`, `umask`, setuid, setgid, sticky bit) and say why a command fails with "Permission denied".
- Build pipelines with redirection, `grep`, `sed`, `awk`, `sort`, `uniq`, `xargs` and `jq` to answer questions about log files and JSON in one line, and write regular expressions that behave the same way in `grep`, `sed` and Python.
- Write bash scripts that fail loudly and clean up after themselves, run long jobs that survive a closed terminal, and reach remote machines with SSH keys, config files, tunnels and `rsync`.

**The big picture.** The **shell** is a program that reads a line, rewrites it (expanding variables, wildcards and quotes), starts the programs you named with `fork` and `exec`, and wires their **standard streams** together. A program knows nothing about your wildcard or your pipe: it receives a list of plain words (its arguments) and three open files (standard input, standard output, standard error). Everything in this section follows from that: text is the universal interface, a file name is only a label for an inode, and a pipe is a small buffer between two running processes. Examples run on a Mac (bash 3.2 and BSD tools) and on real Linux (Ubuntu 24.04 with bash 5.2 and Debian 13 with GNU tools in Docker); where they differ, the text says so.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** Keep a scratch directory such as `~/scratch` and try every example in it. Add `set -x` to any script, or run `bash -x script.sh`, to see the exact commands the shell runs after expansion.

## The shell and the filesystem

Before pipelines and scripts you need a mental model of two things: what the shell does with the text you type, and what the directory tree looks like once you are inside a Linux machine. The shell is a translator that sits between you and the kernel; the filesystem is the shared notice board every program reads from and writes to. The topics in this group cover how lines are parsed, where things live, how files and links work, who is allowed to touch what, and how to read and edit text when no graphical editor is available.

Spend extra time on the first topic. Quoting and expansion cause more real-world shell bugs than everything else put together, and interviewers love them.

### The shell: bash vs zsh, prompts, history, globbing, quoting and expansion

::: plain
Think of the shell as a very literal personal assistant who reads your note out loud to the operating system. Before passing your note on, the assistant tidies it: it swaps `*.txt` for the list of matching files, replaces `$HOME` with your home folder, and removes the quote marks. Only then does it hand the tidied list to the program. If you do not know what the assistant changes, you cannot predict what will happen. Bash and zsh are two brands of assistant, with mostly the same habits.
:::

**What a shell is.** A shell is an ordinary program that reads commands and runs them. Its **prompt** is the text it prints while waiting (the string comes from the variable `PS1` in bash and `PROMPT` in zsh). The two you will meet are:

| | bash | zsh |
|---|---|---|
| Where | Default on most Linux servers (Ubuntu 24.04 ships bash 5.2) | Default login shell on macOS since Catalina |
| On your Mac | `/bin/bash` is version 3.2, frozen for licence reasons | `zsh 5.9` on this machine |
| Config files | `~/.bashrc`, `~/.bash_profile` | `~/.zshrc`, `~/.zprofile` |
| Arrays start at | 0 | 1 |
| Unmatched glob | passes the pattern through unchanged | error: `no matches found` |
| Unquoted `$var` with spaces | split into several words | kept as one word |

Scripts should name the shell they need in the first line: `#!/usr/bin/env bash` for bash, `#!/bin/sh` for the plain POSIX shell (on Debian and Ubuntu that is `dash`, a small fast shell without bash extras). Check what you are running with `echo $0`. Note that `$SHELL` is your *login* shell, not necessarily the one running now.

**Commands are words.** A line such as `grep -n error app.log` is split into words: the first is the command, the rest are its arguments. The shell decides what the command is in this order: alias, function, builtin (code inside the shell itself, such as `cd`), then an executable found by searching the folders in `PATH`. `type` tells you which:

```bash
type cd pwd ls
# Output on the Mac (bash 3.2):
# cd is a shell builtin
# pwd is a shell builtin
# ls is /bin/ls
```

`cd` must be a builtin: a child process cannot change its parent's directory.

**Quoting, in three flavours.** Quotes stop the shell rewriting things. Try these (output is from bash 3.2 on the Mac):

```bash
name="Asha Rao"
echo $name          # Asha Rao   (two words, joined by echo)
echo "$name"        # Asha Rao   (one word)
echo '$name'        # $name      (single quotes: nothing is expanded)
echo "today is $(echo Friday)"   # today is Friday
echo a\ b           # a b        (backslash quotes one character)
```

Single quotes keep everything literal. Double quotes allow `$variable`, `$(command)` and `$((arithmetic))` but stop wildcards and word splitting. An unquoted variable is split on spaces and then globbed, so `rm $file` with `file="my report.txt"` tries to delete two files called `my` and `report.txt`.

> **Pitfall:** Always write `"$var"` and `"$@"`, with the quotes. The rare case where you want splitting is better handled with an array (see the scripting topic).

**Expansion, in order.** Before running anything, bash applies these steps left to right (this is the documented order in the bash manual):

[[fig:linuxcli_expansion]]

Here they are with real output:

```bash
echo {1..3}.log          # 1.log 2.log 3.log        (brace expansion)
echo {a,b}_{x,y}         # a_x a_y b_x b_y
f=report.tar.gz
echo "${f%.gz}"          # report.tar    remove shortest suffix match
echo "${f%%.*}"          # report        remove longest suffix match
echo "${f#*.}"           # tar.gz        remove shortest prefix match
echo "${f##*.}"          # gz            remove longest prefix match
echo "${#f}"             # 13            length
echo "${undefined:-fallback}"   # fallback   default if unset or empty
echo $((7*6)) $((17%5))  # 42 2          arithmetic
```

**Globbing** (filename expansion) is done by the shell, not by the program. In a folder holding `a.txt`, `b.txt` and `my file.txt`, `echo *.txt` prints `a.txt b.txt my file.txt`, and `ls *.txt` really receives three arguments. A pattern that matches nothing is left as it is in bash (`echo *.nomatch` prints `*.nomatch`), but zsh stops with `zsh: no matches found: *.nomatch`. The common wildcards are `*` (any string), `?` (one character), `[abc]` and `[0-9]` (one of a set); a leading dot hides a file from `*`.

The most famous loop bug, shown in that folder:

```bash
for x in $(ls *.txt); do echo "[$x]"; done
# [a.txt]
# [b.txt]
# [my]
# [file.txt]
for x in *.txt; do echo "[$x]"; done
# [a.txt]
# [b.txt]
# [my file.txt]
```

Loop over a glob, never over the output of `ls`.

**History and the prompt.** Bash keeps commands in memory and writes them to `~/.bash_history` when it exits (zsh uses `~/.zsh_history` if configured). `Ctrl-R` searches backwards as you type, `!!` repeats the last command, `sudo !!` reruns it with sudo, and `!$` is its last argument. Set `HISTSIZE` and `HISTCONTROL=ignoredups` in `~/.bashrc` to keep the file useful. Keep secrets out of your history: a command such as `export TOKEN=...` stays on disk.

> **Tip:** `Ctrl-A` and `Ctrl-E` jump to the start and end of the line, `Ctrl-W` deletes a word, `Ctrl-L` clears the screen, `Ctrl-C` interrupts, `Ctrl-D` ends input (exits a shell at an empty prompt), and `Tab` completes names. These work in both shells.

**Startup files.** A *login* shell (your first shell after logging in over SSH; Terminal.app on a Mac also starts one by default) reads the login file; an *interactive non-login* shell reads the rc file. For bash that is `~/.bash_profile` (or `~/.profile`) and `~/.bashrc`. The usual trick is a line in `~/.bash_profile` that sources `~/.bashrc`, so that both kinds behave the same. For zsh put environment settings in `~/.zprofile` and interactive settings (aliases, prompt) in `~/.zshrc`.

::: deeper
**Word splitting and `IFS`.** After expansion, unquoted results are split on the characters in `IFS` (internal field separator), which defaults to space, tab and newline. Setting `IFS=,` in front of a `read` makes `read` split CSV fields; that is how `while IFS=, read -r name age` works. Bash 3.2 and bash 5 behave the same here; zsh differs by not splitting unquoted variables at all (`n="a b"; for x in $n` gives one iteration in zsh and two in bash, as tested).

**`[[ ]]` against `[ ]`.** `[` is an ordinary command (often also a builtin) that happens to be named `[`, so `[ $s = "a b" ]` with an unquoted `s="a b"` becomes `[ a b = "a b" ]` and fails with `[: too many arguments`. `[[ ... ]]` is a bash keyword with its own parser, so it does not split or glob its variables, and it supports `==` patterns, `=~` regular expressions and `&&` inside. It is not POSIX: use `[ ]` when a script must run under `sh`.

**Command substitution.** `$(cmd)` runs `cmd` in a subshell and replaces itself with the output, with trailing newlines removed. Backticks do the same but do not nest cleanly; prefer `$()`.

**Aliases, functions, builtins.** An alias is a text replacement, only active in interactive shells unless you enable it. A function is the right tool when you need arguments. `command ls` skips aliases and functions; `\ls` does too.

**Why bash 3.2 on a Mac.** Apple stopped at bash 3.2 (2007) because later bash versions are licensed under GPLv3. That is why scripts using associative arrays (`declare -A`), `${var^^}` or `mapfile` fail on the Mac with errors such as `declare: -A: invalid option`, although they run on Linux. Install a newer bash with Homebrew if you need one, and always test with the shell the production machine has.

> **Interview:** "What happens when you type `ls *.txt` and press Enter?" The shell tokenises the line, expands `*.txt` against the current directory (sorted, hidden files excluded), and only then forks a child that `exec`s `ls` with the matched names as separate arguments. `ls` never sees the asterisk. If nothing matches, bash passes the literal `*.txt`, so `ls` reports that file as missing.

> **Interview:** "Single quotes versus double quotes?" Single quotes preserve every character literally. Double quotes preserve most characters but still expand `$var`, `$(cmd)`, `$((expr))` and backslash escapes, and they prevent word splitting and globbing of the result.

> **Interview:** "Why is `cd` a builtin but `ls` is not?" A child process cannot change the working directory of its parent, so `cd` must run inside the shell process itself. `ls` only reads, so it can run as a separate program.
:::

::: check
?? What does `"${f%%.*}"` give when `f=report.tar.gz`?
`report`. `%%` removes the longest suffix that matches `.*`, which is everything from the first dot.

?? Why does `for x in $(ls)` break on a file called `my file.txt`?
The output of `$(ls)` is unquoted, so the shell splits it on whitespace into `my` and `file.txt`. Loop over the glob instead: `for x in *; do ...; done`.

?? What is different about `echo *.nomatch` in bash and zsh?
Bash prints the pattern unchanged because it matched nothing. Zsh aborts the command with `no matches found`.
:::

::: resources
- Video: [Lecture 1: Course Overview + The Shell (2020)](https://www.youtube.com/watch?v=Z56Jmr9Z34Q) · MIT Missing Semester on the shell, quoting and pipes
- Docs: [Bash Reference Manual: Shell Expansions](https://www.gnu.org/software/bash/manual/html_node/Shell-Expansions.html) · the official order of expansions
- Article: [Bash Guide: Quotes](https://mywiki.wooledge.org/Quotes) · Greg's Wiki, the clearest page on quoting
- Article: [Bash Pitfalls](https://mywiki.wooledge.org/BashPitfalls) · the mistakes that bite everyone, with fixes
- Docs: [Zsh Manual](https://zsh.sourceforge.io/Doc/Release/zsh_toc.html) · reference for the macOS default shell
- Book: [The Linux Command Line](https://linuxcommand.org/tlcl.php) · William Shotts, free to read online
- Lab: [explainshell](https://explainshell.com/) · paste a command and see each part explained from the man pages
:::

### The filesystem hierarchy: /etc, /var, /usr, /proc, /dev and /tmp

::: plain
Imagine a huge office building with a standard floor plan that every company agrees on: reception on floor 1, archives in the basement, the boiler room always in the same place. The Linux directory tree works like that. There is a single root `/`, and by long-standing convention each top-level folder has one purpose, so an engineer can walk into any Linux server and find the settings, the logs and the programs without a map. Some "folders" are even windows into the running kernel rather than real storage.
:::

**One tree.** Linux has a single directory tree starting at `/` (root). There are no drive letters: other disks and partitions are **mounted** onto a folder (for example a data disk on `/data`). `/` is the root directory; `/root` is the home of the user called root; `~` means your own home, such as `/home/asha` on Linux or `/Users/asha` on a Mac. The **Filesystem Hierarchy Standard** (FHS) describes the layout, and systemd-based distributions follow it closely.

**The top level on a real machine** (the Ubuntu 24.04 VM used for these examples; `ls -l /` trimmed):

```text
lrwxrwxrwx  1 root root    7 Apr 22  2024 bin -> usr/bin
drwxr-xr-x  5 root root 4096 May 21  2026 boot
drwxr-xr-x 16 root root 4020 Jan  1 20:05 dev
drwxr-xr-x 72 root root 4096 Jan  1 20:05 etc
lrwxrwxrwx  1 root root    7 Apr 22  2024 lib -> usr/lib
dr-xr-xr-x 183 root root    0 Jan  1 20:05 proc
drwx------  3 root root 4096 Jun  3  2026 root
drwxr-xr-x 23 root root  660 Jan  1 20:05 run
lrwxrwxrwx  1 root root    8 Apr 22  2024 sbin -> usr/sbin
dr-xr-xr-x 13 root root    0 Jan  1 20:05 sys
drwxrwxrwt 10 root root 4096 Jan  1 22:58 tmp
drwxr-xr-x 11 root root 4096 May 21  2026 usr
drwxr-xr-x 12 root root 4096 Dec 31 02:36 var
```

Notice that `/bin`, `/lib` and `/sbin` are symbolic links into `/usr` (the "merged-usr" layout, standard on current Ubuntu, Debian and Fedora), and that `/proc` and `/sys` show size 0 because they are not stored on disk.

| Directory | What lives there | Data engineer's reason to care |
|---|---|---|
| `/etc` | System-wide configuration, plain text files | `/etc/hosts`, `/etc/fstab`, `/etc/ssh/sshd_config`, service configs |
| `/var` | Data that changes: `log`, `lib`, `cache`, `spool`, `tmp` | `/var/log` for logs; `/var/lib` holds databases and Docker data; fills up first |
| `/usr` | Installed programs and libraries (`/usr/bin`, `/usr/lib`, `/usr/share`) | `/usr/local` is where you put your own installs |
| `/bin`, `/sbin`, `/lib` | Links to `/usr/bin`, `/usr/sbin`, `/usr/lib` on modern systems | Explains why `which ls` says `/usr/bin/ls` |
| `/home` | One folder per user | Your code and dotfiles |
| `/root` | Home of the root user | Not inside `/home` on purpose |
| `/tmp` | Scratch space for anyone; may be wiped at reboot | Sticky bit set (the `t` in `drwxrwxrwt`) |
| `/opt` | Self-contained third-party software | Some vendors install here |
| `/srv` | Data served by this machine | Rarely used |
| `/dev` | Device files | `/dev/null`, `/dev/zero`, disks such as `/dev/nvme0n1` |
| `/proc` | Kernel view of processes and settings | `/proc/meminfo`, `/proc/<pid>/...` |
| `/sys` | Kernel view of devices and cgroups | `/sys/class/net`, `/sys/fs/cgroup` |
| `/run` | Runtime state since boot: pid files, sockets | A `tmpfs` (memory-backed) mount |
| `/boot` | Kernel, initramfs and bootloader files | A full `/boot` blocks kernel updates |
| `/mnt`, `/media` | Conventional places to mount disks | |

On a Mac the layout is different (`/Users`, `/Applications`, `/Library`, `/System`, `/private/etc`), but `/usr`, `/bin`, `/etc`, `/tmp` and `/var` exist, so many habits carry over.

**Everything is a file.** Unix gives files, directories, devices and many kernel facilities the same interface: open, read, write, close. That is why the same tools work on all of them. Three special files you will use daily:

```bash
ls -l /dev/null /dev/zero /dev/urandom
# crw-rw-rw- 1 root root 1, 3 Jan  1 20:05 /dev/null
# crw-rw-rw- 1 root root 1, 9 Jan  1 20:05 /dev/urandom
# crw-rw-rw- 1 root root 1, 5 Jan  1 20:05 /dev/zero
```

The leading `c` means a character device. `/dev/null` swallows everything written to it and reads as empty (`command > /dev/null` discards output); `/dev/zero` reads as endless zero bytes; `/dev/urandom` gives random bytes.

**`/proc`: the kernel as files.** Every running process has a folder `/proc/<pid>`, and `/proc/self` means "the process reading it". Reading these files asks the kernel directly; nothing is stored. On the VM:

```bash
head -3 /proc/meminfo
# MemTotal:        6053352 kB
# MemFree:         5190624 kB
# MemAvailable:    5660260 kB
cat /proc/loadavg
# 0.00 0.00 0.00 1/160 5881
ls -l /proc/self/fd       # the open files of the ls process itself
```

`/proc/meminfo` shows memory, `/proc/loadavg` the load averages plus running and total tasks, `/proc/<pid>/cmdline` a process's arguments, `/proc/<pid>/fd` its open files. Tools such as `ps`, `top` and `free` just read these files. macOS has no `/proc`; use `ps`, `top` and `vm_stat` there.

> **Pitfall:** `/proc` and `/sys` are not on disk: a process that writes to the wrong file in them can change kernel behaviour, and `du` on them is meaningless. Read them freely, write to them only when a guide says exactly what to write.

> **Tip:** `df -h /path` shows which mount a path lives on and how full it is; `findmnt` (Linux) shows the whole mount tree; `du -sh /var/* 2>/dev/null | sort -h` finds which folder under `/var` is big.

::: deeper
**Merged `/usr`.** Historically `/bin` held essentials for single-user boot and `/usr/bin` held the rest, because early disks were small. Modern distributions merged them: `/bin` is a symlink to `usr/bin`. This also lets one read-only `/usr` hold all software, which matters for containers and image-based systems.

**Virtual filesystems.** `proc`, `sysfs`, `devtmpfs`, `tmpfs` and `cgroup2` are kernel-provided filesystems with no disk behind them. `mount` lists them. `tmpfs` lives in RAM (and swap), so big files in `/run`, or in `/tmp` on systems where it is a tmpfs, consume memory. On the Ubuntu 24.04 VM, `df -h /tmp /run` showed `/tmp` on the root disk (`/dev/root`) and `/run` on a `tmpfs`; other distributions choose differently.

**Kernel versions.** The kernel you run depends on the distribution. The Ubuntu 24.04 VM used here runs 6.8.0. On 1 January 2027, kernel.org listed 7.4 as the latest stable release and the longterm branches 6.18, 6.12, 6.6 and 6.1 (5.15 and 5.10 were marked end of life). The kernel changes independently of the user-space layout described above.

**Device files.** Each device file has a *major* number (which driver) and a *minor* number (which device): `1, 3` above is major 1 (memory devices), minor 3 (`null`). Block devices (`b`, disks) are read in blocks; character devices (`c`) are streams. Modern systems create these dynamically via `udev`.

> **Interview:** "What is the difference between `/etc` and `/var`?" `/etc` holds static configuration that an administrator edits; `/var` holds variable data that programs write while running: logs, databases, caches, mail queues. Back up `/etc` for the settings and `/var/lib` for state.

> **Interview:** "What is `/proc`?" A virtual filesystem the kernel generates on demand. Reading `/proc/<pid>/status` or `/proc/meminfo` returns live information; no data is stored on disk. Tools like `ps`, `top` and `lsof` are built on it.
:::

::: check
?? Where would you look first for a service's log files and for its configuration?
Logs usually go in `/var/log` (or the systemd journal, read with `journalctl`); configuration in `/etc`, often in a folder named after the service.

?? Why does `ls -l /` show `/proc` with size 0 and `dr-xr-xr-x`?
It is a virtual filesystem produced by the kernel, not stored on disk, so it has no size and is read-only to normal users for its directory structure.

?? What does `echo hi > /dev/null` do?
It runs successfully and discards the output: `/dev/null` accepts any write and throws the data away.
:::

::: resources
- Spec: [Filesystem Hierarchy Standard 3.0](https://refspecs.linuxfoundation.org/FHS_3.0/fhs/index.html) · the standard itself, short and readable
- Docs: [hier(7) man page](https://man7.org/linux/man-pages/man7/hier.7.html) · description of the filesystem hierarchy
- Docs: [proc(5) man page](https://man7.org/linux/man-pages/man5/proc.5.html) · every file in `/proc` explained
- Video: [The Linux Filesystem Explained for Absolute Beginners](https://www.youtube.com/watch?v=h8amaZ3iKZE) · That DevOps Guy, 20-minute tour
- Article: [Arch Wiki: File systems](https://wiki.archlinux.org/title/File_systems) · clear reference on mounts, types and tools
- Docs: [The Linux kernel archives](https://www.kernel.org/) · current stable and longterm kernel versions
- Book: [The Linux Command Line, chapter "Navigation"](https://linuxcommand.org/tlcl.php) · free, with exercises
:::

### Working with files: copy, move, links (hard vs symbolic), find and locate

::: plain
A file name is like a label on a drawer; the contents are in the drawer itself. You can stick two labels on one drawer (a **hard link**), or write a note that says "see the drawer labelled X" (a **symbolic link**). If you throw away the note's target label, the note now points at nothing; but as long as any label remains on the drawer, its contents are safe. `find` is the tool that walks every drawer in a cabinet and picks the ones matching your description.
:::

**The everyday commands.** `cp src dst` copies, `mv src dst` moves or renames, `rm` deletes, `mkdir -p a/b/c` creates a chain of directories without complaining if they exist, `touch f` creates an empty file or updates its time. There is **no trash can** on the command line: `rm` unlinks at once.

```bash
cp -a proj proj2      # -a: archive, recurse and keep permissions, times and links
mv proj2 proj3        # a rename; on the same filesystem it is instant
rm -r dir             # remove a directory tree; add -f to skip prompts
```

> **Pitfall:** `rm -rf $DIR/` with an empty or unset `DIR` becomes `rm -rf /`. Quote it, and in scripts use `${DIR:?}` so the script stops when the variable is empty: `rm -rf "${DIR:?}/"`. Modern GNU `rm` refuses `/` itself, but not `/home` or `~`.

`cp -r dir1 dir2` behaves differently if `dir2` already exists (copies *into* it). When in doubt use `cp -a dir1/. dir2/`, or `rsync -a dir1/ dir2/` (see the SSH topic).

**Names, inodes and links.** On a Linux filesystem each file is stored in an **inode**: a record holding the owner, permissions, size, timestamps and where the data blocks are. It does *not* contain the name. A directory is a list of (name, inode number) pairs. Look at it:

[[fig:linuxcli_inode]]

```bash
echo "hello" > a.txt
ln a.txt hard.txt          # hard link: a second name for the same inode
ln -s a.txt soft.txt       # symbolic link: a new small file that stores a path
ls -li
# 825198 -rw-r--r-- 2 root root 6 Jan  1 17:28 a.txt
# 825198 -rw-r--r-- 2 root root 6 Jan  1 17:28 hard.txt
# 825199 lrwxrwxrwx 1 root root 5 Jan  1 17:28 soft.txt -> a.txt
```

(Inode numbers differ on your machine; the point is that `a.txt` and `hard.txt` share one.) The number before the owner in `ls -l` is the **link count**: 2 for the hard-linked pair. Now change the file through one name, then delete the other:

```bash
echo more >> hard.txt; cat a.txt      # hello, then more
rm a.txt
cat hard.txt                          # hello, more  (the data is still there)
cat soft.txt                          # cat: soft.txt: No such file or directory
```

The data lives until the *last* name is gone and no process has it open. The symlink broke because it stores the text `a.txt` and looks that name up every time, and the name no longer exists.

| | Hard link | Symbolic link |
|---|---|---|
| What it is | Another directory entry for the same inode | A separate file whose content is a path |
| Survives deleting the original name | Yes | No (becomes a dangling link) |
| Can cross filesystems | No | Yes |
| Can point to a directory | No (not for ordinary users) | Yes |
| Command | `ln target name` | `ln -s target name` |

`rm` on a file only removes one name and decrements the link count; the kernel frees the inode when the count is zero and nobody holds the file open. That is why a deleted log file can keep filling the disk while a process still writes to it (covered in the sysadmin section).

`mv` within one filesystem only rewrites directory entries, so the inode is unchanged and a huge file "moves" instantly:

```bash
touch q; stat -c %i q; mv q r; stat -c %i r     # GNU stat: the same number twice
```

Between filesystems `mv` must copy and then delete.

**`find`: walk the tree and filter.** `find START EXPRESSION` tests every entry under `START`. All of these ran on GNU `find` 4.10 in a small project tree:

```bash
find proj -name '*.py'                      # by name (quote the pattern!)
find proj -type f -size +1M                 # regular files bigger than 1 MiB
find proj -mtime -1 -type f                 # modified in the last 24 hours
find proj -maxdepth 1                       # do not recurse
find proj -type f -name '*.log' -exec ls -l {} +
find proj -type f -name '*.log' -delete     # remove matches
find proj -type f -name '*.py' -print0 | xargs -0 ls
```

`-exec cmd {} +` passes many files to one command (fast); `-exec cmd {} \;` runs once per file. `-print0` with `xargs -0` handles names containing spaces or newlines safely. Combine tests with `-and` (implicit), `-or` and `!`, using escaped parentheses `\( ... \)` for grouping. The classic data-engineer use: `find /data -type f -name '*.tmp' -mtime +7 -print` to see what a cleanup job *would* delete, and only then add `-delete`.

> **Pitfall:** Without quotes, `find . -name *.py` lets the shell expand `*.py` in the current directory first, so `find` sees a fixed name and usually returns nothing. Quote the pattern.

**`locate` and `fd`.** `locate name` searches a prebuilt database of all paths (refreshed by `updatedb`, typically nightly), so it is instant but can be stale and can miss new files. `fd` is a newer, faster and friendlier alternative to `find` (for example `fd -e py` for all Python files); it is a separate install (`brew install fd`), so not every server has it, while `find` is everywhere.

> **Tip:** `stat file` prints inode, link count, size, permissions and all three timestamps. Its format differs: GNU `stat -c '%i'` on Linux, BSD `stat -f '%i'` on macOS.

::: deeper
**Directory link counts.** A directory's link count is 2 plus its number of subdirectories: one entry in its parent, one `.` inside itself, and one `..` in each subdirectory. In the test tree, `proj` (with `src` and `logs`) reported 4. This is also why hard links to directories are forbidden: they could create loops that `find` and `fsck` cannot untangle.

**Three timestamps.** `mtime` changes when the contents change, `ctime` when the inode changes (permissions, owner, link count, or content), `atime` when read (mostly relaxed by mount options such as `relatime`). No timestamp records the creation time portably (ext4 and some others have a "birth" time visible via `stat`). `find -mtime +7` means "modified more than 7 *full days* ago" because the tool rounds down.

**Deleted but open.** `unlink` removes a name; the inode survives while any process holds a file descriptor. `ls -l /proc/<pid>/fd` shows such files as `(deleted)`. You can recover the data by copying from `/proc/<pid>/fd/N`. Running out of inodes (`df -i`) is a separate failure from running out of space, and many tiny files cause it.

**Copy-on-write copies.** On filesystems such as btrfs, XFS (with reflinks) and APFS, `cp --reflink=auto` (GNU) or `cp -c` (macOS) creates a copy that shares data blocks until one side changes, so copying a 50 GB file takes a moment.

**Atomic replace.** The safe way to update a file that others read is to write a temporary file in the *same directory* and `mv` it over the original. `rename` within a filesystem is atomic, so readers see the old or the new file, never half of one.

> **Interview:** "Hard link versus symbolic link?" A hard link is another name for the same inode, so it shares data and survives deletion of the other name, but cannot cross filesystems. A symlink is a separate file holding a path; it can cross filesystems and point at directories but dangles if the target is removed.

> **Interview:** "You deleted a 20 GB log file but `df` still shows the disk full. Why?" A process still has the file open, so the inode and its blocks stay allocated even though the name is gone. Find it with `lsof +L1` or `ls -l /proc/*/fd | grep deleted`, then restart the process or truncate via its descriptor (`: > /proc/PID/fd/N`).

> **Interview:** "What does `find -exec` do differently with `+` and `\;`?" `\;` starts the command once per file; `+` batches many files into each invocation, like `xargs`, which is much faster for big trees.
:::

::: check
?? After `ln a.txt b.txt`, what happens to `b.txt` if you run `rm a.txt`?
Nothing: both names pointed to the same inode, and the data stays until the last name is removed. `b.txt` still has the full content.

?? Why can a hard link not span two filesystems?
A hard link is a directory entry pointing to an inode number, and inode numbers only mean something inside one filesystem. Use a symbolic link instead.

?? Write a `find` command that lists regular files under `/data` larger than 100 MB.
`find /data -type f -size +100M`
:::

::: resources
- Video: [Unix/Linux Files Explained: what is an inode?](https://www.youtube.com/watch?v=ScDv02ff8oc) · You Suck at Programming, hard links, symlinks and inodes in depth
- Video: [Linux Crash Course: The find command](https://www.youtube.com/watch?v=skTiK_6DdqU) · Learn Linux TV, practical find recipes
- Docs: [GNU findutils manual](https://www.gnu.org/software/findutils/manual/) · every test and action in `find`
- Docs: [inode(7) man page](https://man7.org/linux/man-pages/man7/inode.7.html) · what an inode stores and the meaning of each timestamp
- Article: [Arch Wiki: Core utilities](https://wiki.archlinux.org/title/Core_utilities) · short notes on `cp`, `mv`, `ln`, `find` and friends
- Repo: [sharkdp/fd](https://github.com/sharkdp/fd) · the modern `find` alternative, with examples
- Blog: [Julia Evans: Bash scripting quirks and safety tips](https://jvns.ca/blog/2017/03/26/bash-quirks/) · short, practical notes on quoting and safe habits; the same advice applies when you use `find`
:::

### Permissions: users, groups, chmod, umask, setuid, setgid and the sticky bit

::: plain
Every file has a small sign on its door: who owns it, which group may come in, and what everybody else may do. The sign lists three privileges (look, change, enter or run) for each of three audiences (the owner, the owner's group, all others). `chmod` rewrites the sign. The **umask** is the default rule a new file gets when it is created, and three special stickers (setuid, setgid, sticky) handle awkward shared-folder and "run with someone else's rights" cases.
:::

**Users and groups.** Every process runs as a user ID (UID) and group IDs (GIDs); names like `asha` are labels from `/etc/passwd` and `/etc/group`. `id` shows yours (`uid=1000 gid=1000 groups=1000` for a typical first user in a container). UID 0 is **root**, the superuser, for whom the permission checks below are skipped. `sudo cmd` runs one command as root if `/etc/sudoers` allows it.

**The nine bits.** `ls -l` shows a 10-character mode such as `-rw-r-----`: a type (`-` file, `d` directory, `l` link), then read/write/execute for **owner**, **group** and **others**. The kernel checks them in that order and uses the *first class that matches*: if you own the file, only the owner bits apply, even if "others" has more rights.

[[fig:linuxcli_perm]]

| Bit | On a file | On a directory |
|---|---|---|
| `r` (4) | Read the contents | List the names inside (`ls`) |
| `w` (2) | Modify the contents | Create, delete and rename entries inside |
| `x` (1) | Run as a program | **Enter** the directory and reach files by name (`cd`, `cat dir/file`) |

Directory permissions confuse everyone at first. Here a non-root user owns a directory `dd` that holds a file `file` (tested in a container as uid 1000):

```bash
chmod 644 dd; ls dd; cat dd/file     # r-- only on the directory
# file
# cat: dd/file: Permission denied    (you can list names but not reach the file)
chmod 311 dd; ls dd; cat dd/file     # -wx only
# ls: cannot open directory 'dd': Permission denied
# hi                                 (you cannot list, but you can open a known name)
chmod 555 dd; rm dd/file
# rm: cannot remove 'dd/file': Permission denied
```

Deleting a file needs `w` and `x` on the *directory*, not any permission on the file itself: the last command failed because `555` has no `w`.

**`chmod`.** Two notations: octal (`chmod 640 f`) and symbolic (`chmod u+x,g-r,o+r f`). Octal adds `r=4 w=2 x=1` per audience:

```bash
chmod 640 f; ls -l f           # -rw-r----- 
chmod u+x,g-r,o+r f; ls -l f   # -rwx---r--
chmod 0 f; cat f               # cat: f: Permission denied
```

Common modes: `644` (`rw-r--r--`) for files, `755` for programs and directories, `600` for secrets such as SSH private keys and `.env` files, `700` for private directories. `chmod -R` recurses; use `chmod -R u=rwX,go=rX dir` (capital `X` sets execute only on directories and already-executable files). Change ownership with `chown user:group file` (needs root).

**`umask`: the default.** New files start from `666` and directories from `777`, minus the bits in the umask. Common default `022` gives `644` files and `755` directories; `077` makes everything private:

```bash
umask 077; touch g; mkdir e; ls -ld g e
# -rw------- 1 1000 1000    0 Jan  1 17:28 g
# drwx------ 2 1000 1000 4096 Jan  1 17:28 e
```

Set it per shell with `umask`, or per service in its unit file. The umask only removes bits; it never adds them.

**The three special bits** (the leading octal digit):

- **setuid** (4, `s` in the owner's execute slot): when run, the program takes the *file owner's* identity. `passwd` is owned by root and setuid, so an ordinary user can update `/etc/shadow` through it: `-rwsr-xr-x 1 root root /usr/bin/passwd` (checked in a Debian container).
- **setgid** (2, `s` in the group slot): on a program, runs with the file's group; on a **directory**, new files inherit the directory's group, ideal for shared team folders.
- **sticky** (1, `t` in the others' execute slot): on a directory, only the file's owner (or the directory's owner, or root) may delete or rename entries, even when everyone has write access. That is `/tmp`: `drwxrwxrwt`.

```bash
chmod g+s dd;  ls -ld dd       # drwxr-sr-x
chmod 2775 dd; chmod +t dd; stat -c '%A %a' dd     # drwxrwsr-t 3775
cp /bin/true mytrue; chmod 4755 mytrue; ls -l mytrue   # -rwsr-xr-x
chmod 4644 mytrue; ls -l mytrue                        # -rwSr--r--
```

A capital `S` or `T` means the special bit is set but the execute bit under it is not: almost always a mistake.

> **Pitfall:** `chmod 777` "to make the error go away" gives every user write access. Find out *which* user needs *which* access (`id`, `ls -ld` on every directory in the path, `namei -l /full/path` on Linux) and grant exactly that.

> **Tip:** `namei -l /path/to/file` (Linux) lists the permissions of every directory along the path, which is the fastest way to see why "Permission denied" occurs: one directory in the chain is missing `x`.

::: deeper
**Setuid is a security-sensitive feature.** A setuid-root program runs with full rights, so a bug in it is a privilege escalation. Security audits list them with `find / -perm -4000 -type f 2>/dev/null` (in the Debian container that showed `su`, `mount`, `umount`, `passwd`, `chsh`, `newgrp` and a few others). Linux ignores the setuid bit on interpreted scripts (`#!` files), and containers and `nosuid` mounts disable it. See the networking and security course for hardening.

**ACLs and capabilities.** Nine bits cannot say "alice may read, bob may write, and the group may not". POSIX ACLs add per-user and per-group entries: `setfacl -m u:alice:r file`, `getfacl file`; `ls -l` shows a `+` after the mode when an ACL exists. They need filesystem support (ext4, XFS do) and the `acl` package, which was not installed in the Docker image or VM used here, so these commands are not demonstrated. **Capabilities** split root's power into pieces (for example `CAP_NET_BIND_SERVICE` to bind port 80), which is how containers run as "root" without full power.

**The check order.** For a request, the kernel compares the process's effective UID to the file's owner first; if it matches, only the owner bits decide. Otherwise it checks whether any of the process's groups matches the file's group; otherwise the "others" bits apply. Root bypasses read/write checks (and execute needs at least one `x` bit somewhere). That is why running an experiment as root in a container hides permission problems that an ordinary user hits.

**Mac differences.** macOS has the same nine bits plus ACLs shown with `ls -le`, file flags (`chflags`), and System Integrity Protection, which blocks even root from modifying system folders. The `stat` format flags differ from GNU.

> **Interview:** "What does `chmod 755` mean?" Owner read, write and execute (7); group and others read and execute (5). It is the usual mode for programs and for directories that others must be able to enter.

> **Interview:** "Explain setuid, setgid and the sticky bit with one example each." Setuid: `passwd` runs as root so that users can change their own password entry. Setgid on a directory: new files inherit the directory's group, so a team folder keeps its group. Sticky on `/tmp`: everyone can create files, but only the owner can delete their own.

> **Interview:** "A user can `ls` a directory but cannot `cat` a file in it. Why?" Listing needs only `r` on the directory; opening a file needs `x` on every directory in the path and `r` on the file. Either the directory lacks `x`, or the file lacks `r` for that user.
:::

::: check
?? What permissions does a new file get with umask `027`?
`666 - 027 = 640`: owner read/write, group read, others nothing. (Directories get `750`.)

?? Why does everyone see `drwxrwxrwt` on `/tmp` and what does the final `t` do?
World-writable lets anyone create files. The sticky bit (`t`) stops users deleting or renaming other people's files there.

?? A script has mode `644` and you run `./job.sh`. What error appears and how do you fix it?
`Permission denied`: there is no execute bit. Run `chmod u+x job.sh`, or run it as `bash job.sh`, which only needs read permission.
:::

::: resources
- Video: [Linux Crash Course: Understanding File & Directory Permissions](https://www.youtube.com/watch?v=4e669hSjaX8) · Learn Linux TV, 35 minutes
- Video: [Linux Permissions Explained for Absolute Beginners](https://www.youtube.com/watch?v=uLXxxPYwLH0) · That DevOps Guy
- Docs: [credentials(7) man page](https://man7.org/linux/man-pages/man7/credentials.7.html) · user IDs, group IDs and how the kernel uses them
- Article: [Arch Wiki: File permissions and attributes](https://wiki.archlinux.org/title/File_permissions_and_attributes) · octal, special bits, umask and ACLs
- Docs: [GNU coreutils: chmod invocation](https://www.gnu.org/software/coreutils/manual/html_node/chmod-invocation.html) · exact rules for symbolic modes
- Book: [The Linux Command Line, chapter "Permissions"](https://linuxcommand.org/tlcl.php) · free, with exercises
- Lab: [OverTheWire Bandit](https://overthewire.org/wargames/bandit/) · a game that trains file, permission and SSH skills
:::

### Viewing and editing text: less, head, tail, vim and nano basics

::: plain
On a server there is no mouse and no graphical editor, only a text terminal. You need two skills: reading big files without opening all of them (`less` lets you page through, `tail` shows the end), and making small edits when that is the only option (`nano` is a friendly notepad; `vim` is a power tool with modes, like a camera with a "view" setting and an "edit" setting). You do not need to master vim; you need to not be trapped by it.
:::

**Viewing.** Use the right tool for the size of the file:

```bash
head -n 3 f.txt          # first three lines
tail -n 2 f.txt          # last two lines
tail -n +11 f.txt        # from line 11 to the end
wc -l f.txt              # line count
cat -A f.txt             # show tabs as ^I and line ends as $ (GNU; BSD cat has -et)
```

`cat` dumps the whole file, which is fine for small ones. For big files use `less`, a pager that reads only what it shows, so even a 10 GB log opens at once. Keys inside `less`: `space` or `f` next page, `b` back, `g` top, `G` bottom, `/text` search forward (`n` next, `N` previous), `?text` search backward, `&pattern` show only matching lines, `F` follow the end like `tail -f` (press `Ctrl-C` to stop following), `q` quit. `less -S` stops line wrapping for wide lines and `less +G file` opens at the end.

**Following a log.** `tail -f app.log` prints new lines as they arrive; `tail -F` also survives log rotation (it reopens the name when the file is replaced). Here is `tail -f` in a container with `timeout` ending it after 2 seconds (exit 124 is how `timeout` reports that it had to stop the command):

```bash
(echo a; sleep 1; echo b) > /tmp/x &
timeout 2 tail -f /tmp/x
# a
# b
echo $?      # 124
```

Combine with `grep` to watch for one thing: `tail -F app.log | grep --line-buffered ERROR`.

> **Pitfall:** `head -n -10` (everything except the last 10 lines) works in GNU `head` on Linux but fails on macOS with `head: illegal line count -- -10`. Tested: the Mac printed that error, Linux printed lines 1 and 2 of a 12-line file. If a script must run on both, use `sed '$d'` or `awk` instead.

**Editing with nano.** `nano file` opens an editor with a key legend at the bottom (`^` means `Ctrl`): `Ctrl-O` writes out, `Ctrl-X` exits, `Ctrl-W` searches, `Ctrl-K` cuts a line. Good enough for a quick config edit. It may not be installed on a minimal server image (the Debian container used for tests had neither nano nor vim).

**Surviving vim.** `vim` starts in **normal mode**, where keys are commands, not text. You press `i` to enter **insert mode**, type, then press `Esc` to return. A minimal survival kit:

| Goal | Keys |
|---|---|
| Insert text before the cursor / append at end of line | `i` / `A` |
| Return to normal mode | `Esc` |
| Save / save and quit / quit without saving | `:w` / `:wq` (or `ZZ`) / `:q!` |
| Move | `h j k l`, or arrow keys; `0` and `$` line start and end; `gg` and `G` file start and end |
| Delete a line / delete a word / undo / redo | `dd` / `dw` / `u` / `Ctrl-R` |
| Copy a line / paste | `yy` / `p` |
| Search / next match | `/text` then `Enter` / `n` |
| Replace everywhere | `:%s/old/new/g` |
| Show line numbers | `:set number` |
| Open file at a line | `vim +42 file` |

Counts multiply commands: `3dd` deletes three lines, `5j` moves five down. The same substitution also works non-interactively, which is handy in scripts (tested with vim 9.1 on the Mac):

```bash
printf 'foo bar\nfoo baz\n' > v.txt
vim -es -c '%s/foo/qux/g' -c 'wq' v.txt
cat v.txt
# qux bar
# qux baz
```

`vimtutor` (ships with vim) is a 30-minute interactive lesson; do it once.

> **Tip:** Set your default editor for tools such as `git commit` and `crontab -e` with `export EDITOR=nano` (or `vim`) in `~/.bashrc` or `~/.zshrc`. If you land in vim by accident: `Esc`, then `:q!` and `Enter`.

::: deeper
**Why modes?** vim descends from `vi` (1976), designed for slow terminals where each keystroke mattered. Separating "commands" from "text" means every key can be a short command, and commands compose: verb plus object (`d` delete, `c` change, `y` yank) times motion (`w` word, `$` end of line, `ip` inner paragraph). `d2w` deletes two words, `ci"` changes the text inside quotes, `.` repeats the last change. That grammar is why people who learn vim edit very fast over slow SSH links.

**Editing safely on a server.** Use `sudoedit /etc/file` (or `sudo -e`) rather than `sudo vim`: it edits a temporary copy as you and writes it back as root, keeping your config and avoiding a root-owned swap file. Before changing a config, copy it (`cp file file.bak`). After editing services such as `sshd`, validate with the service's own test (`sshd -t`) *before* restarting, and keep a second session open so that a mistake does not lock you out.

**Large files.** `less` reads lazily and `tail` seeks to the end, so both are fast on huge files; `vim` loads the whole file and is slow on multi-GB logs. `grep`, `awk` and `sed` stream, using constant memory. For compressed logs use `zcat`, `zless` and `zgrep` (on macOS `gzcat`).

**Swap and crash files.** If vim says "Found a swap file", another session has the file open or a previous session crashed; read the prompt and choose Recover or Delete deliberately.

> **Interview:** "How do you watch a log for errors in real time?" `tail -F /var/log/app.log | grep --line-buffered -i error`. `-F` survives rotation; `--line-buffered` makes `grep` flush each match immediately instead of waiting for a full buffer.

> **Interview:** "How do you find the lines around an error in a 5 GB file?" Do not open it in an editor. `grep -n -C3 'OutOfMemory' app.log` prints three lines of context and line numbers; then `sed -n '120000,120100p' app.log` extracts a range, or `less +120000 app.log` jumps there.
:::

::: check
?? You opened a file in vim and typed text, but it appears as commands and beeps. What happened?
Vim starts in normal mode, where keys are commands. Press `i` (or `a`) to enter insert mode before typing, and `Esc` to leave it.

?? What is the difference between `tail -f` and `tail -F`?
`-f` follows the open file; if the file is rotated (renamed and replaced) it keeps following the old one. `-F` follows the *name* and reopens it after rotation.

?? How do you quit vim without saving changes?
Press `Esc`, then type `:q!` and press `Enter`.
:::

::: resources
- Video: [Lecture 3: Editors (Vim) (2020)](https://www.youtube.com/watch?v=a6Q8Na575qc) · Missing Semester, vim as a language of edits
- Video: [Vim Tutorial for Beginners](https://www.youtube.com/watch?v=RZ4p-saaQkc) · freeCodeCamp, 74 minutes from zero
- Lab: [Open Vim](https://www.openvim.com/) · an interactive in-browser vim tutorial
- Docs: [Vim documentation](https://vimhelp.org/) · the built-in help, as web pages
- Docs: [GNU nano manual](https://www.nano-editor.org/dist/latest/nano.html) · the full keys and options
- Article: [Arch Wiki: Vim](https://wiki.archlinux.org/title/Vim) · configuration and plugins once the basics feel natural
- Docs: [less(1) man page](https://man7.org/linux/man-pages/man1/less.1.html) · every key in the pager
:::

## Text processing and pipelines

The Unix philosophy is to write small programs that each do one thing on plain text, and to join them with pipes. For a data engineer this is the fastest way to look at a log, count events, check a CSV or reshape JSON before loading it, without starting Spark or opening a notebook. This group builds up from the plumbing (streams, redirection, exit codes) through the core tools (`grep`, `sed`, `awk`, `sort`, `uniq`, `xargs`, `jq`) to regular expressions, the pattern language they share.

From here on the examples use one small web-server log, so you can follow the same data from tool to tool. Copy it into a file called `access.log` (ten lines; the fields are client IP, timestamp, request, status code, bytes sent and response time in seconds):

```text
10.0.0.5 - - [01/Jan/2027:10:00:01 +0000] "GET /api/orders HTTP/1.1" 200 512 0.034
10.0.0.7 - - [01/Jan/2027:10:00:02 +0000] "POST /api/orders HTTP/1.1" 201 88 0.120
10.0.0.5 - - [01/Jan/2027:10:00:03 +0000] "GET /api/users/42 HTTP/1.1" 200 301 0.021
10.0.0.9 - - [01/Jan/2027:10:00:04 +0000] "GET /api/orders/9 HTTP/1.1" 404 19 0.008
10.0.0.7 - - [01/Jan/2027:10:00:05 +0000] "GET /health HTTP/1.1" 200 2 0.001
10.0.0.5 - - [01/Jan/2027:10:00:06 +0000] "GET /api/orders HTTP/1.1" 500 120 1.502
10.0.0.9 - - [01/Jan/2027:10:00:07 +0000] "DELETE /api/orders/3 HTTP/1.1" 403 27 0.012
10.0.0.5 - - [01/Jan/2027:10:00:08 +0000] "GET /api/orders HTTP/1.1" 200 512 0.030
10.0.0.3 - - [01/Jan/2027:10:00:09 +0000] "GET /api/users/7 HTTP/1.1" 200 298 0.025
10.0.0.7 - - [01/Jan/2027:10:00:10 +0000] "POST /api/orders HTTP/1.1" 500 120 2.310
```

### Streams, redirection, pipes and exit codes

::: plain
Every program is born with three pipes attached: one bringing input in (standard input), one carrying normal results out (standard output), and one carrying complaints out (standard error). By default all three connect to your terminal. Redirection is like re-routing those pipes: send the results into a file, send the complaints into the bin, or connect one program's output pipe straight into the next program's input pipe. Each program, when it finishes, also hands back a number: 0 means "all went well", anything else means "something went wrong".
:::

**File descriptors.** The kernel identifies every open file of a process by a small integer, a **file descriptor** (fd). Three are opened before your program starts: **0 = stdin**, **1 = stdout**, **2 = stderr**. Programs read from 0, write results to 1 and diagnostics to 2, and do not care whether those are a terminal, a file or a pipe. Keeping errors on a separate stream is what lets you save results without the noise, and see problems even when stdout goes to a file.

[[fig:linuxcli_streams]]

**Redirection operators.**

| Syntax | Meaning |
|---|---|
| `cmd > file` | stdout to `file` (truncate it first) |
| `cmd >> file` | stdout appended to `file` |
| `cmd < file` | stdin read from `file` |
| `cmd 2> file` | stderr to `file` |
| `cmd > file 2>&1` | stdout to `file`, and stderr to wherever stdout now goes |
| `cmd &> file` | bash shorthand for the line above (not POSIX) |
| `cmd > /dev/null` | throw stdout away |
| `cmd1 \| cmd2` | stdout of `cmd1` becomes stdin of `cmd2` |
| `cmd <<EOF ... EOF` | here-document: the lines up to `EOF` become stdin |
| `cmd <<< "text"` | here-string (bash): one string becomes stdin |

A real example on Debian, where `/etc/hostname` exists and `/nope` does not:

```bash
ls /etc/hostname /nope > out.txt 2> err.txt
echo "exit=$?"      # exit=2
cat out.txt         # /etc/hostname
cat err.txt         # ls: cannot access '/nope': No such file or directory
```

**Order matters.** The shell processes redirections left to right, and `2>&1` means "make fd 2 a copy of whatever fd 1 is *right now*":

```bash
ls /etc/hostname /nope > both.txt 2>&1      # both streams land in both.txt
ls /etc/hostname /nope 2>&1 > /dev/null     # prints only the error
```

In the second line fd 2 was copied from the terminal *before* fd 1 was sent to `/dev/null`, so the error still reaches the screen. This trick (swap the streams) is useful but rare; the usual form is `> file 2>&1`.

> **Pitfall:** `sort data.txt > data.txt` empties the file before `sort` reads it: the shell truncates the target first. Write to a temporary file and `mv` it over the original, or use `sort -o data.txt data.txt`, which is built for this.

**Here-documents.** They feed a block of text to stdin, handy for config files and SQL. An unquoted delimiter expands variables; a quoted one does not:

```bash
cat <<EOT
user is $USER_X
EOT
# user is                  (USER_X is unset, so it expanded to nothing)
cat <<'EOT'
user is $USER_X
EOT
# user is $USER_X          (quoted delimiter: literal text)
```

**Pipes.** `a | b` starts both programs at once and connects them with a kernel buffer (64 KiB on Linux by default); `a` blocks when the buffer is full and `b` blocks when it is empty, so even huge data never sits in memory. The pipeline streams, which is why `grep ERROR huge.log | head -5` finishes at once: after five lines `head` exits, `grep` gets a broken-pipe signal and stops. `tee file` copies stdin to a file and also passes it on: `echo hello | tee t.txt | tr a-z A-Z` printed `HELLO` and left `hello` in `t.txt`.

**Opening your own descriptors.** `exec 3> fd3.txt` opens fd 3 for writing; `echo hi >&3` writes to it; `exec 3>&-` closes it. Scripts use this to keep a log file open. `/dev/stdin`, `/dev/stdout` and `/dev/stderr` are names for fds 0 to 2, so `echo text | cat /dev/stdin` prints `text`. Test whether output goes to a terminal with `[ -t 1 ]`; that is how `ls` decides to add colours.

**Exit codes.** Every command returns an integer 0 to 255, available in `$?` immediately afterwards. By convention **0 is success** and non-zero is failure. Tested:

```bash
grep -q root /etc/passwd;        echo $?    # 0   found
grep -q nosuchuser /etc/passwd;  echo $?    # 1   not found (not an error)
grep -q x /nonexistent 2>/dev/null; echo $? # 2   real error: no such file
nosuchcmd 2>/dev/null;           echo $?    # 127 command not found
sh -c 'exit 7';                  echo $?    # 7   custom code
sh -c 'kill -9 $$';              echo $?    # 137 = 128 + 9 (killed by SIGKILL)
```

Codes above 128 mean "killed by signal (code minus 128)": 137 is SIGKILL, 143 is SIGTERM, 139 is SIGSEGV. `if` and `while` test the exit code, so `if grep -q pattern file; then ...` works without looking at `$?`. Chain commands on it: `a && b` runs `b` only if `a` succeeded; `a || b` runs `b` only if `a` failed; `a; b` always runs both.

```bash
mkdir -p d1 && echo "made" || echo "failed"     # made
false || echo "fallback"                        # fallback
```

**Exit status of a pipeline.** By default it is the status of the *last* command only, so `false | true` reports 0. In bash, `set -o pipefail` makes a pipeline fail if any stage fails, and the array `PIPESTATUS` keeps every stage's code:

```bash
false | true | false; echo "${PIPESTATUS[@]}"     # 1 0 1
```

> **Tip:** When a long pipeline gives a wrong answer, run it one stage at a time, adding `| head` after each stage, and look at what enters the next one.

::: deeper
**What the shell does for `a | b > out`.** It creates a pipe (two file descriptors), forks a child for each command, and in each child uses `dup2` to replace fd 1 (for `a`) or fd 0 (for `b`) with the pipe's end before calling `exec`. The redirection `> out` opens the file and `dup2`s it onto fd 1 the same way. The programs have no idea. You will write this yourself in C in the next section.

**SIGPIPE.** Writing to a pipe whose reader has exited delivers `SIGPIPE`, which by default terminates the writer (exit status 141 = 128 + 13). That is the mechanism behind `yes | head -1` stopping; it also explains why `set -o pipefail` can make `cmd | head -1` report failure even though nothing is wrong: `cmd` died of SIGPIPE.

**Buffering.** C programs buffer stdout fully when it is a pipe or file, but line-buffer it on a terminal. So `tail -f log | grep x | sed ...` may seem stuck: `grep` holds matches until its buffer fills. Use `grep --line-buffered`, or `stdbuf -oL cmd` (GNU) to force line buffering.

**Named pipes and process substitution.** `mkfifo p` creates a pipe with a name in the filesystem; two unrelated processes can use it. Bash's `diff <(sort a) <(sort b)` is process substitution: each `<(...)` becomes a path such as `/dev/fd/63` that reads the command's output. It is not POSIX, so it does not work under `sh`.

**`noclobber`.** `set -o noclobber` makes `>` refuse to overwrite an existing file (override with `>|`). Useful in interactive shells if you are nervous.

**Redirecting inside loops.** `while read -r l; do ...; done < file` feeds the loop from the file; but `cmd | while read ...` runs the loop in a subshell, so variables set inside are lost afterwards. Use `done < <(cmd)` in bash to avoid it.

> **Interview:** "What does `2>&1` mean, and why does its position matter?" It duplicates file descriptor 1 onto 2, so stderr follows stdout. Redirections are applied left to right: in `cmd > f 2>&1` both go to `f`, whereas in `cmd 2>&1 > f` stderr was copied to the old stdout (the terminal) before stdout moved to `f`.

> **Interview:** "How do you run a command, discard its output, and still react to whether it succeeded?" `if cmd > /dev/null 2>&1; then ...`. The redirection hides all output; `if` uses the exit status.

> **Interview:** "Why does `echo $?` print 0 after `false | true`?" Without `pipefail` the status of a pipeline is the status of its last command. Use `set -o pipefail` or inspect `${PIPESTATUS[@]}`.
:::

::: check
?? What are file descriptors 0, 1 and 2?
Standard input, standard output and standard error of every process, opened by whoever started it (usually the shell).

?? Why does `cat f > f` destroy the file?
The shell opens and truncates `f` for the redirection before `cat` starts, so `cat` reads an empty file.

?? A command exits with 137. What happened?
It was killed by signal 9 (137 = 128 + 9), SIGKILL, for example by the OOM killer or `kill -9`.
:::

::: resources
- Video: [Linux Crash Course: Data Streams (stdin, stdout and stderr)](https://www.youtube.com/watch?v=zMKacHGuIHI) · Learn Linux TV
- Video: [Unix Pipeline (Brian Kernighan)](https://www.youtube.com/watch?v=bKzonnwoR2I) · Computerphile, the history and idea of the pipe
- Article: [Bash Guide: Redirection](https://mywiki.wooledge.org/BashGuide/InputAndOutput) · Greg's Wiki, clear and exact
- Docs: [Bash Reference Manual: Redirections](https://www.gnu.org/software/bash/manual/html_node/Redirections.html) · all operators, with the order of evaluation
- Docs: [pipe(7) man page](https://man7.org/linux/man-pages/man7/pipe.7.html) · the kernel side: capacity, blocking and SIGPIPE
- Spec: [POSIX Shell Command Language](https://pubs.opengroup.org/onlinepubs/9699919799/utilities/V3_chap02.html) · the portable definition of redirection and exit status
- Book: [The Linux Command Line, chapter "Redirection"](https://linuxcommand.org/tlcl.php) · free, with exercises
:::

### grep, sed, awk and cut for everyday text processing

::: plain
These four tools are a small workshop for text. `grep` is a metal detector: it finds the lines that match. `cut` is scissors: it cuts out columns. `sed` is find-and-replace on a stream: it edits lines as they pass through. `awk` is a pocket spreadsheet: it splits every line into columns and lets you do arithmetic, filtering and counting on them. You chain them with pipes, and together they answer most questions about a log file in a single line.
:::

**grep: find lines.** `grep PATTERN file` prints matching lines. The options worth knowing (all ran on GNU grep 3.11 against `access.log`):

```bash
grep ' 500 ' access.log          # the two lines with status 500
grep -c GET access.log           # 7     count matching lines
grep -v /health access.log | wc -l   # 9  invert: lines that do not match
grep -n POST access.log          # prefix with line numbers (2: and 10:)
grep -i delete access.log        # ignore case
grep -w GET access.log           # match whole words only
grep -o '/api/[a-z]*' access.log # print only the matching part
grep -m2 GET access.log          # stop after two matches
grep -r 'orders' /var/log -l     # search a tree; -l lists only file names
grep -A2 -B1 ERROR app.log       # show 2 lines after and 1 before each match
```

`-E` switches to extended regular expressions (so `+`, `?`, `|`, `()`, `{}` work without backslashes): the next topics cover regexes in depth. A first trap shows why you must look at your data:

```bash
grep -E ' (4|5)[0-9]{2} ' access.log | cut -d' ' -f1,9
# 10.0.0.5 200      <- wrong: matched the bytes column (512)
# 10.0.0.9 404
# 10.0.0.5 500
# 10.0.0.9 403
# 10.0.0.5 200      <- wrong again
# 10.0.0.7 500
```

The pattern `5[0-9]{2}` also matches the bytes field `512`. Anchor it to the status position with the closing quote of the request, and it gives only the four real errors:

```bash
grep -E '" (4|5)[0-9]{2} ' access.log | cut -d' ' -f1,9
# 10.0.0.9 404
# 10.0.0.5 500
# 10.0.0.9 403
# 10.0.0.7 500
```

**cut: pick columns.** `cut -d' ' -f1` takes field 1 using a single space as delimiter (`-d`); `cut -c1-10` takes characters 1 to 10. `cut -d'"' -f2` takes the text between the first pair of double quotes, which is the request line:

```bash
cut -d'"' -f2 access.log | head -3
# GET /api/orders HTTP/1.1
# POST /api/orders HTTP/1.1
# GET /api/users/42 HTTP/1.1
```

`cut` cannot handle runs of spaces as one separator, and it cannot reorder columns; use `awk` for that.

**sed: stream editor.** The commonest command is substitute, `s/pattern/replacement/flags` (flag `g` replaces every occurrence on a line instead of the first):

```bash
sed -n '2,3p' access.log                    # print only lines 2 to 3 (-n: no automatic print)
sed 's/10\.0\.0\./host-/' access.log        # 10.0.0.5 becomes host-5
sed '/health/d' access.log | wc -l          # delete matching lines: 9 remain
sed -E 's/\[[^]]*\]/[TIME]/' access.log     # blank out the timestamp
sed -E 's/^([0-9.]+) .*"([A-Z]+) ([^ ]+) .*" ([0-9]+) .*/\1 \2 \3 \4/' access.log | head -2
# 10.0.0.5 GET /api/orders 200
# 10.0.0.7 POST /api/orders 201
```

In that last command the parentheses capture pieces and `\1` to `\4` put them back, reshaping each line into four fields. Use a different delimiter when the text contains slashes: `sed 's|/var/log|/data/log|'`.

> **Pitfall:** In-place editing differs. GNU sed: `sed -i 's/a/b/' file`. macOS (BSD) sed needs a suffix argument: `sed -i '' 's/a/b/' file`; run the GNU form on a Mac and it fails with an error (tested: `unterminated substitute pattern`). The portable form `sed -i.bak 's/a/b/' file` works on both and leaves a backup.

**awk: columns and logic.** `awk 'PATTERN { ACTION }' file` reads each line, splits it into fields `$1`, `$2`, ... (`$NF` is the last field, `NR` the line number, `$0` the whole line) and runs the action for lines where PATTERN is true. Fields split on runs of blanks by default; `-F,` changes the separator.

```bash
awk '{print $1, $9}' access.log | head -3       # 10.0.0.5 200, ...
awk '$9 >= 500 {print $7, $9, $NF}' access.log
# /api/orders 500 1.502
# /api/orders 500 2.310
awk '{c[$9]++} END {for (k in c) print k, c[k]}' access.log | sort
# 200 5
# 201 1
# 403 1
# 404 1
# 500 2
awk '{s+=$NF; n++} END {printf "avg=%.3f over %d\n", s/n, n}' access.log
# avg=0.406 over 10
awk '$9==500{e++} END{printf "%d of %d = %.0f%%\n", e, NR, 100*e/NR}' access.log
# 2 of 10 = 20%
```

The second form is awk's big idea: **associative arrays** (`c[$9]++` counts per status) and an `END` block that runs after the last line. This is `GROUP BY status` with `COUNT(*)` in one line. Other handy pieces: `-v limit=1` passes a shell value in (`awk -v limit=1 '$NF > limit {n++} END {print n " slow requests"}'` prints `2 slow requests`), `BEGIN{OFS=","}` sets the output separator, and `printf` formats like C. On a CSV: `printf 'name,age\nasha,31\nben,27\n' | awk -F, 'NR>1 {s+=$2} END {print s/(NR-1)}'` prints `29`. (awk is fine for simple CSV; for quoted fields with commas use a real parser such as Python's `csv` or `csvkit`.)

> **Tip:** Build a pipeline in steps. Start with `head access.log`, add `awk '{print $9}'`, check the output, then add `| sort | uniq -c`. Each stage is easy to verify; the whole one-liner is not.

::: deeper
**Three awks.** macOS ships the "one true awk" (version 20200816 on this machine). Debian and Ubuntu default to `mawk` (fast, fewer features), and `gawk` (GNU awk) is a separate package with extras such as `gensub`, `asort`, `strftime` and true multi-dimensional arrays. The examples above use only POSIX features and ran the same under `mawk` on Linux and on the Mac's awk. If a one-liner works on your Mac but not on the server, check `awk --version` on each.

**grep speed and friends.** `grep` is very fast because it uses Boyer-Moore-style searching and avoids decoding when it can. Use `-F` for fixed strings (no regex, fastest: `grep -F 'a.b'` matches a literal dot). In a UTF-8 locale multibyte handling can slow it down: `LC_ALL=C grep ...` is a well-known speed-up on huge ASCII logs (and makes `sort` faster too, at the price of byte ordering). `ripgrep` (`rg`) and `ugrep` are faster modern alternatives and `grep` on a current Mac may even be one of them; check `grep --version`.

**sed's hold space.** Besides the pattern space (current line), sed has a hold space for multi-line tricks, such as `sed '1!G;h;$!d'` to reverse lines. Readable alternatives exist (`tac` on Linux, `tail -r` on macOS); reach for `awk` or Python when logic gets complicated.

**`awk` is a language.** It has functions, loops, `if`, string functions (`length`, `substr`, `split`, `gsub`, `index`, `tolower`) and `getline`. For anything beyond about five lines, a Python script is easier to maintain; for the one-liners in an incident at 3 a.m., awk is quicker to type.

**Field splitting gotchas.** A quoted field such as `"GET /api/orders HTTP/1.1"` is three awk fields. If you need the request as one piece, split on the quote: `awk -F'"' '{print $2}'`, which gives `GET /api/orders` for field `$2`. Line endings are another trap: a CSV from Windows ends in `\r\n`, leaving a stray `\r` at the end of the last field; strip it with `tr -d '\r'` or `sed 's/\r$//'`.

> **Interview:** "Count the requests per HTTP status from an access log." `awk '{print $9}' access.log | sort | uniq -c | sort -rn`, or in one awk process `awk '{c[$9]++} END {for (k in c) print k, c[k]}' access.log`. The second avoids two sorts on large input.

> **Interview:** "What is the difference between `grep`, `sed` and `awk`?" `grep` selects lines; `sed` transforms lines, mostly with substitutions and line addresses; `awk` treats each line as fields and supports variables, arithmetic and arrays, so it does aggregation. They overlap; pick the simplest that fits.

> **Interview:** "Replace `foo` with `bar` in 200 files." `grep -rl foo --include='*.conf' . | xargs sed -i.bak 's/foo/bar/g'` (GNU). The `-i.bak` suffix keeps backups and also works on BSD sed.
:::

::: check
?? What does `awk '$9 >= 500 {n++} END {print n}' access.log` print for the sample log?
`2`: two lines have a status of at least 500 (both 500). If no line matched, `n` would be unset and awk would print an empty line, so use `print n+0`.

?? Why does `grep -E ' 5[0-9]{2} '` report lines that are not server errors?
It also matches other numeric fields such as bytes sent (512). Anchor to the structure of the line, for example `'" 5[0-9]{2} '`, or test field 9 in awk.

?? How do you change every `http://` to `https://` in a file, on both Linux and macOS?
`sed -i.bak 's|http://|https://|g' file`. The `.bak` suffix makes `-i` portable, and `|` as delimiter avoids escaping slashes.
:::

::: resources
- Video: [sed, awk, and grep Unix Commands](https://www.youtube.com/watch?v=dv4kmOydWyI) · You Suck at Programming, a compact tour
- Video: [Learning Awk Is Essential For Linux Users](https://www.youtube.com/watch?v=9YOZmI-zWok) · DistroTube, practical awk
- Docs: [GNU grep manual](https://www.gnu.org/software/grep/manual/grep.html) · every option and the regex syntax
- Docs: [GNU sed manual](https://www.gnu.org/software/sed/manual/sed.html) · commands, addresses and worked examples
- Docs: [The GNU Awk User's Guide](https://www.gnu.org/software/gawk/manual/gawk.html) · free book; the first chapters are enough
- Article: [Sed - An Introduction and Tutorial by Bruce Barnett](https://www.grymoire.com/Unix/Sed.html) · Grymoire, classic and thorough
- Article: [Awk - A Tutorial and Introduction by Bruce Barnett](https://www.grymoire.com/Unix/Awk.html) · Grymoire, many small examples
:::

### sort, uniq, xargs, tee, jq and building one-liners

::: plain
If `grep` and `awk` pick out the interesting lines and columns, these tools do the bookkeeping. `sort` puts lines in order, `uniq` collapses neighbours that are identical (and can count them), `xargs` turns a list of lines into arguments for another command, `tee` is a T-junction that copies a stream to a file while it keeps flowing, and `jq` is `awk` for JSON. With them you can rank, deduplicate and reshape data in a single line, the same way you would write `GROUP BY ... ORDER BY ... LIMIT` in SQL.
:::

**The counting and ranking pattern.** The idiom you will type hundreds of times:

```bash
awk '{print $1}' access.log | sort | uniq -c | sort -rn | head
#       4 10.0.0.5
#       3 10.0.0.7
#       2 10.0.0.9
#       1 10.0.0.3
```

Read it as SQL: `SELECT ip, COUNT(*) FROM log GROUP BY ip ORDER BY 2 DESC LIMIT 10`. The first `sort` groups equal values next to each other, `uniq -c` counts each run, the second `sort -rn` ranks by count (reverse, numeric), `head` keeps the top lines. The same shape answers "top paths" (`awk '{print $7}'`), "status codes" (`$9`) or "busiest minute" (`cut -c15-19` on the timestamp).

> **Pitfall:** `uniq` only merges *adjacent* duplicate lines. Without the first `sort`, `awk '{print $1}' access.log | uniq -c` prints every line with count 1, because the same IP never appears twice in a row in the sample.

**sort in detail.** Default sorting is alphabetical, line by line, which is wrong for numbers:

```bash
printf '10\n9\n100\n' | sort        # 10, 100, 9   (text order)
printf '10\n9\n100\n' | sort -n     # 9, 10, 100   (numeric)
printf '1.5\n1.10\n' | sort -V      # 1.5, 1.10    (version order: 5 < 10)
printf 'b,2\na,10\nc,1\n' | sort -t, -k2,2n     # c,1  b,2  a,10
printf 'a\nb\na\n' | sort -u        # a, b   (unique, like DISTINCT)
```

| Option | Meaning |
|---|---|
| `-n` | numeric comparison; `-h` understands `1K`, `2M`, `3G` (as in `du -h`) |
| `-r` | reverse |
| `-k2,2` | sort by field 2 only (`-k2` means "from field 2 to end of line", a common mistake) |
| `-t,` | use `,` as field separator (default: transition between blank and non-blank) |
| `-u` | keep only the first of equal lines |
| `-V` | natural version sort (GNU) |
| `-s` | stable: keep the original order of equal keys |

To find the slowest requests: `sort -k11,11nr access.log | head -2 | awk '{print $7, $NF}'` prints `/api/orders 2.310` then `/api/orders 1.502`. Other `uniq` options: `-d` prints only duplicated lines (`printf 'a\nb\na\n' | sort | uniq -d` gives `a`), `-u` only lines that occur once, `-c` counts.

**xargs: lines to arguments.** Many commands take files as arguments, not on stdin. `xargs` reads items from stdin and runs a command with them:

```bash
printf 'a b\nc\n' | xargs -n1 echo item:        # item: a / item: b / item: c
printf 'one\ntwo\n' | xargs -I{} echo "file_{}.txt"   # file_one.txt / file_two.txt
printf 'x\ny\nz\n' | xargs -P2 -n1 sh -c 'echo job $0' | sort    # job x, job y, job z
```

`-n1` passes one item per run, `-I{}` substitutes each line into a template, and `-P2` runs up to two processes in parallel: a cheap way to process many files on all cores (`-P4`, or `-P $(nproc)` on Linux). Whitespace in names is the trap. With files `a b.txt` and `c.txt`:

```bash
find . -name '*.txt' | xargs ls
# ls: cannot access './a': No such file or directory
# ls: cannot access 'b.txt': No such file or directory
# ./c.txt
find . -name '*.txt' -print0 | xargs -0 ls        # correct: ./a b.txt and ./c.txt
```

Always pair `find -print0` with `xargs -0`. (macOS `xargs` supports `-0`, `-n`, `-I` and `-P` too.) With `-I`, xargs runs once per line; without it, it batches many items into each call, which is much faster.

**tee: a T-junction.** `cmd | tee out.txt | next` saves a copy of the stream and lets it continue. `tee -a` appends. It is also how you write to a root-owned file from a normal user: `echo 'line' | sudo tee -a /etc/hosts >/dev/null` (plain `sudo echo ... >> file` fails because the *redirection* runs as you, not as root). `echo data | tee copy1.txt copy2.txt` writes two files.

**jq: JSON on the command line.** Logs and API responses are often JSON. `jq` parses it and applies a filter. A sample `orders.json` with three orders:

```json
[{"id":1,"customer":"asha","total":120.5,"items":[{"sku":"A1","qty":2},{"sku":"B2","qty":1}]},
 {"id":2,"customer":"ben","total":30,"items":[{"sku":"A1","qty":1}]},
 {"id":3,"customer":"asha","total":75.25,"items":[]}]
```

```bash
jq '.[0].customer' orders.json               # "asha"
jq -r '.[].customer' orders.json             # asha ben asha  (-r: raw, no quotes)
jq '.[] | select(.total > 50) | .id' orders.json        # 1 and 3
jq -r '.[] | [.id, .customer, .total] | @csv' orders.json
# 1,"asha",120.5
# 2,"ben",30
# 3,"asha",75.25
jq '[.[].total] | add' orders.json           # 225.75
jq -c '.[].items[]' orders.json              # one compact JSON object per line
# {"sku":"A1","qty":2}
# {"sku":"B2","qty":1}
# {"sku":"A1","qty":1}
jq 'group_by(.customer) | map({customer: .[0].customer, n: length, sum: (map(.total)|add)})' orders.json
# [ {"customer":"asha","n":2,"sum":195.75}, {"customer":"ben","n":1,"sum":30} ]  (pretty-printed by jq)
```

(Run with jq 1.7 in the Debian container; the last result is shown folded onto fewer lines here.) Build filters the way you build a pipeline: `.` is the input, `.[]` iterates an array, `|` chains filters, `select(cond)` filters, `map(f)` transforms each element, `@csv` and `@tsv` format rows. Log files with one JSON object per line ("JSON Lines") work directly: `jq -r 'select(.level=="ERROR") | .msg' app.log`. Use `-s` (slurp) to read all lines into one array: `printf '{"a":1}\n{"a":2}\n' | jq -s 'map(.a)|add'` prints `3`.

**Putting it together.** The five questions you ask of any log: how many, which are the top N, what is the worst, when did it happen, who was involved.

```bash
awk '$9>=500{print $1}' access.log | sort | uniq -c | sort -rn
#       1 10.0.0.7
#       1 10.0.0.5
```

> **Tip:** Save good one-liners as shell functions or small scripts in `~/bin`. A one-liner you typed twice is a script you should have kept.

::: deeper
**Sort performance and locale.** `sort` spills to temporary files when data exceeds memory and merges them, so it can sort files larger than RAM (`-S 2G` sets the buffer, `-T dir` the temp directory, `--parallel=N` the threads). In a UTF-8 locale comparison follows language rules and is several times slower; `LC_ALL=C sort` compares raw bytes and is much faster, but orders uppercase before lowercase. Use the same locale for `sort` and `join`/`comm`, or they disagree about order.

**`uniq -c` alternatives.** For large inputs with many distinct keys, `awk '{c[$1]++} END {...}'` counts in one pass using memory proportional to the number of distinct keys, with no sorting of the full input. For billions of rows this is where Spark or DuckDB takes over (`duckdb -c "SELECT ..."` reading CSV or Parquet straight from the shell is a very good tool for a data engineer).

**xargs details.** Input is split on blanks and newlines unless `-0` or `-d '\n'` (GNU) is used; quotes and backslashes in the input are interpreted specially in default mode, which can surprise you. It stops with status 123 if a command returned 1 to 125, and `-r` (GNU) skips running when the input is empty (BSD does so by default). The command line length is limited by the kernel (`getconf ARG_MAX`), which is why `rm *` on a million files fails with "Argument list too long" while `find -delete` or `xargs rm` works.

**jq can do a lot.** Variables (`. as $x`), `reduce`, `limit`, `to_entries`, `paths`, and `@base64`. Big JSON arrays are read into memory; for huge files use `jq -c '.[]'` with `--stream`, or convert once to Parquet. `jq` is not installed everywhere, but it is in every common package manager (`brew install jq`, `apt install jq`).

> **Interview:** "Find the ten most frequent values of a column in a huge file." `cut -d, -f3 big.csv | sort | uniq -c | sort -rn | head -10`. Discuss cost: `sort` is O(n log n) and external; an awk hash-count is O(n) with memory for distinct keys; at scale use a distributed engine.

> **Interview:** "Why does `uniq` show duplicates?" It compares only adjacent lines. Sort first, or use `sort -u` when you do not need counts.

> **Interview:** "`xargs` versus `-exec` in `find`?" `find -exec cmd {} +` is safe with odd names and batches arguments. `xargs` is more flexible (parallel with `-P`, reads from any source) but needs `-print0`/`-0` to be safe with spaces.
:::

::: check
?? Write a pipeline that prints the three most common values of field 2 in a space-separated file.
`awk '{print $2}' f | sort | uniq -c | sort -rn | head -3`

?? Why is `sort -k2` often not what you want?
`-k2` sorts from field 2 to the end of the line; to sort by field 2 alone, write `-k2,2`, and add `n` for numbers: `-k2,2n`.

?? What does `jq -r '.[] | select(.total > 50) | .customer' orders.json` print for the sample data?
`asha` twice: orders 1 (120.5) and 3 (75.25) have totals above 50, and both belong to asha. `-r` removes the JSON quotes.
:::

::: resources
- Video: [Lecture 4: Data Wrangling (2020)](https://www.youtube.com/watch?v=sz_dsktIjt4) · Missing Semester, pipelines, sed, awk, sort and friends
- Video: [The Ultimate JQ Tutorial](https://www.youtube.com/watch?v=m9dhrq9iRHA) · Earthly, 25 minutes from basics to group_by
- Docs: [jq Manual](https://jqlang.github.io/jq/manual/) · every filter with runnable examples
- Docs: [GNU coreutils: sort invocation](https://www.gnu.org/software/coreutils/manual/html_node/sort-invocation.html) · all sort options, including keys
- Article: [Command-line Tools can be 235x Faster than your Hadoop Cluster](https://adamdrake.com/command-line-tools-can-be-235x-faster-than-your-hadoop-cluster.html) · a data-engineering classic on shell pipelines
- Book: [Data Science at the Command Line](https://datascienceatthecommandline.com/) · Jeroen Janssens, free online
- Docs: [xargs(1p), POSIX](https://pubs.opengroup.org/onlinepubs/9699919799/utilities/xargs.html) · the portable behaviour
:::

### Regular expressions that work in grep, sed and Python

::: plain
A regular expression is a tiny pattern language for describing text: "three digits, a dash, four digits" or "a word followed by a colon at the start of a line". It is like a stencil: you lay it over text and it tells you where the holes line up. The catch is that there are several dialects of the language. The same pattern can mean different things in `grep`, in `sed -E`, and in Python, so you need to know which dialect you are talking to.
:::

**The core vocabulary.** These work in every dialect:

| Pattern | Matches |
|---|---|
| `.` | any one character |
| `[abc]`, `[a-z]`, `[^0-9]` | one of a set, a range, anything not in the set |
| `[[:digit:]]`, `[[:space:]]`, `[[:alpha:]]` | POSIX named classes (portable, locale aware) |
| `^` and `$` | start and end of the line |
| `*` | zero or more of the previous item |
| `\.` | a literal dot (backslash takes away the special meaning) |

Anchors matter: `printf 'error: disk\nno error\nERROR: x\n' | grep '^error'` prints only `error: disk`, while `grep -i 'error$'` (ignore case, ends with error) matches `no error`.

**Three dialects.**

| Dialect | Where | One or more | Alternation | Group | Counted repeat |
|---|---|---|---|---|---|
| **BRE** (basic) | `grep`, `sed` by default | `\+` (GNU) | backslash, then pipe (GNU) | `\(...\)` | `\{2,4\}` |
| **ERE** (extended) | `grep -E`, `sed -E` (GNU also `-r`), `awk` | `+` | the pipe character | `(...)` | `{2,4}` |
| **PCRE-style** | Python `re`, `grep -P` (GNU), Perl, Java, JavaScript (similar) | `+` | the pipe character | `(...)` | `{2,4}` |

In BRE the special characters `+ ? | ( ) { }` are literal unless you put a backslash in front: a classic source of "my regex finds nothing" (tested):

```bash
echo 'abc123' | grep -o '[0-9]\+'      # 123   (GNU BRE with \+)
echo 'abc123' | grep -o '[0-9]+'       # no output, exit 1 (BRE: + is a literal plus sign)
echo 'abc123' | grep -oE '[0-9]+'      # 123   (ERE)
echo 'a+b'    | grep -o 'a+b'          # a+b   (BRE: literal plus)
echo 'foobar' | grep -oE 'foo|bar'     # foo, then bar
echo 'aaa' | sed -E 's/a{2}/X/'        # Xa
echo 'aaa' | sed 's/a\{2\}/X/'         # Xa    (BRE needs the backslashes)
```

Rule of thumb: **always use `grep -E` and `sed -E`** so you write the same syntax as Python. Note that `\+`, `\?` and `\|` in BRE are GNU extensions and are not portable to BSD/macOS tools; `-E` is portable.

**Character shortcuts that differ.** Python and PCRE have `\d` (digit), `\w` (word character), `\s` (whitespace), `\b` (word boundary). GNU grep and sed accept `\w`, `\s` and `\b` as extensions (tested with `grep -E` and `sed -E`), but not `\d` in `-E` mode, where `echo a1 | grep -E '\d'` finds nothing (use `[0-9]` or `[[:digit:]]`). `grep -P '\d+'` works on GNU grep when it is built with PCRE; macOS's default `grep` has varied, so check `grep --version` on your machine (here, `grep -P` worked on the Mac because its grep is a modern one).

**Greedy versus lazy.** By default, `*` and `+` take as much as they can ("greedy"):

```bash
echo '<b>bold</b> and <i>it</i>' | grep -oE '<.*>'       # the whole string, one match
echo '<b>bold</b> and <i>it</i>' | grep -oE '<[^>]*>'    # <b>  </b>  <i>  </i>
echo '<b>bold</b> and <i>it</i>' | grep -oP '<.*?>'      # same four tags: lazy with ?
```

`.*` ran to the *last* `>`. Fix it by describing "anything except the closing character" (`[^>]*`, works everywhere) or with a lazy quantifier `*?` (PCRE and Python only; not in ERE). The same in Python:

```python
import re
s = '<b>bold</b> and <i>it</i>'
print(re.findall(r'<.*>', s))    # ['<b>bold</b> and <i>it</i>']
print(re.findall(r'<.*?>', s))   # ['<b>', '</b>', '<i>', '</i>']
```

**Groups and backreferences.** Parentheses capture. In the replacement of `sed`, `\1` is the first group; in Python's `re.sub` it is also `\1` (or `\g<1>`); and a backreference inside a pattern finds repeats:

```bash
echo 'John Smith' | sed -E 's/(\w+) (\w+)/\2, \1/'      # Smith, John
echo 'aa bb cd'   | grep -oE '(.)\1'                    # aa, bb  (a doubled character)
```

```python
print(re.sub(r'(\w+) (\w+)', r'\2, \1', 'John Smith'))  # Smith, John
m = re.search(r'(?P<ip>\d+\.\d+\.\d+\.\d+) .* (?P<status>\d{3}) ', '10.0.0.5 - - "GET /x" 500 120')
print(m.group('ip'), m.group('status'))                  # 10.0.0.5 500
```

Named groups (`(?P<name>...)`) make log parsers readable. **Lookbehind and lookahead** (`(?<=\$)\d+` for "digits after a dollar sign") are PCRE and Python only: `echo 'price: $45, cost: $12' | grep -oP '(?<=\$)\d+'` printed `45` and `12`.

**The traps, with tested proof.**

1. *Unescaped dot.* `.` matches any character, so an IP pattern lets garbage through: `printf '10.0.0.1\n10x0y0z1\n' | grep -E '10.0.0.1'` prints **both** lines; `grep -E '^10\.0\.0\.1$'` prints only the real one. When you are searching for plain text, use `grep -F`.
2. *Alternation precedence.* `^cat|dog` means "starts with cat" **or** "contains dog", not "starts with cat or dog". On `cat`, `catalog`, `bobcat` the pattern `'^cat|dog'` matched `cat` and `catalog`; `'^(cat|dog)$'` matched only `cat`.
3. *Partial matches.* `grep cat` also hits `catalog` and `bobcat`; `grep -w cat` (whole word) matched only the line `cat`.
4. *Quoting.* Put regexes in single quotes so the shell does not treat `*`, `$`, `\` or `(` itself.
5. *Catastrophic backtracking.* See the deeper section.

> **Pitfall:** Do not parse HTML, nested JSON or CSV with quoted commas using regexes. Use `jq`, a real CSV reader or an HTML parser; regexes cannot count nesting.

> **Tip:** Test patterns interactively at regex101.com (choose the PCRE or Python flavour), and build them up from the anchors: start with a pattern that matches too little, and widen it.

::: deeper
**Where the dialects come from.** POSIX defines BRE and ERE (`regex(7)`), implemented by a DFA-style engine in GNU grep that matches in linear time. PCRE (Perl Compatible Regular Expressions), Python `re`, Java and JavaScript use a *backtracking* engine, which supports lookarounds and backreferences but can be exponentially slow. Python's `re` uses Perl-like syntax with a few differences (the named group syntax `(?P<name>...)`, no recursion); the third-party `regex` module adds more.

**Leftmost, and first alternative wins.** In backtracking engines, alternation tries branches in order and takes the first that succeeds, not the longest: in Python `re.findall(r'a|ab', 'ab')` returns `['a']` while `re.findall(r'ab|a', 'ab')` returns `['ab']` (tested). POSIX engines choose the *longest* match, so `echo ab | grep -oE 'a|ab'` prints `ab`, while `grep -oP 'a|ab'` (PCRE) prints `a` (both tested). Remember this when order of alternatives changes your output.

**Catastrophic backtracking.** A pattern like `(a+)+$` applied to `aaaaaaaaaaaaaaaaaaaaaaaa!` makes a backtracking engine try an exponential number of splits, so one crafted input can freeze a service: this class of bug is called ReDoS (regular-expression denial of service). Avoid nested quantifiers on overlapping patterns, set input length limits, and prefer engines with guaranteed linear time (RE2, Rust's `regex`) for untrusted input. See the networking and security course for more.

**Locale and Unicode.** `[a-z]` can behave differently across locales (in some, it includes uppercase letters); POSIX classes `[[:lower:]]` are safer. In Python 3, `\w` and `\d` match Unicode letters and digits by default for `str` patterns; pass `re.ASCII` to restrict them.

**Flags.** `grep -i`, Python `re.I`; `re.M` makes `^`/`$` match at each line in a multi-line string; `re.S` lets `.` match a newline; `re.X` allows comments and whitespace in the pattern. Use raw strings (`r'...'`) in Python so that backslashes reach the regex engine untouched.

> **Interview:** "Difference between greedy and lazy matching?" A greedy quantifier (`*`, `+`) consumes as much as possible and backs off only if the rest fails; a lazy one (`*?`, `+?`) consumes as little as possible. `<.*>` on `<a><b>` matches the whole string, `<.*?>` matches `<a>`.

> **Interview:** "Why does `grep 'a+'` not find `aaa`?" In basic regular expressions `+` is an ordinary character. Use `grep -E 'a+'` or `grep 'a\+'` (GNU).

> **Interview:** "What is ReDoS?" Regular-expression denial of service: an input that forces a backtracking engine into exponential work, for example against `(a+)+$`. Defend with linear-time engines, simpler patterns and input limits.
:::

::: check
?? Which of these needs `-E` to mean "one or more digits" in `grep`: `[0-9]+` or `[0-9]\+`?
`[0-9]+` needs `-E`. In basic mode the GNU form is `[0-9]\+`; without either, `+` is a literal plus sign.

?? How do you match a literal dot in an IP address pattern?
Escape it as `\.` (or put it in a bracket `[.]`). A bare `.` matches any character.

?? `echo '<b>x</b>' | grep -oE '<.*>'` prints the whole string. How do you get just `<b>` and `</b>`?
Use `grep -oE '<[^>]*>'`, or with GNU `grep -oP '<.*?>'`. Both stop at the first closing bracket.
:::

::: resources
- Video: [Learn Regular Expressions (Regex): Crash Course for Beginners](https://www.youtube.com/watch?v=ZfQFUJhPqMM) · freeCodeCamp, 45 minutes
- Video: [Learn Regular Expressions In 20 Minutes](https://www.youtube.com/watch?v=rhzKDrUiJVk) · Web Dev Simplified
- Article: [Regular-Expressions.info](https://www.regular-expressions.info/) · the reference site, with a page per dialect and per engine
- Docs: [Python Regular Expression HOWTO](https://docs.python.org/3/howto/regex.html) · the official tutorial for `re`
- Docs: [regex(7) man page](https://man7.org/linux/man-pages/man7/regex.7.html) · POSIX basic and extended syntax
- Lab: [regex101](https://regex101.com/) · live tester with explanation; pick the flavour that matches your tool
- Lab: [RegexOne](https://regexone.com/) · interactive lessons, good for a first pass
:::

## Scripting and remote work

Once a one-liner works, you save it as a script; once a script matters, it must be safe to run unattended; and most of the machines you care about are far away, so you reach them over SSH. This group covers writing bash scripts, making them robust, keeping work alive when your terminal closes, and the remote toolkit: SSH, `rsync`, package managers, `make`, cron and environment variables.

### Bash scripting: variables, conditionals, loops, functions and arguments

::: plain
A shell script is a to-do list you write once so the computer can follow it as often as you like. The commands are the ones you already type, and the script adds memory (variables), decisions (if), repetition (loops) and reusable routines (functions). Like a recipe, it takes ingredients from outside (arguments) and reports at the end whether it worked (an exit code).
:::

**A first script.** Save as `greet.sh`, make it executable with `chmod +x greet.sh`, run it as `./greet.sh`:

```bash
#!/usr/bin/env bash
# usage: greet.sh NAME [COUNT]
name=${1:?usage: greet.sh NAME [COUNT]}
count=${2:-2}

greet() {
  local who=$1 n=$2
  for ((i = 1; i <= n; i++)); do
    echo "Hello, $who ($i of $n)"
  done
}

if [[ $count -gt 5 ]]; then
  echo "count too large: $count" >&2
  exit 2
fi

greet "$name" "$count"
echo "args=$# script=$0"
```

Three runs on the Mac (bash 3.2):

```bash
./greet.sh Asha
# Hello, Asha (1 of 2)
# Hello, Asha (2 of 2)
# args=1 script=./greet.sh
./greet.sh
# ./greet.sh: line 3: 1: usage: greet.sh NAME [COUNT]       (exit code 1)
./greet.sh "Asha Rao" 9
# count too large: 9                                        (exit code 2)
```

The first line, the **shebang**, tells the kernel which interpreter runs the file; `#!/usr/bin/env bash` finds `bash` on the `PATH`, which is friendlier than a fixed path such as `/bin/bash` (on macOS the bash in `/bin` is 3.2, while Homebrew installs newer bash elsewhere).

**Variables.** `name=value` with **no spaces** around `=`. Read with `$name` or `${name}`. All variables are strings; arithmetic goes in `$(( ))`. Special ones: `$1`, `$2`... are positional arguments, `$#` the count, `$@` all arguments (quote it: `"$@"`), `$?` the last exit code, `$$` the shell's process ID, `$0` the script name. Useful expansions: `${1:?message}` aborts with the message if unset, `${2:-2}` gives a default, `${var:+text}` gives text only if `var` is set. `local` keeps a variable inside a function.

**Tests.** `[ ... ]` and `[[ ... ]]` evaluate conditions; `if` runs on the exit code, so any command works as a condition.

```bash
x=5
[ "$x" -gt 3 ] && echo "single bracket ok"      # numeric: -eq -ne -lt -le -gt -ge
[[ $x == 5 && -n $x ]] && echo "double bracket ok"
[ -f /etc/passwd ] && echo "file exists"        # -f file, -d dir, -e exists, -r -w -x perms
[ -z "" ] && echo "empty"                       # -z empty string, -n non-empty
```

Strings compare with `=` (or `==` in `[[`), numbers with `-eq`, `-lt` and friends (or inside `(( ))`). The spaces inside the brackets are mandatory because `[` is a command. The well-known failure:

```bash
s="a b"; [ $s = "a b" ]
# bash: [: too many arguments       (unquoted $s became two words)
```

**Loops.**

```bash
for f in a b c; do echo -n "$f "; done; echo           # a b c
i=0; while [ $i -lt 3 ]; do echo "i=$i"; i=$((i+1)); done
while IFS=, read -r name age; do echo "$name is $age"; done <<'CSV'
asha,31
ben,27
CSV
# asha is 31
# ben is 27
```

`for f in *.csv` loops over files (safe for spaces, as you saw earlier), `for ((i=0; i<n; i++))` counts, and `while read -r line; do ... done < file` reads a file line by line (`-r` keeps backslashes literal, `IFS=` keeps leading spaces). `break` and `continue` work as in other languages. `case` is a pattern switch:

```bash
case "foo.tar.gz" in
  *.tar.gz) echo tarball ;;
  *.zip)    echo zip ;;
  *)        echo other ;;
esac                                  # tarball
```

**Functions** take arguments as `$1`, `$2`... and "return" a status. To return *data*, print it and capture with `$( )`:

```bash
is_even() { (( $1 % 2 == 0 )); }
is_even 4 && echo "4 even"            # 4 even
is_even 5 || echo "5 odd"             # 5 odd
get() { echo "value-$1"; }
v=$(get 9); echo "$v"                 # value-9
```

**Arrays.** Bash arrays (tested on 3.2 and 5.2) hold several words without the splitting trouble:

```bash
arr=(one "two words" three)
echo "${#arr[@]} items; second: ${arr[1]}"     # 3 items; second: two words
for a in "${arr[@]}"; do echo "[$a]"; done     # [one] [two words] [three]
for a in ${arr[@]}; do echo "<$a>"; done       # <one> <two> <words> <three>   (unquoted: broken)
arr+=(four); echo "${arr[@]: -1}"              # four
```

Always write `"${arr[@]}"`. Associative arrays (`declare -A ages=([asha]=31)`) need bash 4+: they work on Linux (`31`) but on the Mac's bash 3.2 fail with `declare: -A: invalid option`.

**Here-documents and arguments.** `cat <<-EOT` strips leading tab characters, so the text can be indented inside a function. `set -- a "b c" d` sets positional parameters, and `"$@"` then expands to three words (`[a] [b c] [d]`), while `"$*"` joins them into one (`[a b c d]`). For options, use `getopts` (short flags) or a `case` loop over `"$@"`:

```bash
count=1; verbose=0
while getopts "n:v" opt; do
  case $opt in n) count=$OPTARG ;; v) verbose=1 ;; *) exit 2 ;; esac
done
shift $((OPTIND - 1))        # the rest of "$@" are the non-option arguments
echo "count=$count verbose=$verbose rest=$*"
# bash go.sh -n 3 -v file1 file2   prints:  count=3 verbose=1 rest=file1 file2
```

> **Pitfall:** `[ $a = $b ]` with empty variables gives a syntax error; `for f in $(ls)` splits on spaces; `cd $dir && rm *` deletes in the wrong place if the `cd` fails and you forgot `&&`. Quote every expansion, and prefer `[[ ]]` in bash scripts.

> **Tip:** Use `printf` rather than `echo` for anything with escapes or options: `echo -n` and `echo -e` behave differently between shells and platforms, while `printf '%s\n' "$x"` is the same everywhere.

::: deeper
**Bash versus POSIX `sh`.** Scripts starting with `#!/bin/sh` should stick to POSIX: no `[[ ]]`, no arrays, no `${var^^}`, no `<( )`. On Debian and Ubuntu `/bin/sh` is `dash`, so a "bashism" fails there with a confusing error even though it works when you run the same file with `bash`. Decide per script: bash for anything non-trivial (and say so in the shebang), `sh` only where you truly need portability, such as minimal container images.

**Version differences you will meet.** Bash 3.2 (macOS `/bin/bash`) lacks associative arrays, `mapfile`/`readarray`, `${var^^}` and `${var,,}` (case conversion), `|&`, and `&>>`. Bash 5.2 (Ubuntu 24.04) has them all. In tests, `p=/var/log/app.log; echo "${p##*/} ${p%/*} ${p/log/LOG} ${p//log/LOG} ${p^^}"` printed `app.log /var/log /var/LOG/app.log /var/LOG/app.LOG /VAR/LOG/APP.LOG` on Linux but `bad substitution` on the Mac. Test on the same version you deploy to.

**Subshells and scope.** `( ... )` and `$( ... )` and each side of a pipe run in a *subshell*: a copy of the shell. Variable changes there do not reach the parent, which is why `echo a b | read x y` (in bash) leaves `x` unset in the parent shell. `{ ...; }` groups without a subshell. `cd` inside a subshell, as in `(cd /tmp && make)`, does not change your directory.

**Arithmetic.** `$(( ))` handles integers only (64-bit), with C operators: `$(( 10 / 3 ))` is `3`, `$(( 10 % 3 ))` is `1`, `$(( 2 ** 10 ))` is `1024`. For decimals use `awk` or `bc`. `(( ))` alone is a command whose status is false when the value is 0.

**`source` versus running.** `./script.sh` starts a new process; `source script.sh` (or `. script.sh`) runs the lines in the *current* shell, which is how `~/.bashrc` and virtualenv activation scripts change your environment.

**Where the time goes.** Each external command in a loop costs a `fork` and `exec` (roughly a millisecond). A loop calling `awk` 100,000 times is slow; one `awk` process reading the whole file is fast. Use builtins (`[[`, `${var%...}`, `$(( ))`) in hot loops, or hand the job to `awk` or Python.

> **Interview:** "`$@` versus `$*`?" Quoted, `"$@"` expands to each argument as a separate word and preserves spaces inside them; `"$*"` joins all arguments into one word separated by the first character of `IFS`. Use `"$@"` to forward arguments.

> **Interview:** "Difference between `[ ]` and `[[ ]]`?" `[ ]` is a regular command (POSIX), so its arguments are subject to word splitting and globbing and needs quoting; `[[ ]]` is bash syntax that parses its own expression, so no splitting, and it adds `=~` regex matching, pattern `==` and `&&`/`||`.

> **Interview:** "How do you pass a list of file names with spaces between functions?" Use an array and expand it quoted: `files=("a b.txt" c.txt); process "${files[@]}"`.
:::

::: check
?? What is wrong with `if [ $name = "Asha" ]; then`?
If `name` is empty or contains spaces, the unquoted expansion breaks the test (`[: too many arguments` or a syntax error). Write `[ "$name" = "Asha" ]` or `[[ $name == Asha ]]`.

?? How does a bash function return a string?
It cannot return one directly (only an exit status 0 to 255); it prints the string and the caller captures it with `v=$(func)`.

?? Why does `for a in ${arr[@]}` print `two` and `words` separately for the element `"two words"`?
The unquoted expansion is split into words again. Use `"${arr[@]}"`, which keeps each element as one word.
:::

::: resources
- Video: [Lecture 2: Shell Tools and Scripting (2020)](https://www.youtube.com/watch?v=kgII-YWo3Zw) · Missing Semester, variables, functions and control flow
- Video: [Bash Scripting Tutorial for Beginners](https://www.youtube.com/watch?v=tK9Oc6AEnR4) · freeCodeCamp, 48 minutes
- Video: [The Complete Bash Scripting Course](https://www.youtube.com/watch?v=Sx9zG7wa4FA) · You Suck at Programming, a long full-course walk-through
- Docs: [Bash Reference Manual](https://www.gnu.org/software/bash/manual/bash.html) · the authoritative reference
- Article: [The Bash Guide](https://mywiki.wooledge.org/BashGuide) · Greg's Wiki, the best free tutorial for correct habits
- Book: [Effective Shell](https://effective-shell.com/) · Dave Kerr, free online, daily-use focus
- Docs: [Google Shell Style Guide](https://google.github.io/styleguide/shellguide.html) · when to use shell and how to write it readably
:::

### Writing robust scripts: set -euo pipefail, traps, ShellCheck and idempotency

::: plain
A script you run by hand while watching is forgiving: you see an error and stop. A script that runs at 3 a.m. from cron has nobody watching, so it must stop itself when something goes wrong, clean up after itself, and be safe to run twice. Think of the safety checklist on an aircraft or a lab bench: a handful of habits that prevent the same few disasters.
:::

**The safety switches.** Put this near the top of every bash script:

```bash
set -euo pipefail
```

| Option | Effect | What it prevents |
|---|---|---|
| `-e` (errexit) | Exit when a simple command fails | Carrying on with half-done work |
| `-u` (nounset) | Using an unset variable is an error | `rm -rf "$DIR/"` becoming `rm -rf /` after a typo |
| `-o pipefail` | A pipeline fails if any stage fails | `curl ... \| jq ...` hiding a failed download |

Each one, tested on bash 5.2:

```bash
bash -c 'false; echo "still running"'                        # default: prints "still running"
bash -c 'set -e; false; echo "not printed"'; echo "exit=$?"  # exit=1
bash -c 'set -u; echo "$undefined_var"'                      # bash: line 1: undefined_var: unbound variable
bash -c 'set -e; false | true; echo "no pipefail: continues"'        # continues
bash -c 'set -eo pipefail; false | true; echo "not printed"'; echo "exit=$?"   # exit=1
```

**`set -e` has holes.** It is deliberately ignored in many places, so do not rely on it as your only defence:

```bash
bash -c 'set -e; f() { false; echo "f continues"; }; if f; then echo "then"; fi'
# f continues
# then            (inside an if condition, errexit is off for the whole function)
bash -c 'set -e; grep -q nope /etc/passwd || true; echo "survived"'     # || true: deliberate
bash -c 'set -e; false && echo x; echo "after && list: still running"'   # failure in a && list is ignored
```

A failed command on the left of `&&` or `||`, in an `if` condition, or in a `while` test never triggers the exit. Also, `local v=$(false)` hides the failure behind `local`'s own success (tested: `rc=0`). Declare and assign on two lines: `local v; v=$(cmd)`. Finally, `((i++))` when `i` is 0 evaluates to 0 and therefore returns status 1: on bash 5.2 `set -e; i=0; ((i++)); echo survived` exits silently with code 1; the Mac's bash 3.2 survived. Write `i=$((i+1))` instead.

**Clean up with `trap`.** `trap 'commands' EXIT` runs when the script ends for any reason (normal exit, error, `exit` call, SIGINT or SIGTERM). Use it for temp files and locks. A complete robust script (ran on the Mac with bash 3.2 and in a Debian container with bash 5.2, same output):

```bash
#!/usr/bin/env bash
set -euo pipefail

workdir=$(mktemp -d)
cleanup() {
  local code=$?
  rm -rf "$workdir"
  echo "cleanup: removed temp dir, exit code was $code" >&2
}
trap cleanup EXIT

echo "working in a fresh temp dir"
echo "data" > "$workdir/out.txt"
mkdir -p "$workdir/a/b"                    # safe to repeat: no error if it exists
echo "about to search for a missing word"
grep -q "needle" "$workdir/out.txt"        # exit 1: set -e stops the script here
echo "never reached"
```

```text
working in a fresh temp dir
about to search for a missing word
cleanup: removed temp dir, exit code was 1
```

The script stopped at the failing `grep`, the trap removed the temporary directory, and the exit code (1) survived to the caller. `mktemp -d` creates a uniquely named directory with mode 700; never use a fixed name like `/tmp/out.txt`, which two runs (or an attacker) can collide on. Other traps: `trap 'echo failed at line $LINENO >&2' ERR` (with `set -E` so functions inherit it) prints the line of a failure, and `trap 'echo got TERM; exit 143' TERM` handles termination (tested: `got TERM`, exit 143).

**Idempotent means safe to repeat.** A script is idempotent if running it twice leaves the same state as running it once, so retries after a crash are harmless. Prefer commands that describe a desired end state:

```bash
mkdir -p /tmp/x/y              # no error when it exists (plain mkdir fails with exit 1)
ln -sfn /tmp/x link1           # -f replaces an existing link; link1 -> /tmp/x each time
grep -qxF 'export FOO=1' ~/.rc || echo 'export FOO=1' >> ~/.rc     # append only once
rm -f file                     # no error when missing
```

Other tricks: write to a temp file then `mv` into place (atomic), and use a lock to stop two copies running at once: `flock -n 9 || { echo "already running"; exit 1; }` (Linux `flock`; the second of two concurrent runs printed `second: locked`).

**Lint with ShellCheck.** ShellCheck is a static analyser that finds unquoted variables, wrong tests, useless `cat` and dozens of classic bugs, each with a numbered explanation (for example SC2086, "double quote to prevent globbing and word splitting"). Run `shellcheck script.sh`; install with `brew install shellcheck` or `apt install shellcheck`. (It is not installed on the machines used to prepare this guide, so no ShellCheck output is shown here.) Use it in your editor and in CI.

**Other habits.** Quote everything. Print errors to stderr (`echo "..." >&2`). Validate arguments early. Use `"${VAR:?}"` on dangerous variables. Use `readonly` for constants. Log with a timestamp. Use `mktemp`, not fixed temp names. Check for required tools: `command -v jq >/dev/null || { echo "jq missing" >&2; exit 1; }`. Locate the script's own folder for relative files: `cd "$(dirname "${BASH_SOURCE[0]}")"`. Keep scripts short: past about 100 lines, consider Python.

> **Pitfall:** `set -e` inside a script does not protect a function called from an `if`, and `cmd | tee log` masks `cmd`'s failure unless `pipefail` is set. Test the failure path on purpose, as in the example above.

::: deeper
**Portable versus bash-only.** `set -eu` and `trap ... EXIT` are POSIX; `set -o pipefail`, `[[ ]]`, arrays, `local` (common but not in older POSIX), `$BASH_SOURCE` and `trap ... ERR` are bash features (some also exist in zsh and ksh). Do not assume `pipefail` under `sh`: check the shell you target. If the shebang says `sh`, stay portable and test with `dash`; otherwise use bash and say so.

**The debates about `set -e`.** Many experienced authors (see Greg's Wiki, "BashFAQ/105") argue that `set -e` is unpredictable because of the exceptions above, and prefer explicit `cmd || die "message"` checks. A common compromise: use `set -euo pipefail` as a safety net *and* check critical steps explicitly. Whichever you choose, know the exceptions.

**Signals and traps.** `EXIT` fires on normal termination and after handling most signals. SIGKILL and SIGSTOP cannot be trapped, so a `kill -9` skips your cleanup: stale lock files and temp directories must therefore be tolerated by the next run (another reason for idempotency, and for locks such as `flock` that the kernel releases automatically when the process dies). In a trap for `INT`, finish by exiting with `130`, the conventional code for death by SIGINT.

**Error messages that help.** A good failure message says what failed, with which input, and what to try: `die() { echo "error: $*" >&2; exit 1; }`. In cron, output is mailed or lost, so also log to a file, or send to `logger -t myjob` to reach syslog or the journal.

**Testing scripts.** `bash -n script.sh` checks syntax without running; `bash -x` traces; `bats-core` is a test framework for shell. Run scripts in a container or with a temporary `HOME` when they touch state. Use `--dry-run` options in your own scripts that print what would change.

> **Interview:** "What does `set -euo pipefail` do and what are its limits?" It stops on the first failing command, on use of an unset variable, and on a failing stage in a pipeline. Limits: errexit is ignored in `if` and `while` conditions, on the left of `&&`/`||`, and in command substitutions assigned with `local`, so you still need explicit checks.

> **Interview:** "What is idempotency and why does it matter in operations scripts?" Running the script again produces the same end state with no errors or duplicates. It makes retries safe after partial failure and lets schedulers rerun jobs freely; you achieve it with `mkdir -p`, `ln -sfn`, existence checks and atomic writes.

> **Interview:** "How do you make sure a temp file is deleted even if the script fails?" Create it with `mktemp` and register `trap 'rm -f "$tmp"' EXIT` right after, so the handler runs on any exit path except SIGKILL.
:::

::: check
?? What does `set -u` protect you from?
Using a variable that was never set, usually from a typo or a missing argument, so that `rm -rf "$DIR/"` cannot silently become `rm -rf /`. The shell stops with an `unbound variable` error.

?? Why might `set -e` not stop the script when a function called inside `if my_func; then` fails midway?
Errexit is disabled for commands that run as part of an `if` condition, including the whole called function, so the failing line is ignored and the function continues.

?? Name three ways to make a script safe to run twice.
`mkdir -p` instead of `mkdir`; `ln -sfn` for links; checks such as `grep -qxF line file || echo line >> file`; also atomic `mv` of a temp file and `rm -f`.
:::

::: resources
- Article: [Unofficial Bash Strict Mode](http://redsymbol.net/articles/unofficial-bash-strict-mode/) · the classic write-up of `set -euo pipefail` and IFS
- Article: [BashFAQ/105: Why doesn't set -e do what I expected?](https://mywiki.wooledge.org/BashFAQ/105) · the honest account of errexit's exceptions
- Docs: [ShellCheck wiki](https://www.shellcheck.net/wiki/) · an explanation page for every warning code
- Lab: [ShellCheck online](https://www.shellcheck.net/) · paste a script and get diagnostics with no install
- Video: [Linting and Improving Your Bash Scripts with ShellCheck](https://www.youtube.com/watch?v=28Ygo05cLmo) · Nick Janetakis
- Docs: [Bash manual: The Set Builtin](https://www.gnu.org/software/bash/manual/html_node/The-Set-Builtin.html) · each option precisely
- Docs: [Google Shell Style Guide](https://google.github.io/styleguide/shellguide.html) · conventions used for production scripts
:::

### Jobs, signals, nohup, tmux and screen

::: plain
Starting a long job in a terminal is like starting a kettle in a kitchen and then being told to leave the room. When you close the terminal, the system sends a "hang up" message to everything you started, and most programs obey it and stop. Job control lets you park tasks in the background, **signals** are the short messages (stop, continue, terminate) you can send to a running program, and tools such as `nohup`, `tmux` and `screen` keep the work going after you walk away, and let you come back to it later.
:::

**Foreground and background jobs.** A command you run normally holds the terminal (foreground). Append `&` to run it in the background: the shell prints its job number and returns a prompt at once. `Ctrl-Z` suspends the foreground job; `bg` resumes it in the background, `fg` brings it back. `jobs` lists them.

```bash
sleep 300 &          # start in background: [1] 4242
jobs                 # [1]+  Running    sleep 300 &
fg %1                # bring it to the foreground (Ctrl-Z to suspend, then bg %1)
kill %1              # signal job 1 (a job number starts with %)
```

`$!` is the process ID of the last background command and `wait` waits for background processes to finish and returns their exit status: `sleep 2 & pid=$!; kill -TERM $pid; wait $pid; echo $?` prints `143` (128 + 15) in bash. `jobs` only tracks jobs of the *current shell*; another terminal cannot see them.

**Signals.** A **signal** is a small numbered message the kernel delivers to a process, from the terminal, from another process (`kill`) or from the kernel itself. Each has a default action (terminate, ignore, stop, continue), and a program may install a handler to do something else, except for two it cannot catch.

| Signal | Number (Linux) | Default | Typical use |
|---|---|---|---|
| `SIGHUP` | 1 | terminate | Terminal closed; many daemons reload config on it |
| `SIGINT` | 2 | terminate | `Ctrl-C` |
| `SIGQUIT` | 3 | terminate + core dump | `Ctrl-\` |
| `SIGKILL` | 9 | terminate, **cannot be caught** | Last resort: `kill -9` |
| `SIGTERM` | 15 | terminate | Polite request to exit: the default of `kill` |
| `SIGSTOP` | 19 | stop, cannot be caught | Pause a process; `Ctrl-Z` sends the catchable `SIGTSTP` |
| `SIGCONT` | 18 | continue | Resume a stopped process |
| `SIGUSR1`, `SIGUSR2` | 10, 12 | terminate | Defined by the application |
| `SIGCHLD` | 17 | ignore | A child exited |

The numbers above come from a Linux container; on macOS (tested) several differ: STOP is 17, CONT 19, USR1 30, CHLD 20. So use names (`kill -TERM`, `kill -STOP`), not numbers, in portable scripts. `kill -l` lists all of them.

**The right way to stop a process.** Send `SIGTERM` first (`kill PID`) so the program can flush buffers and clean up; wait a few seconds; use `kill -9 PID` only if it ignores you. `SIGKILL` gives the process no chance to run any cleanup: lock files stay, partial writes remain. An exit status of 143 means "ended by SIGTERM", 137 "ended by SIGKILL". Find processes by name with `pgrep -x name` and stop by name with `pkill -x name` (`-x` means exact match; without it `pkill sleep` also matches names that merely contain "sleep").

```bash
sleep 20 & sleep 20 & pgrep -c -x sleep     # 2
pkill -x sleep; wait; pgrep -c -x sleep     # 0 (pgrep prints 0 and exits 1)
```

**Handling signals in your own scripts.** `trap` installs a handler (tested in bash 5.2):

```bash
bash -c 'trap "echo caught HUP" HUP; trap "echo caught INT" INT; kill -HUP $$; kill -INT $$; echo done'
# caught HUP
# caught INT
# done
```

**Surviving a closed terminal.** When a terminal closes, the kernel sends `SIGHUP` to the session's foreground process group, and the shell forwards it to its jobs. Four ways to keep a job alive:

1. `nohup cmd > out.log 2>&1 &`: `nohup` starts the command with `SIGHUP` ignored. If you do not redirect its output, it appends to `nohup.out` and says so (tested on a terminal: `nohup: ignoring input and appending output to 'nohup.out'`).
2. `disown`: after `cmd &`, `disown` removes the job from the shell's list so the shell will not send it a hangup. Use `disown -h` to keep it listed but unsignalled.
3. `setsid cmd` (Linux) starts the command in a new session, detached from the terminal.
4. Best for interactive work: a **terminal multiplexer**.

**tmux and screen.** A terminal multiplexer runs a server process on the machine that owns your terminal *sessions*. Your window is just a view onto one. If the SSH connection drops, the server (and everything inside) keeps running; you log in again and **reattach**. It is the standard tool for anything long on a remote machine, such as a data backfill or an `rsync` of terabytes.

```bash
tmux new -s backfill         # new session named backfill
# ... start your job, then press Ctrl-b and then d to detach ...
tmux ls                      # list sessions
tmux attach -t backfill      # come back later, even from another SSH connection
```

The tmux commands start with the **prefix key**, `Ctrl-b` by default: `prefix %` splits the window into left and right panes, `prefix "` top and bottom, `prefix o` moves between panes, `prefix c` opens a new window, `prefix n` and `prefix p` switch windows, `prefix [` enters scroll mode (`q` leaves it), `prefix d` detaches. `screen` is the older equivalent: `screen -S name`, detach with `Ctrl-a d`, `screen -ls`, `screen -r name`. macOS ships screen 4.00.03 (tested); tmux is not preinstalled there (`brew install tmux`) and is usually installed on servers by `apt install tmux` or `dnf install tmux`. Neither was available to run in the containers used for this guide, so these commands are shown without output.

> **Pitfall:** `nohup cmd &` followed by closing the terminal still kills the job if `cmd` reads from the terminal or if something sends `SIGKILL`. Redirect stdin from `/dev/null` too: `nohup cmd < /dev/null > out.log 2>&1 &`.

> **Tip:** For anything that must run on a schedule or restart after a crash, do not use a shell job at all: use a service manager (`systemd` unit, covered in the sysadmin section) or a scheduler such as cron. Jobs and multiplexers are for interactive work.

::: deeper
**Process groups and sessions.** The shell puts each pipeline in its own **process group** and the terminal has one foreground group. `Ctrl-C` makes the terminal driver send `SIGINT` to every process in the foreground group (not just the first command of the pipeline). A **session** is a set of process groups sharing a controlling terminal; when the session leader (your login shell) exits, the kernel sends `SIGHUP`. `setsid` creates a new session with no controlling terminal, which is also the first step of writing a traditional daemon. You will build these pieces in C in the processes section.

**Job control in scripts.** Job control (`%1`, `fg`, `bg`) is enabled in interactive shells. In a script you can enable it with `set -m`; the test `set -m; sleep 30 & sleep 30 & jobs; kill %1 %2` listed `[1]- Running sleep 30 &` and `[2]+ Running sleep 30 &`, then reported one `Terminated`. Usually scripts simply collect PIDs with `$!` and `wait` for them.

**`SIGSTOP` and the process state.** A stopped process shows state `T` in `ps`; after `SIGCONT` it is `S` or `R` again. In a test, `ps -o stat= -p $p` printed `T` after `kill -STOP` and `S` after `kill -CONT`. Stopped processes keep their memory, so a stopped JVM still holds its heap.

**Zombies and orphans.** A child that exited but whose parent has not called `wait` stays in the process table as a **zombie** (state `Z`); it uses no memory but holds a PID. `wait` in your script avoids them. If the parent dies first, the child is re-parented to PID 1, which reaps it (in a container, PID 1 must do this job: one reason for `tini` or Docker's `--init`).

**Graceful shutdown of services.** Orchestrators such as Kubernetes and `systemd` send `SIGTERM`, wait a grace period (30 seconds by default in Kubernetes), then `SIGKILL`. A job that ignores `SIGTERM` gets killed hard, so long-running programs (Spark drivers, Kafka consumers) should handle it to commit offsets and flush data. Shell scripts that `exec` their final command let that command receive the signal directly: `exec java -jar app.jar` rather than `java -jar app.jar`, otherwise the shell is PID 1 and may not forward it.

> **Interview:** "What is the difference between `SIGTERM` and `SIGKILL`?" `SIGTERM` (15) asks a process to exit and can be caught, so it can clean up. `SIGKILL` (9) is enforced by the kernel and cannot be caught, blocked or ignored; the process gets no chance to run cleanup. Always try `SIGTERM` first.

> **Interview:** "How do you run a long job on a server and keep it after you disconnect?" Start it in `tmux` or `screen` and detach; or `nohup cmd > log 2>&1 &` (and `disown`); for anything permanent, a `systemd` service. The reason jobs die otherwise: closing the terminal sends `SIGHUP` to the session's processes.

> **Interview:** "What does exit code 137 mean?" The process was terminated by signal 9 (128 + 9), usually `SIGKILL`, very often from the kernel's out-of-memory killer or a container runtime enforcing a memory limit.
:::

::: check
?? What is the difference between `Ctrl-C`, `Ctrl-Z` and `Ctrl-D`?
`Ctrl-C` sends `SIGINT` to the foreground job (usually terminates it). `Ctrl-Z` sends `SIGTSTP` to suspend it. `Ctrl-D` is not a signal: it signals end of input on stdin.

?? Why can a program not handle `SIGKILL`?
The kernel guarantees that `SIGKILL` and `SIGSTOP` cannot be caught, blocked or ignored, so an administrator always has a way to stop a runaway process.

?? You started `python job.py &` and closed the terminal; the job died. Name two ways to prevent that next time.
Run it with `nohup ... &` (plus `disown`), or in `tmux`/`screen`. A `systemd` unit is the proper choice for a permanent service.
:::

::: resources
- Video: [Linux Signals Explained: SIGTERM vs SIGKILL and More](https://www.youtube.com/watch?v=G1lDOfa1muY) · Bit Byte Talks
- Video: [Managing Processes in Linux (jobs, fg, bg, &, nohup, kill)](https://www.youtube.com/watch?v=PQp_YPGg7GQ) · Jadi, 30 minutes
- Video: [tmux: Zero to Hero in 8 Minutes](https://www.youtube.com/watch?v=BjGMQOhujiI) · Neural Download
- Docs: [signal(7) man page](https://man7.org/linux/man-pages/man7/signal.7.html) · every signal, its default action and the rules
- Article: [A Quick and Easy Guide to tmux](https://hamvocke.com/blog/a-quick-and-easy-guide-to-tmux/) · Hamvocke, the usual first read
- Docs: [tmux wiki: Getting started](https://github.com/tmux/tmux/wiki/Getting-Started) · official introduction and key reference
- Docs: [GNU Screen manual](https://www.gnu.org/software/screen/manual/screen.html) · the reference for the older multiplexer
:::

### SSH: keys, config, agent, port forwarding, scp and rsync

::: plain
SSH (Secure Shell) is a locked, private telephone line to another computer. Instead of a password you carry a key pair: a **private key** that never leaves your laptop (the physical key) and a **public key** that you hand to every server you should be able to enter (the lock). The server tests that you hold the matching key without you ever sending it. Once the line is open you can run commands, copy files, or forward other network traffic through it as if through a tunnel.
:::

**Key pairs.** Generate one key per machine you use, with a passphrase. Today's default choice is **ed25519**: short keys, fast, strong.

```bash
ssh-keygen -t ed25519 -N '' -C 'demo@laptop' -f ./id_demo
# Generating public/private ed25519 key pair.
# Your identification has been saved in ./id_demo
# Your public key has been saved in ./id_demo.pub
# The key fingerprint is:
# SHA256:4rENZ7SYUgLbJwtsWOlWh+KoJadf8WB+vb8NAaQgkEg demo@laptop
```

(This is a throwaway key in a scratch folder, tested with OpenSSH 10.3 on the Mac. `-N ''` means an empty passphrase, which is fine for a demo; for a real key leave `-N` out so that `ssh-keygen` asks you for a passphrase, and use a path such as `-f ~/.ssh/id_work`.) The command creates `id_demo` (private, mode `600`, never share it) and `id_demo.pub` (one line starting `ssh-ed25519 AAAA...`, safe to share). Show the fingerprint of a key with `ssh-keygen -lf id_demo.pub`. Install the public key on a server with `ssh-copy-id -i ~/.ssh/id_work.pub user@host` (it appends the line to `~/.ssh/authorized_keys` on the server); then `ssh user@host` logs in without a password. SSH refuses a private key that others can read: keep `~/.ssh` at `700` and private keys at `600`, as the permissions topic explained.

**First connection and host keys.** The first time you connect, SSH shows the server's host key fingerprint and asks you to accept it; it stores it in `~/.ssh/known_hosts`. If the key later changes, SSH warns loudly, because it could be a man-in-the-middle attack (or a rebuilt server). Do not ignore that warning; verify with the administrator, then remove the old entry with `ssh-keygen -R host`.

**The agent.** `ssh-agent` is a background process that holds your *unlocked* private keys in memory, so you type the passphrase once: `ssh-add ~/.ssh/id_work`, then `ssh-add -l` lists them. On macOS, `ssh-add --apple-use-keychain` stores the passphrase in the Keychain (`UseKeychain yes` and `AddKeysToAgent yes` in the config make it automatic).

**The config file.** `~/.ssh/config` turns long commands into short names. Here is one (saved as `config`), with the result SSH computes, checked with `ssh -G` (which prints the effective configuration without connecting):

```text
Host bastion
    HostName bastion.example.com
    User ops
    IdentityFile ~/.ssh/id_demo

Host db-*
    User dbadmin
    ProxyJump bastion
    ForwardAgent no

Host *
    ServerAliveInterval 30
    IdentitiesOnly yes
```

```bash
ssh -F config -G db-prod | grep -E '^(hostname|user|proxyjump|serveraliveinterval|identitiesonly) '
# user dbadmin
# hostname db-prod
# identitiesonly yes
# serveraliveinterval 30
# proxyjump bastion
```

`ssh db-prod` now means "log in as `dbadmin`, going through `bastion` first". The first value found for an option wins, so put specific `Host` blocks before `Host *`. **`ProxyJump`** (`ssh -J bastion db-prod` on the command line) is the modern way to pass through a **jump host** (bastion): your connection is forwarded by the bastion, so the private database network is reachable without opening it to the internet. The file must not be writable by others (`chmod 600 ~/.ssh/config`).

**Running commands and copying files.**

```bash
ssh db-prod 'df -h /'                 # run one command and return
ssh db-prod 'tail -n 50 /var/log/app.log' | grep ERROR    # filter locally
scp report.csv db-prod:/tmp/          # copy a file (scp -r dir host:path for a tree)
```

Quote the remote command so that your local shell does not expand it. Pipes work across SSH: `tar czf - data/ | ssh db-prod 'tar xzf - -C /backup'`. For anything bigger than a few files use **rsync**.

**rsync: copy only what changed.** `rsync -a src/ host:dst/` compares both sides and transfers only differences (over SSH by default), which makes repeated runs fast and interrupted transfers resumable with `--partial`. Always try with `-n` (dry run) and `-v` first. A local trial on Linux with GNU rsync 3.2.8:

```bash
rsync -avn src/ dst/               # dry run: shows a.txt, sub/, sub/b.txt as it would copy
rsync -a src/ dst/                 # copy for real
echo c > src/c.txt
rsync -av --delete src/ dst/       # sends c.txt; --delete also removes files gone from src
# sending incremental file list
# c.txt
```

| Flag | Meaning |
|---|---|
| `-a` | archive: recurse, keep permissions, times, symlinks, owner |
| `-v`, `-n` | verbose, dry run |
| `-z` | compress in transit (useful on slow links; pointless for already compressed data) |
| `--delete` | make the destination an exact mirror (dangerous: dry run first) |
| `--partial --progress` | keep partial files and show progress |
| `-e 'ssh -J bastion'` | choose the SSH command and options |

**The trailing slash matters.** `rsync -a src/ dst/` copies the *contents* of `src` into `dst`; `rsync -a src dst/` creates `dst/src` (tested: the second form produced a folder named `src` inside `dst2`). The Mac's built-in `rsync` is `openrsync` (protocol 29) with slightly different messages, and `brew install rsync` gives the GNU version.

**Port forwarding (tunnels).** SSH can carry other TCP connections inside the encrypted channel. **Local forwarding** (`-L`) makes a port on your laptop lead to a service reachable from the server:

[[fig:linuxcli_sshtunnel]]

```bash
ssh -N -L 5433:db.internal:5432 ops@bastion.example.com      # then: psql -h localhost -p 5433 mydb
ssh -N -R 9000:localhost:8080 ops@bastion.example.com        # remote forwarding: server:9000 reaches your laptop:8080
ssh -N -D 1080 ops@bastion.example.com                       # dynamic: a SOCKS proxy on localhost:1080
```

`-N` means "no remote command, just forward", `-f` sends ssh to the background once it is connected. Local forwarding binds to `127.0.0.1` by default; keep it that way. Forwarding is how you reach a private Postgres, Kafka broker, Jupyter or Spark UI from your laptop. (These commands need a real server, so they are shown without output.)

> **Pitfall:** `ssh` reads stdin, so `ssh host cmd` inside a `while read` loop swallows the rest of the loop's input. Add `-n` (`ssh -n host cmd`) or redirect `< /dev/null`.

> **Tip:** Never copy a private key to a server. If a remote machine needs to reach a third host (for example `git clone` from the server), use agent forwarding only to hosts you trust (`ssh -A`), or better, give the machine its own key or use `ProxyJump` from your laptop.

::: deeper
**What the handshake does.** The client and server first negotiate algorithms and derive a shared session key (a key exchange such as curve25519), so everything after is encrypted and integrity-checked. The client verifies the server against `known_hosts`; the server then challenges the client to sign data with its private key, proving possession without sending it. Passwords, if enabled, travel inside the encrypted channel. For a server you administer, set `PasswordAuthentication no` and `PermitRootLogin no` in `/etc/ssh/sshd_config`, validate with `sshd -t`, and keep a second session open while you restart `sshd`.

**Key types.** ed25519 is recommended; RSA with at least 3072 bits remains supported everywhere; ECDSA is less favoured; DSA is obsolete and disabled by default in modern OpenSSH. Hardware keys (FIDO2, `ed25519-sk`) and short-lived certificates from an SSH CA are stronger options for companies. Cloud tools (AWS Systems Manager Session Manager, `gcloud compute ssh`, Tailscale SSH) often replace long-lived keys.

**`ControlMaster` multiplexing.** Adding `ControlMaster auto`, `ControlPath ~/.ssh/cm-%r@%h:%p` and `ControlPersist 10m` to a `Host` block lets later connections reuse the first TCP and auth session, so repeated `ssh` or `rsync` calls start instantly.

**Agent forwarding risk.** With `ForwardAgent yes`, a root user on the remote host can use your agent's keys while you are connected. That is why the sample config sets `ForwardAgent no` for the database hosts and prefers `ProxyJump`, which never exposes your agent to the bastion.

**Mac versus Linux.** The Mac in this guide runs OpenSSH 10.3 with LibreSSL. Linux servers run OpenSSH from the distribution (Ubuntu 24.04 ships 9.6). Config options and defaults are mostly shared; check `ssh -V` and `man ssh_config` when something differs.

**Tunnels are not a VPN.** `-L` forwards exactly one port; `-D` gives a SOCKS proxy for anything that speaks SOCKS; a full VPN routes whole subnets. Remember that a forwarded port is reachable by *any* process on your laptop that connects to `localhost:5433`.

> **Interview:** "How does SSH key authentication work?" The client proves it owns the private key that matches a public key listed in the server's `authorized_keys` by signing a challenge; the private key never leaves the client. The client also checks the server's host key against `known_hosts` to detect impersonation.

> **Interview:** "How do you reach a database that is only open inside a private network?" Through a bastion with an SSH tunnel: `ssh -N -L 5433:db.internal:5432 user@bastion`, then connect to `localhost:5433`; or `ssh -J bastion` to get a shell on an internal host.

> **Interview:** "`scp` versus `rsync`?" `scp` copies whole files every time. `rsync` transfers only differences, can resume, preserve attributes and delete extraneous files, so it is the better choice for repeated or large transfers. Note that recent OpenSSH versions implement `scp` over the SFTP protocol.
:::

::: check
?? Which file on the server holds the public keys that may log in, and what permissions does it need?
`~/.ssh/authorized_keys`, with `~/.ssh` at mode `700` and the file not writable by others (`600` is typical), or `sshd` ignores it.

?? What does `ssh -N -L 5433:db.internal:5432 ops@bastion` do?
It opens an encrypted connection to `bastion` and listens on local port 5433. Connections to it are forwarded by the bastion to `db.internal:5432`. `-N` runs no remote command.

?? What is the difference between `rsync -a src dst/` and `rsync -a src/ dst/`?
Without the trailing slash, `src` itself is copied, giving `dst/src/...`. With it, only the contents of `src` are copied into `dst/`.
:::

::: resources
- Video: [SSH for Beginners: Everything You Need to Get Started](https://www.youtube.com/watch?v=YS5Zh7KExvE) · Learn Linux TV, 1.5-hour course
- Video: [Getting Started with OpenSSH Key Management](https://www.youtube.com/watch?v=GxRu35fy-oY) · Learn Linux TV, keys, agent and config
- Video: [SSH Tunneling Explained](https://www.youtube.com/watch?v=AtuAdk4MwWw) · Tinkernut, local and remote forwarding with pictures
- Docs: [ssh_config(5) man page](https://man.openbsd.org/ssh_config) · every option, from the OpenSSH project
- Docs: [rsync documentation](https://rsync.samba.org/documentation.html) · manual and examples from the rsync project
- Article: [GitHub Docs: Generating a new SSH key and adding it to the ssh-agent](https://docs.github.com/en/authentication/connecting-to-github-with-ssh/generating-a-new-ssh-key-and-adding-it-to-the-ssh-agent) · step by step for Mac and Linux
- Article: [SSH Academy: SSH config file](https://www.ssh.com/academy/ssh/config) · a practical guide to host blocks and options
:::

### Package managers, Makefiles, cron and environment variables

::: plain
Four small ideas that hold a working machine together. A **package manager** is an app store for the command line: it finds software, installs it with everything it needs, and removes it cleanly. A **Makefile** is a recipe book that also knows which dishes are already cooked, so it only redoes what changed. **Cron** is a kitchen timer for commands. **Environment variables** are the labelled notes pinned to a process ("where to find programs", "which database to use") that every program it starts inherits.
:::

**Package managers.** Each platform has its own; the ideas are the same: a repository of packages with metadata, dependency resolution, installed-file tracking, and upgrades.

| Platform | Tool | Install | Search / info | Remove | Update everything |
|---|---|---|---|---|---|
| Debian, Ubuntu | `apt` (on top of `dpkg`) | `sudo apt install jq` | `apt search jq`, `apt show jq` | `sudo apt remove jq` | `sudo apt update && sudo apt upgrade` |
| RHEL, Fedora, Amazon Linux 2023 | `dnf` (on top of `rpm`) | `sudo dnf install jq` | `dnf search jq`, `dnf info jq` | `sudo dnf remove jq` | `sudo dnf upgrade` |
| Alpine (common in containers) | `apk` | `apk add jq` | `apk search jq` | `apk del jq` | `apk upgrade` |
| macOS | Homebrew (`brew`) | `brew install jq` | `brew search jq`, `brew info jq` | `brew uninstall jq` | `brew update && brew upgrade` |

`apt update` refreshes the *list* of available packages (from the sources in `/etc/apt/sources.list.d/`); `apt upgrade` installs newer versions. In Dockerfiles always run them together in one layer (`apt-get update && apt-get install -y --no-install-recommends ...`) and clean the cache afterwards, otherwise a stale list produces "package not found" errors. These commands change the system, so they need root (`sudo`), and none were run for this guide except the read-only queries below (they ran inside a Debian 13 container).

The lower-level tool answers "what owns this file" and "what did this package install":

```bash
dpkg -S /usr/bin/jq          # jq: /usr/bin/jq          (which package owns the file)
dpkg -s jq | sed -n 1,3p     # Package: jq / Status: install ok installed / Priority: optional
dpkg -L jq | head -4         # /.  /usr  /usr/bin  /usr/bin/jq     (files the package installed)
dpkg -l | wc -l              # 165    (lines in the installed-package list of that minimal image)
```

On RPM systems the equivalents are `rpm -qf /path` and `rpm -ql pkg`. Language ecosystems have their own managers (`pip`, `npm`, `cargo`, `conda`): keep them separate from system packages, use virtual environments, and never `sudo pip install` into the system Python. Homebrew installs under its own prefix (`/opt/homebrew` on Apple silicon) so it never needs sudo for packages.

> **Pitfall:** Pin versions when it matters: `apt install jq=1.7.1-3build1` or a lock file for your language's packages. An unpinned `apt install` in a Dockerfile builds a different image next month.

**Make and Makefiles.** `make` builds **targets** from **prerequisites**, using **recipes**, and re-runs a recipe only when a prerequisite is newer than the target. Besides compiling C, it is a handy task runner for data projects. A Makefile (saved as `Makefile`, **indented with real tab characters**):

```make
LOG := access.log

.PHONY: all clean

all: report.txt

report.txt: $(LOG)
	grep -c " 500 " $< > $@
	@echo "wrote $@"

clean:
	rm -f report.txt
```

`$<` is the first prerequisite, `$@` is the target, `.PHONY` marks targets that are actions, not files, and a leading `@` hides the command echo. Run it (GNU Make 3.81 on the Mac; the sample log from earlier sits in the folder):

```bash
make                     # builds report.txt
# grep -c " 500 " access.log > report.txt
# wrote report.txt
make                     # nothing changed, so nothing runs
# make: Nothing to be done for `all'.
touch access.log; make   # the input is newer, so it rebuilds
# grep -c " 500 " access.log > report.txt
# wrote report.txt
cat report.txt           # 2
make -n                  # dry run: prints the commands without running them
```

Use `make target`, `make -j4` (four jobs in parallel), `make -n` (dry run) and `make VAR=value`. The Mac's built-in `make` is 3.81 from 2006 (newer GNU make is `gmake` from Homebrew), and the mistake everyone makes once is spaces instead of a tab: with four spaces the run stopped with `Makefile2:2: *** missing separator.  Stop.` (tested). The same tool for non-C projects: `make test`, `make lint`, `make docker-build`.

> **Tip:** Timestamps have limited resolution, so when you test rebuild behaviour in a script, `sleep 1` between the `touch` and the second `make` (in my test, `make` right after `touch` did nothing because both happened in the same second).

**Cron: scheduled commands.** The cron daemon reads each user's **crontab** and runs commands at the times it specifies. Edit yours with `crontab -e`, list it with `crontab -l`. Each line has five time fields, then the command:

```text
# minute  hour  day-of-month  month  day-of-week  command
*/5       *     *             *      *            /home/asha/bin/poll.sh
30        2     *             *      1-5          /home/asha/bin/nightly.sh >> /var/log/nightly.log 2>&1
0         0     1             *      *            /home/asha/bin/monthly.sh
@reboot   /home/asha/bin/on_boot.sh
```

`*/5` means every five minutes, `1-5` is Monday to Friday, and `@reboot`, `@daily` and friends are shortcuts. (I could not run cron here, since neither the Mac nor the containers had it set up to demonstrate; the syntax above comes from the `crontab(5)` manual.) Cron jobs fail in the same five ways:

1. **Minimal environment.** Cron does not read your `.bashrc`; `PATH` is short (often `/usr/bin:/bin`). Use absolute paths, or set `PATH=` at the top of the crontab.
2. **No terminal.** There is no `$TERM`, no stdin. Redirect output to a log (`>> file 2>&1`) or you lose it (or get mail).
3. **Overlap.** If a run takes longer than the interval, two copies run. Guard with `flock -n /tmp/job.lock cmd`.
4. **Time zones.** Cron uses the system time zone, so daylight saving changes can skip or repeat runs; servers are best kept on UTC.
5. **Percent signs.** `%` in a crontab command is a newline: escape it as `\%`, as in `date +\%F`.

On systemd machines the modern alternative is a **timer unit**, which adds logging, dependencies and `Persistent=true` catch-up after downtime. On the Ubuntu VM, `systemctl list-timers` listed timers such as `apt-daily.timer` and `dpkg-db-backup.timer`. Airflow, Kubernetes CronJobs and cloud schedulers are the next step up for data pipelines.

**Environment variables.** Every process has a list of `NAME=value` strings, copied from its parent when it starts. In the shell, a plain assignment is visible only to the shell itself; `export` marks it for children. Tested:

```bash
FOO=local
bash -c 'echo "[$FOO]"'          # []        (not exported)
export FOO
bash -c 'echo "[$FOO]"'          # [local]   (children inherit it)
FOO=once bash -c 'echo "$FOO"'   # once      (a one-command override)
echo "$FOO"                       # local     (the parent is unchanged)
unset FOO                         # remove it
```

`env` (or `printenv`) lists the environment; `printenv HOME` prints one variable. A child can never change its parent's environment, which is why a script that says `export PATH=...` does not affect your terminal unless you `source` it. Common ones: `HOME`, `USER`, `SHELL`, `PWD`, `LANG` and `LC_*` (locale), `TZ` (time zone), `EDITOR`, `TMPDIR`, `HTTP_PROXY`, `JAVA_HOME`, `PYTHONPATH`.

**`PATH` decides which program runs.** It is a colon-separated list of folders searched left to right; the first match wins. Two programs named `hello` in two folders, run with the folders in both orders (tested):

```bash
PATH=/tmp/bin1:/tmp/bin2:$PATH hello       # one
PATH=/tmp/bin2:/tmp/bin1:$PATH hello       # two
command -v hello                           # prints nothing when hello is on no PATH folder
echo "$PATH" | tr ':' '\n'                 # one folder per line
```

To add your own tools: `export PATH="$HOME/bin:$PATH"` in `~/.bashrc` or `~/.zshrc`. If `python` runs the wrong version, `type -a python` shows every match in order. The same `PATH` rules explain "command not found" after an install (open a new terminal, or check the install folder is on `PATH`).

**Dotfiles.** Your settings live in hidden files in your home directory: `~/.bashrc`, `~/.zshrc`, `~/.gitconfig`, `~/.ssh/config`, `~/.vimrc`, `~/.tmux.conf`. Keep them in a Git repository and link them into place (`ln -s ~/dotfiles/.zshrc ~/.zshrc`, or with GNU Stow), so a new laptop or server takes minutes to set up. Never commit secrets, private keys or `.env` files: add them to `.gitignore`.

> **Pitfall:** Secrets in environment variables are visible to the process's owner and to root via `/proc/<pid>/environ`, inherited by every child, and often printed by debugging tools and CI logs. They are acceptable for development; for production prefer a secrets manager or files with strict permissions.

::: deeper
**How packages work.** A `.deb` (or `.rpm`) is an archive of files plus metadata: name, version, dependencies, conflicts, and scripts run before and after install. `dpkg` unpacks it and records the file list in its database (`/var/lib/dpkg`), while `apt` resolves dependencies and downloads from repositories whose index files are signed, so a tampered mirror is detected. Config files that you edited are kept on upgrade, and you are asked what to do on conflicts. Containers usually install packages in one layer, then delete lists and caches in the same layer to keep images small.

**Make details.** `:=` assigns once, `=` expands lazily. Pattern rules (`%.o: %.c`) define generic recipes. Each recipe line runs in a separate shell, so `cd dir` on one line does not affect the next unless joined with `&&` or `;` on one line (or you use `.ONESHELL:`). `make` decides on timestamps, not file contents; tools such as Bazel, Ninja and Just use hashes or different models. For data work, Make is fine for small projects, while Airflow or dbt fits a warehouse.

**Cron versus systemd timers.** A timer unit pairs with a service unit, so you get `systemctl status`, journal logs, resource limits and ordering for free, with `OnCalendar=` expressions instead of the five fields. Cron remains ubiquitous and simple. In both, wrap jobs in scripts that log, lock and exit non-zero on failure, so a monitoring system can alert.

> **Interview:** "What is the difference between `apt update` and `apt upgrade`?" `update` downloads the latest package lists from the repositories; it installs nothing. `upgrade` installs newer versions of the packages you already have, using those lists.

> **Interview:** "Why does my cron job work in the terminal but fail under cron?" The environment differs: a short `PATH`, no profile files, no terminal, a different working directory and a different user context. Use absolute paths, set `PATH`, log output and test with `env -i /bin/sh -c 'cmd'` to approximate it.

> **Interview:** "What does `export` do?" It marks a shell variable to be copied into the environment of child processes. Without `export` the variable exists only in the current shell. Children can never modify the parent's environment.
:::

::: check
?? A Makefile recipe line is indented with spaces and `make` prints `missing separator`. What is wrong?
Recipe lines must start with a tab character. Re-indent them with a real tab.

?? What does `*/15 9-17 * * 1-5` mean in a crontab?
Every 15 minutes during the hours 9 to 17 (9:00 through 17:45) on Monday to Friday.

?? You set `export PATH=$HOME/bin:$PATH` inside a script and nothing changes in your terminal. Why?
A script runs in a child process, and a child cannot change its parent's environment. Put the line in `~/.bashrc` or `~/.zshrc`, or `source` the file.
:::

::: resources
- Video: [Makefiles: 95% of what you need to know](https://www.youtube.com/watch?v=DtGrdB8wQ_8) · Gabriel Parmer, one hour
- Video: [Linux Crash Course: Scheduling Tasks with Cron](https://www.youtube.com/watch?v=7cbP7fzn0D8) · Learn Linux TV
- Video: [What is $PATH on a Linux Shell?](https://www.youtube.com/watch?v=hk0RwVC6uts) · Learn Linux TV
- Docs: [GNU Make manual](https://www.gnu.org/software/make/manual/make.html) · the reference; read the intro and the rules chapter
- Article: [Makefile Tutorial by Example](https://makefiletutorial.com/) · short runnable examples
- Docs: [Ubuntu Server: Package management](https://documentation.ubuntu.com/server/how-to/software/package-management/) · apt, dpkg and repositories
- Docs: [Homebrew Documentation](https://docs.brew.sh/) · installing, formulae, casks and Brewfile
- Lab: [crontab guru](https://crontab.guru/) · type a schedule and read it in English
:::

## Wrap-up

### Cheat sheet

| Task | Command |
|---|---|
| See what the shell will run | `set -x` or `bash -x script.sh` |
| Loop safely over files | `for f in *.csv; do ...; done` (never `$(ls)`) |
| Find files | `find DIR -type f -name '*.log' -mtime +7 -print` |
| Safe find and xargs | `find . -print0 \| xargs -0 cmd` |
| Show permissions and inodes | `ls -li`, `stat FILE` |
| Make a script runnable | `chmod +x script.sh` |
| Private key or secret file | `chmod 600 FILE` |
| Redirect both streams | `cmd > out.log 2>&1` |
| Discard output | `cmd > /dev/null 2>&1` |
| Exit status of last command | `echo $?`; `${PIPESTATUS[@]}` for pipelines |
| Count per key | `awk '{print $1}' f \| sort \| uniq -c \| sort -rn \| head` |
| Filter lines and columns | `grep -E 'pattern' f`, `awk '$9>=500 {print $1}' f` |
| Replace text in place (portable) | `sed -i.bak 's/old/new/g' FILE` |
| Query JSON | `jq -r '.[] \| select(.total>50) \| .id' f.json` |
| Strict script header | `set -euo pipefail` plus `trap cleanup EXIT` |
| Run in the background and survive logout | `nohup cmd > log 2>&1 &`, or `tmux new -s name` |
| Stop a process politely, then hard | `kill PID`, then `kill -9 PID` |
| SSH through a bastion | `ssh -J bastion db-prod` |
| Tunnel to a private database | `ssh -N -L 5433:db.internal:5432 user@bastion` |
| Mirror a folder | `rsync -avn src/ host:dst/` (dry run), then without `-n` |
| Which program runs? | `type -a NAME`, `command -v NAME`, `echo "$PATH"` |

### Practice

::: try
**1. Predict the output.** Work out what each command prints before running it, in a scratch folder.

```bash
touch a.txt 'b c.txt'
for f in $(ls *.txt); do echo "[$f]"; done
for f in *.txt; do echo "[$f]"; done
ls /nope /tmp > out.txt 2> err.txt; echo "exit=$?"
false | true; echo "pipe=$?"
FOO=1; bash -c 'echo "[$FOO]"'
```
:::

?? Answer to 1
The first loop prints `[a.txt]`, `[b]`, `[c.txt]` because `$(ls ...)` is split on the space in `b c.txt`; the second prints `[a.txt]` and `[b c.txt]` (the glob keeps names whole). `ls` reports the missing `/nope` on stderr (saved in `err.txt`) and fails with `exit=2` on GNU `ls` (1 on macOS's `ls`), while `/tmp` is listed in `out.txt`. Without `pipefail`, `false | true` reports the last command, so `pipe=0`. `FOO` was not exported, so the child prints `[]`.

::: try
**2. Top talkers and slow endpoints (interview classic).** Given the `access.log` from this section, write one pipeline that prints the top 3 client IPs by request count, and another that prints each path with its average response time, slowest first. Write the second with a single `awk` process.
:::

?? A solution to 2

```bash
awk '{print $1}' access.log | sort | uniq -c | sort -rn | head -3
#       4 10.0.0.5
#       3 10.0.0.7
#       2 10.0.0.9

awk '{t[$7]+=$NF; n[$7]++} END {for (p in t) printf "%.3f %s\n", t[p]/n[p], p}' access.log | sort -rn
#0.799 /api/orders
#0.025 /api/users/7
#0.021 /api/users/42
#0.012 /api/orders/3
#0.008 /api/orders/9
#0.001 /health
```

The first is the counting idiom. In the second, awk keeps two associative arrays keyed by path (total time and count) and divides in the `END` block, which is a `GROUP BY path` with `AVG`. The second pipeline's last `sort -rn` ranks by the first column, the average. Check `/api/orders` by hand: its five requests took 0.034, 0.120, 1.502, 0.030 and 2.310 seconds, which average 0.799. Both pipelines ran in the Debian container.

::: try
**3. A robust script.** Write `backup.sh SRC DEST` that: stops on any error; refuses to run without both arguments; creates a timestamped folder under `DEST`; copies `SRC` into it with `rsync -a`; removes a partial folder if the copy fails; and can be run by two cron entries without overlapping. Test the failure path on purpose.
:::

?? A solution to 3

```bash
#!/usr/bin/env bash
set -euo pipefail

src=${1:?usage: backup.sh SRC DEST}
dest=${2:?usage: backup.sh SRC DEST}

exec 9> /tmp/backup.lock
flock -n 9 || { echo "backup already running" >&2; exit 1; }

partial=$(mktemp -d "$dest/.partial.XXXXXX")
cleanup() {
  code=$?
  if [ "$code" -ne 0 ]; then
    rm -rf "$partial"
    echo "backup failed (exit $code); removed the partial copy" >&2
  fi
}
trap cleanup EXIT

rsync -a "$src"/ "$partial"/
final="$dest/$(date +%Y%m%dT%H%M%S)"
mv "$partial" "$final"
echo "backup ok"
```

I ran this on the Ubuntu VM (GNU rsync 3.2.8): a good run printed `backup ok` and left one folder; a run with a missing `SRC` printed the `rsync` error, then `backup failed (exit 23); removed the partial copy`, and left the earlier backup untouched; no arguments gave `usage: backup.sh SRC DEST` (exit 1); a second copy started while the lock was held printed `backup already running` (exit 1).

Points the interviewer looks for: `set -euo pipefail`, argument checks with `${1:?}`, a lock (`flock` on a file descriptor, released automatically when the process ends), copying into a temporary directory and only then renaming it (`mv` within one filesystem is atomic, so nobody ever sees a half-finished backup), a trap that cleans up only on failure, quoting every expansion, and the trailing slash on the `rsync` source. My first version named the target folder by timestamp up front; two runs in the same second shared one folder, and the failing run deleted the good run's copy. Unique temporary names avoid that. (`flock` is a Linux tool: on a Mac use `brew install flock` or replace it with a `mkdir`-based lock.)

::: try
**4. Fix the permissions.** A team shares `/srv/data`. Everyone in the group `etl` must be able to create files there, new files must belong to group `etl`, and nobody may delete files that belong to someone else. Give the commands and explain each bit.
:::

?? A solution to 4
```bash
sudo chgrp etl /srv/data
sudo chmod 3770 /srv/data       # setgid (2) + sticky (1) + rwx for owner and group, nothing for others
ls -ld /srv/data                 # drwxrws--T  (T: sticky set, no x for others)
```

`chgrp etl` gives the directory to the group. The setgid bit (2) makes new files inherit group `etl` instead of the creator's primary group. The sticky bit (1) stops members deleting or renaming each other's files even though the group has write access. `770` gives owner and group full access and others none, so the listing ends in a capital `T` (sticky set, but no execute for others), which is intended here. Members also need `umask 002` (or 007) so that files they create are group-writable.

::: try
**5. Open a tunnel to a private database.** The database `db.internal:5432` is only reachable from the host `bastion.example.com`, where you have the account `ops`. Write the `~/.ssh/config` entry and the command so that `psql -h localhost -p 5433` works from your laptop, and say how to check the tunnel is up.
:::

?? A solution to 5
```text
Host pgtunnel
    HostName bastion.example.com
    User ops
    IdentityFile ~/.ssh/id_work
    LocalForward 5433 db.internal:5432
    ServerAliveInterval 30
    ExitOnForwardFailure yes
```

```bash
ssh -N pgtunnel &                 # or: ssh -fN pgtunnel
lsof -nP -iTCP:5433 -sTCP:LISTEN  # shows ssh listening on 127.0.0.1:5433
psql -h localhost -p 5433 mydb
```

`LocalForward 5433 db.internal:5432` is the config-file form of `-L`. `ExitOnForwardFailure` makes `ssh` quit if the port is busy instead of silently running without a tunnel, and `ServerAliveInterval` keeps idle connections from being dropped by firewalls. (The tunnel itself needs a real server, so I could not run it here. `ssh -F config -G pgtunnel` prints the effective settings without connecting, and it showed `localforward 5433 [db.internal]:5432` and `exitonforwardfailure yes`.)

### What comes next

You can now drive a Linux machine: you know what the shell does to a line before a program runs, where things live in the tree, how inodes, links and permissions work, how to turn text into answers with pipelines, and how to script, schedule and reach remote machines safely. The next section, **Programming the OS: C and system calls**, goes one level down. You have used `fork`, `exec`, file descriptors, pipes, signals and exit codes as shell features; there you will write small C programs that call them directly, so the shell becomes something you could build yourself.
