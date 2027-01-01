This section is about the machine itself. The earlier sections covered the network around a host: how packets travel (`netintro` to `nettools`), the security fundamentals (`secfund`), cryptography, identity and access, web vulnerabilities and network defence (`netsecdef`). A firewall is only one layer. Sooner or later a request gets through, a laptop gets phished or a credential leaks, and then what matters is what the attacker finds on the host: a tightly configured operating system, or a soft one with old software, wide-open permissions and no logs. It assumes you can read a shell prompt and a YAML file, and nothing more about operating-system security.

**What you will be able to do afterwards**

- Harden a Linux server (accounts, SSH, services, patching), measure it against the CIS Benchmarks and explain what a tool such as Lynis reports.
- Explain discretionary and mandatory access control, read an SELinux or AppArmor denial, and describe Linux capabilities and what `CAP_NET_BIND_SERVICE` or `CAP_SYS_ADMIN` allow.
- Decide what to log, write auditd rules, and detect tampering with file integrity monitoring (you will build a small one).
- Describe at concept level how Active Directory and Windows Group Policy work and which misconfigurations attackers use to climb to domain admin.
- Classify malware, explain persistence and how EDR and YARA find it, and design backups that survive ransomware, with a restore drill.
- Run containers as non-root with a read-only filesystem, dropped capabilities and a seccomp profile, and explain what gVisor and rootless mode add.
- Review a Kubernetes manifest and a Terraform plan against a hardening checklist, and explain SUID, sudo and kernel-level privilege escalation and how to prevent them.

**The big picture.** Every host defence answers one question: **if code runs on this machine, what can it touch?** The layers are, from the outside in: keep the software patched and small (fewer services, fewer packages); authenticate and authorise tightly (no shared accounts, key-only SSH, least-privilege sudo); confine each process (Unix permissions, capabilities, SELinux or AppArmor, seccomp, namespaces); watch (audit logs, file integrity, EDR); and be able to recover (backups you have restored before). Containers and Kubernetes apply the same ideas with different knobs, so the second half of this section is the first half restated for containers.

How the examples were run. The Mac is the author's laptop (paths and names replaced by `you` or placeholders). Linux behaviour was checked in short-lived containers from the local `kindest/node` image (Debian 13, `--rm`, no host folders mounted) and with read-only commands on the Ubuntu 24.04 VM behind Docker. Tools that are not installed here (Lynis, OpenSCAP, auditd, SELinux tooling, osquery, Falco, fail2ban, Trivy, Checkov, OPA, YARA) are described, and every command for them is marked **not run**. Toy scripts were run on data generated for the lesson.

> **Pitfall:** Everything in this section is for machines you own or are authorised to test. Privilege escalation and malware are explained so that you can detect and prevent them. Do not run tooling against hosts you do not control.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Hardening hosts

"Hardening" means removing what you do not need and tightening what is left. Most breaches of servers do not use clever zero-days; they use a default password, an exposed service, an unpatched package or a permission that was set to `777` to make something work. The first three topics are the practical core: set up a Linux host sensibly, confine its processes with mandatory access control, and make sure that you would notice if someone changed it.

The last three topics of the group widen the view to the other platforms and to failure: Windows and Active Directory (where most corporate networks actually live), malware and how it is detected, and backups, which are your last defence when every other layer has failed.

[[fig:hostsec_layers]]

### Linux hardening: accounts, SSH, services, patching and the CIS Benchmarks

::: plain
A new server is like a new flat: the previous tenant may have kept spare keys, the windows may be unlocked and the oven may be on. Hardening is the walk-through before you move in: change the locks (SSH keys instead of passwords), shut the rooms you never use (stop services), give each person only the keys they need (accounts and sudo) and fix the leaky roof (patches). A benchmark such as the CIS Benchmark is the inspector's checklist, and a tool like Lynis walks the flat and ticks the boxes for you.
:::

**Attack surface first.** Every running service, open port, installed package and user account is a way in. The cheapest defence is to have less of all four. A server that only runs your app needs no print service, no mail daemon and no compilers. List what is listening (`ss -tln`) and what is enabled (`systemctl list-unit-files --state=enabled`), and remove what you cannot justify.

**The five areas.**

| Area | What to do | Why |
|---|---|---|
| Accounts | One named account per human; no shared logins; only `root` has UID 0; no empty passwords; lock or delete unused accounts | You can attribute actions and revoke one person |
| Authentication | SSH keys only, no root login, short `MaxAuthTries`, MFA for privileged access where possible | Password guessing is the most common attack on port 22 |
| Services and network | Disable unneeded daemons; bind internal services to `127.0.0.1`; default-deny host firewall | Smaller attack surface |
| Patching | Automatic security updates, a reboot policy, a way to know what is installed | Known, public vulnerabilities are the main way in |
| Files and kernel | Correct permissions on `/etc` files, sticky bit on shared directories, safe `sysctl` values, separate partitions with `nosuid,nodev,noexec` where useful | Limits damage from a compromised account |

**A read-only audit script.** Before changing anything, measure. This small POSIX shell script checks a few of the items above and exits non-zero if any fail. It changes nothing, which makes it safe to run on any machine you own.

```bash
#!/bin/sh
# audit.sh: a tiny read-only hardening check. Usage: sh audit.sh SSHD_CONFIG_FILE
cfg="$1"; fails=0
check() { # check "description" command...
  desc="$1"; shift
  if "$@" >/dev/null 2>&1; then echo "PASS  $desc"; else echo "FAIL  $desc"; fails=$((fails+1)); fi
}
opt() { # value of the first matching line (sshd uses the first one), lower-cased
  awk -v k="$1" 'tolower($1)==tolower(k) {print tolower($2); exit}' "$cfg"
}
echo "== accounts"
check "only root has UID 0"            sh -c "[ \"\$(awk -F: '\$3==0' /etc/passwd | wc -l)\" -eq 1 ]"
check "no empty password fields"       sh -c "[ -r /etc/shadow ] && ! awk -F: '\$2==\"\"' /etc/shadow | grep -q ."
echo "== ssh ($cfg)"
check "PermitRootLogin is no"          test "$(opt PermitRootLogin)" = no
check "PasswordAuthentication is no"   test "$(opt PasswordAuthentication)" = no
check "MaxAuthTries is 4 or less"      sh -c "[ \"$(opt MaxAuthTries)\" -le 4 ] 2>/dev/null"
check "X11Forwarding is no"            test "$(opt X11Forwarding)" = no
echo "== files"
check "/etc/passwd is not world-writable" sh -c "[ \"\$(find /etc/passwd -perm -0002 | wc -l)\" -eq 0 ]"
echo "result: $fails check(s) failed"
[ "$fails" -eq 0 ]
```

I ran it inside a throwaway Debian container, against a sample `sshd_config` written for the lesson. The sample contains a classic mistake: `PermitRootLogin yes` appears first and `PermitRootLogin no` later.

```text
== accounts
PASS  only root has UID 0
PASS  no empty password fields
== ssh (/tmp/s.conf)
FAIL  PermitRootLogin is no
FAIL  PasswordAuthentication is no
FAIL  MaxAuthTries is 4 or less
PASS  X11Forwarding is no
== files
PASS  /etc/passwd is not world-writable
result: 3 check(s) failed
```

`PermitRootLogin` fails even though a later line says `no`, because OpenSSH uses the **first** value it finds for most keywords. I confirmed that with the real daemon on the Mac (`sshd -T` prints the effective configuration, using a scratch host key and a scratch config):

```text
permitrootlogin yes
passwordauthentication yes
maxauthtries 6
```

With a corrected file (`PermitRootLogin no`, `PasswordAuthentication no`, `MaxAuthTries 3`, `X11Forwarding no`) the four SSH checks all print `PASS`. On the Mac the "no empty password fields" check fails only because macOS has no `/etc/shadow`; the script treats an unreadable file as a failure, which is the safe choice.

> **Tip:** Always validate before you reload. `sshd -t -f FILE` checks syntax and exits non-zero on an error; I confirmed it rejects a bogus keyword with `Bad configuration option: BogusOption`. Keep your current SSH session open while you test a new one, so a typo cannot lock you out.

**Applying the fixes (not run).** On Debian and Ubuntu, put your changes in a drop-in file so that package upgrades do not overwrite them. Because the first value wins and files in `sshd_config.d` are read in alphabetical order, name yours so it sorts early. This is shown, not run, because it would change a real server:

```bash
# NOT RUN: example only. Run on a server you own, with a second SSH session open.
sudo tee /etc/ssh/sshd_config.d/00-hardening.conf <<'EOF'
PermitRootLogin no
PasswordAuthentication no
MaxAuthTries 3
X11Forwarding no
EOF
sudo sshd -t && sudo systemctl reload ssh
```

**What a real Ubuntu server looks like.** I ran read-only commands on the Ubuntu 24.04 VM behind Docker. `/etc/shadow` is `640 root:shadow`, `/etc/sudoers` is `440 root:root`, `/etc/passwd` is `644` (it must stay world-readable; the password hashes live in `shadow`). The VM's SSH drop-in sets `PasswordAuthentication no`. The kernel settings `fs.protected_symlinks` and `fs.protected_hardlinks` are `1`, `net.ipv4.conf.all.accept_redirects` is `0` and `net.ipv4.tcp_syncookies` is `1`. The package `unattended-upgrades` is **not** installed on this VM, which is a finding a scanner would flag: a server without automatic security updates depends on someone remembering to patch.

**Benchmarks and scanners.** The **CIS Benchmarks** are consensus configuration guides, one per OS and version, with numbered recommendations and two profiles: **Level 1** (practical, low impact) and **Level 2** (stricter, may break things). Tools turn them into tests: **Lynis** (open source, a shell script that audits a host and prints a hardening index with suggestions) and **OpenSCAP** (runs machine-readable SCAP content such as the CIS or DISA STIG profiles and can also remediate). Typical use, **not run here** because neither tool is installed and nothing can be installed:

```bash
# NOT RUN: Lynis and OpenSCAP are not installed on the author's machine.
sudo lynis audit system          # read-only audit; writes a report under /var/log/
sudo oscap xccdf eval --profile xccdf_org.ssgproject.content_profile_cis \
     --report report.html /usr/share/xml/scap/ssg/content/ssg-ubuntu2404-ds.xml
```

What to look for in the output: the warnings and suggestions list, each with a test ID you can look up, and the overall hardening index. Treat the number as a trend line, not a grade.

> **Pitfall:** Running a scanner once and fixing every finding blindly. Some recommendations break software (for example `noexec` on `/tmp` breaks installers). Fix in a test environment, record exceptions with a reason and re-scan.

::: deeper
**Patching in practice.** On Debian and Ubuntu, `unattended-upgrades` installs security updates automatically; on RHEL-family systems `dnf-automatic` does the same. The kernel still needs a reboot (or live patching such as Canonical Livepatch or kpatch). Track exposure by listing installed versions in an inventory and comparing with advisories. For fleets, immutable images rebuilt from a patched base beat patching in place.

**Sudo and `sudoers`.** Give each role the least it needs. A line such as `alice ALL=(ALL) NOPASSWD: ALL` is root without any check. Use `visudo`, which validates syntax before saving. I confirmed on the Mac that `visudo -c -f FILE` prints `parsed OK` for a good file and `syntax error` with a caret for a broken one. Prefer files under `/etc/sudoers.d/` and log all sudo use.

**SSH beyond the basics.** Use Ed25519 keys, protect private keys with a passphrase or a hardware key, disable agent forwarding to untrusted hosts, use `AllowUsers` or `AllowGroups`, and consider SSH certificates so keys expire. `fail2ban` (not installed here) bans IPs after repeated failures; with keys only it mainly reduces log noise. Moving SSH to another port is obscurity, not security.

**Kernel and mount hardening.** Useful `sysctl` keys include `kernel.kptr_restrict`, `kernel.dmesg_restrict`, `kernel.yama.ptrace_scope` and `fs.suid_dumpable`. On the Ubuntu VM the values are `1`, `1`, `1` and `0`. Mount options `nosuid`, `nodev` and `noexec` on `/tmp`, `/var/tmp` and `/dev/shm` stop some drop-and-run techniques.

> **Interview:** "You are handed a fresh Linux server. What do you do first?" Update packages and enable automatic security updates; create named admin accounts with SSH keys and disable root and password login; configure a default-deny firewall and close unused ports; remove or disable unneeded services; forward logs off the host; then scan against a CIS profile and record exceptions. Explain that you measure first and change second.

> **Interview:** "Why is `PasswordAuthentication no` better?" Keys cannot be guessed over the network, are not typed into a compromised machine and can be revoked per person. Passwords can be sprayed and reused.
:::

::: check
?? Why did my `PermitRootLogin no` at the bottom of the file have no effect?
OpenSSH takes the first value it finds for most keywords, so an earlier `PermitRootLogin yes` (or a drop-in that sorts earlier) wins. Use `sshd -T` to see the effective value.

?? What is the difference between CIS Level 1 and Level 2?
Level 1 is a practical baseline with low risk of breaking things. Level 2 adds stricter controls for high-security environments that may reduce functionality and need testing.

?? Why keep a second SSH session open while you change sshd settings?
If the new configuration locks you out, the existing session still lets you fix it. Validate with `sshd -t` first.
:::

::: resources
- Video: [Linux Server Hardening: The Complete Guide](https://www.youtube.com/watch?v=xEOT79CQs80) · a 30-minute walk through firewall, SSH and Lynis
- Video: [How to Achieve CIS Benchmark Compliance to Harden Linux Systems](https://www.youtube.com/watch?v=TVTQcEWMQa0) · Red Hat on applying and automating CIS profiles
- Article: [CIS Benchmarks](https://www.cisecurity.org/cis-benchmarks) · the catalogue of free benchmark PDFs
- Docs: [Lynis documentation](https://cisofy.com/documentation/lynis/) · what the audit tests and how to read the report
- Docs: [sshd_config(5)](https://man7.org/linux/man-pages/man5/sshd_config.5.html) · every SSH server option, including the first-value rule
- Docs: [OpenSCAP documentation](https://www.open-scap.org/resources/documentation/) · scanning and remediating with SCAP content
- Lab: [OverTheWire: Bandit](https://overthewire.org/wargames/bandit/) · practise Linux permissions and SSH in a safe game
:::

### Mandatory access control: SELinux, AppArmor and Linux capabilities

::: plain
Ordinary Unix permissions are like a house where the owner of each room decides who may enter: if you own the file, you can hand out keys freely. **Mandatory access control** (MAC) is like a building regulation on top: even the owner cannot break the rule that the web server may only open the web folder. A **capability** is a different idea: instead of one all-powerful master key called root, root's powers are split into many small keys, so a program can be given only the one it needs, for example "may open ports below 1024".
:::

**Three layers of "may this process do that?"** Linux checks, in order: **discretionary access control** (DAC: owner, group, mode bits and ACLs, decided by file owners), **capabilities** (which privileged operations a process may perform), and **mandatory access control** through a **Linux Security Module** (LSM) such as SELinux or AppArmor, whose policy the administrator writes and processes cannot change. All must agree. A compromised web server running as `www-data` is limited by DAC; if it were root, capabilities and MAC are what still confine it.

| | DAC (mode bits) | Capabilities | SELinux | AppArmor |
|---|---|---|---|---|
| Decided by | File owner | Kernel, per process | Central policy, labels on everything | Central policy, per-program profiles |
| Model | Users and files | Split-up root powers | Labels (type enforcement) | Paths |
| Default on | All Linux | All Linux | RHEL, Fedora, Android | Ubuntu, Debian, SUSE |
| Strength | Simple | Least privilege for root tasks | Very fine-grained; label follows the file | Easier to read and write |
| Weakness | Owner can give access away | Some capabilities are nearly root | Steep learning curve | Path-based rules can be bypassed by hard links or mounts |

**Capabilities.** Since Linux 2.2 the kernel splits root's power into about forty capabilities. Some examples: `CAP_NET_BIND_SERVICE` (bind ports below 1024), `CAP_CHOWN` (change file owners), `CAP_KILL`, `CAP_NET_RAW` (raw sockets), `CAP_SYS_ADMIN` (a huge catch-all, close to root) and `CAP_SYS_MODULE` (load kernel modules). The `capabilities(7)` man page lists them. You can see a process's sets in `/proc/PID/status` and decode them with `capsh`. In a default Docker container (I ran this in the `kindest/node` image) the effective set is `0xa80425fb`, which `capsh --decode` turns into fourteen names:

```text
0x00000000a80425fb=cap_chown,cap_dac_override,cap_fowner,cap_fsetid,cap_kill,cap_setgid,cap_setuid,cap_setpcap,cap_net_bind_service,cap_net_raw,cap_sys_chroot,cap_mknod,cap_audit_write,cap_setfcap
```

That is Docker's default: root inside the container, but without `CAP_SYS_ADMIN`, `CAP_NET_ADMIN`, `CAP_SYS_MODULE` and the rest. On the Ubuntu VM, an ordinary user's shell has an empty effective set (`CapEff: 0000000000000000`) but `CapBnd` (the ceiling) is `000001ffffffffff`, all capabilities.

Capabilities matter in practice. Dropping one from a container:

```bash
docker run --rm --cap-drop CHOWN --entrypoint sh IMAGE -c 'touch /tmp/f; chown 1234 /tmp/f; echo rc=$?'
```

printed `chown: changing ownership of '/tmp/f': Operation not permitted` and `rc=1`, even though the process is UID 0. Without the flag the same `chown` succeeds. Root is not enough; the capability is what counts.

A program can also carry capabilities in the file itself, so it needs neither root nor a SUID bit. In the container I copied `/bin/true`, ran `setcap cap_net_bind_service=+ep /tmp/t`, and `getcap /tmp/t` printed `/tmp/t cap_net_bind_service=ep`. A search for files carrying capabilities under `/usr` found none in this image. Note that a misplaced `cap_setuid` on an interpreter is equivalent to root, so `getcap -r / 2>/dev/null` belongs in every audit.

> **Tip:** Docker sets the sysctl `net.ipv4.ip_unprivileged_port_start` to `0` inside containers (I read `0`), so a non-root process can bind port 80 in a container without `NET_BIND_SERVICE`. On a normal host the value is 1024.

**SELinux** labels every process, file, port and socket with a **context** `user:role:type:level`, for example `system_u:system_r:httpd_t:s0` for the web server and `httpd_sys_content_t` for web content. Policy says which **types** may do what to which other types (type enforcement). It runs in **enforcing**, **permissive** (logs only) or **disabled** mode. The Ubuntu VM has no SELinux (`/sys/fs/selinux` does not exist), so the following is **not run**:

```bash
# NOT RUN (no SELinux on this machine). Typical RHEL/Fedora workflow:
getenforce                                   # Enforcing
ls -Z /var/www/html                          # show labels
sudo ausearch -m avc -ts recent              # find the denial
sudo ausearch -m avc -ts recent | audit2allow -M mypol   # draft a small policy module
sudo semodule -i mypol.pp                    # load it (review it first!)
sudo restorecon -Rv /srv/web                 # fix wrong labels: the usual real cause
sudo setsebool -P httpd_can_network_connect on   # flip a boolean for a known need
```

What to look for: an AVC denial line names the process type (`scontext`), the object type (`tcontext`) and the class and permission denied. Nine times out of ten the fix is a **wrong label** (`restorecon`, or `semanage fcontext`) or a **boolean**, not a new policy. `audit2allow` writes a policy that permits whatever was denied, so read it before loading: it can permit the attack too.

**AppArmor** confines a program by path. A profile lists the files and capabilities it may use. The Ubuntu VM runs AppArmor; its LSM list is `lockdown,capability,landlock,yama,apparmor`. Here is a tiny profile I wrote:

```text
#include <tunables/global>
/usr/local/bin/hello {
  #include <abstractions/base>
  /usr/local/bin/hello mr,
  /etc/hello.conf r,
  /var/log/hello.log w,
  deny /etc/shadow r,
}
```

I checked that it parses, without loading it, with `apparmor_parser -Q -K` on the VM (it printed nothing and returned 0). The same command on a rule without a trailing comma failed with `AppArmor parser error at line 3: syntax error, unexpected TOK_CLOSE, expecting TOK_END_OF_RULE`: every rule ends with a comma. Loading a profile needs root, so I did not load it; `aa-status` run as an ordinary user says `You do not have enough privilege to read the profile set.` A process's profile is visible in `/proc/self/attr/current`: `unconfined` for my shell on the VM, and `docker-default (enforce)` inside a default container, while `--security-opt apparmor=unconfined` gave `unconfined`.

> **Pitfall:** Disabling MAC when something fails ("just run `setenforce 0`"). Switch to permissive, read the denials, fix the label or profile, then go back to enforcing.

::: deeper
**How the kernel decides.** A system call goes through DAC and capability checks, then LSM hooks. Several LSMs can be stacked (`capability`, `yama` and one major LSM such as SELinux or AppArmor). The decision is the AND of all of them: MAC can only remove access, never add it.

**Capability sets.** A process has five sets: permitted, effective, inheritable, bounding and ambient. A file can carry permitted and inheritable sets plus an effective bit. The **bounding set** is a ceiling for the process and its children, which is why containers can cap root. The `no_new_privs` flag (`--security-opt no-new-privileges`) stops `execve` from gaining privilege through setuid files or file capabilities; I confirmed `NoNewPrivs: 1` in `/proc/self/status` with that flag, and `0` without it.

**Path-based versus label-based.** AppArmor reasons about pathnames, so a file reachable under another name (a hard link, a bind mount) needs care; SELinux labels live with the inode. Labels give stronger guarantees but every new path on disk must be labelled correctly.

**Writing a policy the safe way.** Run in complain or permissive mode, exercise the application, collect denials (`aa-logprof` for AppArmor, `audit2allow` for SELinux), remove anything you would not want an attacker to do, then enforce. Containers get a generic profile (`docker-default`) and Kubernetes can attach AppArmor or SELinux options per pod.

> **Interview:** "What is the difference between DAC and MAC?" In DAC the resource owner decides who gets access (`chmod`), so a compromised owner account can give everything away. In MAC a central policy that users and processes cannot override decides, so even root-owned, compromised processes stay confined to what the policy allows.

> **Interview:** "SELinux is blocking my app. What do you do?" Do not disable it. Read the AVC denial, check labels with `ls -Z`, fix with `restorecon` or `semanage fcontext`, check for a boolean, and only then write a minimal custom module. Keep enforcing.
:::

::: check
?? Why can a process running as root inside a container still fail to `chown` a file?
Root's powers are split into capabilities, and Docker drops most by default. `CAP_CHOWN` is needed for `chown`; with `--cap-drop CHOWN` the call fails with "Operation not permitted" even as UID 0.

?? What is the main difference between SELinux and AppArmor?
SELinux labels every object and enforces type rules from those labels; AppArmor attaches path-based profiles to individual programs. SELinux is finer but harder to manage; AppArmor is simpler to read and write.

?? An SELinux denial appears after you move a web site to `/srv/web`. What is the likely fix?
The files carry the wrong type label. Set the right default with `semanage fcontext` and apply it with `restorecon -Rv /srv/web`.
:::

::: resources
- Video: [Security-Enhanced Linux for mere mortals](https://www.youtube.com/watch?v=_WOKRaM-HI4) · a Red Hat Summit talk on living with SELinux
- Video: [What is AppArmor | AppArmor commands](https://www.youtube.com/watch?v=KYM-Dzivnjs) · a short practical walkthrough
- Video: [Container Security Fundamentals: Linux Capabilities](https://www.youtube.com/watch?v=lBIvPys7L8w) · Datadog on how capabilities apply to containers
- Article: [Ubuntu Server: AppArmor](https://documentation.ubuntu.com/server/how-to/security/apparmor/) · profiles, modes and tools
- Docs: [capabilities(7)](https://man7.org/linux/man-pages/man7/capabilities.7.html) · the authoritative list and the set rules
- Docs: [Using SELinux (RHEL 9)](https://docs.redhat.com/en/documentation/red_hat_enterprise_linux/9/html/using_selinux/index) · the official guide, with troubleshooting
- Article: [SELinux Coloring Book](https://people.redhat.com/duffy/selinux/selinux-coloring-book_A4-Stapled.pdf) · the friendliest introduction to type enforcement
:::

### Auditing and integrity: auditd, file integrity monitoring and logging

::: plain
Locks only help if you also find out when someone picks one. **Auditing** is the security camera of a server: the kernel writes down who did what (opened a file, ran a program, changed a permission). **File integrity monitoring** is the tamper-evident seal on important boxes: you record what every file should look like, and later you compare. **Logging** is making sure the tape is sent to another building, so the burglar cannot erase it.
:::

**What to log and why.** You cannot defend what you cannot see, and you cannot investigate what was never recorded. Start from the questions an incident responder will ask: *who logged in, from where, and did they succeed? What did they run as root? Which security-relevant files changed? What new accounts, keys, cron jobs or services appeared? What network connections did it make?* Then make sure each has a source.

| Question | Source | Typical events |
|---|---|---|
| Who logged in? | `auth.log` or `secure`, `journald`, `last`, `lastb` | Accepted and failed SSH logins, `su`, `sudo` |
| What ran as root? | sudo logs; auditd `execve` rules | Commands, arguments, working directory |
| What changed? | auditd watches; file integrity monitoring | `/etc/passwd`, `/etc/sudoers`, SSH keys, cron |
| New persistence? | auditd, FIM on systemd units and cron | New units, `authorized_keys` changes |
| What did the network see? | Firewall logs, flow logs, EDR | Unexpected outbound connections |

Two rules matter more than any tool. **Ship logs off the host** to a central system (a SIEM or a cloud log sink such as Cloud Logging), because an attacker with root will delete local logs. And **synchronise clocks** (NTP), or timelines across hosts cannot be reconstructed.

**auditd.** The Linux Audit framework lives in the kernel; the daemon `auditd` writes its records to `/var/log/audit/audit.log`. You control it with **rules**. The ones below watch identity files and record every program execution. The Ubuntu VM has no audit daemon (`auditctl` and `/etc/audit` are absent) and nothing can be installed, so this is **not run**:

```bash
# NOT RUN: auditd is not installed here. Typical /etc/audit/rules.d/hardening.rules
-w /etc/passwd  -p wa -k identity        # watch writes and attribute changes
-w /etc/shadow  -p wa -k identity
-w /etc/sudoers -p wa -k privilege
-w /etc/ssh/sshd_config -p wa -k sshd
-a always,exit -F arch=b64 -S execve -k exec      # every program started
-e 2                                              # lock the rules until reboot
```

```bash
# NOT RUN: load and query
sudo augenrules --load
sudo ausearch -k identity -i       # -i turns numbers into names
sudo aureport --auth --failed --summary
```

What to look for: a record for each watched event that shows the user (`auid` is the original login user and survives `sudo`), the process (`comm`, `exe`), the path and whether it succeeded. Watching a file records changes to it, not its content. `-e 2` makes the configuration immutable until reboot, so an intruder cannot quietly switch auditing off. On a busy host an unfiltered `execve` rule is noisy; filter by user or directory, and size the log.

**File integrity monitoring (FIM).** A FIM tool stores a baseline (hash, owner, mode, size, time) for selected files and reports differences. AIDE, Tripwire, Wazuh and OSSEC are well-known examples; none is installed here, so I wrote a small one to show the idea.

```python
#!/usr/bin/env python3
"""fim.py: a toy file integrity checker.  fim.py init DIR BASELINE | check DIR BASELINE"""
import hashlib, json, os, stat, sys

def snapshot(root):
    snap = {}
    for dirpath, _, names in os.walk(root):
        for name in names:
            path = os.path.join(dirpath, name)
            st = os.lstat(path)
            if not stat.S_ISREG(st.st_mode):
                continue
            with open(path, "rb") as f:
                digest = hashlib.sha256(f.read()).hexdigest()
            snap[os.path.relpath(path, root)] = {"sha256": digest, "mode": oct(st.st_mode & 0o7777)}
    return snap

def main():
    cmd, root, base = sys.argv[1:4]
    now = snapshot(root)
    if cmd == "init":
        with open(base, "w") as f:
            json.dump(now, f, indent=1, sort_keys=True)
        print(f"baseline of {len(now)} files written")
        return 0
    old = json.load(open(base))
    changed = 0
    for p in sorted(set(old) | set(now)):
        if p not in now:   print(f"DELETED   {p}"); changed += 1
        elif p not in old: print(f"NEW       {p}"); changed += 1
        else:
            if old[p]["sha256"] != now[p]["sha256"]: print(f"MODIFIED  {p}"); changed += 1
            if old[p]["mode"] != now[p]["mode"]:
                print(f"MODE      {p}  {old[p]['mode']} -> {now[p]['mode']}"); changed += 1
    print(f"{changed} difference(s)")
    return 1 if changed else 0

sys.exit(main())
```

I built a scratch folder `etc_demo` with three small files (`passwd`, `sshd_config` at mode 600 and `cron.d/job`), took a baseline, then "attacked" it myself: appended a line to `passwd`, made `sshd_config` world-writable, deleted the cron job and added another. Real output:

```text
baseline of 3 files written
0 difference(s)
NEW       cron.d/evil
DELETED   cron.d/job
MODIFIED  passwd
MODE      sshd_config  0o600 -> 0o666
4 difference(s)
```

(The first check right after the baseline printed `0 difference(s)`; the list came after my edits.) This is also what the hard part of FIM looks like in practice: the baseline must be stored **somewhere the attacker cannot rewrite it** (another host, read-only media or a signed file), and you must decide what to watch so that normal updates do not bury you in alerts.

**Log detection you can build today.** Raw logs become security value when something reads them. The next script reads an SSH auth log and flags IPs with many failed logins in a short window. The log is synthetic, generated for this lesson with documentation addresses (`198.51.100.23`, `203.0.113.9`, `192.0.2.10`), not a real server's.

```python
#!/usr/bin/env python3
"""bruteforce.py LOG [THRESHOLD] [WINDOW_SECONDS]: flag IPs with many failed logins in a short window."""
import re, sys
from collections import defaultdict
from datetime import datetime

log = sys.argv[1]
threshold = int(sys.argv[2]) if len(sys.argv) > 2 else 5
window = int(sys.argv[3]) if len(sys.argv) > 3 else 60
pat = re.compile(r"^(\w{3}\s+\d+ [\d:]{8}) \S+ sshd\[\d+\]: Failed password for (?:invalid user )?(\S+) from (\S+) ")
fails = defaultdict(list)
for line in open(log):
    m = pat.match(line)
    if m:
        t = datetime.strptime("2027 " + m.group(1), "%Y %b %d %H:%M:%S")   # syslog has no year
        fails[m.group(3)].append((t, m.group(2)))
for ip, events in sorted(fails.items()):
    times = [t for t, _ in events]
    best = 0
    for i, t0 in enumerate(times):           # sliding window
        n = sum(1 for t in times[i:] if (t - t0).total_seconds() <= window)
        best = max(best, n)
    users = sorted({u for _, u in events})
    verdict = "ALERT" if best >= threshold else "ok"
    print(f"{verdict:5} {ip:15} failures={len(events):2} max_in_{window}s={best:2} users={','.join(users)}")
```

```text
$ python3 bruteforce.py auth.log
ALERT 198.51.100.23   failures=14 max_in_60s=14 users=admin
ok    203.0.113.9     failures= 3 max_in_60s= 3 users=deploy
$ python3 bruteforce.py auth.log 3 60
ALERT 198.51.100.23   failures=14 max_in_60s=14 users=admin
ALERT 203.0.113.9     failures= 3 max_in_60s= 3 users=deploy
```

With a threshold of 5, the guesser against the invalid user `admin` alerts and the colleague who mistyped a password twice and then logged in does not. With a threshold of 3 both alert: that is the false-positive trade-off you tune. `fail2ban` (not installed here) automates the same idea by reading logs and adding firewall rules.

> **Pitfall:** Logging everything to the same disk, with the same permissions, as the thing you are protecting. Send logs off the host, restrict who can read them (they contain usernames and sometimes secrets), and alert on the log pipeline going quiet.

::: deeper
**auditd internals.** Rules compile into the kernel audit subsystem. `-w` file watches are shorthand for syscall rules on inodes. Syscall rules have the form `-a action,list -S syscall -F field=value`. Remember that on 64-bit systems you usually need both `arch=b64` and `arch=b32` rules. Use `-k` keys to tag rules so you can search by purpose. Records for one event share a serial number and a timestamp, and `ausearch` joins them.

**Where auditd stops.** Auditd tells you *that* `/etc/passwd` changed and who did it; it does not decide whether that was legitimate. A modern alternative is eBPF-based tooling (Falco, Tetragon, osquery's eBPF tables), which sees process, file and network events without kernel modules. None is installed here, so treat them as reading material and try them in a lab.

**Integrity at boot and runtime.** Beyond file hashes there is package verification (`dpkg --verify`, `rpm -V`), measured boot with a TPM and the kernel's IMA (Integrity Measurement Architecture; the Ubuntu VM lists `ima` and `evm` under its security filesystem). Mac equivalents are System Integrity Protection and signed system volumes.

**Retention and privacy.** Decide retention up front (regulations often set minimums), separate security logs from debug logs, and avoid logging secrets or whole request bodies.

> **Interview:** "What would you log on a production Linux server?" Authentication events (SSH, sudo, su), changes to identity and configuration files, program execution by privileged users, service and kernel messages, and outbound connections, all shipped to a central system with synchronised time and protected from the host's own admins. Tie each source to a detection you actually run.

> **Interview:** "How does file integrity monitoring work, and what is its weakness?" It hashes chosen files into a baseline and compares later. Weaknesses: the baseline and the checker must be protected from the attacker, legitimate changes cause noise, and it sees only what you watch, after the change.
:::

::: check
?? Why ship logs to another system?
An attacker with root on the host can edit or delete local logs. A remote copy preserves evidence and lets you alert centrally.

?? What does `auid` mean in an audit record, and why is it useful?
The audit user ID is set at login and does not change across `su` or `sudo`, so you can still see which person was behind a command that ran as root.

?? In the toy FIM run, which four differences were reported and why is the baseline location important?
A new `cron.d/evil`, a deleted `cron.d/job`, a modified `passwd` and a mode change on `sshd_config`. If the attacker can rewrite the baseline file they can hide their changes, so it must be stored where they cannot write.
:::

::: resources
- Video: [Mastering AuditD: Efficient Logging and Rule Management](https://www.youtube.com/watch?v=wbwqoQIj_bE) · Red Hat on rules and searching
- Video: [How to Implement Linux Auditd: Audit Rules, ausearch and Security Monitoring](https://www.youtube.com/watch?v=4Kkkdjyggs4) · a longer hands-on walkthrough
- Video: [File Integrity Monitoring with AIDE](https://www.youtube.com/watch?v=k_BbndgLA1g) · a short AIDE demo
- Docs: [auditctl(8)](https://man7.org/linux/man-pages/man8/auditctl.8.html) · every rule option
- Docs: [Wazuh: File integrity monitoring](https://documentation.wazuh.com/current/user-manual/capabilities/file-integrity/index.html) · FIM in a full open-source platform
- Repo: [Neo23x0/auditd](https://github.com/Neo23x0/auditd) · a widely used community auditd rule set
- Article: [CISA: Best practices for event logging](https://www.cisa.gov/resources-tools/resources/best-practices-event-logging-and-threat-detection) · government guidance on what to log
:::

### Windows and Active Directory security basics

::: plain
Picture a large office building with one security desk that issues every badge. **Active Directory** (AD) is that desk for most companies: it keeps the list of people and computers and decides who can open which door. **Group Policy** is the building rule book that the desk pushes to every room: "screens lock after ten minutes", "guests cannot plug in USB sticks". Because the desk is trusted by everything, whoever takes over the desk owns the building. That is why attackers aim at it, and why defenders guard it hardest.
:::

**What AD is.** Active Directory Domain Services is Microsoft's directory service. A **domain** holds objects (users, computers, groups) and is served by **domain controllers** (DCs), which run the directory database and the **Kerberos** authentication service. Users log on once and get tickets for each service they use. Objects sit in **organisational units** (OUs). Several domains form a **forest**; the forest, not the domain, is the true security boundary. Most corporate laptops, file servers and many data tools authenticate through it, and Google Cloud and other clouds often federate with it (Cloud Identity, Entra ID), so a compromised AD can reach the cloud as well.

**Authentication in two lines.** Kerberos: you prove yourself to a DC and get a **ticket-granting ticket** (TGT); you present it to get a **service ticket** for each service, which is encrypted with the service account's secret. NTLM is the older challenge-response protocol, still used as a fallback, and it is weaker. Both are covered conceptually in `iam`; here the focus is on how they are abused.

**Group Policy.** A **Group Policy Object** (GPO) is a bundle of settings (password rules, firewall, disabled features, scripts, software restrictions) that you **link** to a site, domain or OU. Policies apply in the order local, site, domain, OU (often remembered as LSDOU), with later ones winning unless enforced. Clients refresh them periodically and at boot. Security-relevant uses: password and lockout policy, Windows Defender Firewall rules, restricting who may log on where, disabling legacy protocols, audit policy, and deploying the Microsoft **security baselines**. Commands an administrator would use, shown for orientation and **not run** (no Windows machine is available here):

```text
# NOT RUN (Windows only)
gpresult /r          # which GPOs apply to this user and computer
gpupdate /force      # refresh policy now
```

What to look for in `gpresult`: the list of applied GPOs and any that were filtered out or denied, which explains why a setting is not taking effect.

**Common weaknesses at concept level.** Attackers rarely break cryptography; they use how AD is configured. The recurring themes, each with its defence:

| Weakness | How it works (concept) | Defence |
|---|---|---|
| Weak service-account passwords (**Kerberoasting**) | Any domain user can request a service ticket for an account with a service principal name (SPN). The ticket is encrypted with that account's password, so it can be attacked offline | Long random passwords or group managed service accounts (gMSA); AES-only tickets; alert on unusual ticket requests |
| Accounts without Kerberos pre-authentication (**AS-REP roasting**) | Same offline attack on accounts that do not require pre-auth | Do not disable pre-auth; audit the flag |
| Password reuse and local admin sameness (**pass the hash**) | The NTLM hash is enough to authenticate, so a hash stolen on one machine works on others that share the local admin password | Windows LAPS (unique local admin passwords), Credential Guard, restrict NTLM |
| NTLM relay and coercion | An attacker tricks a machine into authenticating to them and forwards it to a service | SMB and LDAP signing, Extended Protection, disable NTLM where possible |
| Over-powerful delegation and ACLs | Accounts that may impersonate users or edit other objects give a quiet path to admin | Review with graph tools such as BloodHound (on your own domain), remove unneeded rights |
| Misconfigured certificate services (AD CS) | Certificate templates that allow low-privilege users to get certificates for others | Audit templates, restrict enrolment, patch |
| Old passwords in Group Policy Preferences | Early GPP stored passwords in files on the domain share, encrypted with a key Microsoft published | Microsoft fixed this in 2014 (MS14-025); search SYSVOL and remove any leftovers |
| Privileged logons on ordinary machines | A domain admin logging on to a workstation leaves credentials in memory there | **Tiered administration**: separate accounts and machines for domain, server and workstation tiers; Protected Users group; privileged access workstations |

**Privilege escalation on a single Windows host (concept).** On one machine the routes are familiar: services running as SYSTEM with weak file or registry permissions, unquoted service paths, installers that run with elevated rights, accounts holding powerful **privileges** such as impersonation rights, stored credentials, and unpatched local vulnerabilities. They are found by configuration review (for example with Microsoft's own tooling and Sysinternals) and closed by least privilege and patching.

**A defender's baseline.**

1. Keep DCs patched and reachable only from where they must be. Do not run anything else on them.
2. Use tiered admin accounts; no day-to-day use of domain admin; add admins to Protected Users where suitable.
3. Deploy LAPS, enable SMB and LDAP signing, turn off SMBv1 and plan to phase out NTLM.
4. Use strong, unique or managed service account credentials; review SPNs.
5. Turn on advanced audit policy and forward DC logs (logons, Kerberos ticket requests, directory changes) to your SIEM.
6. Back up AD and rehearse a forest recovery.

> **Pitfall:** Treating "we are domain joined and patched" as the end of the story. Misconfiguration, not missing patches, is behind most AD compromises, so review delegations, templates and service accounts on a schedule.

::: deeper
**Golden and silver tickets.** The `krbtgt` account's secret signs every TGT. If an attacker obtains it, they can forge tickets valid for any user: a "golden ticket". Recovery needs the `krbtgt` password reset twice. A service account's secret lets the attacker forge tickets for just that service ("silver ticket"). Both are why DC compromise means rebuilding trust, not only cleaning one host.

**DCSync.** A principal holding replication rights can ask a DC for password hashes as if it were another DC. Defence: keep those rights to DCs and a very small set of accounts, and alert on replication requests from non-DC hosts.

**Detection.** The events to monitor include 4624 and 4625 (logon success and failure), 4768 and 4769 (Kerberos ticket requests), 4672 (special privileges assigned), 4720 and 4728 (account created, group membership changed), and Sysmon process creation. A burst of 4769 events with weak encryption types for many services from one account is the Kerberoasting signature.

**Hybrid reality.** Many organisations sync AD with a cloud directory. Protect the sync account like a domain admin, and apply conditional access and MFA to cloud sign-in. `cloudsec` returns to this.

> **Interview:** "What is Kerberoasting and how do you stop it?" Any authenticated user can request service tickets for accounts that have an SPN; the ticket is encrypted with the service account's password hash, so the attacker takes it off the network and cracks it offline. Prevent with long random or managed (gMSA) service-account passwords, AES encryption types, least privilege on those accounts, and detection of abnormal ticket request volume.

> **Interview:** "What is the tiered administration model?" Separate admin identities and machines by tier so credentials of a higher tier never touch a lower-tier machine: domain controllers and identity systems in Tier 0, servers in Tier 1, workstations in Tier 2. It stops one stolen workstation credential from becoming domain admin.
:::

::: check
?? What is a GPO, and in what order do policies apply?
A Group Policy Object is a collection of settings linked to a site, domain or OU. Order is local, site, domain, then OU (LSDOU); later policy wins unless a higher one is enforced.

?? Why is Kerberoasting an offline attack, and why does that make password strength the defence?
The attacker requests a normal service ticket and then tries passwords against it on their own hardware, leaving no failed-login trail. Only a long random password (or a gMSA) makes that guessing impractical.

?? Why is a domain controller compromise treated as a rebuild?
The DC holds all credential secrets, including `krbtgt`, so the attacker may be able to forge tickets and persist. You must reset secrets and re-establish trust, not just clean one host.
:::

::: resources
- Video: [Learn Active Directory Kerberoasting](https://www.youtube.com/watch?v=tRCvagjqx3c) · John Hammond explains the concept on an isolated lab domain
- Video: [Learn Microsoft Group Policy the Easy Way](https://www.youtube.com/watch?v=rEhTzP-ScBo) · Andy Malone on GPO basics
- Article: [Best practices for securing Active Directory](https://learn.microsoft.com/en-us/windows-server/identity/ad-ds/plan/security-best-practices/best-practices-for-securing-active-directory) · Microsoft's own hardening guide
- Docs: [Windows LAPS overview](https://learn.microsoft.com/en-us/windows-server/identity/laps/laps-overview) · unique local admin passwords
- Docs: [Enterprise access model](https://learn.microsoft.com/en-us/security/privileged-access-workstations/privileged-access-access-model) · the modern form of tiered administration
- Blog: [ADSecurity.org](https://adsecurity.org/) · long-running Active Directory security research
- Lab: [GOAD (Game of Active Directory)](https://github.com/Orange-Cyberdefense/GOAD) · an intentionally vulnerable AD lab you build in your own isolated network
:::

### Malware types, persistence and how endpoint detection finds them

::: plain
Malware is software written to harm its owner's computer or to serve someone else. Think of burglars: some smash in and grab (ransomware), some copy your keys and stay for months (remote access trojans), and some hide as repair men (trojans). Endpoint detection is the building's guard service: it checks visitors against a list of known faces (signatures), and also watches behaviour ("why is a repair man opening every filing cabinet at 3 a.m.?").
:::

**Malware families at concept level.**

| Type | What defines it | Example behaviour |
|---|---|---|
| Virus | Attaches itself to other files and needs a host file to spread | Infects executables |
| Worm | Spreads by itself over a network without user action | Exploits an exposed service to jump between hosts |
| Trojan | Looks legitimate, does something else | A fake installer or "cracked" tool |
| RAT (remote access trojan) | Gives an attacker interactive control | Screenshots, keystrokes, file transfer |
| Infostealer | Collects credentials, cookies and tokens | Reads browser profiles and cloud credential files |
| Ransomware | Encrypts data and demands payment, often after stealing a copy first ("double extortion") | Mass file encryption, shadow copy deletion |
| Rootkit | Hides the attacker's presence | Tampers with the kernel or boot process |
| Loader or dropper | Small first stage that fetches the real payload | Downloads and runs the next stage |
| Botnet agent | Enlists the host into a remote-controlled network | DDoS, spam, crypto mining |

Modern attackers also use **living off the land**: built-in tools (PowerShell, `curl`, `ssh`, scheduled tasks) that are already trusted, so no "malware file" exists to scan. For data engineers the practical risks are stolen cloud keys and tokens from a developer laptop, a poisoned package or container image, and ransomware that hits the warehouse's backups.

**Persistence.** After the first foothold an attacker wants to survive a reboot. The common mechanisms are worth knowing because they are also where you hunt:

| OS | Persistence locations |
|---|---|
| Linux | cron and `systemd` timers and units, `~/.ssh/authorized_keys`, shell startup files (`~/.bashrc`), `/etc/ld.so.preload`, new accounts, SSH config |
| Windows | Run keys in the registry, scheduled tasks, services, startup folder, WMI subscriptions, new local or domain accounts |
| macOS | LaunchAgents and LaunchDaemons (property-list files), login items, cron |

The MITRE ATT&CK knowledge base catalogues them under the **Persistence** tactic (TA0003), with techniques you can map your detections to. I checked one macOS fact: the system's own launch daemons folder holds hundreds of entries (425 files here), so "is there a plist in LaunchDaemons" alone is not a detection; you compare against a known-good baseline. A launch agent is a small property list. I wrote a harmless one that runs `/usr/bin/true`, and validated it with `plutil -lint` (`com.example.toy.plist: OK`). I did not install it.

**How detection works.** An **EDR** (endpoint detection and response) agent runs on each host and does three jobs:

1. **Telemetry**: records process creation (with parent and command line), file writes, network connections, registry and module loads.
2. **Detection**: matches that stream against signatures (file hashes, strings), behavioural rules ("Word starts PowerShell that downloads a file"), and cloud machine-learning models. Windows adds AMSI, which lets scripts be scanned before they run; macOS adds Gatekeeper, notarisation and XProtect.
3. **Response**: isolate the host from the network, kill the process, quarantine the file, collect forensic data.

I looked at what the Mac itself provides. `csrutil status` printed `System Integrity Protection status: enabled.` and `spctl --status` printed `assessments enabled` (Gatekeeper is on). `codesign --verify --verbose /bin/ls` printed `/bin/ls: valid on disk` and `/bin/ls: satisfies its Designated Requirement`. When a browser downloads a file it adds a **quarantine** extended attribute; I set one by hand on a scratch file and `xattr -l` showed `com.apple.quarantine: 0081;5f000000;Safari;`, which is what triggers the first-run Gatekeeper check.

**YARA** is the standard language for describing malware by patterns. A rule names some strings and a condition. This is the shape of a rule (YARA is **not installed here, so this rule was not run**):

```text
rule toy_ransom_note
{
    meta:
        description = "Toy rule: text that looks like a ransom note"
    strings:
        $a = "your files are encrypted" nocase
        $b = "send payment" nocase
        $c = ".locked"
    condition:
        2 of them
}
```

To show the same idea without YARA, I wrote a tiny Python scanner with a list of known-bad hashes and two rules of the same kind. The "samples" are harmless text files I created, not malware.

```python
# mini_scan.py (excerpt): hash indicators plus string rules with a threshold
BAD_HASHES = {hashlib.sha256(b"KNOWN-BAD-SAMPLE-1\n").hexdigest(): "ioc_known_sample"}
RULES = {  # name: (strings, how many must match)
    "toy_ransom_note": ([b"your files are encrypted", b"send payment", b".locked"], 2),
    "toy_persistence_cron": ([b"* * * * *", b"/tmp/"], 2),
}
```

```text
HIT  a.bin                  ioc_known_sample
ok   changed.bin            
HIT  cronjob                toy_persistence_cron
HIT  note.txt               toy_ransom_note
ok   readme.txt
```

The instructive line is `changed.bin`. It is the same text as `a.bin` with one extra space at the end, and the hash no longer matches, so the scanner misses it. That is why hash lists alone are weak and why EDR adds behaviour, and why patterns such as YARA strings (which survive small edits) are used for families.

> **Pitfall:** Running an unknown "sample" to see what it does on your normal machine or network. Use an isolated analysis VM with no shared folders, or better, analyse with static tools and published reports.

::: deeper
**Signatures, heuristics, behaviour.** Signature matching is fast and precise but brittle against packing and small changes. Heuristics look at static traits (entropy, suspicious imports). Behavioural detection watches what the program does and survives re-packaging. Attackers test against common products before deploying, so layered detection matters.

**Where EDR struggles.** Living off the land, stolen valid credentials and tools that abuse legitimate software leave little "malicious" to flag. Detection engineering then relies on the context: which parent started this process, at what time, as which user. Sigma is a vendor-neutral format for sharing such rules, and ATT&CK tells you which techniques you cover.

**Evasion is out of scope.** This guide does not teach how to evade products. The defensive takeaway is that detections should be tested against your own simulated behaviours in a lab, not assumed.

**Mac and Linux.** EDR exists for both. On Linux, eBPF-based sensors (Falco, Tetragon) watch syscalls; with auditd they form a reasonable free stack. None is installed here, so examples are illustrative only.

> **Interview:** "How is ransomware typically detected?" By behaviour: many files rewritten quickly, file extensions changing, high-entropy output, deletion of backups or shadow copies, and unusual processes touching many network shares. Canary files and entropy monitoring help. The real defence is prevention plus immutable, tested backups.

> **Interview:** "Antivirus versus EDR?" Traditional antivirus mostly scans files against signatures. EDR continuously records endpoint activity, detects behaviour, lets analysts search history and gives remote response such as network isolation.
:::

::: check
?? What is the difference between a virus and a worm?
A virus infects a host file and needs it to spread; a worm spreads on its own across a network without attaching to another program.

?? Name three places an attacker might plant persistence on Linux.
Cron or systemd units and timers, `authorized_keys` for an account, and shell startup files such as `.bashrc` (also new accounts or `/etc/ld.so.preload`).

?? Why did the toy scanner miss `changed.bin`?
A hash identifies exactly one byte sequence; adding one space gives a different hash. Pattern and behaviour rules tolerate small changes.
:::

::: resources
- Video: [Classify Malware with YARA](https://www.youtube.com/watch?v=fu71CljrxsU) · John Hammond writes rules step by step
- Video: [Introduction to YARA Part 1: What is a YARA Rule](https://www.youtube.com/watch?v=3BpIhbsDR_I) · OALabs on strings and conditions
- Video: [What Is Endpoint Detection And Response (EDR)](https://www.youtube.com/watch?v=PlFCMyqU2-U) · Simplilearn's overview
- Docs: [YARA: Writing rules](https://yara.readthedocs.io/en/stable/writingrules.html) · the full rule syntax
- Docs: [MITRE ATT&CK: Persistence](https://attack.mitre.org/tactics/TA0003/) · every persistence technique with detection notes
- Repo: [SigmaHQ/sigma](https://github.com/SigmaHQ/sigma) · generic detection rules you can convert for your SIEM
- Article: [CISA #StopRansomware](https://www.cisa.gov/stopransomware) · advisories and prevention guidance
:::

### Backups, ransomware resilience and disaster recovery

::: plain
A backup is a spare key kept somewhere else. If you keep it on the same hook as the original, a thief takes both. Ransomware is the thief who first looks for your spare keys and throws them away before demanding money. So the rules are: keep several copies, keep some where the thief cannot reach or change them, and try the spare key in the lock regularly, because an untested backup is only a hope.
:::

**Two numbers first.** **RPO** (recovery point objective) is how much data you can afford to lose, measured in time: a one-hour RPO means backups at least hourly. **RTO** (recovery time objective) is how long you can be down. Everything else (frequency, storage class, automation) follows from these two, and from cost.

**The 3-2-1 rule.** Keep **3** copies of your data, on **2** different kinds of storage, with **1** copy off-site. Ransomware-era guidance adds more: **3-2-1-1-0** means one more copy that is **offline or immutable** and **zero** errors after verifying restores. The extra "1" matters because attackers who get admin rights delete online backups first.

[[fig:hostsec_backup]]

**Immutable backups.** "Immutable" means that even an administrator cannot delete or change the data until a retention period ends. Mechanisms: object storage retention locks (Amazon S3 Object Lock in compliance mode, Google Cloud Storage bucket lock and retention policies), backup products with write-once repositories, offline tape, and for a single Linux file the `chattr +i` flag. I tried the last one in a throwaway container:

```text
$ docker run --rm --entrypoint sh IMAGE -c 'touch /tmp/f; chattr +i /tmp/f'
chattr: Operation not permitted while setting flags on /tmp/f
$ docker run --rm --cap-add LINUX_IMMUTABLE --entrypoint sh IMAGE -c 'echo a > /tmp/f; chattr +i /tmp/f; lsattr /tmp/f; echo b >> /tmp/f; rm -f /tmp/f'
----i---------e------- /tmp/f
sh: 1: cannot create /tmp/f: Operation not permitted
rm: cannot remove '/tmp/f': Operation not permitted
```

The first fails because setting the immutable attribute needs the `CAP_LINUX_IMMUTABLE` capability, which Docker drops by default (this ties back to the capabilities topic). With the capability added, the file could be flagged; after that even root could neither append nor delete it. A local flag is not a full defence (root can clear it), but the cloud equivalents enforce retention in the service itself, outside the host's control.

**Data-platform specifics.** Warehouses have their own safety nets. BigQuery has time travel (a configurable window, seven days by default) and table snapshots; Cloud SQL and Spanner have backup and point-in-time recovery; object stores have versioning. They protect against mistakes and some attacks, but an attacker with enough IAM rights can delete or shorten them, so keep a copy in a separate project or account whose credentials are not on the same machines, and restrict delete rights (`cloudsec` covers this).

**A restore drill you can run.** The point of the drill is to prove that the backup is complete and readable. I did the smallest version on the Mac in a scratch folder:

1. Create three report files and record their checksums in a manifest (`shasum -a 256`).
2. Make the backup: `tar -czf backup.tgz data`.
3. Simulate damage: overwrite the files with random bytes (this is what mass encryption looks like on disk).
4. Detect it: a script computing the Shannon entropy of each file flagged all three.
5. Restore into a **new** folder and verify with `shasum -a 256 -c`.

Step 4 in code:

```python
import math, os, sys
from collections import Counter
def entropy(data):
    if not data: return 0.0
    n = len(data)
    return -sum(c / n * math.log2(c / n) for c in Counter(data).values())
# prints bits per byte for every file; flag anything above 7.5
```

Measured output before and after the simulated damage:

```text
 4.00  ok       report0.csv
 3.99  ok       report1.csv
 4.00  ok       report2.csv
...
 7.95  SUSPECT  report0.csv
 7.95  SUSPECT  report1.csv
 7.95  SUSPECT  report2.csv
```

and after restoring and verifying:

```text
report0.csv: OK
report1.csv: OK
report2.csv: OK
```

Plain text sits around 4 bits per byte; encrypted or random data approaches 8. Compressed files (zip, JPEG) also score high, so entropy alone has false positives: use it together with change rate and file type.

> **Pitfall:** Backups that run every night and have never been restored. Schedule a restore test, time it (that is your real RTO) and write down the steps so that someone other than you can follow them.

::: deeper
**Backups as an attack target.** Modern ransomware crews look for backup servers and cloud backup credentials first. Defences: separate credentials and accounts for backup systems, no standing delete permission, MFA for destructive actions, network isolation, and alerts on backup deletion or retention changes.

**Disaster recovery (DR) tiers.** Backup and restore (cheap, slow), pilot light (minimal copy of the core running), warm standby (scaled-down copy running) and active-active (fast, costly). Choose by RTO and RPO. Infrastructure as code lets you rebuild the environment quickly, but you still need the data and the secrets.

**Incident-ready recovery.** Keep a clean-room process: rebuild from known-good images, restore data, rotate every credential, and only then reconnect. Restoring onto a still-infected estate just re-encrypts it. Document contact lists and decision rights offline.

**Encryption and keys.** Encrypt backups, and store the keys separately, or the backup is either exposed or unrecoverable. Test restore with the key-management step included.

> **Interview:** "Explain 3-2-1 and what is missing in the ransomware era." Three copies, two media, one off-site. Add an immutable or offline copy and verified restores (3-2-1-1-0), because attackers with admin rights delete reachable backups. Also separate credentials for the backup system and regular restore tests.

> **Interview:** "RPO versus RTO?" RPO is the maximum acceptable data loss measured in time, which sets backup frequency. RTO is the maximum acceptable downtime, which sets the recovery design and the practice you need.
:::

::: check
?? What does the extra "1" and the "0" in 3-2-1-1-0 mean?
One copy is offline or immutable, and there are zero errors after restore verification. Both address ransomware that deletes or corrupts reachable backups.

?? Why did `chattr +i` fail in the default container but work with `--cap-add LINUX_IMMUTABLE`?
The immutable attribute needs `CAP_LINUX_IMMUTABLE`, which Docker's default set omits.

?? Why is entropy not a perfect ransomware detector?
Compressed and already-encrypted legitimate files also have high entropy, so you combine it with rate of change, file type and process behaviour.
:::

::: resources
- Video: [Veeam's 3-2-1-1-0 Rule](https://www.youtube.com/watch?v=97vxkZ-xX2g) · a three-minute explanation of the extended rule
- Video: [The 3-2-1 Backup Rule and Immutable Backup Explained](https://www.youtube.com/watch?v=L08ExfjXCpk) · short overview of immutability
- Article: [CISA StopRansomware Guide](https://www.cisa.gov/resources-tools/resources/stopransomware-guide) · prevention and response checklists
- Docs: [Amazon S3 Object Lock](https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lock.html) · governance and compliance retention modes
- Docs: [Cloud Storage: Bucket Lock](https://cloud.google.com/storage/docs/bucket-lock) · retention policies that cannot be shortened
- Docs: [BigQuery: Data retention with time travel and fail-safe](https://cloud.google.com/bigquery/docs/time-travel) · what your warehouse already keeps
- Article: [Backblaze: The 3-2-1 Backup Strategy](https://www.backblaze.com/blog/the-3-2-1-backup-strategy/) · where the rule comes from and how to apply it
:::

## Containers and orchestration

A container is not a small virtual machine. It is an ordinary Linux process started with extra restrictions: its own view of processes, network and files (namespaces), limits on resources (cgroups), and a set of permitted powers (capabilities, seccomp, AppArmor or SELinux). Every container on a host shares **one kernel**. That explains the whole security story: the image you run decides what code is inside, the runtime settings decide how confined it is, and a kernel bug or an over-generous setting lets it out.

This group goes from the image (what you ship), to the runtime (how it is confined), to Kubernetes (how many containers are scheduled and connected), to the infrastructure files that create all of it, and ends with privilege escalation, the general idea that ties the whole section together.

### Container security: images, registries, scanning and running as non-root

::: plain
A container image is a sealed lunchbox prepared by someone else. Before you serve it to your guests you want to know what is inside (scanning), who packed it (signing and a trusted registry), and that it contains only what is needed (a small base image). And the lunchbox should be opened by a junior waiter, not the head chef with the keys to everything: run as a non-root user.
:::

**Where the risk is.** An image is a stack of read-only layers: a base operating-system layer, then packages, then your application. Risks sit at each stage: a base image with known vulnerabilities, an unofficial image from a public registry with something extra in it, secrets baked in during the build, a shell and tools that help an attacker after a break-in, and a container that runs as root.

**The hardening checklist for images.**

1. **Small, known base.** Use a minimal base (slim, Alpine or **distroless**). Distroless images (from Google) contain your app and its runtime but no shell or package manager, so an attacker who gets code execution has fewer tools. Use multi-stage builds: compile in a fat image, copy only the result into a minimal one.
2. **Pin what you pull.** A tag such as `python:3.13-slim` can change under you; a digest (`@sha256:...`) cannot. Pin by digest in production and update deliberately.
3. **Run as non-root.** Add a `USER` line with a numeric ID.
4. **No secrets in the image.** Anything in `ENV`, `ARG` or a copied file is in the layers, and anyone who can pull the image can read it.
5. **Scan** at build time and continuously, because new vulnerabilities are published after you ship.
6. **Trusted registry and signatures.** Pull from a private registry you control; sign images (cosign) and verify before deploying; keep an SBOM (software bill of materials).
7. **Runtime flags:** read-only root filesystem, drop all capabilities, no new privileges.

**Secrets in images: proof.** I built a throwaway image with `ENV DB_PASSWORD=hunter2` and then, as anyone with the image could, read it:

```text
$ docker image inspect IMAGE --format '{{range .Config.Env}}{{println .}}{{end}}' | grep DB_
DB_PASSWORD=hunter2
$ docker history --no-trunc IMAGE --format '{{.CreatedBy}}'
/bin/sh -c echo built
/bin/sh -c #(nop)  ENV DB_PASSWORD=hunter2
```

(The example password is made up for the lesson; the image and the build files were deleted afterwards.) Even if a later layer removed the file, an earlier layer would still hold it. Pass secrets at run time from a secret store, or use BuildKit's `--mount=type=secret`, which does not leave the secret in a layer.

**Running as non-root: proof.** The base image I used (`kindest/node`) has an empty `Config.User`, meaning it runs as root. I built a tiny image that adds a user and switches to it:

```dockerfile
FROM BASE_IMAGE
RUN useradd --system --uid 10001 --no-create-home appuser
USER 10001:10001
```

Running it printed:

```text
uid=10001(appuser) gid=10001 groups=10001
touch: cannot touch '/etc/x': Permission denied
Uid:	10001	10001	10001	10001
CapEff:	0000000000000000
```

The process cannot write to `/etc`, and its effective capability set is empty: a non-root user has no capabilities unless granted, so this one change removes most of the default set we decoded earlier. Using a numeric UID also lets Kubernetes check `runAsNonRoot`.

**Read-only filesystem and dropped privileges.** Combining the runtime flags, in a container run by user 1000:

```bash
docker run --rm --cap-drop ALL --user 1000:1000 --read-only \
  --security-opt no-new-privileges --entrypoint sh IMAGE -c '...'
```

I measured: `CapEff` all zeros, `NoNewPrivs: 1`, `touch /x` gave `Read-only file system`, writing to `/tmp` gave `cannot create /tmp/x: Read-only file system`, and `mount -t tmpfs none /mnt` gave `must be superuser to use mount`. If an application needs scratch space, add a `--tmpfs /tmp` mount, not a writable root.

**A toy Dockerfile linter.** Trivy and similar tools do this and much more. To show the idea I wrote a 25-line Python checker for a few rules (missing tag, missing `USER`, `ADD` from a URL, secret-looking `ENV`, download piped to a shell). On a bad Dockerfile it printed:

```text
WARN 'FROM python': no tag, means latest
WARN final stage runs as root (no USER, or USER root)
WARN 'ADD https://example.com/app.tgz /app/': ADD from a URL (use curl with a checksum)
WARN 'ENV DB_PASSWORD=hunter2': secret-looking value baked into the image
WARN 'RUN curl -sSL https://example.com/install.sh | sh': pipes a download into a shell
5 warning(s)
```

and `0 warning(s)` on a good file (a pinned slim tag, a created user and a `USER` line; the digest in that sample was a placeholder, so the file was never built).

**Scanning with Trivy (not run).** Trivy is an open-source scanner for image and filesystem vulnerabilities, misconfiguration, secrets and SBOMs. It is not installed here, so the following is **not run**:

```bash
# NOT RUN: Trivy is not installed on the author's machine.
trivy image --severity HIGH,CRITICAL --exit-code 1 myapp:1.4.2   # fail a CI job on serious findings
trivy image --format cyclonedx -o sbom.json myapp:1.4.2          # an SBOM
```

What to look for: the package name, installed and fixed versions, the CVE ID and severity. Many findings have no fix yet or sit in code your app never calls, so triage with exploitability in mind (for example by VEX statements) instead of chasing a zero. Registries can scan for you: Google Artifact Registry has vulnerability scanning through Artifact Analysis.

> **Pitfall:** Using `latest`, or trusting a "popular" image from an unknown publisher. Prefer official or verified publishers, and pin by digest.

> **Tip:** Never mount the Docker socket (`/var/run/docker.sock`) into a container. Anything that can talk to it can start a privileged container and gets root on the host.

::: deeper
**Layers and what scanners see.** Scanners read the package databases and language manifests inside the layers. They miss software copied in as a binary without metadata, and they match by package name and version, which produces false positives and negatives. Rebuild regularly so base-image patches reach you.

**Rootless and user namespaces.** "Non-root in the container" is not the same as "rootless runtime". If the daemon runs as root and the container escapes, the attacker is root on the host. Rootless Docker and Podman run the engine as an ordinary user and map container root to an unprivileged host ID. The next topic covers them.

**Image provenance.** Signatures (cosign, Notary) prove who published an image; attestations (SLSA provenance) prove how it was built. Admission controllers in Kubernetes can refuse unsigned images.

**Cleaning up.** Old images accumulate vulnerabilities. Set retention rules in the registry and delete what no workload uses.

> **Interview:** "How would you secure a container image pipeline?" Minimal pinned base, multi-stage build, non-root user, no secrets in layers, scan in CI and on a schedule in the registry, sign images and verify at deploy, generate an SBOM, and rebuild frequently to pick up patches.

> **Interview:** "Why not run containers as root?" Root in the container is root on the shared kernel; a misconfiguration or kernel bug can turn that into host root, and root has more capabilities and write access. Non-root limits the blast radius and is required by restricted Kubernetes policies.
:::

::: check
?? Why is a secret in an `ENV` line dangerous even if the container never prints it?
It is stored in the image configuration and history, so anyone who can pull the image can read it with `docker image inspect` or `docker history`.

?? What does `--read-only` change, and how do you handle directories the app must write to?
The root filesystem becomes read-only, so an attacker cannot drop files or modify binaries. Give the app a `tmpfs` or a volume for specific writable paths.

?? Tag versus digest?
A tag is a movable label; a digest is a hash of the exact content. Pinning by digest makes deployments reproducible and prevents a silent swap.
:::

::: resources
- Video: [Rootless Containers from Scratch (Liz Rice)](https://www.youtube.com/watch?v=jeTKgAEyhsA) · builds a container by hand to show what isolation really is
- Video: [Trivy Tutorial: Scan a Docker Image for Vulnerabilities and Fix Them](https://www.youtube.com/watch?v=8HB22KAijG0) · a short scanning demo
- Video: [Docker Security Best Practices: Run Containers as Non-Root User](https://www.youtube.com/watch?v=klbgi1d1UpY) · practical non-root setup
- Article: [OWASP Docker Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Docker_Security_Cheat_Sheet.html) · a numbered rule list
- Docs: [Trivy documentation](https://trivy.dev/latest/docs/) · image, filesystem, IaC and SBOM scanning
- Repo: [GoogleContainerTools/distroless](https://github.com/GoogleContainerTools/distroless) · minimal runtime images and how to use them
- Spec: [NIST SP 800-190: Application Container Security Guide](https://csrc.nist.gov/pubs/sp/800/190/final) · the reference risk list for containers
:::

### Runtime isolation: seccomp, capabilities, gVisor and rootless containers

::: plain
A container runs inside a walled yard, but its program still calls the same building's services: it asks the kernel to open files, start processes and use the network through **system calls**. Runtime isolation is about shrinking that list of services. Seccomp is a doorman that checks each request against an approved list. Capabilities take away the master key. gVisor goes further and puts a second, smaller receptionist between the program and the real building. Rootless mode makes sure that even if someone escapes the yard, they land in a broom cupboard and not the boss's office.
:::

**The attack surface is the syscall interface.** Linux has several hundred system calls and a very large kernel behind them. A container escape usually means finding a kernel bug reachable through some syscall (or abusing a permissive configuration such as a privileged container). Reducing the reachable syscalls and powers reduces the chance that a bug is reachable.

[[fig:hostsec_syscall]]

**seccomp.** Secure computing mode lets a process install a **BPF filter** that decides, for each system call, whether to allow it, return an error, kill the process or log. Docker applies a default profile to every container, allowing most syscalls and blocking a list of risky ones. In my runs the file `/proc/self/status` showed `Seccomp: 2` (filter mode) with `Seccomp_filters: 1` in a default container, and `Seccomp: 0` with `--security-opt seccomp=unconfined`. The effect is visible. In a default container, a root process that tries to create a new namespace fails:

```text
$ unshare --user --map-root-user id
unshare: unshare failed: Operation not permitted
```

and with `seccomp=unconfined` the same command succeeds and prints `uid=0(root) gid=0(root) groups=0(root)` (root inside a new user namespace, which is exactly the tool that makes many kernel exploits easier to reach). That one line is a good argument for leaving the default profile on.

**Writing your own profile.** A profile is JSON. This toy profile allows everything except `mkdir` and `mkdirat`:

```json
{
  "defaultAction": "SCMP_ACT_ALLOW",
  "syscalls": [
    { "names": ["mkdir", "mkdirat"], "action": "SCMP_ACT_ERRNO", "errnoRet": 1 }
  ]
}
```

I ran a container with `--security-opt seccomp=FILE` pointing to that file (Docker reads the file; nothing is mounted). `mkdir /tmp/a` printed `mkdir: cannot create directory '/tmp/a': Operation not permitted` with exit status 1, while `touch /tmp/f` still worked, and the default profile allowed the same `mkdir`. Real profiles go the other way: a default-deny (`SCMP_ACT_ERRNO`) **allow list** of the syscalls your app uses, found by tracing it in a test run. In Kubernetes, `seccompProfile: {type: RuntimeDefault}` applies the runtime's default profile to a pod.

**Capabilities in containers.** We decoded Docker's default set of fourteen capabilities in the MAC topic. The hardening pattern is `--cap-drop ALL` and then `--cap-add` only what the service needs (for example `NET_BIND_SERVICE`). Never use `--privileged`: it gives nearly all capabilities, access to host devices and switches off seccomp and the default AppArmor profile, so the container is almost the host.

**AppArmor and SELinux for containers.** A default container is confined by `docker-default (enforce)` (I read this from `/proc/self/attr/current`). Custom profiles tighten it further; on SELinux hosts, container processes run as a confined type (`container_t`).

**Three layers in one command.** Pulling it together, a hardened run looks like this (each flag was tested above on its own):

```bash
docker run --rm --user 10001:10001 --read-only --tmpfs /tmp \
  --cap-drop ALL --security-opt no-new-privileges \
  --security-opt seccomp=profile.json --pids-limit 100 --memory 256m IMAGE
```

**Sandboxed runtimes.** If you run code you do not trust (customer-supplied jobs, notebooks, AI-generated code), a shared kernel may not be enough. **gVisor** (`runsc`) is a user-space kernel written in Go: the container's syscalls are handled by gVisor's "Sentry", which itself makes a much smaller set of calls to the host kernel, so a kernel bug is harder to reach. **Kata Containers** and **Firecracker** run each container or pod in a lightweight virtual machine with its own kernel. The cost is overhead and some compatibility limits. gVisor is not installed here, so enabling it with `--runtime=runsc` is **not run**.

**Rootless containers.** In a rootless setup (Podman, or Docker in rootless mode) the engine and the containers run as an ordinary host user. Using **user namespaces**, UID 0 inside the container maps to an unprivileged ID outside, so breaking out yields no host root. The trade-offs are restrictions on binding low ports, some storage and networking limits, and slower networking in some configurations. The Ubuntu VM's kernel reports `kernel.unprivileged_userns_clone = 1`, so unprivileged user namespaces are enabled there (rootless tools need them), which is also why some distributions restrict them.

> **Pitfall:** Adding `--privileged` or mounting `/var/run/docker.sock` to "make it work". Find the one capability or device the app needs instead.

::: deeper
**How a seccomp filter runs.** The filter is a small BPF program evaluated on every syscall entry with the syscall number and arguments. It is inherited by children and cannot be removed once set, which is why `no_new_privs` must be set first for an unprivileged process. Docker's `SCMP_ACT_ERRNO` returns an error code instead of killing the process, which lets applications degrade gracefully. Kernel documentation: `seccomp_filter`.

**Limits of seccomp.** It filters syscall numbers and raw register arguments, not pointers' contents, and it does not stop an allowed syscall from being abused. It reduces exposure; it is not a sandbox by itself. That is why it is combined with capabilities, MAC and namespaces.

**Escape classes to understand (conceptual).** Privileged containers and host mounts (the Docker socket, `hostPath`), excess capabilities such as `CAP_SYS_ADMIN`, runtime bugs in `runc` or the container engine, and kernel bugs. Keeping the host kernel and runtime patched is part of container security.

**Performance.** Default seccomp has negligible overhead for most workloads. gVisor adds cost for syscall-heavy and network-heavy work; Kata and Firecracker add a small VM start-up and memory overhead.

> **Interview:** "What does seccomp do, and how is it different from capabilities?" Capabilities split root's privileges into units that you grant or drop. Seccomp filters which system calls a process may make at all, shrinking the kernel surface. They are complementary: capabilities limit what a call may do, seccomp limits which calls exist.

> **Interview:** "When would you use gVisor or Kata?" For running untrusted or multi-tenant code where a shared-kernel container is not a strong enough boundary. They trade performance and compatibility for stronger isolation.
:::

::: check
?? What did `unshare --user --map-root-user id` show with default Docker, and why?
It failed with "Operation not permitted" because Docker's default seccomp profile blocks creating the namespace; with `seccomp=unconfined` it succeeded.

?? What is wrong with `docker run --privileged`?
It grants almost all capabilities and host device access and disables seccomp and the default AppArmor profile, so the container is barely isolated from the host.

?? How does rootless mode help after a container escape?
The attacker lands as an unprivileged host user, because container root maps to a non-root ID through a user namespace.
:::

::: resources
- Video: [Container Security Fundamentals: Seccomp](https://www.youtube.com/watch?v=A8fUTO8vY4Q) · Datadog on how filters are built and applied
- Video: [The Enemy Within: Running Untrusted Code with gVisor](https://www.youtube.com/watch?v=1Ib-rfSzDuM) · a CNCF talk on the design
- Video: [Introduction to gVisor: Sandboxed Linux Container Runtime](https://www.youtube.com/watch?v=Ur0hbW_K66s) · InfoQ's longer introduction
- Docs: [Docker: Seccomp security profiles](https://docs.docker.com/engine/security/seccomp/) · the default profile and how to write your own
- Docs: [Docker: Rootless mode](https://docs.docker.com/engine/security/rootless/) · setup and limitations
- Docs: [gVisor documentation](https://gvisor.dev/docs/) · architecture and how to enable `runsc`
- Article: [Julia Evans: What even is a container?](https://jvns.ca/blog/2016/10/10/what-even-is-a-container/) · namespaces, cgroups and why a container is just a process
:::

### Kubernetes security: RBAC, pod security, network policies and secrets

::: plain
Kubernetes is the airport control tower for your containers: it decides which containers run where and lets them talk to each other. Securing it means four jobs. Decide who may give the tower orders (RBAC). Decide what kind of plane may be scheduled at all (pod security). Decide which planes may talk to which (network policies). And protect the sealed envelopes the planes carry (secrets).
:::

**Where the risk is.** The **API server** is the front door: anyone who can call it with enough rights controls the cluster. Workloads get a **service account** token by default; if an attacker gets into a pod, that token is their first foothold. Pods can reach one another by default. And a **Secret** is only base64-encoded by default, not encrypted.

[[fig:hostsec_k8s]]

**RBAC.** Role-based access control has four objects: a **Role** (a set of allowed verbs on resources in one namespace), a **ClusterRole** (the same across the cluster or for cluster-level resources), and **RoleBinding** and **ClusterRoleBinding** that attach them to users, groups or service accounts. Least privilege is the rule: avoid wildcards (`*`), avoid `cluster-admin` for anything but break-glass, and be careful with powerful verbs such as `create pods`, `get secrets`, `escalate`, `bind` and `impersonate`. A namespace-scoped read-only role:

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata: {name: pod-reader, namespace: demo}
rules:
- apiGroups: [""]
  resources: ["pods"]
  verbs: ["get", "list", "watch"]
```

I generated a binding for it with `kubectl` in dry-run mode (no cluster needed for this one):

```bash
kubectl create rolebinding rb --role=pod-reader --serviceaccount=demo:app-sa --dry-run=client -o yaml -n demo
```

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: rb
  namespace: demo
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: Role
  name: pod-reader
subjects:
- kind: ServiceAccount
  name: app-sa
  namespace: demo
```

(The same dry run for `kubectl create role` needed a live API server to map resource names, and failed with a connection-refused error because no cluster was running, so the Role above is hand-written.) To test rights on a real cluster you would use `kubectl auth can-i list pods --as system:serviceaccount:demo:app-sa -n demo`; that is **not run**, since no cluster was started for this lesson.

**Pod security.** A pod's **security context** sets user, capabilities, privilege escalation, filesystem and seccomp. The Kubernetes **Pod Security Standards** define three levels: **privileged** (unrestricted), **baseline** (blocks known escalations) and **restricted** (hardened best practice). The built-in **Pod Security Admission** controller enforces a level per namespace through labels such as `pod-security.kubernetes.io/enforce: restricted`. It replaced PodSecurityPolicy, which was removed in Kubernetes 1.25. A manifest that meets the restricted ideas:

```yaml
apiVersion: v1
kind: Pod
metadata: {name: web, namespace: demo}
spec:
  automountServiceAccountToken: false
  securityContext: {runAsNonRoot: true, seccompProfile: {type: RuntimeDefault}}
  containers:
  - name: web
    image: nginxinc/nginx-unprivileged:1.27
    securityContext:
      allowPrivilegeEscalation: false
      readOnlyRootFilesystem: true
      capabilities: {drop: ["ALL"]}
    resources: {limits: {cpu: 200m, memory: 128Mi}}
```

`kubectl` could not validate this offline (it needs the API server's schema), so I wrote a checker that reads a manifest as JSON and reports violations of the ideas above. On a deliberately bad pod (host network, `hostPath`, privileged) it printed:

```text
FAIL uses a host namespace
FAIL mounts a hostPath volume
FAIL mounts a service account token (set automountServiceAccountToken: false if unused)
FAIL web: privileged
FAIL web: allowPrivilegeEscalation not false
FAIL web: runAsNonRoot not set
FAIL web: does not drop ALL capabilities
FAIL web: root filesystem is writable
FAIL web: no seccompProfile
FAIL web: no resource limits
10 finding(s)
```

and `0 finding(s)` for the JSON form of the hardened pod above. It is a teaching toy, not a replacement for Pod Security Admission, `kube-bench` or a policy engine.

**Network policies.** By default every pod can reach every other pod. A **NetworkPolicy** selects pods and restricts ingress or egress, but only works if the cluster's network plugin (CNI) enforces it. Start with a default-deny policy in each namespace, then allow specific flows. Because egress filtering needs IP or DNS awareness, many teams add a service mesh or a CNI-specific policy later.

```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: default-deny, namespace: demo}
spec:
  podSelector: {}
  policyTypes: ["Ingress", "Egress"]
```

**Secrets.** Kubernetes Secrets are base64-encoded, which is encoding, not encryption. Protect them by enabling **encryption at rest** for the API server's storage (an `EncryptionConfiguration`, ideally with a KMS provider), restricting `get`, `list` and `watch` on secrets through RBAC (note that `list` reveals values), mounting them as files rather than environment variables where possible, and preferably keeping the real secrets in an external manager (Google Secret Manager, Vault) accessed through workload identity. On GKE, Workload Identity Federation lets a pod use a Google service account without a key file.

**A cluster hardening checklist.**

1. Keep the control plane and nodes patched; use a managed service (GKE, EKS, AKS) where possible.
2. Disable anonymous access; use SSO and short-lived credentials; avoid long-lived kubeconfigs.
3. RBAC least privilege; no wildcard roles; audit bindings.
4. Pod Security Admission at `restricted` for app namespaces; policy engine (Kyverno, Gatekeeper) for the rest.
5. Default-deny NetworkPolicies; private API endpoint; restrict egress.
6. Secrets encrypted at rest with KMS; external secret manager; no secrets in images or Git.
7. Only signed images from your registry; admission check.
8. `automountServiceAccountToken: false` unless the pod calls the API.
9. Audit logs on and shipped; runtime detection (Falco) for shells in containers.
10. Regularly run CIS Kubernetes Benchmark checks (`kube-bench`, not run here).

> **Pitfall:** Granting `cluster-admin` to a CI system "to get it working". Create a namespaced role with the verbs it needs.

::: deeper
**Admission control.** Requests pass authentication, authorisation (RBAC), then **admission controllers**, including validating and mutating webhooks, before being stored. Policy engines sit here and can reject a non-compliant pod before it exists.

**Escalation through RBAC.** `create pods` in a namespace can be enough to read any secret the namespace's service accounts can, and to mount a host path if that is allowed. `create rolebindings` plus `bind` lets a user grant themselves more. Review who can do these, not only who is `cluster-admin`.

**Node and kubelet.** Restrict the kubelet API and anonymous auth, protect the node's cloud metadata endpoint from pods (for example by blocking it or using workload identity), and treat nodes as disposable.

**Multi-tenancy.** Namespaces are a soft boundary. For hostile tenants use separate clusters or sandboxed runtimes (gVisor or Kata) plus quotas.

> **Interview:** "A pod in your cluster is compromised. What limits the damage?" Its service account permissions (least-privilege RBAC and no token if unused), a restricted security context (no root, no capabilities, read-only filesystem), network policies that block lateral movement and egress, no host mounts, and secrets that are scoped and short-lived.

> **Interview:** "Are Kubernetes Secrets secure?" Not by default: they are base64 in etcd and readable by anyone with get or list rights. Enable encryption at rest, limit RBAC, and preferably use an external secret manager.
:::

::: check
?? What is the difference between a Role and a ClusterRole?
A Role grants permissions within one namespace. A ClusterRole can grant them cluster-wide, on cluster-scoped resources, or be reused per namespace through a RoleBinding.

?? Why might a NetworkPolicy have no effect?
The cluster's network plugin must implement network policy enforcement. Without it the object is accepted but nothing is enforced.

?? What replaced PodSecurityPolicy?
Pod Security Admission (with the Pod Security Standards), enabled per namespace through labels; PodSecurityPolicy was removed in 1.25.
:::

::: resources
- Video: [Kubernetes Security Best Practices you need to know](https://www.youtube.com/watch?v=oBf5lrmquYI) · TechWorld with Nana's overview
- Video: [Kubernetes Security Best Practices (Ian Lewis, Google)](https://www.youtube.com/watch?v=wqsUfvRyYpw) · a CNCF talk covering the layers of the cluster
- Video: [Kubernetes RBAC Explained](https://www.youtube.com/watch?v=iE9Qb8dHqWI) · Anton Putra with live examples
- Docs: [Kubernetes: Pod Security Standards](https://kubernetes.io/docs/concepts/security/pod-security-standards/) · the three levels and exact fields
- Docs: [Kubernetes: Using RBAC Authorization](https://kubernetes.io/docs/reference/access-authn-authz/rbac/) · roles, bindings and escalation prevention
- Article: [OWASP Kubernetes Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Kubernetes_Security_Cheat_Sheet.html) · a practical checklist
- Repo: [madhuakula/kubernetes-goat](https://github.com/madhuakula/kubernetes-goat) · an intentionally vulnerable cluster to practise on, in your own lab only
:::

### Infrastructure as code security: Terraform scanning and policy as code

::: plain
Infrastructure as code is a recipe for building your servers and networks. A mistake in a recipe is copied into every dish, so it is cheaper to taste the recipe before cooking than to recall the meals. Scanning reads the Terraform files and flags "this bucket will be public". Policy as code writes the house rules ("no public buckets, ever") in a form a machine enforces on every change, so a review does not depend on a tired human.
:::

**Why it matters.** Most cloud breaches come from misconfiguration: a public bucket, a security group open to the world, an over-broad IAM role, an unencrypted database. With Terraform those settings live in files that pass through Git, so you can check them **before** they reach production: "shift left". Terraform also has its own risks: the **state file** can contain secrets in plain text (so store it in an encrypted, access-controlled remote backend), providers and modules are third-party code (pin versions), and the credentials that run `terraform apply` are powerful (use short-lived identities and least privilege).

**Three places to check.**

| Stage | Check | Tools |
|---|---|---|
| In the editor and pull request | Static scan of `.tf` files | Checkov, Trivy (which absorbed tfsec's checks), Terrascan, KICS |
| After `terraform plan` | Policy on the planned changes (`terraform show -json`) | Conftest and OPA, Sentinel (HashiCorp), Checkov on plan files |
| At runtime, in the platform | Admission or organisation policy | OPA Gatekeeper or Kyverno (Kubernetes), Google Cloud Organization Policy, AWS Config and SCPs |

A note on tool history: the maintainers of tfsec state in its README that they are moving users to Trivy, which has the same Terraform scanning engine built in. tfsec remains available, but new projects should use Trivy or Checkov.

**Commands (not run).** None of Terraform, Checkov, Trivy or OPA is installed here, so the following commands are **not run**:

```bash
# NOT RUN: tools not installed.
checkov -d .                                   # scan a Terraform directory
trivy config .                                 # scan IaC files for misconfiguration
terraform plan -out tf.plan && terraform show -json tf.plan > plan.json
conftest test plan.json                        # evaluate plan.json against Rego policies
```

What to look for: each finding names a check ID, the resource and file line, and often a link to remediation. Start by failing builds only on high-severity checks, and record suppressions in code with a reason.

**A policy-as-code toy that I ran.** To show how a policy engine thinks, I wrote a small Python checker over a **simplified, hand-written plan** (not real Terraform output; the real plan JSON is larger and nested). Each rule is a function that says when a resource violates it:

```python
RULES = [
 ("no public bucket ACL",  lambda r: r["type"] == "aws_s3_bucket" and r["values"].get("acl", "private").startswith("public")),
 ("no world-open SSH/RDP", lambda r: r["type"] == "aws_security_group_rule" and "0.0.0.0/0" in r["values"].get("cidr_blocks", []) and r["values"].get("from_port") in (22, 3389)),
 ("GCS uniform access on", lambda r: r["type"] == "google_storage_bucket" and not r["values"].get("uniform_bucket_level_access", False)),
 ("DB storage encrypted",  lambda r: r["type"] == "aws_db_instance" and not r["values"].get("storage_encrypted", False)),
]
```

Run against a plan with four resources (a public-read bucket, SSH open to `0.0.0.0/0`, a Cloud Storage bucket without uniform access, and a database that was already encrypted):

```text
DENY  aws_s3_bucket.logs: no public bucket ACL
DENY  aws_security_group_rule.ssh: no world-open SSH/RDP
DENY  google_storage_bucket.data: GCS uniform access on
3 violation(s)
```

The exit status was 1, so a CI job would fail. The encrypted database passed.

**The same idea in Rego (not run).** OPA's policy language is Rego. A rule that denies public S3 ACLs in a Terraform plan JSON looks like this. It is shown for shape, **not run** because OPA is not installed, so check it against the OPA documentation before using it:

```text
package terraform.s3

deny contains msg if {
    some r in input.resource_changes
    r.type == "aws_s3_bucket"
    startswith(r.change.after.acl, "public")
    msg := sprintf("%s: public bucket ACL", [r.address])
}
```

**Gatekeeper.** In Kubernetes, OPA Gatekeeper turns Rego into admission control using a **ConstraintTemplate** (the rule, in Rego) and a **Constraint** (where and with what parameters to apply it). Kyverno offers a YAML-native alternative with no new language. Both can, for example, refuse pods that run as root or pull from an untrusted registry. They are the runtime twin of the scan: even if something bypasses the pipeline, the cluster rejects it.

> **Pitfall:** Scanning only in CI while people still change resources by hand in the console. Enforce at the platform too (organisation policies, admission control) and detect drift.

::: deeper
**Plan-time versus source-time scanning.** Source scanning cannot see values computed from variables or modules; plan scanning sees the resolved values but needs valid credentials to produce a plan. Use both.

**State and secrets.** Use a remote backend with encryption and locking (for example a Google Cloud Storage bucket with restricted IAM and versioning), never commit state to Git, mark sensitive outputs, and prefer secret references over literals. Rotate anything that ever lived in state in plain text.

**Policy design.** Good policies are specific and have an owner and an exception process. Start in "audit" or "warn" mode, measure noise, then enforce. Version policies and test them with sample inputs, like any other code.

**Supply chain.** Pin provider and module versions and verify checksums (the dependency lock file). A compromised module runs with your deployment credentials.

> **Interview:** "How do you stop a public bucket reaching production?" Scan IaC in the pull request, evaluate the plan against policy and block the merge, enforce an organisation-level policy (for example Google Cloud's uniform bucket-level access or public access prevention) as a backstop, and alert on drift with continuous cloud posture monitoring.

> **Interview:** "Rego versus Sentinel versus Checkov?" Checkov ships many ready-made checks and is quick to adopt. OPA with Rego is a general engine for custom policy across Terraform, Kubernetes and more. Sentinel is HashiCorp's policy language integrated with their enterprise products.
:::

::: check
?? Why is the Terraform state file a security concern?
It can contain resource attributes and secrets in plain text, so it needs an encrypted, access-controlled remote backend and must not be committed to Git.

?? What is the difference between scanning `.tf` files and checking a plan?
Source scanning reads the code as written; plan checking evaluates the resolved values that Terraform is about to apply, including variables and modules.

?? What does Gatekeeper add beyond CI scanning?
It enforces policy at admission time inside the cluster, so non-compliant objects are rejected even if they never passed through the pipeline.
:::

::: resources
- Video: [Securing Terraform Code with tfsec and Checkov](https://www.youtube.com/watch?v=Nd96TMPh7n8) · a DevSecOps walkthrough of the two scanners
- Video: [Secure Your Kubernetes Clusters with OPA Gatekeeper](https://www.youtube.com/watch?v=w3rQeBvbTlA) · templates, constraints and audit
- Docs: [Checkov documentation](https://www.checkov.io/) · checks, custom policies and CI integration
- Docs: [Open Policy Agent documentation](https://www.openpolicyagent.org/docs/) · Rego language reference and Conftest use
- Docs: [OPA Gatekeeper documentation](https://open-policy-agent.github.io/gatekeeper/website/docs/) · constraint templates and examples
- Article: [Trivy: IaC and misconfiguration scanning](https://trivy.dev/latest/docs/scanner/misconfiguration/) · the scanner that now carries tfsec's Terraform checks
- Repo: [bridgecrewio/terragoat](https://github.com/bridgecrewio/terragoat) · intentionally vulnerable Terraform to scan in your own lab
:::

### Privilege escalation concepts and how to prevent them

::: plain
Privilege escalation is a visitor who walked in with a day pass and ends up holding the master key. They did not break the front door: they found an unlocked cupboard with a spare key, a badge machine with a bug, or a staff member who was easy to trick. Understanding the usual cupboards lets you lock them. The attacker's aim is always the same: turn low-privilege code execution into root or administrator.
:::

**Two directions.** **Vertical** escalation goes from a low-privilege account to a higher one (user to root). **Horizontal** escalation goes to another account of similar rank (user A to user B). Attackers chain several small steps, so each fix matters.

**The common Linux routes (concept level), and the defence for each.**

| Route | Why it works | Prevention |
|---|---|---|
| **SUID and SGID files** | A program with the setuid bit runs with its owner's rights (often root). A flaw in it, or one that can launch a shell or write files, becomes root | Keep the list small and reviewed; remove the bit from what you do not need; mount data directories `nosuid` |
| **Sudo misconfiguration** | A rule such as `NOPASSWD: ALL`, or permission to run an editor, pager or interpreter as root, lets the user reach a shell | Grant specific commands without shell escapes; avoid wildcards; use `sudoedit`; review with `sudo -l` on your own accounts |
| **File capabilities** | A capability such as `cap_setuid` on an interpreter is root in disguise | Audit with `getcap -r /`; grant only narrow capabilities |
| **Writable scripts and paths** | A root cron job or service that runs a script an ordinary user can edit, or a `PATH` with a writable directory first | Correct ownership and modes; absolute paths in cron and units |
| **Credentials lying around** | Passwords in shell history, config files, environment variables, SSH keys readable by others | Secret stores; permissions `600`; no secrets on disk |
| **Kernel and system-service bugs** | Unpatched kernel or privileged components can be exploited for root. Famous examples: Dirty COW (CVE-2016-5195), PwnKit in polkit's `pkexec` (CVE-2021-4034), Dirty Pipe (CVE-2022-0847) | Patch quickly; live patching; reduce attack surface (seccomp, MAC, disabling unprivileged user namespaces where not needed) |
| **Container breakouts** | Privileged containers, a mounted Docker socket, `hostPath`, excess capabilities | Restricted pod and container settings from the last topics |

This is conceptual on purpose: there is no need to write or run an exploit to defend against them. What a defender needs is an **audit** of the local configuration, which is safe and legal on your own machine.

**A SUID and permission audit you can run.** I built a scratch directory with a normal script, a copy with the setuid bit, a world-writable file, a world-writable directory and a directory with the sticky bit, then searched:

```bash
find sc -type f \( -perm -4000 -o -perm -2000 \)          # SUID or SGID files
find sc -type f -perm -0002                               # world-writable files
find sc -type d -perm -0002 ! -perm -1000                 # world-writable dirs without sticky bit
```

Results (owner name replaced by `you`; the setuid bit shows as `s` in the mode):

```text
--- suid/sgid
-rwsr-xr-x 1 you  wheel  21 ... sc/bin/helper
--- world-writable files
-rw-rw-rw- 1 you  wheel  5 ... sc/share/notes
--- world-writable dirs without sticky
drwxrwxrwx 2 you  wheel  64 ... sc/tmp
```

The directory with the sticky bit (`sc/tmp2`, mode 1777) was correctly **not** reported: on a shared directory like `/tmp` the sticky bit lets users create files but delete only their own. On macOS, `find /usr/bin /usr/sbin /bin /sbin -type f -perm -4000` lists 14 setuid files, for instance `top` and `crontab`. On the Ubuntu VM the equivalent listing found 12, all expected system programs: `chfn`, `chsh`, `fusermount3`, `gpasswd`, `mount`, `newgrp`, `passwd`, `su`, `sudo`, `umount`, `dbus-daemon-launch-helper` and `ssh-keysign`. In the Debian-based container image I used there are ten setuid files (the same names without `sudo`, the two helper programs and with `mount.nfs` added). That is the point of an audit: you know the normal list for your distribution, and anything new is a finding. It is also why a minimal container image, which has fewer setuid programs, is better.

**Sudo.** A sudoers rule is a policy, and policy mistakes are the common escalation path. The two lines below are a realistic bad and better pair. I checked their syntax with `visudo -c -f`, which printed `parsed OK`; they were never installed:

```text
alice ALL=(ALL) NOPASSWD: ALL                        # root with no check: avoid
bob   ALL=(root) /usr/bin/less /var/log/app.log      # looks harmless, but a pager can run commands
```

The second looks safe and is not: interactive programs such as `less`, `vi` or `man` can run a shell from inside, and the shell inherits root. The databases of such "shell escapes" (GTFOBins) exist so defenders can review their rules. The fix is to give access through a non-interactive path (a log-reading group, `sudoedit`, or a wrapper that only prints the file). Also keep `env_keep` and `secure_path` restrictive and log every use.

**Prevention as a checklist.**

1. Patch the kernel and privileged services quickly; reboot or live patch.
2. Least privilege: no daily use of root, narrow sudo rules, `no_new_privs`, capabilities instead of setuid.
3. Audit regularly: SUID and SGID, file capabilities, world-writable files, writable paths used by root jobs, cron and systemd units.
4. Confine services with MAC, seccomp and namespaces, so that a bug in one daemon does not give the whole host.
5. Protect credentials; rotate on compromise.
6. Detect: auditd rules on `setuid`, `execve` by unusual users, changes to sudoers; EDR or Falco alerts on a shell spawned by a service.

> **Pitfall:** Fixing the escalation route you heard about but leaving credentials or writable scripts. Attackers chain; audit the whole list.

::: deeper
**How setuid works.** When a process runs a file with the setuid bit, the kernel sets the new process's effective UID to the file owner's. The process can then drop or restore that privilege. `no_new_privs` (set with `prctl` or `--security-opt no-new-privileges`) tells the kernel to ignore setuid bits and file capabilities on `execve` for that process tree. I confirmed the flag shows as `NoNewPrivs: 1` inside a container started with that option.

**Why kernel bugs keep mattering.** The kernel is the one component every process trusts, and a memory-safety bug in it usually gives full control. Defence in depth exists because you cannot know which bug is next: reduce reachable kernel features (seccomp, disabled modules, restricted user namespaces), separate tenants by VM when the stakes are high, and patch fast. Exploit mitigations such as ASLR (`kernel.randomize_va_space = 2` on the Ubuntu VM and in the container I checked), stack protection and `kptr_restrict` make bugs harder to use.

**Windows parallels.** Services running as SYSTEM with weak permissions, excessive privileges such as token impersonation, stored credentials and unpatched components follow the same logic. Least privilege, patching and credential hygiene are the fixes.

**Detection mindset.** Escalation shows up as a process tree that does not match normal behaviour (a web server spawning a shell, a user process suddenly running as UID 0) and as changes to sensitive files. The auditing topic's rules and FIM give you both.

> **Interview:** "Why are SUID binaries risky, and how do you find them?" They run with the owner's (often root) privileges, so any flaw or shell escape in them gives root. `find / -perm -4000 -type f` lists them; compare against the distribution's expected list, remove unnecessary bits and use `nosuid` mounts.

> **Interview:** "A user can run `sudo vim` on a file. Is that a problem?" Yes: vim can execute shell commands, and they would run as root. Use `sudoedit`, which edits a copy as the user, or avoid giving interactive programs as root.

> **Interview:** "How do you defend against kernel exploits you do not know about yet?" Patch promptly, reduce the kernel attack surface with seccomp and MAC, restrict unprivileged namespaces where not needed, isolate sensitive workloads with VMs or sandboxed runtimes, and detect post-exploitation behaviour.
:::

::: check
?? What does the sticky bit on a directory like `/tmp` do?
It lets every user create files there but only the file owner, the directory owner or root can delete or rename a file.

?? Why is `bob ALL=(root) /usr/bin/less /var/log/app.log` risky?
`less` can run shell commands from inside, and they would run as root, so a restricted-looking rule gives a root shell. Use `sudoedit` or a non-interactive command.

?? What does `no_new_privs` do?
It stops a process and its children from gaining privileges through `execve`, ignoring setuid bits and file capabilities, which blocks a whole class of escalation.
:::

::: resources
- Video: [Linux Privilege Escalation Explained (sudo + SUID)](https://www.youtube.com/watch?v=0YiCdCgL2Y8) · a short concept-level overview
- Video: [Linux Privilege Escalation for Beginners](https://www.youtube.com/watch?v=ZTnwg3qCdVM) · The Cyber Mentors, a long course run on a practice machine
- Video: [Linux Red Team Privilege Escalation Techniques](https://www.youtube.com/watch?v=w2rElXYV2Fs) · HackerSploit's walkthrough in a lab setting
- Docs: [GTFOBins](https://gtfobins.github.io/) · the reference for how ordinary programs can be abused under sudo or SUID, useful for auditing your own rules
- Docs: [sudoers(5)](https://man7.org/linux/man-pages/man5/sudoers.5.html) · the policy syntax and its safe options
- Article: [MITRE ATT&CK: Privilege Escalation](https://attack.mitre.org/tactics/TA0004/) · every technique with mitigations and detections
- Lab: [TryHackMe](https://tryhackme.com/) · guided rooms on Linux and Windows escalation in isolated machines
:::

## Wrap-up

### Cheat sheet

| Task | Command or rule |
|---|---|
| Effective SSH config | `sshd -T`; first value wins; validate with `sshd -t` |
| Safe SSH baseline | `PermitRootLogin no`, `PasswordAuthentication no`, `MaxAuthTries 3` |
| Validate a sudoers file | `visudo -c -f FILE` |
| Audit a host against CIS | Lynis or OpenSCAP with a CIS profile (not run here) |
| Decode capability bits | `capsh --decode=HEX`; read from `/proc/PID/status` |
| List file capabilities | `getcap -r / 2>/dev/null` |
| Find SUID and SGID files | `find / -xdev -type f \( -perm -4000 -o -perm -2000 \)` |
| Find world-writable dirs without sticky bit | `find / -xdev -type d -perm -0002 ! -perm -1000` |
| See a process's AppArmor profile | `cat /proc/PID/attr/current` |
| SELinux denial workflow | `ausearch -m avc`, check labels, `restorecon`, booleans, last resort `audit2allow` |
| Watch a file with auditd | `-w /etc/passwd -p wa -k identity` in `/etc/audit/rules.d/` |
| Detect tampering | File integrity baseline stored off the host, compare hashes and modes |
| Backups | 3-2-1-1-0, immutable copy, tested restore, separate credentials |
| Non-root container | Numeric `USER`, `--cap-drop ALL`, `--read-only`, `--security-opt no-new-privileges` |
| No secrets in images | Never `ENV` or `ARG` for secrets; inspect with `docker history` |
| Seccomp check | `grep Seccomp /proc/self/status` (2 means a filter is active) |
| Restricted pod | `runAsNonRoot`, `allowPrivilegeEscalation: false`, drop ALL, `RuntimeDefault` seccomp, read-only root |
| Kubernetes defaults to fix | Default-deny NetworkPolicy, encrypt Secrets at rest, no wildcard RBAC |
| IaC checks | Scan `.tf` in CI, evaluate the plan with policy, enforce at the platform |

### Practice

::: try
**1. Harden and verify an SSH config.** Given the file below, predict what `sshd -T` will report for `permitrootlogin`, `passwordauthentication` and `maxauthtries`. Then write the corrected file and check it with `sshd -t`. Explain why it behaves as it does.

```text
PermitRootLogin yes
PasswordAuthentication yes
PermitRootLogin no
MaxAuthTries 6
```
:::

?? Answer to 1
`permitrootlogin yes`, `passwordauthentication yes`, `maxauthtries 6`: OpenSSH uses the first value it finds, so the later `PermitRootLogin no` is ignored (I confirmed this with `sshd -T` on a scratch config and host key). The corrected file has one line per key: `PermitRootLogin no`, `PasswordAuthentication no`, `MaxAuthTries 3`. Check with `sshd -t -f FILE -h HOSTKEY` (exit status 0 means valid), and on a real server keep a second session open before reloading. In a drop-in directory, remember that the earliest file in alphabetical order wins.

::: try
**2. Build a file integrity monitor and test it.** Write a script that hashes every file in a directory into a JSON baseline and a second mode that reports new, deleted, modified and mode-changed files. Test it by making one of each change. Then say where you would store the baseline.
:::

?? A solution to 2
The `fim.py` program in the auditing topic is one solution: `snapshot()` walks the tree and records `sha256` and the permission bits; `check` compares the current snapshot with the saved one. My test run reported `NEW cron.d/evil`, `DELETED cron.d/job`, `MODIFIED passwd` and `MODE sshd_config 0o600 -> 0o666`, then `4 difference(s)` with exit status 1. Store the baseline on a different host, on read-only media or signed, so that an attacker who changes files cannot also rewrite the baseline. Mention the limits: you must pick which paths to watch, expect noise from legitimate updates, and it detects after the fact.

::: try
**3. Interview task: detect brute-force logins.** Given a syslog-style SSH log, write a script that alerts for any source IP with at least N failed logins in a sliding window of W seconds. Explain two ways to reduce false positives and one way to respond automatically.
:::

?? A solution to 3
See `bruteforce.py` in the auditing topic: parse lines matching `Failed password for ... from IP`, group timestamps by IP, slide a window and alert when the count reaches the threshold. On my synthetic log (documentation addresses only) the guesser with 14 failures in a minute alerted at threshold 5, and the colleague with 3 did not; at threshold 3 both alerted, which shows the trade-off. To cut false positives: raise the threshold or lengthen the window for known office ranges, ignore IPs that had a success shortly afterwards, or count distinct usernames per IP. Automatic response: add the IP to a firewall block list for a limited time (as fail2ban does), or require MFA or key-only access so that guessing is pointless. Note timestamps lack a year and time zone, so state the assumption.

::: try
**4. Review this pod.** A colleague shares a pod with `hostNetwork: true`, a `hostPath` mount of `/var/run`, and a container with `privileged: true` and no `USER`. List what is wrong, say what an attacker could do, and write the fixes. Then describe how you would stop such pods from being accepted in the cluster at all.
:::

?? A solution to 4
Problems: the host network namespace removes network isolation; a `hostPath` of `/var/run` can expose the container runtime socket, which would let a process start arbitrary containers as root on the node; `privileged: true` gives nearly all capabilities, device access and no seccomp or AppArmor, and running as root makes everything easier. Fixes: remove `hostNetwork` and `hostPath`; set `privileged: false`, `allowPrivilegeEscalation: false`, `runAsNonRoot: true` with a numeric `runAsUser`, `capabilities.drop: ["ALL"]`, `readOnlyRootFilesystem: true`, `seccompProfile: RuntimeDefault`, resource limits and `automountServiceAccountToken: false`. The toy `podcheck.py` reported ten findings on this shape of manifest and none on the fixed one. To stop it cluster-wide, label namespaces with Pod Security Admission `enforce: restricted`, and add a policy engine (Kyverno or Gatekeeper) for organisation-specific rules, plus RBAC so that few people can create pods in privileged namespaces.

::: try
**5. Restore drill.** Create a folder with three files, record SHA-256 checksums, archive it, overwrite the originals with random bytes, detect the change by entropy, then restore into a new folder and verify. Write down the time each step took and what your real RTO would be for a larger data set.
:::

?? A solution to 5
Steps used on the Mac: `shasum -a 256 * > manifest`, `tar -czf backup.tgz data`, overwrite with `os.urandom`, then run an entropy script (text scored about 4.0 bits per byte before and 7.95 after), extract into a fresh folder and run `shasum -a 256 -c manifest`, which printed `OK` for every file. For a real system, time the restore at scale (copy speed, decompression, rebuilding indexes), because that measured time, not the backup schedule, is your RTO. Keep one copy immutable or offline and restore to a clean environment with rotated credentials.

### What comes next

You can now harden a Linux host, explain how capabilities, SELinux, AppArmor and seccomp confine processes, audit and monitor for tampering, describe how Active Directory is attacked and defended, recognise malware persistence and detection, plan backups that survive ransomware, and review container, Kubernetes and Terraform configurations. The next section, **Cloud and data platform security**, applies all of this to the platforms a data engineer actually uses: identity and access in Google Cloud and other clouds, securing storage, warehouses and pipelines, managing secrets and keys, and the shared responsibility between you and the provider.
