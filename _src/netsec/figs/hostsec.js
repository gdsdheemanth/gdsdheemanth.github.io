Object.assign(FIGS, {
hostsec_layers:{ t:"Host defence in layers", cap:"No single control is enough. Each layer assumes the one before it can fail: patch and shrink, authenticate, confine, watch, and recover.", svg:S("hostsec1", 190, "Five layers of host defence from patching to recovery",
  B(20, 50, 130, 70, "sp", ["1 Reduce", "patch, remove"]) +
  B(170, 50, 130, 70, "sp", ["2 Authenticate", "keys, sudo"]) +
  B(320, 50, 130, 70, "st", ["3 Confine", "caps, MAC, seccomp"]) +
  B(470, 50, 130, 70, "ka", ["4 Watch", "audit, FIM, EDR"]) +
  B(620, 50, 130, 70, "okf", ["5 Recover", "tested backups"]) +
  A("hostsec1", "M150 85 L170 85") + A("hostsec1", "M300 85 L320 85") + A("hostsec1", "M450 85 L470 85") + A("hostsec1", "M600 85 L620 85") +
  T(385, 30, "If code runs here, what can it touch?", "b", "middle") +
  T(385, 160, "Attackers must get past every layer; defenders need only one to catch them.", "sm", "middle")) },

hostsec_syscall:{ t:"The checks behind one system call", cap:"A container process asks the kernel to do something. The request passes a seccomp filter, a capability check, the MAC policy and normal file permissions. Any layer can say no.", svg:S("hostsec2", 230, "A system call passes seccomp, capabilities, MAC and DAC checks before the kernel acts",
  B(20, 60, 110, 70, "fill", ["Process", "in container"]) +
  B(160, 60, 120, 70, "pr", ["seccomp", "allowed call?"]) +
  B(310, 60, 120, 70, "pr", ["Capability", "CAP_* held?"]) +
  B(460, 60, 120, 70, "pr", ["MAC policy", "SELinux/AppArmor"]) +
  B(610, 60, 140, 70, "pr", ["DAC", "owner, mode bits"]) +
  A("hostsec2", "M130 95 L160 95") + A("hostsec2", "M280 95 L310 95") + A("hostsec2", "M430 95 L460 95") + A("hostsec2", "M580 95 L610 95") +
  T(380, 30, "Example: chown as root in a container", "b", "middle") +
  T(220, 160, "EPERM if dropped", "sm", "middle") + T(370, 160, "EPERM: no CAP_CHOWN", "sm", "middle") + T(520, 160, "docker-default", "sm", "middle") + T(680, 160, "file owner check", "sm", "middle") +
  T(380, 205, "Effective rights are the AND of all layers: MAC can only take access away.", "sm", "middle")) },

hostsec_k8s:{ t:"Kubernetes: where the controls sit", cap:"Requests to the API server pass authentication, RBAC and admission. Pods carry a security context and talk only as far as network policy allows. Secrets in etcd need encryption at rest.", svg:S("hostsec3", 290, "Kubernetes control points: RBAC, admission, security context, network policy and secrets",
  B(20, 100, 120, 60, "fill", ["User or CI", "kubectl"]) +
  B(190, 70, 190, 120, "st", ["API server", "1 authenticate", "2 RBAC allow?", "3 admission (PSA)"]) +
  B(430, 40, 150, 70, "sp", ["Pod A", "securityContext"]) +
  B(430, 160, 150, 70, "sp", ["Pod B", "securityContext"]) +
  B(630, 100, 120, 70, "ka", ["etcd", "Secrets at rest"]) +
  A("hostsec3", "M140 130 L190 130") + A("hostsec3", "M380 100 L430 75") + A("hostsec3", "M380 160 L430 195") + A("hostsec3", "M380 130 L630 135", "dash") +
  A("hostsec3", "M505 110 L505 160", "acc") + T(520, 140, "NetworkPolicy", "sm") +
  T(385, 25, "Control plane decides; node enforces", "b", "middle") +
  T(385, 275, "Default: all pods can reach each other. Add default-deny, then allow.", "sm", "middle")) },

hostsec_backup:{ t:"3-2-1-1-0 backups", cap:"Three copies, on two kinds of storage, one off-site, one of them offline or immutable, and zero errors when you test the restore.", svg:S("hostsec4", 240, "Production data with a local copy, an off-site copy and an immutable copy, then a restore test",
  B(20, 90, 140, 70, "fill", ["Production", "copy 1"]) +
  B(230, 40, 170, 70, "sp", ["Local backup", "copy 2, other media"]) +
  B(230, 140, 170, 70, "sp", ["Off-site copy", "copy 3, other region"]) +
  B(470, 90, 140, 70, "okf", ["Immutable", "lock until date"]) +
  B(650, 90, 100, 70, "ka", ["Restore", "drill, 0 errors"]) +
  A("hostsec4", "M160 115 L230 75") + A("hostsec4", "M160 135 L230 175") + A("hostsec4", "M400 75 L470 110") + A("hostsec4", "M400 175 L470 140") + A("hostsec4", "M610 125 L650 125") +
  T(385, 25, "Attackers delete reachable backups first", "b", "middle") +
  T(385, 228, "Separate credentials for the backup system.", "sm", "middle")) },
});
