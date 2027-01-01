This section is about running a Linux server yourself. You spend your days in SQL, Python, Spark and Kafka, and most of that code ends up on a Linux machine that somebody has to set up, keep patched, keep supplied with disk, and repair when it does not start. Sometimes that somebody is you: a self-managed Kafka broker, an Airflow host, a cheap cloud VM for a side project. The section assumes the earlier ones: you are comfortable in a shell (linuxcli), you know what a process, a signal and a file descriptor are (procs), and you have met inodes, mounts and the page cache (fs and io). Treat the Mac as your editor and the Colima or Docker Linux machine as the place where Linux-only commands run.

**What you will be able to do afterwards**

- Create service accounts, read `/etc/passwd` and `/etc/shadow`, write a safe `sudoers` rule, and explain where PAM fits in a login.
- Write a systemd unit with the right dependencies and restart policy, and find out why it failed with `systemctl` and `journalctl`.
- Install, pin, verify and remove software with `apt` and `dpkg` (and read the `dnf` equivalents), and decide between a package, a source build and a container.
- Read and rotate logs, and schedule jobs with cron or systemd timers without overlaps or silent failures.
- Add a disk, partition it, make a file system, mount it permanently by UUID and grow it later.
- Explain the boot chain from firmware to systemd, and recover a machine that will not start.
- Debug a host's network, apply kernel and resource limits (`sysctl`, `ulimit`, `LimitNOFILE`), describe idempotent automation, and run through a first-day server checklist.

**The big picture.** A Linux server is a kernel plus a small set of **managed things**: accounts (who may do what), services (what runs, in what order, and what restarts when it dies), packages (which files came from where), logs (what happened), schedules (what runs by itself), disks (where the bytes live), and settings (the limits the kernel enforces). Each has a configuration that lives in text files, a command that shows its current state, and a log that says why it is in that state. Good administration is the habit of asking three questions in order: what is the **desired state** (the config), what is the **actual state** (the command), and what does the **log** say about the difference. Automation (the last two topics) is the same idea written down so that a machine can do it repeatedly.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** Examples in this section were run in throwaway Debian 13 containers (with real systemd 257 inside one of them), in a real Ubuntu 24.04 machine (systemd 255), and on the Mac. Each block says where it ran. Usernames, passwords and hosts in the output are invented demo values (`asha`, `orders-svc`, `node1`), and the addresses are container-internal.

## Users, services and software

Everything on a server starts with three questions: who is allowed to do things, what is running on their behalf, and where did the software come from. This group takes them in that order. Accounts are files and rules (`/etc/passwd`, `sudoers`, PAM). Services are supervised by systemd, which also collects their logs through `journald`. Packages are how software arrives with known contents and a signature. Then logs and schedules tie them together: what a service says, and what starts work without a human.

Keep the **least privilege** idea in mind all the way through: each service gets its own account, with only the permissions it needs, so a bug or a break-in in one service does not give away the whole machine.

[[fig:sysadmin_service]]

### Users, groups, sudo and PAM

::: plain
A server is like an office building with key cards. A **user account** is one key card; a **group** is a set of people who share access to the same rooms. Some cards belong to people (Asha, the data engineer) and some belong to machines (the card that only opens the room where the orders service runs). **sudo** is a supervised master key: you borrow it for one command and the building writes down who used it. **PAM** is the guard desk at the door: it decides, with a checklist you can change, whether your card, password or one-time code is good enough to come in.
:::

**Accounts are rows in text files.** The kernel knows users only as numbers: a **UID** (user id) and one or more **GIDs** (group ids). The names come from files that the C library reads through a service called NSS (name service switch, configured in `/etc/nsswitch.conf`). The main files:

| File | Holds | Who can read it |
|---|---|---|
| `/etc/passwd` | one line per user: `name:x:UID:GID:comment:home:shell` | everyone |
| `/etc/shadow` | password hash and ageing rules per user | root and group `shadow` |
| `/etc/group` | group name, GID, member list | everyone |
| `/etc/sudoers`, `/etc/sudoers.d/*` | who may run what as whom | root only |

The `x` in the password field of `/etc/passwd` means "the hash is in `/etc/shadow`". Hashes used to live in the world-readable file, which let anyone copy them and crack them offline; that is why the split exists. Here is a service account and a human account, created in a throwaway Debian container:

```bash
useradd --system --no-create-home --shell /usr/sbin/nologin --user-group orders-svc
useradd -m -s /bin/bash -G daemon asha
getent passwd orders-svc asha
id asha
ls -l /etc/passwd /etc/shadow
```

```text
orders-svc:x:999:992::/home/orders-svc:/usr/sbin/nologin
asha:x:1000:1000::/home/asha:/bin/bash
uid=1000(asha) gid=1000(asha) groups=1000(asha),1(daemon)
-rw-r--r-- 1 root root    1107 Jan  1 17:48 /etc/passwd
-rw-r----- 1 root shadow   666 Jan  1 17:48 /etc/shadow
```

A **system account** (`--system`) gets a UID below the human range (here 999, counting down), no password and, by convention, a shell of `/usr/sbin/nologin`. The listing shows `--no-create-home` did not create the directory even though `/etc/passwd` still names one. Trying to log in as such an account fails politely, which is exactly the point:

```bash
su orders-svc -c 'id'                       # uses the nologin shell
su -s /bin/sh orders-svc -c 'id; echo ok'   # root overrides the shell for a test
```

```text
This account is currently not available.
uid=999(orders-svc) gid=992(orders-svc) groups=992(orders-svc)
ok
```

**Passwords and ageing.** `/etc/shadow` has nine colon-separated fields: name, hash, last change (days since 1970), minimum and maximum age, warning period, inactivity period, expiry date and a reserved field. A hash beginning `$y$` is yescrypt (the default on Debian 13); `$6$` is SHA-512 crypt; `!` or `*` in the hash field means "no password login is possible". Setting a password and reading the ageing data:

```bash
echo 'asha:Secret-123' | chpasswd         # demo value only; never put real passwords on a command line
chage -M 90 -W 7 asha                      # password must change every 90 days, warn 7 days before
chage -l asha | tail -4
passwd -l asha                             # lock: puts ! in front of the hash
```

```text
Account expires						: never
Minimum number of days between password change		: 0
Maximum number of days between password change		: 90
Number of days of warning before password expires	: 7
passwd: password changed.
```

After `passwd -l asha` the hash field started with `!$y$j9T`: the hash is still there but can never match. On real servers, people rarely log in with passwords at all: SSH keys are used, and the password field stays locked.

**sudo and least privilege.** Running as root all day is dangerous: one typo has no guard rail. `sudo` runs a single command as another user (root by default) according to rules in `sudoers`. Always edit with `visudo`, which checks syntax before saving, because a broken `sudoers` can lock you out of root. Prefer a small file per purpose in `/etc/sudoers.d/`. This rule lets members of group `deploy` restart one service and nothing else; checked with `visudo -c` on an Ubuntu 24.04 machine:

```text
# /etc/sudoers.d/90-deploy
%deploy ALL=(root) NOPASSWD: /usr/bin/systemctl restart orders.service
```

```text
90-deploy: parsed OK
```

Reading it left to right: *who* (`%deploy` is group deploy), *on which host* (`ALL`), *as which user* (`(root)`), then the *exact command*. When I removed the colon after `NOPASSWD`, the check failed, as it should:

```text
bad:1:70: syntax error
%deploy ALL=(root) NOPASSWD /usr/bin/systemctl restart orders.service
                                                                     ^
```

> **Pitfall:** Allowing `sudo` on a program that can start a shell or edit files (`vim`, `less`, `find`, `tar`, `python`) is the same as giving full root. List exact commands with exact arguments, as above. Never loosen permissions with `chmod 777` to "fix" an access problem: find which user the process runs as (`ps -o user,cmd`) and grant that user access.

**PAM.** Logins, `sudo`, `su` and `sshd` do not each implement their own password logic. They call **PAM** (Pluggable Authentication Modules), which reads a **stack** of modules from `/etc/pam.d/<service>`. Each line is `type control module arguments`. The four types are `account` (is this account allowed now?), `auth` (prove who you are), `password` (changing credentials) and `session` (set up and tear down, such as limits and home directories). The control flag says what a result means: `required` (must pass, but keep going), `requisite` (fail immediately), `sufficient` (pass and stop) and bracketed forms such as `[success=1 default=ignore]`. The real core of Debian's `common-auth`:

```text
auth	[success=1 default=ignore]	pam_unix.so nullok
auth	requisite			pam_deny.so
auth	required			pam_permit.so
```

These are the core lines of Debian's `common-auth` (comments removed). Read it as: if `pam_unix` (the normal password check) succeeds, skip the next one line; otherwise hit `pam_deny` and fail; otherwise reach `pam_permit` and succeed. Adding two-factor login, lockout after failed attempts or LDAP sign-in is a matter of adding a module line. `pam_limits.so` in the session stack is what applies `limits.conf` (you will meet it in the kernel settings topic).

::: deeper
**Users are numbers.** Files store UIDs and GIDs, not names. If you copy a tarball between machines, a file owned by UID 1000 belongs to whoever has UID 1000 there. This matters for containers and backups: GNU `tar` records both the name and the number; run as root, it maps by name unless you pass `--numeric-owner`. Check ownership after restoring on another machine. Rootless containers remap UIDs with user namespaces.

**Privilege is really capabilities.** "Root" is a bundle of several dozen separate **capabilities** (for example `CAP_NET_BIND_SERVICE` to bind ports below 1024). A service can keep just one, which is how a web server binds port 443 without being root; systemd exposes this as `AmbientCapabilities=`. Setuid binaries (`passwd`, `su`, `mount`) run with their owner's rights: a quick audit is `find / -xdev -perm -4000 -type f`, which on the Debian container listed eight, all expected ones (`su`, `passwd`, `mount.nfs`, `gpasswd` and friends).

**Service accounts in practice.** One account per service, no login shell, no password, own data directory with mode 750. In systemd you can skip `useradd` altogether with `DynamicUser=yes`, which creates a transient user for the life of the service. Human access should go through named accounts plus `sudo`, never a shared `admin` login, so the audit trail says who did what. `sudo` logs every use (in the journal or `/var/log/auth.log`).

**Centralised accounts.** At scale, accounts come from LDAP or an identity provider through `sssd`, and SSH uses short-lived certificates; NSS and PAM are exactly the hooks that make this possible without changing programs.

> **Interview:** "What happens when you type your password to log in?" The login program (or `sshd`) calls PAM. PAM runs the `auth` modules: `pam_unix` hashes what you typed with the salt stored in `/etc/shadow` and compares it. Then `account` checks expiry and locks, and `session` sets limits and the home directory, and finally the process starts with your UID, GIDs and shell.

> **Interview:** "Why do we have both `/etc/passwd` and `/etc/shadow`?" `/etc/passwd` must be readable by everyone because programs map UIDs to names. Keeping hashes there let anyone copy and crack them, so they moved to `/etc/shadow`, readable only by root.
:::

::: check
?? What does a system account such as `orders-svc` have that a human account normally does not, and what does it lack?
It has a low UID, a `nologin` shell and usually no password, so nobody can log in as it, and it owns only the files its service needs. It lacks a usable shell, a password and normally a home directory.

?? Why should you edit sudoers with `visudo` and prefer `/etc/sudoers.d/` files?
`visudo` locks the file and checks the syntax before saving, so a typo cannot lock everybody out of root. Small files per purpose are easier to review, and can be added or removed by automation without editing one shared file.

?? In a PAM stack, what is the difference between `required` and `requisite`?
Both must succeed. On failure, `requisite` stops the stack at once and returns the failure, while `required` records the failure but lets the remaining modules run (so the user cannot tell which step failed).
:::

::: resources
- Docs: [passwd(5)](https://man7.org/linux/man-pages/man5/passwd.5.html) · field by field, the man page for `/etc/passwd`
- Docs: [shadow(5)](https://man7.org/linux/man-pages/man5/shadow.5.html) · the nine fields of `/etc/shadow`
- Docs: [sudoers manual](https://www.sudo.ws/docs/man/sudoers.man/) · the full rule syntax, from the sudo project
- Article: [Users and groups (Arch Wiki)](https://wiki.archlinux.org/title/Users_and_groups) · clear reference with practical examples
- Article: [Linux-PAM System Administrators' Guide](https://www.chiark.greenend.org.uk/doc/libpam-doc/html/sag-configuration-file.html) · the configuration file format and control flags
- Video: [Linux, Visually: PAM](https://www.youtube.com/watch?v=eHGzzCtJg0A) · a visual walk through the PAM stack
- Video: [Managing Users and Groups in Linux (KodeKloud)](https://www.youtube.com/watch?v=bI3Ta0-7xCw) · adding users, groups and sudo access hands-on
:::

### systemd: units, targets, services and journalctl

::: plain
Think of the first process on a server as the building manager. It starts the services in the right order (electricity before lifts), restarts the ones that collapse, and writes every incident into a logbook. That manager is **systemd**, and each thing it looks after is a **unit**: a service, a mount, a timer, a socket. You describe a unit in a small text file; systemd does the supervising. `journalctl` is how you read the logbook.
:::

**What systemd is.** On almost every mainstream distribution (Debian, Ubuntu, RHEL, Fedora, SUSE, Arch) the kernel starts one program as process 1, and it is systemd. It reads **unit files**, builds a dependency graph, starts units in parallel where it can, puts each service in its own **cgroup** (so it can track and kill every child), and restarts failures by policy. On the machines used here systemd was version 255 (Ubuntu 24.04) and 257 (Debian 13).

**Unit types you will meet:** `.service` (a process), `.socket` (listen on a port and start the service on demand), `.timer` (schedule, see the scheduling topic), `.mount` (from `/etc/fstab`), `.path` (watch a file), `.target` (a named group of units, such as `multi-user.target`: a fully booted text-mode server), and `.slice` (a cgroup branch for resource limits).

**A service unit, line by line.** Unit files live in `/usr/lib/systemd/system/` (from packages) and `/etc/systemd/system/` (yours; these win). This one supervises a small script that deliberately crashes after three ticks, so we can watch the restart policy. It ran in a Debian 13 container running real systemd:

```ini
# /etc/systemd/system/orders.service
[Unit]
Description=Orders API (demo)
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=30
StartLimitBurst=3

[Service]
Type=simple
User=orders-svc
ExecStart=/usr/local/bin/orders.sh
Restart=on-failure
RestartSec=1
NoNewPrivileges=yes
ProtectSystem=strict
PrivateTmp=yes

[Install]
WantedBy=multi-user.target
```

| Setting | Meaning |
|---|---|
| `After=` | **ordering** only: start after these units, if they are being started at all |
| `Wants=` / `Requires=` | **dependency**: pull the other unit in (`Wants` tolerates its failure, `Requires` does not) |
| `Type=` | how systemd knows the service is ready: `simple` (the process is running), `exec`, `forking` (old daemons that fork and exit), `oneshot` (runs to completion), `notify` (the program says "ready") |
| `User=` | the account it runs as (from the previous topic) |
| `Restart=` | `no`, `on-failure` (non-zero exit, signal, timeout), `on-abnormal`, `always` |
| `[Install] WantedBy=` | what `systemctl enable` hooks it under, so it starts at boot |

Ordering and dependency are separate. `Wants=network-online.target` without `After=` would start both at once; `After=` without `Wants=` orders them only if something else starts the target. You usually need both.

**Running it.** `daemon-reload` makes systemd re-read unit files; `enable --now` enables at boot and starts immediately:

```bash
systemd-analyze verify /etc/systemd/system/orders.service
systemctl daemon-reload
systemctl enable --now orders.service
systemctl status orders.service --no-pager
```

```text
Created symlink '/etc/systemd/system/multi-user.target.wants/orders.service' → '/etc/systemd/system/orders.service'.
● orders.service - Orders API (demo)
     Loaded: loaded (/etc/systemd/system/orders.service; enabled; preset: enabled)
     Active: active (running) since Fri 2027-01-01 17:49:27 UTC; 2s ago
   Main PID: 234 (orders.sh)
      Tasks: 2 (limit: 7040)
     CGroup: /system.slice/orders.service
             ├─234 /bin/sh /usr/local/bin/orders.sh
             └─241 sleep 1

Jan 01 17:49:27 node1 orders.sh[234]: orders: started as orders-svc, pid 234
Jan 01 17:49:27 node1 orders.sh[234]: orders: tick 1
```

(Abridged: the `Invocation`, `Memory` and `CPU` lines and most journal lines are left out.) `enable` is just a symlink. Note the cgroup tree: the `sleep` child is tracked too. About twelve seconds later the service had crashed three times and systemd gave up:

```text
× orders.service - Orders API (demo)
     Active: failed (Result: exit-code) since Fri 2027-01-01 17:49:40 UTC; 1s ago
    Process: 254 ExecStart=/usr/local/bin/orders.sh (code=exited, status=1/FAILURE)
Jan 01 17:49:40 node1 systemd[1]: orders.service: Scheduled restart job, restart counter is at 3.
Jan 01 17:49:40 node1 systemd[1]: orders.service: Start request repeated too quickly.
Jan 01 17:49:40 node1 systemd[1]: Failed to start orders.service - Orders API (demo).
```

`systemctl show orders.service -p NRestarts -p Result` printed `NRestarts=3` and `Result=exit-code`. That is the **start limit** (`StartLimitBurst` within `StartLimitIntervalSec`): it stops a crash loop from burning the CPU. After fixing the cause, clear it with `systemctl reset-failed orders.service`.

**The journal.** systemd captures each service's stdout and stderr into the journal, tagged with the unit. The commands you will use daily:

```bash
journalctl -u orders.service --no-pager -o short-monotonic | head
journalctl -u orders.service -f            # follow, like tail -f
journalctl -b -p err                       # this boot, priority err and worse
journalctl -u orders.service --since "10 min ago"
```

```text
[ 3950.472478] node1 systemd[1]: Started orders.service - Orders API (demo).
[ 3950.488111] node1 orders.sh[234]: orders: started as orders-svc, pid 234
[ 3953.498714] node1 orders.sh[234]: orders: fatal error, exiting
[ 3953.500850] node1 systemd[1]: orders.service: Main process exited, code=exited, status=1/FAILURE
[ 3954.528799] node1 systemd[1]: orders.service: Scheduled restart job, restart counter is at 1.
```

The first command ran as shown, and `journalctl -b -p err` is run in the logging topic. I did not run the `-f` and `--since` forms; they use the same filter syntax.

**Targets** replace the old runlevels. `systemctl get-default` printed `graphical.target` on the Ubuntu machine; a server normally uses `multi-user.target`. `rescue.target` (single-user, basic services) and `emergency.target` (a root shell with almost nothing) matter for recovery.

> **Pitfall:** Editing a file in `/usr/lib/systemd/system/` is overwritten by the next package upgrade. Use `systemctl edit orders.service`, which creates a drop-in file in `/etc/systemd/system/orders.service.d/override.conf`, or `systemctl edit --full` for a whole copy. After any manual change to a unit file, run `systemctl daemon-reload`.

> **Tip:** Run `systemd-analyze verify` on a unit before starting it. It caught a mistyped option for me: with `Restart=on-failur` it printed `Failed to parse service restart specifier, ignoring: on-failur` but still returned 0, so read the output, not just the exit status.

::: deeper
**Why not a shell script in `rc.local`?** A supervisor gives you what a script cannot: automatic restarts, resource limits, a clean stop that kills every child (via the cgroup, not just the PID), dependency ordering, and structured logs. Compare running `nohup ./app &` over SSH: no restart, no logs, and it dies with your session or survives as an orphan nobody tracks.

**Hardening is one setting away.** The unit above used `NoNewPrivileges=`, `ProtectSystem=strict` (the file system is read-only for the service except listed paths) and `PrivateTmp=`. `systemd-analyze security orders.service` scores a unit's exposure from 0 (safe) to 10 (exposed) and lists what to tighten; I did not run it here. Resource limits are equally short: `MemoryMax=512M`, `CPUQuota=50%`, `TasksMax=200` (these are cgroup settings from the containers material).

**Exit codes and `Restart=`.** `Restart=on-failure` restarts after a non-zero exit, a kill by signal, a watchdog or start timeout, but not after `systemctl stop` or a clean exit 0. `Restart=always` also restarts clean exits, which is right for a long-running daemon and wrong for a batch job. `RestartPreventExitStatus=` lists codes that must not retry (the `ssh.service` on the Ubuntu machine uses `RestartPreventExitStatus=255` so a broken config does not loop).

**Socket activation.** A `.socket` unit lets systemd hold the listening port and start the service on the first connection, so services start in parallel without caring who listens first. The networking topic uses `systemd-socket-activate` to build a throwaway listener this way.

> **Interview:** "A service keeps restarting. How do you investigate?" `systemctl status` for the last exit code and the last log lines; `journalctl -u name -b` for the full story; check `NRestarts` and the start limit with `systemctl show`; run the `ExecStart` command by hand as the service's user to see the error; and check whether it is a dependency ordering problem (for example starting before the network or a mount is ready).

> **Interview:** "Difference between `After=` and `Requires=`?" `After=` controls only order. `Requires=` (or `Wants=`) pulls the other unit in. Using `Requires=` alone starts both at once; using `After=` alone orders them only if something else starts the dependency.
:::

::: check
?? What does `systemctl enable` actually do, and how is it different from `start`?
`enable` creates a symlink from the unit's `[Install]` target (for example `multi-user.target.wants/`) so it starts at boot; it does not start it now. `start` runs it now but does not persist across a reboot. `enable --now` does both.

?? Your unit file changed but the running service behaves as before. What did you forget?
`systemctl daemon-reload` to re-read unit files, and then `systemctl restart name` because a running process keeps its old settings.

?? Why does systemd refuse to start `orders.service` after it crashed three times in a few seconds?
The start rate limit (`StartLimitBurst` within `StartLimitIntervalSec`) stops crash loops. Fix the cause, then run `systemctl reset-failed` and start it again.
:::

::: resources
- Docs: [systemd.service(5)](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html) · every service option, including `Type=` and `Restart=`
- Docs: [systemd.unit(5)](https://www.freedesktop.org/software/systemd/man/latest/systemd.unit.html) · dependencies, ordering and drop-ins
- Docs: [journalctl(1)](https://www.freedesktop.org/software/systemd/man/latest/journalctl.html) · filters, formats and output options
- Article: [systemd (Arch Wiki)](https://wiki.archlinux.org/title/Systemd) · practical commands, drop-ins and troubleshooting
- Blog: [systemd for Administrators](https://0pointer.net/blog/projects/systemd-for-admins-1.html) · the author's own series, still the best explanation of the design
- Video: [systemd on Linux 1: Intro and Unit Files](https://www.youtube.com/watch?v=N1vgvhiyq0E) · a walk through unit files from scratch
- Video: [systemd Tutorial: Services and Unit Files](https://www.youtube.com/watch?v=bE0APScZXLw) · enable, restart and write a unit
:::

### Package management with apt and dnf, repositories and building from source

::: plain
A **package** is a shrink-wrapped box: the files, a label saying what version it is, what other boxes it needs, and a tamper seal from the maker. A **repository** is the warehouse that holds thousands of sealed boxes, and `apt` or `dnf` is the delivery person who fetches the right ones (with everything they depend on) and keeps a receipt of what went where. Building from source is cooking from raw ingredients: you control everything, but the receipt is yours to keep.
:::

**Two layers.** Debian and Ubuntu use `.deb` packages. The low-level tool is `dpkg`, which installs one file and knows nothing about the network. The high-level tool is `apt`, which reads repository indexes, resolves dependencies and calls `dpkg`. RHEL, Fedora and Amazon Linux use `.rpm` packages, with `rpm` as the low layer and `dnf` (the successor of `yum`) as the high layer.

| Task | Debian / Ubuntu | RHEL / Fedora (not run here) |
|---|---|---|
| Refresh the index | `apt update` | `dnf makecache` (done implicitly) |
| Install | `apt install nginx` | `dnf install nginx` |
| Upgrade all | `apt upgrade` | `dnf upgrade` |
| Remove | `apt remove pkg` (keeps config), `apt purge pkg` | `dnf remove pkg` |
| Which package owns a file | `dpkg -S /usr/bin/curl` | `rpm -qf /usr/bin/curl` |
| Files in a package | `dpkg -L pkg` | `rpm -ql pkg` |
| Version and repository info | `apt-cache policy pkg` | `dnf info pkg` |
| Verify installed files | `dpkg -V pkg` | `rpm -V pkg` |

The `dnf` column is from documentation; I ran only the `dpkg` and `apt` commands, in a Debian 13 container (dpkg 1.22.22, apt 3.0.3).

**Look inside a package by making one.** A `.deb` is an archive with a `DEBIAN/control` file (metadata) and the files to install. Building and installing a tiny one shows exactly what the tools track:

```bash
mkdir -p hello-demo_1.0_all/DEBIAN hello-demo_1.0_all/usr/local/bin
cat > hello-demo_1.0_all/DEBIAN/control <<'EOF'
Package: hello-demo
Version: 1.0
Architecture: all
Maintainer: You <you@example.com>
Description: tiny demo package
EOF
printf '#!/bin/sh\necho hello from a package\n' > hello-demo_1.0_all/usr/local/bin/hello-demo
chmod 755 hello-demo_1.0_all/usr/local/bin/hello-demo
dpkg-deb --build hello-demo_1.0_all
dpkg -i hello-demo_1.0_all.deb
hello-demo
dpkg -S /usr/local/bin/hello-demo
```

```text
dpkg-deb: building package 'hello-demo' in 'hello-demo_1.0_all.deb'.
Preparing to unpack hello-demo_1.0_all.deb ...
Unpacking hello-demo (1.0) ...
Setting up hello-demo (1.0) ...
hello from a package
hello-demo: /usr/local/bin/hello-demo
```

The package database (`/var/lib/dpkg/`) now records which files belong to `hello-demo`. That is what makes removal clean and auditing possible. After I appended a line to the installed script, `dpkg -V hello-demo` printed `??5??????   /usr/local/bin/hello-demo`: the `5` in the third position means the MD5 checksum no longer matches. That is a cheap way to detect tampering or hand edits.

**Repositories and signatures.** The list of repositories is in `/etc/apt/sources.list` or `/etc/apt/sources.list.d/*.sources`. On the Debian 13 container the file is in the newer **deb822** format:

```text
Types: deb
URIs: http://deb.debian.org/debian
Suites: trixie trixie-updates
Components: main
Signed-By: /usr/share/keyrings/debian-archive-keyring.pgp
```

`apt update` downloads the index (`Packages`) for each source and checks its signature against the key named in `Signed-By:`. Each package's checksum is in that signed index, so a mirror (even over plain HTTP, as above) cannot hand you altered files without the signature failing. Add third-party repositories the same way: put the vendor's key in its own file under `/etc/apt/keyrings/` and reference it in `Signed-By:` for just that source. Do not trust a key globally.

**Pinning versions.** Three ways to control versions, each ran in the container:

```bash
apt-cache policy curl                 # installed vs candidate, and which repo offers what
apt-mark hold hello-demo              # freeze one package; apt-mark showhold lists them
apt-get --simulate install nginx      # a dry run: shows what would be installed, changes nothing
```

```text
curl:
  Installed: 8.14.1-2+deb13u4
  Candidate: 8.14.1-2+deb13u7
```

A file in `/etc/apt/preferences.d/` with `Package:`, `Pin: version 8.*` and `Pin-Priority: 1001` raised the priority of matching versions (the table printed `1001` beside both the installed and the candidate version); a priority above 1000 even allows downgrades. To install an exact version use `apt install pkg=version`. For servers that must be reproducible, the strongest pin is a dated **snapshot mirror** (the container's sources file even carries a comment pointing at `snapshot.debian.org`) or your own internal mirror.

**Building from source.** When no package exists or you need a patch, the classic route is `./configure && make && make install`, or `cmake`, `meson` or `cargo build --release`. I did not run a source build here (the container has no compiler). The safe recipe: install build dependencies from packages, configure a private prefix such as `--prefix=/opt/tool-1.2.3`, and never `make install` over `/usr`, because the package manager cannot see those files. Better still, wrap the result in a package (`checkinstall`, `fpm`, or a proper `debian/` directory) so that `dpkg -S` and removal work.

> **Pitfall:** `curl https://example.com/install.sh | sudo bash` executes unreviewed code as root, with no signature check and no record of what it changed. Download the script, read it, check its checksum or signature, then run it.

> **Tip:** For unattended security updates on Debian and Ubuntu use the `unattended-upgrades` package; on RHEL use `dnf-automatic`. Decide deliberately whether a production machine patches itself or patches through your rollout pipeline.

::: deeper
**Dependency resolution.** `apt` solves a satisfiability problem: each package declares `Depends:`, `Recommends:`, `Conflicts:` and version ranges. `apt -s install` (simulate) is the safe way to see a plan before you run it. In the container, simulating `nginx` reported `0 upgraded, 2 newly installed` (`nginx` and `nginx-common`) and nothing else.

**Versions.** `8.14.1-2+deb13u7` means upstream version `8.14.1`, Debian revision `2`, plus a stable-release security update suffix. Enterprise distributions **backport** fixes into old versions, so the version number alone does not tell you whether a CVE is fixed: read the changelog (`apt changelog pkg`, `rpm -q --changelog pkg`) or the vendor's security tracker.

**Conffiles.** Packages mark config files so an upgrade asks before overwriting your edits; `remove` keeps them and `purge` deletes them. That is why `dpkg -V` shows edits to config files differently from edits to binaries.

**Containers as an alternative.** A container image bundles the application and its libraries so the host only needs a container runtime. It solves "works on my machine", and lets two apps use different library versions. The price: you now patch images rather than hosts, and a vulnerable base layer stays vulnerable until you rebuild. Use packages for the host (kernel, `sshd`, the runtime, monitoring agents) and containers for applications.

**Lock files and ecosystems.** `pip`, `npm` and `cargo` have their own package managers. Do not run `sudo pip install` on a system Python (modern Debian and Ubuntu refuse it with `externally-managed-environment`); use virtual environments or `pipx`.

> **Interview:** "What is the difference between `apt update` and `apt upgrade`?" `update` only refreshes the package index from the repositories; it installs nothing. `upgrade` installs newer versions of already installed packages using that index. Running `upgrade` without `update` works from a stale index.

> **Interview:** "How do you know a package has not been tampered with?" The repository index is signed with the distribution's key; it lists the checksum of every package. `apt` verifies the signature, then the checksums. Afterwards `dpkg -V` or `rpm -V` compares installed files with the recorded checksums.
:::

::: check
?? Which command tells you which package provided `/usr/bin/curl`, and what is its `rpm` equivalent?
`dpkg -S /usr/bin/curl` on Debian and Ubuntu; `rpm -qf /usr/bin/curl` on RHEL and Fedora.

?? Why use `Signed-By:` with a per-repository key file instead of trusting a key globally?
A key trusted globally can sign packages for any repository, including ones that pretend to be the distribution. A per-source key can sign only for that source, so a compromised third party cannot replace core system packages.

?? What is wrong with `make install` into `/usr/local` or `/usr` on a server you will keep for years?
The package manager does not know about those files, so it cannot verify, upgrade or remove them, and security scanners miss them. Use a private prefix or build a package.
:::

::: resources
- Docs: [Debian Reference, chapter 2: package management](https://www.debian.org/doc/manuals/debian-reference/ch02.en.html) · apt, dpkg, pinning and suites explained
- Docs: [apt_preferences(5)](https://manpages.debian.org/trixie/apt/apt_preferences.5.en.html) · the pinning syntax and priorities
- Docs: [Managing software with the DNF tool (RHEL 9)](https://docs.redhat.com/en/documentation/red_hat_enterprise_linux/9/html/managing_software_with_the_dnf_tool/index) · the dnf side
- Article: [DebianRepository/UseThirdParty](https://wiki.debian.org/DebianRepository/UseThirdParty) · how to add a third-party repository with `Signed-By`
- Article: [Building packages with dpkg-deb (Debian Policy, binary packages)](https://www.debian.org/doc/debian-policy/ch-binary.html) · what goes in a `.deb`
- Video: [Linux Package Management explained for beginners](https://www.youtube.com/watch?v=Mi3tx4wOfm8) · apt, dpkg and repositories from scratch
- Video: [Building Programs from Source on any Linux Distribution](https://www.youtube.com/watch?v=atSZAbyrjxU) · configure, make and install prefixes
:::

### Logging: syslog, journald and logrotate

::: plain
Logs are the flight recorder of a server. Every program writes short notes ("started", "could not connect", "disk nearly full") and someone has to collect them in one place, stamp them with the time, and throw away the oldest pages before the notebook fills the disk. **syslog** is the old standard way to hand notes to a collector, **journald** is the systemd collector that keeps them in a searchable database, and **logrotate** is the tidy-up clerk that closes a full notebook, starts a new one, and shreds the oldest.
:::

**Where logs come from.** Three paths feed a modern server's logs:

1. **Services under systemd** write to stdout and stderr; journald captures both and tags them with the unit (as you saw in the systemd topic).
2. Programs call the C library's `syslog()` or the `logger` command. The message has a **facility** (`auth`, `cron`, `daemon`, `user`, `local0` to `local7`...) and a **priority** (severity): 0 `emerg`, 1 `alert`, 2 `crit`, 3 `err`, 4 `warning`, 5 `notice`, 6 `info`, 7 `debug`.
3. Programs write their own files, usually under `/var/log/` (`nginx/access.log`, `postgresql/...`). Nobody collects these unless you configure it, and they grow forever unless rotated.

**journald.** `systemd-journald` stores entries in a binary, indexed format with metadata fields such as `_SYSTEMD_UNIT`, `_UID`, `_PID` and `PRIORITY`, so you can filter by field instead of grepping. I wrote three test messages in the Debian container with real systemd, then queried them:

```bash
logger -t backup -p user.err  "nightly backup failed: disk full"
logger -t backup -p user.info "nightly backup started"
systemd-cat -t reportjob -p warning echo "row count dropped 40 percent"

journalctl -t backup --no-pager -o short
journalctl -p err -b --no-pager -o cat | tail -2
```

```text
17:49:48 node1 backup[273]: nightly backup failed: disk full
17:49:48 node1 backup[274]: nightly backup started
Failed to start orders.service - Orders API (demo).
nightly backup failed: disk full
```

(The date column was cut from the first two lines.) `-p err` means "err and anything more severe", `-b` limits to this boot, `-t` filters by syslog identifier. The same entry as JSON shows the structured fields (selected lines):

```bash
journalctl -t reportjob -n1 -o json --no-pager
```

```text
"_TRANSPORT":"stdout"
"_UID":"0"
"SYSLOG_IDENTIFIER":"reportjob"
"PRIORITY":"4"
"MESSAGE":"row count dropped 40 percent"
"_COMM":"echo"
```

Other filters you will use: `-u unit`, `--since "1 hour ago"`, `-k` (kernel messages), `-f` (follow), `-o json-pretty`, `_PID=1234`, and `journalctl --disk-usage`. I ran the last one on the Ubuntu machine: `Archived and active journals take up 59.5M in the file system.`

**Persistence.** By default (`Storage=auto`) journald writes to disk only if the directory `/var/log/journal/` exists. Without it, logs live in `/run/log/journal/` and vanish at reboot. The Debian container had only the volatile directory (`8M` in use). That is exactly wrong for a server you want to investigate after a crash: create the directory (`mkdir -p /var/log/journal; systemctl restart systemd-journald`) or set `Storage=persistent`. Size is controlled in `/etc/systemd/journald.conf` with `SystemMaxUse=` and `MaxRetentionSec=`, and you can trim now with `journalctl --vacuum-size=200M` (I did not run these two; they change a live system).

**syslog daemons.** Before systemd, `rsyslog` (or `syslog-ng`) received messages on `/dev/log`, sorted them by facility and priority into files such as `/var/log/syslog` and `/var/log/auth.log`, and forwarded them over the network. Many distributions still run `rsyslog` beside journald (on the container's `journald`, `ForwardToSyslog=yes` is the visible hook), because files and the syslog protocol are what older tools and central collectors expect. Neither `rsyslog` nor `logrotate` was installed on my test machines, so the configuration below is **not run** here; it follows the `logrotate(8)` manual.

**logrotate.** Plain files need rotation: rename `app.log` to `app.log.1`, start a fresh file, compress old ones, delete the oldest. `logrotate` runs daily from a systemd timer or cron and reads `/etc/logrotate.conf` plus `/etc/logrotate.d/*`. A typical stanza for a service that writes its own file (not run):

```text
/var/log/orders/*.log {
    daily
    rotate 14
    compress
    delaycompress
    missingok
    notifempty
    create 0640 orders-svc adm
    postrotate
        systemctl kill -s HUP orders.service
    endscript
}
```

Fourteen daily files are kept, compressed (`delaycompress` leaves yesterday's file uncompressed until the next run), missing or empty logs are ignored, and the new file is created with the right owner. The critical part is `postrotate`: a process keeps writing to the file it already has open, even after it was renamed. It must be told to reopen the log (commonly a `HUP` signal), or you will rotate files while the service keeps filling `app.log.1`. The fallback `copytruncate` copies and empties the file in place, which works for any program but can lose lines written during the copy. Test safely with `logrotate -d /etc/logrotate.d/orders` (debug, a dry run).

> **Pitfall:** "The disk is full of logs." Check `du -xh /var/log | sort -h | tail`. Also check for a log deleted while a process holds it open: `df` stays full but `du` shows nothing; `lsof +L1` finds the culprit (see the file systems section). Restarting or signalling the process releases the space.

> **Tip:** Log one event per line, with a timestamp, a level and key=value pairs or JSON. `level=error order_id=81 msg="payment timeout"` can be filtered by a machine; a paragraph of prose cannot.

::: deeper
**Structured logs and shipping.** A single server's logs are easy to read; a fleet's are not. The usual pattern is a lightweight **agent** on each host (for example Fluent Bit, Vector, Promtail/Alloy or Filebeat) that tails files or reads the journal, adds labels (host, service, environment) and ships to a central store such as Loki, Elasticsearch/OpenSearch, or a cloud logging service. Emit JSON from your application so the agent does not need fragile regular expressions. Keep a short local retention for emergencies, and longer retention centrally according to policy (compliance often sets months or years).

**Rate limits.** journald limits a noisy service (by default a burst of entries per interval, configurable with `RateLimitIntervalSec=` and `RateLimitBurst=`) and logs a "Suppressed N messages" line. A runaway error loop can therefore hide its own evidence: check for that line.

**Security and privacy.** Logs often contain secrets by accident: tokens in URLs, passwords in command lines, personal data. Restrict who reads them (on Ubuntu the `adm` and `systemd-journal` groups do), do not log credentials, and make sure shipped logs are encrypted in transit. Auth logs are your first evidence after an incident, so they should also be copied off the host.

**Time.** Log correlation needs synchronised clocks (`chrony` or `systemd-timesyncd`) and UTC timestamps. `journalctl --utc` and `-o short-iso` make that explicit.

> **Interview:** "Where would you look when a service is down on a systemd host?" `systemctl status name` for the state and last lines, `journalctl -u name -b` for history, `journalctl -p err -b` for anything else failing at the same time, `journalctl -k` for kernel messages such as an OOM kill, and finally application log files under `/var/log`.

> **Interview:** "Why can log rotation break logging?" The writer keeps the old file open after rename, so writes go to the rotated file or a deleted inode. Rotation must be paired with a signal or reopen (`postrotate`) or with `copytruncate`.
:::

::: check
?? How do you show only errors from the current boot for one service?
`journalctl -u name -b -p err`. `-b` restricts to this boot, `-p err` keeps `err` and more severe priorities.

?? Why might your journal be empty after a reboot, and how do you fix it?
With `Storage=auto` journald stores logs on disk only if `/var/log/journal/` exists; otherwise it uses volatile `/run/log/journal/`. Create the directory or set `Storage=persistent` and restart journald.

?? What problem does `copytruncate` solve, and what does it risk?
It lets you rotate logs of a program that cannot be told to reopen its file: logrotate copies the file and empties the original. Lines written between the copy and the truncate are lost.
:::

::: resources
- Docs: [journald.conf(5)](https://www.freedesktop.org/software/systemd/man/latest/journald.conf.html) · storage, size limits and rate limits
- Docs: [logrotate(8)](https://manpages.debian.org/trixie/logrotate/logrotate.8.en.html) · every directive, with the debug flag
- Docs: [syslog(3)](https://man7.org/linux/man-pages/man3/syslog.3.html) · facilities and priorities as the C library defines them
- Article: [systemd/Journal (Arch Wiki)](https://wiki.archlinux.org/title/Systemd/Journal) · filtering, persistence and size limits
- Article: [RFC 5424: The Syslog Protocol](https://www.rfc-editor.org/rfc/rfc5424) · the standard message format and severity table
- Video: [Systemd Journal Explained (Learn Linux TV)](https://www.youtube.com/watch?v=RKB9FnzQz4g) · journald and journalctl in depth
- Video: [Logrotate Explained Simply (Learn Linux TV)](https://www.youtube.com/watch?v=QzbH-uvi27Y) · configuration and rotation strategies
:::

### Scheduling work: cron, systemd timers and at

::: plain
Some jobs must run when nobody is at the keyboard: the nightly backup, the hourly data export, the weekly cleanup. **cron** is a reminder pinned to a wall calendar ("every weekday at 02:30, run this command"). A **systemd timer** is a smarter reminder: it also knows whether the job is still running, can catch up after the machine was off, and keeps the job's output in the same logbook as every other service. **at** is a sticky note for a single run later today.
:::

**cron.** The `cron` daemon wakes every minute and runs commands whose time fields match. You edit your table with `crontab -e`; system-wide jobs go in `/etc/cron.d/*` (which has an extra column for the user). One line has five time fields and then the command:

```text
# minute hour day-of-month month day-of-week   command
30 2 * * 1-5   /opt/etl/export.sh >> /var/log/etl/export.log 2>&1
*/15 * * * *   /usr/local/bin/check-queue
0 3 1 * *      /opt/etl/monthly-report.sh
```

The first line runs at 02:30 Monday to Friday, the second every 15 minutes, the third at 03:00 on the first of each month. `cron` was not installed on my test machines (neither the Ubuntu machine nor the containers), so these lines are **not run**; the syntax is from the `crontab(5)` manual. The traps are well known:

- **Minimal environment.** cron does not read your `.bashrc`; `PATH` is typically only `/usr/bin:/bin`. Use absolute paths, or set `PATH=` and `SHELL=` at the top of the crontab.
- **`%` is special** in a crontab command (it means newline) and must be escaped as `\%`, a classic trap in `date +%F` calls.
- **Silent failure.** Output goes to mail (often unread) unless redirected. Redirect to a log, and alert on failure (below).
- **Time zones and DST.** Jobs use the system's local time. A 02:30 job can be skipped or run twice when clocks change; servers are best kept in UTC.
- **Day-of-month and day-of-week are ORed** if both are restricted, which surprises people.

**systemd timers.** A timer is a `.timer` unit that activates a same-named `.service`. You get logging through the journal, dependencies, resource limits and `systemctl status` for free. I ran this in the Debian container with systemd 257 (a short interval so the demo finishes quickly):

```ini
# report.service
[Unit]
Description=Nightly report (demo)

[Service]
Type=oneshot
ExecStart=/bin/sh -c 'echo "report: start"; sleep 3; echo "report: done"'
```

```ini
# report.timer
[Timer]
OnActiveSec=2
OnUnitActiveSec=5
AccuracySec=1s

[Install]
WantedBy=timers.target
```

```bash
systemctl daemon-reload && systemctl start report.timer
journalctl -u report.service --no-pager -o cat
```

```text
Starting report.service - Nightly report (demo)...
report: start
report: done
report.service: Deactivated successfully.
Finished report.service - Nightly report (demo).
Starting report.service - Nightly report (demo)...
```

A real nightly timer uses a calendar expression instead: `OnCalendar=Mon..Fri *-*-* 02:30`, `Persistent=true` (run a missed job after the machine was off) and optionally `RandomizedDelaySec=10min` (spread a fleet's load). The `systemd-analyze calendar` command evaluates expressions so you can check them before deploying; these ran on the Ubuntu machine and in the container:

```text
  Original form: Mon..Fri *-*-* 02:30
Normalized form: Mon..Fri *-*-* 02:30:00
    Next elapse: Mon 2027-01-04 02:30:00 UTC

  Original form: hourly
Normalized form: *-*-* *:00:00

Normalized form: *-*-01 03:00:00
    Next elapse: Mon 2027-02-01 03:00:00 UTC
```

`systemctl list-timers` shows every timer with its next and last run. On the Ubuntu machine it listed system timers such as `apt-daily.timer`, `fstrim.timer` and `dpkg-db-backup.timer`: Ubuntu already runs much of its own housekeeping this way.

| | cron | systemd timer |
|---|---|---|
| Logging | mail or your redirect | journal, per unit |
| Missed runs after downtime | skipped (unless anacron) | `Persistent=true` |
| Overlap protection | none | a service already running is not started again |
| Environment | minimal, surprising | defined in the unit |
| Resource limits, sandboxing | none | full systemd options |
| Setup effort | one line | two files |

**Overlaps.** A job that takes longer than its interval starts a second copy; two copies of an ETL export can corrupt each other's output. With cron, take a lock. `flock -n` fails at once if the lock is held. This is a real run from the container (job A holds the lock for three seconds):

```bash
( flock -n /tmp/job.lock -c 'echo "A: got lock"; sleep 3' & ) ; sleep 0.5
flock -n /tmp/job.lock -c 'echo "B: got lock"' || echo "B: skipped, previous run still going (rc=$?)"
sleep 3.5; flock -n /tmp/job.lock -c 'echo "C: got lock"'
```

```text
A: got lock
B: skipped, previous run still going (rc=1)
C: got lock
```

`flock` is a Linux tool (util-linux) and is not on macOS. A timer-driven service needs no lock, since systemd will not start a unit that is already active; a second activation is simply queued or ignored.

**Monitoring jobs.** The dangerous failure is the job that silently never ran. Three habits: have the job exit non-zero and be visible (`systemctl --failed`, or `OnFailure=` in the service to start an alerting unit); write a success timestamp and alert when it is older than expected; or use a **dead man's switch**, where the job pings an external monitor on success and the monitor alerts when the ping is missing. Log the start, the end and the row counts, not just errors.

> **Pitfall:** Testing a cron job by running it in your shell proves nothing, because your shell has your `PATH` and variables. Reproduce the cron environment: `env -i HOME=/root PATH=/usr/bin:/bin SHELL=/bin/sh /opt/etl/export.sh`.

::: deeper
**at and batch.** `at 23:30` reads commands from standard input and runs them once; `atq` lists and `atrm` removes them; `batch` waits until the load average is low. It needs the `atd` daemon, which was not installed on my machines, so I did not run it. For a one-off with systemd, `systemd-run --on-active=30m /path/to/cmd` creates a transient timer (it needs a running systemd, so I did not run that one either on the Ubuntu machine, whose user session bus was not available to my non-root login).

**anacron** runs daily, weekly and monthly jobs on machines that are not always on, remembering the last run: the same role as `Persistent=true`.

**Orchestrators.** Beyond one server, scheduling belongs in a workflow system (Airflow, Dagster, Kubernetes `CronJob`). They add retries, backfills, dependencies between jobs and a history, which cron cannot. Host-level cron is still right for host housekeeping: log rotation, certificate renewal, local cleanup.

**The `@reboot` and `@daily` shortcuts.** Most cron implementations accept `@reboot`, `@hourly`, `@daily`, `@weekly` and `@monthly`. `@reboot` is unreliable for services: use a unit instead.

> **Interview:** "A cron job runs by hand but not from cron. Why?" Almost always the environment: a different `PATH`, missing variables, a different working directory or shell, or output lost because nothing captures it. Use absolute paths, set the environment explicitly, redirect output and check `journalctl`/`/var/log/syslog` for the `CRON` entries.

> **Interview:** "How do you stop a scheduled job overlapping itself?" Lock with `flock -n`, or use a systemd service triggered by a timer (a running unit is not started twice), or design the job to be idempotent and safe to run concurrently.
:::

::: check
?? Write the cron expression for 02:30 on weekdays, and the `OnCalendar` equivalent.
`30 2 * * 1-5` and `OnCalendar=Mon..Fri *-*-* 02:30`.

?? What does `Persistent=true` do in a timer?
It stores when the timer last fired; if the machine was off at the scheduled time, the job runs once at the next boot or start instead of being skipped.

?? Why is `date +%F` broken inside a crontab line, and how do you fix it?
`%` means newline in a crontab command. Escape it as `date +\%F`, or put the command in a script.
:::

::: resources
- Docs: [systemd.timer(5)](https://www.freedesktop.org/software/systemd/man/latest/systemd.timer.html) · `OnCalendar`, `Persistent`, `RandomizedDelaySec`
- Docs: [crontab(5)](https://manpages.debian.org/trixie/cron/crontab.5.en.html) · the file format, environment and special strings
- Docs: [flock(1)](https://man7.org/linux/man-pages/man1/flock.1.html) · locks for shell scripts
- Article: [systemd/Timers (Arch Wiki)](https://wiki.archlinux.org/title/Systemd/Timers) · timers versus cron, with examples
- Article: [crontab guru](https://crontab.guru/) · type a cron expression and read it back in English
- Video: [Introduction to systemd timers](https://www.youtube.com/watch?v=DixhIrgMy3M) · writing a timer and service pair
- Video: [Cron Jobs For Beginners](https://www.youtube.com/watch?v=v952m13p-b4) · crontab syntax and common mistakes
:::

## Disks, boot and the host

The first group was about what runs on the machine. This one is about the machine itself: the disks that hold the data, the boot process that brings the kernel up, the host's network, the kernel's limits, and the habit of scripting all of it so that a second server is a copy and not a new adventure. These are the tasks you meet on a self-managed Kafka broker or database VM: the data disk fills up, the box does not come back after a reboot, a port is not reachable, a process dies with "too many open files".

The same method applies as before: read the desired state (a config file), read the actual state (a command), and read the log. Disk and boot work is also the area where a mistake costs data, so several examples below use a file as a pretend disk, and every "dangerous" command is marked.

### Adding and managing disks: partitions, file systems and mounts in practice

::: plain
A new disk is an empty warehouse with no shelves, no aisles and no address on the street. **Partitioning** draws the zones on the floor plan. A **file system** builds the shelves and the catalogue inside one zone (it is what makes the space usable for named files). **Mounting** puts that warehouse on the street map at a chosen address, such as `/data`. And `/etc/fstab` is the note that tells the machine to do it again after every reboot.
:::

[[fig:sysadmin_disk]]

**The four steps.** Adding disk space is always the same chain: identify the device, partition it (optional for a single-purpose data disk), make a file system, mount it, and record the mount in `/etc/fstab`. Every step has a tool and a check:

| Step | Tool | Check |
|---|---|---|
| See what exists | `lsblk -f`, `blkid`, `fdisk -l` | the new device has no `FSTYPE` |
| Partition | `fdisk`, `sfdisk`, `parted`, `gdisk` | `lsblk` shows `sdb1` or `nvme1n1p1` |
| Make a file system | `mkfs.ext4`, `mkfs.xfs` | `blkid` shows `TYPE` and `UUID` |
| Mount | `mount`, then `/etc/fstab` | `findmnt`, `df -h` |
| Grow later | `growpart`, `resize2fs` or `xfs_growfs` | `df -h` |

**Partitioning (on a file, so nothing real is at risk).** A partition table is a small structure at the start of the disk. GPT (GUID partition table) is the modern format and is needed for disks over 2 TB and for UEFI; the old MBR format is limited. `sfdisk` is scriptable, and it works on an ordinary file, which makes a safe practice disk. This ran on the Ubuntu 24.04 machine without root:

```bash
truncate -s 256M p.img
printf 'label: gpt\nsize=64MiB, type=L\nsize=+, type=L\n' | sfdisk p.img
sfdisk -l p.img
```

```text
p.img1: Created a new partition 1 of type 'Linux filesystem' and of size 64 MiB.
p.img2: Created a new partition 2 of type 'Linux filesystem' and of size 190 MiB.
Device      Start    End Sectors  Size Type
p.img1       2048 133119  131072   64M Linux filesystem
p.img2     133120 522239  389120  190M Linux filesystem
```

The first partition starts at sector 2048, which is 1 MiB: tools align partitions to 1 MiB so that they match the disk's physical block size. On a real disk the kernel must re-read the table afterwards (`partprobe` or `udevadm settle`); I did not run that, since the target here was a file.

**File system, mount and UUID (with a loop device).** A **loop device** makes a file look like a block device, so you can practise `mkfs` and `mount` with real kernel code and no spare disk. It needs root and kernel support for loop devices, so this ran in a Debian container started with `--privileged` (which can reach the host's loop devices; I attached, used and detached one device, and the image file was deleted afterwards). Do not use `--privileged` for anything else.

```bash
truncate -s 64M disk.img
L=$(losetup -f --show disk.img)        # attach the file, prints e.g. /dev/loop0
mkfs.ext4 -q -L data01 $L
blkid $L
mkdir -p /mnt/data && mount $L /mnt/data
df -h /mnt/data
findmnt -o TARGET,FSTYPE,OPTIONS /mnt/data
```

```text
/dev/loopN: LABEL="data01" UUID="3471c2e4-8921-473f-b134-aad69963a498" BLOCK_SIZE="1024" TYPE="ext4"
Filesystem      Size  Used Avail Use% Mounted on
/dev/loopN       55M   46K   51M   1% /mnt/data
TARGET    FSTYPE OPTIONS
/mnt/data ext4   rw,relatime
```

(I replaced the loop device number with `N`.) A 64 MiB file gave a 55 MiB usable file system: the rest is metadata (inode tables, journal, reserved blocks), a point from the file-systems section. Note `mkfs` destroys whatever was on the device. On a real server, **always check twice that you typed the right device** (`lsblk` shows size and existing file systems; an attached cloud disk of the size you ordered and no `FSTYPE` is your disk).

**Make it permanent.** Device names such as `/dev/sdb` or `/dev/nvme1n1` can change between boots or differ across cloud instance types. Use the **UUID** (or a label) in `/etc/fstab`:

```text
# device-or-UUID                           mount point  type  options         dump fsck
UUID=3471c2e4-8921-473f-b134-aad69963a498  /data        ext4  defaults,nofail  0    2
```

The six fields are: what to mount, where, the file system type, mount options, the legacy `dump` flag (0), and the `fsck` order at boot (0 = never, 1 = root, 2 = others). `nofail` means "do not stop the boot if this disk is missing", which is the difference between a missing data disk and a machine that does not come up (more in the boot topic). Before rebooting, verify the file with `findmnt --verify`, and test with `mount -a`. On the file I had built, `findmnt --verify` on a correct entry printed `Success, no errors or warnings detected`.

**Growing a disk (the cloud case).** On a cloud VM you enlarge the volume in the provider's console, and then tell each layer. The loop-device version of the same sequence, as run in the container:

```bash
umount /mnt/data
truncate -s 128M disk.img     # the "bigger cloud volume"
losetup -c $L                 # tell the loop device its backing file grew
e2fsck -fp $L                 # check the file system first
resize2fs $L                  # grow ext4 to fill the device
mount $L /mnt/data; df -h /mnt/data; cat /mnt/data/a.txt
```

```text
data01: 13/16384 files (0.0% non-contiguous), 9546/65536 blocks
size after: 115M
hello
```

The file written earlier survived. On a real disk the extra steps (not run) are: `growpart /dev/nvme0n1 1` to grow the partition, then `resize2fs /dev/nvme0n1p1` for ext4, which can run while mounted, or `xfs_growfs /data` for XFS, which must be mounted and can never shrink. With LVM the chain is `pvresize`, `lvextend -r` (the `-r` grows the file system too).

> **Pitfall:** A wrong `fstab` line can stop a server from booting (it drops into emergency mode waiting for a disk that is not there). Always add `nofail` to non-essential mounts, run `findmnt --verify`, and keep a console session open until you have rebooted once to prove it works.

> **Tip:** Mount options worth knowing: `noatime` (skip access-time writes on busy data disks), `ro`, `noexec`, `nodev`, `nosuid` (security hardening for `/tmp` or upload directories) and `discard` versus a weekly `fstrim.timer` (the Ubuntu machine had `fstrim.timer` scheduled, as seen in the scheduling topic).

::: deeper
**Which file system?** ext4 is the conservative default: a journalled file system with fast checks and online growth. XFS is the RHEL default and handles very large files and parallel I/O well, but cannot shrink. Many data systems (Kafka, Postgres, Cassandra) run well on either; check the vendor guidance. Btrfs and ZFS add snapshots and checksums but need more care. Database data disks are often mounted with `noatime` and given their own device so that a full log disk cannot take the database down.

**Cloud particulars.** Block volumes are network-attached and survive instance termination only if configured that way (check "delete on termination"). Device names inside the VM often differ from the console's: on many instance types an attached disk appears as an NVMe device, so rely on UUIDs or stable `/dev/disk/by-id/` names. Take a snapshot before you change a volume. Instance-store (ephemeral) disks vanish with the instance.

**Swap and temporary space.** `mkswap` and `swapon` give swap on a partition or file (use `dd`/`fallocate` carefully; on some file systems a swap file needs to be non-sparse). Many database guides recommend very little swap and a low `vm.swappiness`, which the kernel-settings topic covers.

**Reserved blocks and inodes.** `df` can show free space while writes fail with "No space left on device": you ran out of **inodes** (`df -i`), or the 5% root reserve applies to non-root users on ext4 (`tune2fs -m 1` lowers it on data disks). The other classic: a deleted file is still open by a process, so `df` says full and `du` does not (`lsof +L1`).

**Encryption.** `cryptsetup` (LUKS) encrypts a partition before the file system goes on it; cloud volumes also offer provider-managed encryption at rest, which is usually simpler.

> **Interview:** "You added a 500 GB disk to a running server. Walk me through making it usable." Identify it with `lsblk`, (optionally) partition with GPT, `mkfs.ext4` or `mkfs.xfs`, create the mount point, mount, copy the UUID from `blkid` into `/etc/fstab` with `nofail`, run `findmnt --verify` and `mount -a`, then `df -h` to confirm and set ownership for the service account.

> **Interview:** "`df` shows 100% but `du` shows much less. Why?" Usually a deleted file held open by a running process (find it with `lsof +L1`, release it by restarting the process), or the mount hides files underneath it (files written to `/data` before the disk was mounted there), or inode exhaustion (`df -i`).
:::

::: check
?? Why use a UUID instead of `/dev/sdb1` in `/etc/fstab`?
Device names are assigned in detection order and can change between boots or instance types. The UUID is stored in the file system and identifies it wherever it is attached.

?? What does the `nofail` mount option do and why does it matter?
It lets the boot continue if the device is absent. Without it, a missing data disk makes systemd wait and then drop to emergency mode, so the server never comes up to accept SSH.

?? What are the steps, in order, to grow an XFS file system on a cloud volume you have just enlarged?
Enlarge the volume in the console, `growpart` the partition if there is one, then `xfs_growfs <mountpoint>` while it is mounted, and check with `df -h`. XFS can grow but not shrink.
:::

::: resources
- Docs: [fstab(5)](https://man7.org/linux/man-pages/man5/fstab.5.html) · the six fields and options
- Docs: [sfdisk(8)](https://man7.org/linux/man-pages/man8/sfdisk.8.html) · scriptable partitioning
- Docs: [losetup(8)](https://man7.org/linux/man-pages/man8/losetup.8.html) · practise with files as disks
- Article: [fstab (Arch Wiki)](https://wiki.archlinux.org/title/Fstab) · UUIDs, labels and mount options with examples
- Article: [Persistent block device naming (Arch Wiki)](https://wiki.archlinux.org/title/Persistent_block_device_naming) · why not to trust `/dev/sdX`
- Video: [Mounting and fstab Explained: How Linux Sees Disks](https://www.youtube.com/watch?v=te0ajyVjrDY) · partition, format, mount and persist
- Video: [Linux for Beginners #14: Disks and Filesystems](https://www.youtube.com/watch?v=sp1dcXdO32c) · partitions, mount and fstab
:::

### Boot problems and recovery: GRUB, rescue mode and initramfs

::: plain
Starting a server is a relay race. The firmware wakes up and hands the baton to a small loader; the loader finds the kernel and a tiny emergency toolkit and hands the baton to the kernel; the kernel uses the toolkit to find the real disk and then hands the baton to systemd, which starts everything else. When a server "will not start", the first job is to find **which runner dropped the baton**, because each stage fails in a different way and is fixed in a different way.
:::

[[fig:sysadmin_boot]]

**The chain.** On a modern (UEFI) machine:

1. **Firmware** (UEFI) runs hardware checks and reads the **EFI System Partition** (ESP, a small FAT file system mounted at `/boot/efi`) for a boot loader. Older BIOS machines read a boot sector instead.
2. **GRUB** (the boot loader) shows a menu, loads the **kernel** image (`vmlinuz-...`) and the **initramfs** (`initrd.img-...`) into memory, and passes a **kernel command line** such as `root=UUID=... ro quiet`. Its config is `/boot/grub/grub.cfg`, generated by `update-grub` (Debian, Ubuntu) or `grub2-mkconfig` (RHEL) from `/etc/default/grub`.
3. The **kernel** starts, unpacks the initramfs as a temporary root file system.
4. The **initramfs** is a small archive of drivers and scripts: it loads the modules needed to reach the real root (NVMe, RAID, LVM, encryption, network for iSCSI), finds the root device, mounts it and switches to it.
5. The kernel starts **PID 1**, systemd, which mounts the rest of `/etc/fstab`, starts units up to the default target, and the machine is up.

What a healthy boot looks like, on the Ubuntu machine (these figures are for that VM only):

```bash
systemd-analyze
cat /proc/cmdline
```

```text
Startup finished in 108ms (kernel) + 4.719s (userspace) = 4.828s
graphical.target reached after 4.028s in userspace.
BOOT_IMAGE=/vmlinuz-6.8.0-117-generic root=<root device> ro console=tty1 console=ttyAMA0
```

(I replaced the root device with a placeholder. `/etc/default/grub` there holds `GRUB_TIMEOUT_STYLE=hidden` and `GRUB_TIMEOUT=0`, which is why a real Ubuntu server shows no menu unless you hold Shift or press Esc.) `systemd-analyze blame` and `systemd-analyze critical-chain` list the slowest units: useful when a server takes two minutes to boot because it waits for a network or a disk.

**Failure map.** Where the messages stop tells you the stage:

| Symptom | Stage | Usual cause | Fix |
|---|---|---|---|
| Nothing, or "no bootable device" | firmware / ESP | wrong boot order, missing ESP, cloud image damaged | firmware setup, reinstall loader from a rescue system |
| `grub>` or `grub rescue>` prompt | GRUB | deleted or moved `/boot`, broken `grub.cfg` | boot rescue media, `grub-install` and `update-grub` |
| Kernel panic "not syncing: VFS: unable to mount root" | kernel / initramfs | initramfs without the storage driver, wrong `root=` | rebuild initramfs; boot an older kernel |
| `(initramfs)` prompt or "cannot find root device" | initramfs | changed disk UUID, missing driver | fix cmdline or rebuild initramfs |
| "Welcome to emergency mode" after the kernel | systemd | a mandatory mount failed (bad `fstab`), file system errors | edit `fstab`, `fsck`, `exit` |
| Boots, but a service is down | services | unit failed | `systemctl --failed`, `journalctl -xb` |

**Recovery toolkit.**

- **Pick an older kernel** from the GRUB "Advanced options" submenu: the fast fix after a bad kernel update.
- **Edit the command line once.** At the GRUB menu press `e`, add `systemd.unit=rescue.target` (single-user, basic services, root password needed) or `systemd.unit=emergency.target` (root shell with a read-only root and nothing else), then `Ctrl+X` to boot. This is how you fix `fstab` mistakes on a machine you own. On RHEL-family systems `rd.break` stops inside the initramfs to reset a root password.
- **Use a rescue system.** On a cloud VM you cannot always reach GRUB. Stop the instance, attach its root volume to a second healthy instance, mount it, fix the problem, detach and reattach. The mount-and-chroot recipe:

```bash
# none of these were run: they change a real disk
mount /dev/nvme1n1p1 /mnt                      # the broken system's root (check lsblk!)
for d in dev proc sys; do mount --bind /$d /mnt/$d; done
chroot /mnt /bin/bash                           # now you are "inside" the broken system
vi /etc/fstab                                   # or: update-initramfs -u -k all ; update-grub
exit; umount -R /mnt
```

- **Validate before you reboot.** The most common self-inflicted boot failure is a bad `fstab`. I ran `findmnt --verify` in the container on a file with a UUID that does not exist and a path that does not exist:

```text
0 parse errors, 3 errors, 2 warnings
/data
   [E] unreachable on boot required target: No such file or directory
   [E] unreachable on boot required source: UUID=11111111-2222-3333-4444-555555555555
/scratch
   [E] unreachable on boot required target: No such file or directory
   [W] unreachable source: /dev/nosuchdisk: No such file or directory
```

(One line of the output is omitted.) Every `[E]` line would fail a real boot, whereas the missing source of the second entry, which carries `nofail`, is only a warning. That difference is precisely why `nofail` exists.

- **Rebuild the boot pieces.** Debian and Ubuntu: `update-initramfs -u -k all`, `update-grub`, and `grub-install /dev/<disk>` only when the loader itself is gone. RHEL: `dracut -f` and `grub2-mkconfig -o /boot/grub2/grub.cfg`. I did not run any of these; the Ubuntu VM had `update-grub` and `grub-install` but I only inspected it.

> **Pitfall:** Editing `/boot/grub/grub.cfg` by hand is futile: `update-grub` regenerates it. Change `/etc/default/grub`, then run `update-grub`.

> **Tip:** On cloud VMs, enable the **serial console** in the provider's console before you need it. It is often the only way to see a stuck boot or to use rescue mode. Also take a snapshot before kernel or `fstab` changes.

::: deeper
**Secure Boot and signed kernels.** Under UEFI Secure Boot, the firmware verifies the loader's signature, which verifies the kernel. Third-party modules (for example some GPU drivers) must be signed or the kernel refuses them. If a boot suddenly fails after enabling Secure Boot, suspect an unsigned kernel or module.

**`init=/bin/bash`.** Setting `init=/bin/bash` on the kernel line gives a root shell before systemd starts. It is a legitimate recovery method and also why physical or console access equals root access unless the disk is encrypted and GRUB is password-protected. That is a security argument for full-disk encryption and for not exposing the console.

**Kernel updates and old kernels.** Package managers keep the previous kernels so you can fall back. `/boot` filling up with old kernels and initramfs images (on a small separate `/boot` partition) is a classic reason an update fails midway, leaving a half-installed kernel; `apt autoremove` cleans old ones.

**Why an initramfs at all.** The kernel cannot contain every driver, and it cannot read a file system that lives on an encrypted or software-RAID device until that layer is assembled. The initramfs solves the chicken-and-egg problem: it is loaded with the kernel and carries just enough code to reach the real root. Containers skip all this: they share the host kernel.

**Measuring.** `systemd-analyze critical-chain` shows the chain of units that determined the boot time. Services with `Type=notify` or `After=network-online.target` are common culprits.

> **Interview:** "A server rebooted and is not reachable. What do you do?" Check the provider console and serial output to see how far it got. If it is in emergency mode or at an initramfs prompt, read the messages: a mount failure (fix `fstab`, add `nofail`), a missing root device (wrong UUID or driver), or a file-system error (`fsck`). If I cannot get in, stop the instance, attach its root volume to a rescue instance, mount, chroot, repair, and reattach.

> **Interview:** "What does the initramfs do?" It is a small temporary root file system loaded into RAM with the kernel. It contains the drivers and tools needed to find and mount the real root (RAID, LVM, encryption, storage controllers), then switches to it and starts `/sbin/init`.
:::

::: check
?? Name the stages of boot from power-on to a login prompt.
Firmware (UEFI/BIOS), boot loader (GRUB), kernel, initramfs, PID 1 (systemd), then units up to the default target.

?? A server drops to "emergency mode" after a reboot following a new entry in `/etc/fstab`. What happened and how do you fix it?
A mandatory mount in `fstab` failed (wrong UUID, missing device, bad options), so systemd could not reach local-fs. From the console, read the journal, correct or remove the line (or add `nofail`), check with `findmnt --verify`, and reboot.

?? Why does editing `grub.cfg` directly not last?
It is generated from `/etc/default/grub` and `/etc/grub.d/` by `update-grub` (or `grub2-mkconfig`), so the next kernel update or run overwrites manual edits.
:::

::: resources
- Docs: [kernel-command-line(7)](https://man7.org/linux/man-pages/man7/kernel-command-line.7.html) · including `systemd.unit=` and `root=`
- Docs: [bootup(7)](https://man7.org/linux/man-pages/man7/bootup.7.html) · the systemd boot sequence and targets
- Docs: [GNU GRUB manual](https://www.gnu.org/software/grub/manual/grub/grub.html) · the loader's own reference
- Article: [Arch boot process (Arch Wiki)](https://wiki.archlinux.org/title/Arch_boot_process) · firmware to login, with each stage explained
- Article: [GRUB (Arch Wiki)](https://wiki.archlinux.org/title/GRUB) · install, configure and repair
- Video: [Linux Boot Process and GRUB Recovery: systemd, Rescue Mode](https://www.youtube.com/watch?v=4uX8VAdGQ_Q) · the chain and rescue targets
- Video: [GRUB Rescue: Repairing GRUB](https://www.youtube.com/watch?v=r7meKJsjqfY) · getting out of the `grub rescue>` prompt
:::

### Host networking basics: ip, ss, DNS resolution and firewall front ends

::: plain
When a server "cannot be reached", it helps to think like a postal worker. Does the machine have an **address** (`ip addr`)? Does it know the **road out** (`ip route`)? Can it look up names in the **phone book** (DNS)? Is anybody actually **listening at the door** (`ss`)? And is a **security guard** (the firewall) turning visitors away? Each question has one command, and asking them in order finds most problems in minutes.
:::

[[fig:sysadmin_debug]]

**Layer by layer.** The networking and security course goes deep; this is the host-side toolkit. Everything below ran in a Debian 13 container (its own network namespace, so the addresses are throwaway container addresses).

**1. Address and interface: `ip addr`.** The brief form is easiest to read:

```bash
ip -br addr
```

```text
lo               UNKNOWN        127.0.0.1/8 ::1/128
eth0@if383       UP             172.17.0.3/16
```

(Other down-state tunnel interfaces were omitted.) `UP` with an address means the link is configured. `ip -br link` shows the state and (on a real host) the MAC address, which I leave out of the guide. `ifconfig` and `route` are deprecated in favour of `ip`.

**2. Routes: `ip route`.**

```text
default via 172.17.0.1 dev eth0 
172.17.0.0/16 dev eth0 proto kernel scope link src 172.17.0.3 
```

The second line says the local subnet is reachable directly; the first says everything else goes to the gateway `172.17.0.1`. `ip route get 8.8.8.8` (not run) asks which route a specific destination would take. A missing default route is the classic "can reach the LAN but not the internet".

**3. Name resolution.** A program calls `getaddrinfo()`, which consults `/etc/nsswitch.conf`. The `hosts:` line says where and in what order:

```bash
grep -E '^hosts:' /etc/nsswitch.conf
getent hosts localhost
```

```text
hosts:          files dns
::1             localhost ip6-localhost ip6-loopback
```

`files` is `/etc/hosts`; `dns` sends a query to the resolvers in `/etc/resolv.conf` (`nameserver <ip>`; I replaced the real address with a placeholder). On many desktops and Ubuntu servers, `systemd-resolved` sits in the middle and `resolv.conf` points at a local stub (`127.0.0.53`); `resolvectl status` then shows the real upstream servers and per-link DNS. That command was not installed on my Ubuntu machine, so I did not run it. **Use `getent hosts name` (it follows NSS, like your programs) rather than `dig` or `nslookup` (which talk only to DNS) when asking "why does my application not resolve this?"**

> **Pitfall:** `dig` works but the application fails: `dig` ignores `/etc/hosts` and `nsswitch.conf`; a stale entry in `/etc/hosts` or a search-domain suffix in `resolv.conf` can change what the application sees.

**4. Who is listening: `ss`.** `ss` (socket statistics) replaced `netstat`. Useful flags: `-t` TCP, `-u` UDP, `-l` listening, `-n` numeric (no name lookups), `-p` owning process (needs root to see other users' processes), `-s` summary. I started a throwaway listener on loopback with `systemd-socket-activate`, a tool that ships with systemd, and listed listeners:

```bash
ss -tln
curl -s -m 3 http://127.0.0.1:9000/
```

```text
State  Recv-Q Send-Q Local Address:Port Peer Address:Port
LISTEN 0      4096   127.0.0.1:9000     0.0.0.0:*
hello
```

The **Local Address** column is the most important for security: `127.0.0.1:9000` is reachable only from this machine; `0.0.0.0:9000` or `*:9000` means every interface, including public ones. A database listening on `0.0.0.0` with no firewall is how data leaks happen. Also note `Recv-Q` on a listening socket is the current accept backlog and `Send-Q` its maximum, which is where `net.core.somaxconn` (next topic) comes in.

**5. Firewall.** In the kernel, packet filtering is done by **netfilter**. Its current front end is **nftables** (`nft`); the older `iptables` command on modern distributions is usually a translation layer onto nftables. People rarely write raw rules on a fleet; they use a simpler front end: **ufw** (Ubuntu: `ufw allow 22/tcp`, `ufw enable`) or **firewalld** (RHEL: zones and `firewall-cmd --add-service=https --permanent`). Neither front end was installed here, so those commands are not run. To show what sits underneath, I added a rule that drops traffic to the listener's port, in the container's own network namespace, then removed it:

```bash
nft add table inet demo
nft add chain inet demo input '{ type filter hook input priority 0; policy accept; }'
nft add rule inet demo input tcp dport 9000 counter drop
curl -s -m 3 http://127.0.0.1:9000/ ; echo "curl rc=$?"
nft list ruleset
nft delete table inet demo
curl -s -m 3 http://127.0.0.1:9000/ ; echo "curl rc=$?"
```

```text
curl rc=28
table inet demo {
	chain input {
		type filter hook input priority filter; policy accept;
		tcp dport 9000 counter packets 3 bytes 180 drop
	}
}
hello
curl rc=0
```

`curl` exit code 28 is a timeout: a **dropped** packet gives silence. Compare a closed port (nothing listening), where the kernel answers with a reset at once and `curl` exits with 7 (connection refused; I did not run that case here). That difference, "timeout versus refused", is one of the best diagnostic clues: timeout points to a firewall or a routing problem; refused means the host is reachable but nothing is listening (or it listens elsewhere). The counter (`packets 3`) shows three dropped packets: the first connection packet and its retransmissions, all silently discarded, before `curl` hit its three-second limit.

> **Tip:** A solid debugging order: `ip -br addr` → `ip route` → `getent hosts name` → `ping` the gateway → `ss -tln` on the server for the listener → `curl -v http://host:port/` from the client → the firewall. Fix one layer at a time.

::: deeper
**Cloud firewalls.** On AWS, Azure and GCP, a security group or network ACL filters traffic before it reaches your host. A host firewall plus a cloud firewall is defence in depth, but it means two places to check when a port is unreachable.

**Persistent configuration.** `ip` and `nft` commands change the running kernel only. Persistent network config lives in netplan (`/etc/netplan/*.yaml`, Ubuntu), NetworkManager, or `systemd-networkd`; persistent nftables rules in `/etc/nftables.conf`. Many cloud images configure the network at boot through cloud-init. A change made with `ip addr add` vanishes at reboot.

**IPv6 and dual stack.** `getent ahostsv4` and `ahostsv6` show both address families. A service listening on `::` often accepts IPv4 too (dual-stack), depending on `net.ipv6.bindv6only`. Mismatched IPv4 and IPv6 paths explain "works from one client, not from another".

**Ports below 1024.** Binding needs root or the `CAP_NET_BIND_SERVICE` capability (`AmbientCapabilities=` in the unit). The range for ephemeral client ports is `net.ipv4.ip_local_port_range`; running out of them on a busy client (many short connections to one server) shows up as `EADDRNOTAVAIL`.

**Loopback versus container networks.** A container's `127.0.0.1` is its own. Publishing a container port with Docker also adds nftables or iptables rules on the host, which can bypass a host firewall front end such as ufw: check `nft list ruleset` on a Docker host.

> **Interview:** "A client cannot connect to your service on port 8080. How do you find out why?" Confirm the service is listening on the right address and port (`ss -tlnp`). Test locally with `curl`. If local works, test from another machine. Timeout means a firewall or route (host rules, cloud security group); connection refused means nothing is listening on that address. Check DNS (`getent`) if the client uses a name.

> **Interview:** "`ss` versus `netstat`?" `ss` reads socket information directly from the kernel through netlink, so it is faster and shows more TCP details (timers, queues, congestion info); `netstat` is from the older net-tools package and reads `/proc/net`.
:::

::: check
?? Which command shows whether a service listens on all interfaces or only on localhost?
`ss -tln` (add `-p` as root for the process). `127.0.0.1:port` is local only; `0.0.0.0:port` or `*:port` means all IPv4 interfaces.

?? What is the difference between `curl` failing with "connection refused" and "timed out"?
Refused means the packet reached the host and the kernel replied with a reset, because nothing listens on that port. A timeout means no answer came back: a firewall dropped the packets, or the route or host is wrong.

?? Why should you use `getent hosts` rather than `dig` to debug a name lookup in an application?
`getent` uses the same NSS path as programs (`/etc/nsswitch.conf`: `/etc/hosts`, then DNS), while `dig` queries DNS only, so it can succeed where the application fails.
:::

::: resources
- Docs: [ip(8)](https://man7.org/linux/man-pages/man8/ip.8.html) · addresses, routes, neighbours and links
- Docs: [ss(8)](https://man7.org/linux/man-pages/man8/ss.8.html) · socket states, filters and process info
- Docs: [nsswitch.conf(5)](https://man7.org/linux/man-pages/man5/nsswitch.conf.5.html) · how name lookup order is chosen
- Article: [nftables wiki: quick reference](https://wiki.nftables.org/wiki-nftables/index.php/Quick_reference-nftables_in_10_minutes) · tables, chains and rules in ten minutes
- Article: [Ubuntu Server: firewall (ufw)](https://documentation.ubuntu.com/server/how-to/security/firewalls/) · the front end on Ubuntu
- Video: [Essential Linux Networking Commands: ping, ip, ss](https://www.youtube.com/watch?v=nqGJvb5fo9o) · a modern walk through the host toolkit
- Video: [Linux Network Troubleshooting Basics: ping, curl, ss and ip](https://www.youtube.com/watch?v=d4iS8e3__b4) · a layered debugging order
:::

### Kernel and resource settings: sysctl, ulimit and limits.conf

::: plain
The kernel ships with factory settings chosen to suit an average machine, and it guards every process with a set of ceilings so that no single program can swallow the whole building. **sysctl** is the control panel for the kernel's settings (how big the connection queue is, how eagerly it swaps). **ulimit** and its cousins are the per-process ceilings, with the best-known one being "how many files may this process have open at once". A data engineer meets them when Kafka or Elasticsearch dies with "too many open files" or a server refuses connections under load.
:::

**sysctl.** The kernel exposes tunable parameters as files under `/proc/sys/`. The dots in a sysctl name are slashes in the path: `net.core.somaxconn` is `/proc/sys/net/core/somaxconn`. The families you will meet: `kernel.*`, `vm.*` (memory), `net.*` (network), `fs.*` (files). Read and change at run time with `sysctl`. This ran in a privileged Debian 13 container; I chose `net.core.somaxconn` on purpose, because `net.*` settings belong to the container's own network namespace, whereas `vm.*` settings are global to the host kernel and I did not change any:

```bash
sysctl net.core.somaxconn vm.swappiness fs.file-max vm.overcommit_memory
sysctl -w net.core.somaxconn=2048
sysctl net.core.somaxconn
```

```text
net.core.somaxconn = 4096
vm.swappiness = 60
fs.file-max = 9223372036854775807
vm.overcommit_memory = 0
net.core.somaxconn = 2048
net.core.somaxconn = 2048
```

`sysctl -w` echoes the new value and takes effect at once, but it is lost at reboot. To persist a setting, put it in a file under `/etc/sysctl.d/` (files are applied in lexical order, so a high number such as `99-` wins) and reload:

```bash
printf 'net.core.somaxconn = 4096\n' > /etc/sysctl.d/99-demo.conf
sysctl --system | grep 99-demo
sysctl -n net.core.somaxconn
sysctl -w net.core.nosuchthing=1
```

```text
* Applying /etc/sysctl.d/99-demo.conf ...
4096
sysctl: cannot stat /proc/sys/net/core/nosuchthing: No such file or directory
```

The last line also shows how a typo fails: loudly, not silently. Settings data engineers change most often:

| Setting | What it does | Typical guidance |
|---|---|---|
| `vm.swappiness` | how readily the kernel swaps anonymous memory (default 60 in the container) | lower (1 to 10) on database and broker hosts; never "0 means no swap" |
| `vm.overcommit_memory` | 0 heuristic (default), 1 always allow, 2 strict accounting | leave at 0 unless you know why; see the memory section |
| `vm.max_map_count` | maximum memory mappings per process | Elasticsearch and some JVM workloads ask for a larger value (check the vendor docs for the number) |
| `vm.dirty_ratio`, `vm.dirty_background_ratio` | how much dirty page cache before writeback | tune for write-heavy disks |
| `net.core.somaxconn` | cap on a listening socket's accept queue | raise for busy servers, together with the application's own backlog |
| `net.ipv4.ip_local_port_range` | ephemeral client ports | widen for clients that make many short connections |
| `fs.file-max`, `fs.nr_open` | system-wide and per-process hard ceiling on file descriptors | rarely the bottleneck; the per-process limit usually is |

**Per-process limits (`ulimit`).** Each process has **resource limits** (`setrlimit(2)`), each with a **soft** limit (enforced) and a **hard** limit (the ceiling an unprivileged process may raise its soft limit to). You read them in a shell with `ulimit -n` (soft, open files) and `ulimit -Hn` (hard), or for any running process in `/proc/<pid>/limits`:

```bash
grep "open files" /proc/self/limits
ulimit -n; ulimit -Hn
( ulimit -n 20; ulimit -n )
```

```text
Max open files            1024                 524288               files     
1024
524288
20
```

A soft limit of 1024 is a common default, and it is far too low for a server that holds thousands of sockets and data files. You can see the consequence on any POSIX system with a few lines of Python (run on the Mac; the same API exists on Linux). It lowers its own soft limit to 64 and then opens files until the kernel says no:

```python
import resource

soft, hard = resource.getrlimit(resource.RLIMIT_NOFILE)
resource.setrlimit(resource.RLIMIT_NOFILE, (64, hard))
files = []
try:
    while True:
        files.append(open("/dev/null"))
except OSError as e:
    print(f"opened {len(files)} files, then: {e}")
```

```text
opened 61 files, then: [Errno 24] Too many open files: '/dev/null'
```

The process had already used three descriptors (standard input, output and error), which is why 61 and not 64 opens succeeded. Errno 24 is `EMFILE`; this is the error text you will see in broker and database logs.

**Where to set limits, and which one applies.** This trips up many engineers:

- **`/etc/security/limits.conf` and `/etc/security/limits.d/*.conf`** (`user type item value`, for example `kafka soft nofile 65536`) are applied by the PAM module `pam_limits.so` when a **login session** starts (SSH, `su`, console). They do **not** apply to services started by systemd, which has no PAM login. (Not run here; neither file was available to me on a machine I could change.)
- For a **systemd service**, set the limit in the unit: `LimitNOFILE=65536` (also `LimitNPROC=`, `LimitMEMLOCK=`, `LimitCORE=`). I checked this in the container with a service whose unit had `LimitNOFILE=65536`, and read the running process's limit:

```text
Max open files            65536                65536                files     
```

- For a **container**, Docker's `--ulimit nofile=65536:65536` or the orchestrator's equivalent.

After any change, restart the process, and confirm in `/proc/<pid>/limits`, never by looking at your own shell's `ulimit`.

> **Pitfall:** "I raised `ulimit -n` in my shell and the service still fails." The service was started by systemd (or cron, or a container runtime), so your shell's limit is irrelevant. Check `/proc/$(pidof service)/limits` and set `LimitNOFILE=` in the unit.

> **Tip:** Keep tuning in **one file per purpose**, with a comment giving the reason and a link to the vendor documentation, for example `/etc/sysctl.d/90-kafka.conf`. Change one setting at a time and measure, because "tuning" found in a blog post is often cargo cult.

::: deeper
**Units and namespaces.** Some sysctls are per network namespace (`net.*`, so each container can have its own), some per IPC namespace, and the rest are global. That is why Docker allows `--sysctl net.core.somaxconn=1024` for a container but refuses `vm.swappiness`. In Kubernetes, "safe" sysctls can be set per pod, the others need node-level configuration.

**Transparent Huge Pages.** A setting outside sysctl: `/sys/kernel/mm/transparent_hugepage/enabled`. Some databases (for example MongoDB, Redis) advise setting it to `madvise` or `never`; make it permanent with a systemd unit or a kernel command-line parameter.

**`fs.file-max` versus the per-process limit.** `fs.file-max` is a system-wide cap on open file handles (in the container it printed as the largest 64-bit number, meaning effectively unlimited). The per-process limit is `RLIMIT_NOFILE`, itself capped by `fs.nr_open`. A process can only raise its soft limit up to its hard limit, and only root raises the hard limit.

**Other limits you will meet.** `RLIMIT_NPROC` (processes per user; too low breaks thread-heavy JVMs, and a `fork` failure says `EAGAIN`), `RLIMIT_MEMLOCK` (locked memory; used for `mlock` and io_uring buffers), `RLIMIT_CORE` (core dump size), `RLIMIT_STACK`. cgroups (`MemoryMax=`, `CPUQuota=`) are the modern, per-service way to limit memory and CPU, and the basis of containers.

**Reading the defaults on your machine.** `sysctl -a` lists every key (over five hundred were visible in the container), and `man 7 ...` pages plus `docs.kernel.org/admin-guide/sysctl/` explain them. Never copy a "high-performance sysctl" block from the internet without checking each line against your kernel's documentation.

> **Interview:** "A service logs 'too many open files'. What do you check?" The process's actual limit in `/proc/<pid>/limits`, how many descriptors it is using (`ls /proc/<pid>/fd | wc -l`, or `lsof -p`), whether it leaks (the number only grows), and then how the limit is set: `LimitNOFILE=` in the unit for systemd, `limits.conf` for login sessions, `--ulimit` for containers. Raise the limit, restart the service, and verify in `/proc`.

> **Interview:** "Soft versus hard limit?" The soft limit is what the kernel enforces. The hard limit is the ceiling: an unprivileged process can raise its soft limit up to the hard limit but cannot raise the hard limit.
:::

::: check
?? How do you make a sysctl change survive a reboot?
Put it in a file under `/etc/sysctl.d/` (for example `99-name.conf`), and apply it with `sysctl --system`; `sysctl -w` alone changes only the running kernel.

?? Your service is started by systemd and `/etc/security/limits.conf` says `nofile 65536`, yet the process has 1024. Why?
`limits.conf` is applied by `pam_limits` at login sessions, and systemd services do not log in through PAM. Set `LimitNOFILE=65536` in the unit and restart.

?? What is errno 24 and how do you see the file-descriptor use of a live process?
`EMFILE`, "Too many open files": the per-process descriptor limit was reached. Count them with `ls /proc/<pid>/fd | wc -l` and compare with the limit in `/proc/<pid>/limits`.
:::

::: resources
- Docs: [sysctl(8)](https://man7.org/linux/man-pages/man8/sysctl.8.html) · reading and writing kernel parameters
- Docs: [setrlimit(2)](https://man7.org/linux/man-pages/man2/getrlimit.2.html) · every resource limit and what happens at the limit
- Docs: [Documentation for /proc/sys (kernel.org)](https://docs.kernel.org/admin-guide/sysctl/index.html) · what the `kernel.`, `vm.`, `net.` and `fs.` keys mean
- Docs: [systemd.exec(5): resource limits](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html) · `LimitNOFILE=` and friends
- Article: [Linux kernel tuning: sysctl (Red Hat)](https://docs.redhat.com/en/documentation/red_hat_enterprise_linux/9/html/managing_monitoring_and_updating_the_kernel/configuring-kernel-parameters-at-runtime_managing-monitoring-and-updating-the-kernel) · runtime versus persistent changes
- Blog: [Brendan Gregg: Linux performance](https://www.brendangregg.com/linuxperf.html) · where tuning fits in performance analysis
- Video: [Linux Kernel Tuning Basics: sysctl, ulimit](https://www.youtube.com/watch?v=Qy7O-c-IodI) · a walk through the common settings
:::

### Automation: Ansible, cloud-init and golden images

::: plain
Setting up one server by hand is a craft; setting up ten the same way is a chore you will get wrong. Automation is writing the recipe down so a machine follows it. **cloud-init** is the note taped to a new server's door that says "on first boot, do this". **Ansible** is a supervisor who visits existing servers with a checklist and fixes whatever does not match. A **golden image** is a photo of a finished server that you copy instead of building each one from scratch.
:::

**The core idea: idempotent, declarative.** Describe the **state you want** ("user `deploy` exists, file has this content, service is running"), not the steps ("run `useradd`"). An operation is **idempotent** if running it twice gives the same result as running it once, so you can re-run the whole recipe safely to repair drift. Here is the idea as a shell script, run three times in a Debian container: the first run changes things, the second finds nothing to do, and the third repairs a hand-edit:

```bash
#!/bin/sh
changed=0
id deploy >/dev/null 2>&1 || { useradd -m deploy; echo "created user deploy"; changed=1; }
mkdir -p /srv/app
desired='LOG_LEVEL=info'
if [ "$(cat /srv/app/app.env 2>/dev/null)" != "$desired" ]; then
  echo "$desired" > /srv/app/app.env; echo "wrote app.env"; changed=1
fi
chown deploy: /srv/app /srv/app/app.env
echo "changed=$changed"
```

```text
run 1:
created user deploy
wrote app.env
changed=1
run 2:
changed=0
drift, then run 3:
wrote app.env
changed=1
```

Compare a naive `useradd deploy` in a script, which fails on the second run. Ansible generalises the pattern: each **module** (`user`, `apt`, `copy`, `service`) checks the current state and changes only what differs, and reports `changed` or `ok`.

**Ansible.** It is agentless: the control machine (your Mac is fine) connects over SSH, runs small Python modules on the target, and needs nothing installed beyond Python there. Hosts are listed in an **inventory**; tasks in a **playbook** (YAML). Ansible was not installed here and I did not install it, so the playbook below is **not run**; the module names and options are from the Ansible documentation:

```yaml
# site.yml  (not run)
- name: Web servers
  hosts: web
  become: true
  tasks:
    - name: nginx installed
      ansible.builtin.apt:
        name: nginx
        state: present
        update_cache: true

    - name: Config in place
      ansible.builtin.copy:
        src: files/app.conf
        dest: /etc/nginx/conf.d/app.conf
        mode: "0644"
      notify: Reload nginx

    - name: nginx enabled and running
      ansible.builtin.service:
        name: nginx
        state: started
        enabled: true

  handlers:
    - name: Reload nginx
      ansible.builtin.service:
        name: nginx
        state: reloaded
```

You run it with `ansible-playbook -i inventory.ini site.yml`. Useful flags: `--check --diff` (predict changes without making them), `--limit host`, `-v`. The **handler** runs only when the task that notifies it reports `changed`, so nginx reloads only when the config file changed. Common pitfalls: the `command` and `shell` modules are *not* idempotent unless you add `creates:` or `changed_when:`, and secrets belong in `ansible-vault` or a secrets manager, not in the repository in plain text.

**cloud-init.** Cloud images run cloud-init on first boot. The provider passes **user-data** (your config) through the instance metadata service, and cloud-init applies it: create users, install packages, write files, run commands. The most common format starts with `#cloud-config`. cloud-init 26.1 was installed on the Ubuntu machine, and it can validate a file against its schema, so I ran that:

```yaml
#cloud-config
hostname: web01
package_update: true
packages:
  - nginx
users:
  - name: deploy
    groups: [sudo]
    shell: /bin/bash
    ssh_authorized_keys:
      - ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLE0000 you@example.com
write_files:
  - path: /etc/sysctl.d/99-app.conf
    content: |
      net.core.somaxconn = 4096
runcmd:
  - [sysctl, --system]
  - [systemctl, enable, --now, nginx]
```

```bash
cloud-init schema --config-file user-data
```

```text
Valid schema user-data
```

(The command also printed four warnings about a missing data source, because that machine is not a cloud instance; the verdict was the last line, and I replaced the key with an obviously fake example.) With two deliberate mistakes (`package_updat: true` and a list where a string belongs for `hostname`), it exited with status 1:

```text
Error: Cloud config schema errors: hostname: [1] is not of type 'string', package_updat: Additional properties are not allowed ('package_updat' was unexpected)
```

cloud-init runs in stages during boot (local, network, config, final), and logs to `/var/log/cloud-init.log` and `/var/log/cloud-init-output.log`; `cloud-init status --long` summarises. User-data runs **once per instance** by default, so it is for bootstrapping (users, keys, the first package set, joining a cluster), while Ansible or a pipeline handles ongoing change.

> **Pitfall:** User-data is readable by anything on the instance that can reach the metadata service, and it is often logged. Never put long-lived secrets in it; fetch them at runtime from a secrets manager using the instance's identity.

**Golden images and immutable infrastructure.** Instead of configuring each new server, **bake** an image (an AMI on AWS, an image in other clouds) that already has the operating system, packages, agents and config, using a tool such as Packer or a cloud image builder. New servers boot from it in seconds and are identical. **Immutable infrastructure** takes this further: you never patch a running server; you build a new image and replace the servers (rolling, blue/green). The trade-offs:

| | Configure at runtime (Ansible, cloud-init) | Golden image, replace |
|---|---|---|
| Speed of a new server | minutes | seconds |
| Drift over time | possible | none (servers are short-lived) |
| Patching | run playbooks on live hosts | rebuild and roll |
| Debugging | edit and retry | reproduce from the image version |
| Good for | pets, pet-like databases, small fleets | stateless fleets, autoscaling groups |

In practice you combine them: bake the slow, stable parts; use cloud-init for the per-instance parts (name, keys, cluster address).

::: deeper
**Terraform versus Ansible.** Terraform (and OpenTofu) **provision** infrastructure (networks, VMs, disks, load balancers) from declarative files and track the result in a state file; Ansible **configures** what runs inside the machines. Each has some overlap with the other; the split above is the common one.

**Desired-state agents.** Puppet, Chef and Salt run an agent that keeps converging the host to its declared state; Ansible is usually push-based (you run it), though `ansible-pull` inverts that. Kubernetes applies the same idea to containers: you declare replicas and the control loop keeps it true.

**Testing automation.** Test roles in throwaway containers or VMs (Molecule for Ansible), run `--check` in CI, and run the playbook twice: the second run must report zero changes, or something is not idempotent. The shell script above is that test in miniature.

**Secrets.** Use Ansible Vault, SOPS, or a secrets manager (AWS Secrets Manager, HashiCorp Vault) and fetch at runtime. Rotate anything that ever touched a repository.

**Image hygiene.** Tag images with a version and date, keep the build definition in git, scan images for known vulnerabilities, and rebuild regularly so that fixes reach the fleet. A "golden" image that is two years old is a liability.

> **Interview:** "What is idempotency and why does it matter in configuration management?" An idempotent operation gives the same end state however many times you run it. It lets you re-run a recipe after a failure or to correct drift without breaking anything, and it means the recipe describes a state, not a history.

> **Interview:** "cloud-init versus Ansible?" cloud-init does first-boot setup inside one instance, driven by the user-data the provider hands it. Ansible runs from a control host, repeatedly, over SSH against many hosts. Use cloud-init to bootstrap (user, keys, agent) and Ansible or a pipeline for ongoing configuration.
:::

::: check
?? What makes a task idempotent, and which Ansible modules commonly break that rule?
It checks current state and acts only when it differs, so repeating it changes nothing. `command` and `shell` break it unless you add `creates:`, `removes:` or `changed_when:`.

?? What are the pros and cons of golden images compared with configuring servers at boot?
Images give fast, identical, drift-free servers, but you must rebuild and roll out for every change, and each image has to be kept patched. Runtime configuration is flexible but slower and can drift.

?? When does cloud-init user-data run, and what should you never put in it?
By default once per instance, at first boot. Do not put long-lived secrets, since metadata and logs can expose them.
:::

::: resources
- Docs: [Ansible getting started guide](https://docs.ansible.com/ansible/latest/getting_started/index.html) · inventory, ad hoc commands, first playbook
- Docs: [cloud-init documentation](https://docs.cloud-init.io/en/latest/) · user-data formats, modules and boot stages
- Docs: [Packer documentation](https://developer.hashicorp.com/packer/docs) · building machine images from code
- Article: [Ansible playbooks intro](https://docs.ansible.com/ansible/latest/playbook_guide/playbooks_intro.html) · tasks, handlers and idempotence
- Blog: [Immutable Infrastructure (Martin Fowler: Phoenix Server)](https://martinfowler.com/bliki/PhoenixServer.html) · the case for replacing rather than patching
- Video: [Ansible Playbook Basics](https://www.youtube.com/watch?v=p9bda0-TIRc) · a first playbook explained clearly
- Video: [Getting Started with cloud-init](https://www.youtube.com/watch?v=exeuvgPxd-E) · what it does at first boot
:::

### Backups, monitoring and a server-hardening checklist

::: plain
Three habits keep a server alive after you leave the room. A **backup** is a spare key that lives somewhere else, and it only counts once you have proved it opens the door. **Monitoring** is a set of gauges that tell you something is wrong before customers do. **Hardening** is closing the windows you never use. A new server comes with many open windows: a checklist for the first day is cheaper than a clean-up after an incident.
:::

**Backups: the rules that matter.**

- **3-2-1**: three copies of the data, on two different kinds of storage, one of them off-site (another region or account). Copies in the same account as the original die together when that account is compromised.
- **A backup is real only after a restore test.** Schedule restores into a scratch environment and compare.
- Define **RPO** (recovery point objective: how much data you can afford to lose, for example 1 hour) and **RTO** (recovery time objective: how long you can be down). They decide frequency and method.
- Back up **consistently**. Copying a live database's files gives a corrupt copy. Use the database's own tooling (`pg_dump`, `pg_basebackup` with WAL archiving), or a snapshot taken at a consistent point (file-system or volume snapshot with the database quiesced).
- Keep backups **immutable or separately credentialed**, so that ransomware or a mistaken `rm` on the server cannot delete them.

The minimal mechanics, run in a Debian container: archive a directory, record a checksum, restore to a different place, compare.

```bash
tar -czf orders-2027-01-01.tgz -C /data orders
sha256sum orders-2027-01-01.tgz
tar -tzf orders-2027-01-01.tgz
rm -rf /data/orders; mkdir /restore
tar -xzf orders-2027-01-01.tgz -C /restore && cat /restore/orders/o2.txt
```

```text
orders/
orders/o1.txt
orders/o2.txt
orders/o3.txt
order 2
```

(I left out the checksum line; the point is to store it and compare after copying.) For anything beyond a small directory use a tool built for it: `rsync` for mirrors, or deduplicating and encrypting tools such as `restic` and `borg` that keep many snapshots cheaply. I did not run those here (none was installed). Object storage plus lifecycle rules handles retention. On cloud VMs, volume snapshots are quick and crash-consistent (the state a power cut would leave), so pair them with application-level dumps for databases.

**Monitoring: what to watch.** Split it into three layers:

1. **Host metrics**: CPU, memory, swap, disk space and **inodes**, disk I/O, network, load. An agent such as Prometheus `node_exporter` (or your cloud's agent) exposes them; Grafana draws them.
2. **Service health**: is the port open, does `/health` answer, is the consumer lag growing, did the job run (the dead man's switch from the scheduling topic).
3. **Logs and events**: error rates from the logging topic, systemd failures (`systemctl --failed`), kernel messages about OOM kills or disk errors.

Alert on **symptoms and saturation**, not every blip. Good starting alerts: disk above 80% (and predicted to fill within a day), memory pressure or repeated OOM kills, a failed unit, certificate expiring in 14 days, backup older than expected, and the service's error rate or latency. Google's SRE book names four **golden signals** to watch for any service: latency, traffic, errors and saturation. Every alert should have an owner and a first step written down, or it becomes noise.

**First-day hardening checklist.** The items below are the common minimum. I ran the audit probes in the container (last three rows) and the rest are standard practice whose commands I did not run:

| Area | Do this | Check with |
|---|---|---|
| Updates | apply all updates; enable automatic security updates | `apt list --upgradable`, `unattended-upgrades` |
| Accounts | one named account per person, `sudo` not shared root; remove default users | `getent passwd`, `awk -F: '$3==0' /etc/passwd` |
| SSH | keys only, no root login, no passwords | `PermitRootLogin no`, `PasswordAuthentication no`; validate with `sshd -t` |
| Firewall | default deny inbound; open only what is needed | `ss -tln`, `nft list ruleset`, cloud security group |
| Services | remove or disable what you do not use | `systemctl list-unit-files --state=enabled` |
| Least privilege | service accounts without shells; `NoNewPrivileges=`, `ProtectSystem=` in units | `systemd-analyze security unit` |
| Time | NTP on (`chrony` or `systemd-timesyncd`), UTC | `timedatectl` |
| Logging | persistent journal; ship auth logs off the host | `/var/log/journal` exists |
| Backups | scheduled, off-host, restore-tested | a restore drill |
| Monitoring | disk, memory, service, certificate alerts live | a test alert |
| Intrusion | rate-limit or ban repeated SSH failures | `fail2ban` or a cloud-native equivalent |
| Files | no world-writable files in `/etc`; review setuid binaries | see the probes below |

A slice of the audit, as run in the container:

```bash
awk -F: '($3==0){print "uid 0:",$1}' /etc/passwd
find / -xdev -perm -4000 -type f 2>/dev/null | sort | head -8
ss -tln | tail -n +2 | wc -l
find /etc -xdev -type f -perm -0002 2>/dev/null | wc -l
```

```text
uid 0: root
/usr/bin/chfn
/usr/bin/chsh
/usr/bin/fusermount3
/usr/bin/gpasswd
/usr/bin/newgrp
/usr/bin/passwd
/usr/bin/su
/usr/sbin/mount.nfs
1
0
```

Only `root` has UID 0, eight setuid programs (all ordinary system ones), one listening TCP socket (this was the container running systemd, not a server) and no world-writable file in `/etc`. The value of such probes is the baseline: run them on day one and again after changes, and investigate differences.

> **Pitfall:** Hardening that locks you out. Before you set `PasswordAuthentication no`, open a *second* SSH session with your key and keep it open while you test. Run `sshd -t` to validate the config, and reload (not restart) `sshd`.

> **Tip:** For a broader reference, use the CIS Benchmarks and the distribution's own hardening guides, and use the provider's tooling (instance roles instead of stored keys, private subnets, security groups). Automating the checklist (previous topic) beats remembering it.

::: deeper
**Backup methods compared.** Full copies are simple but large; **incremental** copies store changes since the last backup and are small but need the chain to restore; **deduplicating** tools (restic, borg) chunk data and store each chunk once, so daily "full" snapshots cost little. Encryption before upload means the storage provider never sees plaintext; guard the key separately, because losing it loses the backups.

**Point-in-time recovery.** For databases, archive the write-ahead log continuously so you can restore to an exact moment (before the bad `DELETE`). That is how RPO reaches seconds. Kafka topics are usually protected by replication and mirroring rather than file backups.

**Monitoring philosophy.** Brendan Gregg's **USE method** checks, for each resource, Utilisation, Saturation and Errors; the Google SRE golden signals do the same for services. The next section uses them for performance analysis. Prefer alerts that a human must act on now; send everything else to a dashboard or ticket queue.

**Security beyond the checklist.** Patch promptly (most compromises use known, patched flaws), keep an inventory of what runs where, enable audit logging (`auditd` on RHEL, or the journal for sudo use), use mandatory access control (SELinux on RHEL, AppArmor on Ubuntu) rather than turning it off when it blocks something, and rehearse incident response. The networking and security course covers the attacker's side in more depth.

**Compliance and retention.** Regulated data sets retention rules for logs and backups (and for deletion). Write the policy, automate it with lifecycle rules, and test the deletion path too.

> **Interview:** "How do you know your backups work?" By restoring them on a schedule into a clean environment, checking integrity (checksums, row counts, application smoke test) and timing the restore against the RTO. A backup never restored is a hope, not a backup.

> **Interview:** "You are handed a fresh cloud VM. What do you do in the first hour?" Update packages and enable automatic security updates; create a named admin user with an SSH key and disable root and password login (testing from a second session); restrict the firewall and security group to needed ports; set the time zone to UTC and NTP; make the journal persistent; install the monitoring agent with disk, memory and service alerts; set up backups and test a restore; record all of it in automation so the next server is identical.
:::

::: check
?? What does the 3-2-1 backup rule say?
Three copies of the data, on two kinds of storage, with one copy off-site (and ideally outside the same account or failure domain).

?? Why is copying the data directory of a running database not a valid backup?
The files change while you copy, so you capture an inconsistent mix of old and new pages and may miss log entries. Use the database's own dump or base-backup tool, or a consistent snapshot.

?? Name four checks on the day-one hardening list and how to verify each.
For example: patches applied (`apt list --upgradable`), SSH keys only (`sshd -t` and `PasswordAuthentication no`), only needed ports open (`ss -tln` and the firewall), time synchronised (`timedatectl`), backups restored in a test.
:::

::: resources
- Docs: [Restic documentation](https://restic.readthedocs.io/) · deduplicating, encrypted backups, with a restore guide
- Docs: [BorgBackup documentation](https://borgbackup.readthedocs.io/) · another deduplicating backup tool and its concepts
- Article: [Security (Arch Wiki)](https://wiki.archlinux.org/title/Security) · a long, practical hardening reference that applies to any distribution
- Article: [Ubuntu Server: security overview](https://documentation.ubuntu.com/server/explanation/intro-to/security/) · the distribution's own view of host security
- Article: [Monitoring Distributed Systems (Google SRE book)](https://sre.google/sre-book/monitoring-distributed-systems/) · the four golden signals and alerting philosophy
- Article: [CIS Benchmarks](https://www.cisecurity.org/cis-benchmarks) · consensus hardening guides per distribution
- Video: [Secure a New Linux Server in 10 Minutes](https://www.youtube.com/watch?v=rNDtGHxlnfU) · a first-steps checklist in practice
- Video: [Linux server backup tools: rsync vs restic vs borg](https://www.youtube.com/watch?v=Uk7YUcvQsQw) · choosing a backup tool
:::

## Wrap-up

### Cheat sheet

| Task | Command or file |
|---|---|
| Create a service account | `useradd --system --no-create-home --shell /usr/sbin/nologin --user-group name` |
| Look up an account | `getent passwd name`, `id name`, `chage -l name` |
| Lock or unlock a password | `passwd -l name`, `passwd -u name` |
| Edit sudo rules safely | `visudo`, or `visudo -c -f /etc/sudoers.d/file` to check |
| Check a unit before use | `systemd-analyze verify /etc/systemd/system/x.service` |
| Apply and start a unit | `systemctl daemon-reload && systemctl enable --now x.service` |
| Why did a service fail | `systemctl status x`, `journalctl -u x -b`, `systemctl show x -p NRestarts` |
| Clear a start-limit failure | `systemctl reset-failed x` |
| Which package owns a file | `dpkg -S /path` (Debian), `rpm -qf /path` (RHEL) |
| Freeze a package version | `apt-mark hold pkg`, or a file in `/etc/apt/preferences.d/` |
| Errors from this boot | `journalctl -b -p err` |
| Check a timer expression | `systemd-analyze calendar "Mon..Fri *-*-* 02:30"` |
| Stop a job overlapping itself | `flock -n /run/job.lock command` |
| Make a file system and find its UUID | `mkfs.ext4 -L label /dev/X`, `blkid` |
| Validate fstab before reboot | `findmnt --verify`, then `mount -a` |
| Grow ext4 or XFS after a bigger volume | `resize2fs dev` or `xfs_growfs /mountpoint` (after `growpart`) |
| Who listens, and on which address | `ss -tln` (add `-p` as root) |
| Resolve a name as programs do | `getent hosts name` |
| Persist a kernel setting | file in `/etc/sysctl.d/`, then `sysctl --system` |
| Raise the open-file limit of a service | `LimitNOFILE=` in the unit; check `/proc/<pid>/limits` |
| Free space held by a deleted file | find with `ls -l /proc/*/fd \| grep deleted`, restart the process |
| Validate cloud-init user-data | `cloud-init schema --config-file user-data` |

### Practice

::: try
**1. Write and check a service and timer.** A script `/usr/local/bin/export.sh` must run every weekday at 01:45 as the account `etl`, must not start if a previous run is still going, and must run after a reboot if the machine was off at 01:45. Write the `.service` and `.timer`, and check your calendar expression with a command.
:::

?? A solution to 1

```ini
# /etc/systemd/system/export.service
[Unit]
Description=Daily export

[Service]
Type=oneshot
User=etl
ExecStart=/usr/local/bin/export.sh
NoNewPrivileges=yes
```

```ini
# /etc/systemd/system/export.timer
[Unit]
Description=Run the export on weekdays

[Timer]
OnCalendar=Mon..Fri *-*-* 01:45
Persistent=true

[Install]
WantedBy=timers.target
```

Enable with `systemctl daemon-reload && systemctl enable --now export.timer`. Check the expression with `systemd-analyze calendar "Mon..Fri *-*-* 01:45"`, which prints the normalised form and the next elapse time (I ran the same command for `02:30` in the scheduling topic). `Persistent=true` covers the missed run after downtime. Overlap protection comes from systemd: a `oneshot` unit that is still active is not started a second time. `systemctl list-timers` shows the next run and `journalctl -u export.service` the output. I did not run this exact pair; the same mechanism was run with the `report` demo.

::: try
**2. Disk full but `du` disagrees (a classic interview task).** `df` says a 8 MiB file system is 75% used, but `du` reports almost nothing. Reproduce it with a tmpfs, find the cause without `lsof`, and release the space without killing the process.
:::

?? Answer to 2
Reproduction (ran in a privileged Debian container, because `mount` needs root; the tmpfs is private to that container):

```bash
mount -t tmpfs -o size=8m tmpfs /mnt/small && cd /mnt/small
dd if=/dev/zero of=big.log bs=1M count=6 2>/dev/null
sleep 300 < big.log &          # a process holds the file open
rm big.log
df -h /mnt/small; du -sh /mnt/small
ls -l /proc/$!/fd | grep deleted
: > /proc/$!/fd/0              # truncate the deleted file through the descriptor
df -h /mnt/small
```

(I trimmed the output with `awk` to the numbers that matter.)

```text
used 6.0M avail 2.0M          (df, after rm)
du says 0
0 -> /mnt/small/big.log (deleted)
used now 0                    (df, after truncating)
```

The name was removed, but the inode and its blocks stay until the last descriptor closes, so `df` (which counts blocks) and `du` (which walks names) disagree. `ls -l /proc/<pid>/fd` shows the `(deleted)` entry, and writing an empty redirect to that descriptor path truncates the file and returns the blocks. On a real server, prefer restarting the service (or signalling it to reopen logs) and fix the cause with `logrotate`'s `postrotate`. Here descriptor 0 was the file because the shell redirected it to stdin.

::: try
**3. Translate and test schedules.** Convert the cron line `15 */6 * * *` to an `OnCalendar` expression, and state in one sentence why `0 3 * * *` in cron can run twice or not at all on a DST change day on a server whose time zone is not UTC.
:::

?? Answer to 3
`*-*-* 00/6:15:00` (every six hours from 00:15: 00:15, 06:15, 12:15, 18:15). I checked that `systemd-analyze calendar "*-*-* 00/6:15:00"` parses and gives a next run at 00:15. A cron time in local time may not exist, or may occur twice, when clocks jump forward or back, so keep servers on UTC or avoid scheduling in the hour of the change. `OnCalendar` also accepts a time zone suffix, such as `Europe/London`, but prefer UTC.

::: try
**4. Make an automation script idempotent.** This script is not safe to run twice: `useradd deploy; echo 'vm.swappiness = 10' >> /etc/sysctl.d/90-app.conf; systemctl restart app`. Rewrite it so that a second run changes nothing and does not restart the service unnecessarily.
:::

?? A solution to 4

```bash
#!/bin/sh
changed=0
id deploy >/dev/null 2>&1 || { useradd --create-home deploy; changed=1; }

want='vm.swappiness = 10'
file=/etc/sysctl.d/90-app.conf
if [ "$(cat "$file" 2>/dev/null)" != "$want" ]; then
    echo "$want" > "$file"
    sysctl --system >/dev/null
    changed=1
fi

# restart only if something changed
[ "$changed" -eq 1 ] && systemctl restart app
echo "changed=$changed"
```

This follows the pattern I ran in a container in the automation topic (user creation and a config file, first run `changed=1`, second `changed=0`, drift repaired on the third). I did not run this exact version, since the container has no `app` service. In Ansible the same intent is three modules (`user`, `copy` or `ansible.posix.sysctl`, `service` with a handler). Interviewers look for: check before change, overwrite rather than append, and act only on a real change.

### What comes next

You can now look after a Linux host: accounts and sudo, systemd services and their logs, packages, schedules, disks and mounts, a machine that will not boot, its network and kernel limits, and a repeatable first-day setup with backups and monitoring. The next section, **Performance analysis and troubleshooting**, builds directly on this. Its question is no longer "is the server configured correctly?" but "why is it slow?": how to use the USE method, `vmstat`, `iostat`, `perf`, flame graphs and tracing to find the bottleneck among CPU, memory, disk and network, using the limits, logs and metrics you have just learned to read.
