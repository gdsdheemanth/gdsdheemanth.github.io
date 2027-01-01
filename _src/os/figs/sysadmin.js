Object.assign(FIGS, {
sysadmin_service:{ t:"What systemd does with a unit file", cap:"A unit file describes the service. systemd starts the process inside its own cgroup, sends its output to the journal, and restarts it on failure until the start limit is reached, after which the unit stays failed.", svg:S("sysadmin1", 270, "A unit file is read by systemd, which starts the process in a cgroup, logs its output to the journal and restarts it on failure until the start limit stops it",
  B(20, 40, 150, 56, "sp", ["Unit file", "/etc/systemd/system"]) +
  B(230, 40, 150, 56, "fill", ["systemd (PID 1)", "dependencies, order"]) +
  B(440, 40, 150, 56, "okf", ["Service process", "own cgroup, own user"]) +
  B(620, 40, 120, 56, "ka", ["journald", "one log per unit"]) +
  A("sysadmin1", "M170 68 L228 68") + A("sysadmin1", "M380 68 L438 68") + A("sysadmin1", "M590 68 L618 68") +
  T(200, 30, "read", "sm", "middle") + T(410, 30, "start", "sm", "middle") + T(605, 30, "stdout", "sm", "middle") +
  B(230, 160, 150, 56, "st", ["Restart=on-failure", "wait RestartSec"]) +
  A("sysadmin1", "M515 96 L515 128 L305 128 L305 158", "dash") +
  T(520, 124, "process exits non-zero", "sm") +
  A("sysadmin1", "M255 160 L255 98", "dash") +
  B(470, 160, 270, 56, "pr", ["Start limit reached", "failed until systemctl reset-failed"]) +
  A("sysadmin1", "M380 188 L468 188") + T(424, 180, "3 in 30 s", "sm", "middle") +
  T(20, 250, "In the demo the unit crashed after three ticks, restarted three times, then stayed failed.", "sm")) },

sysadmin_disk:{ t:"From a raw disk to a mounted directory", cap:"A new disk becomes usable in layers: partition table, file system, mount point, and an /etc/fstab line that repeats the mount at every boot. Each layer has a command that shows its state.", svg:S("sysadmin2", 250, "Layers from raw device to partition to file system to mount point, with the command that inspects each layer",
  B(20, 40, 140, 56, "sp", ["Raw device", "/dev/nvme1n1"]) +
  B(200, 40, 140, 56, "fill", ["Partition", "GPT table"]) +
  B(380, 40, 150, 56, "fill", ["File system", "ext4 or XFS + UUID"]) +
  B(570, 40, 170, 56, "okf", ["Mount point", "/data (a directory)"]) +
  A("sysadmin2", "M160 68 L198 68") + A("sysadmin2", "M340 68 L378 68") + A("sysadmin2", "M530 68 L568 68") +
  T(180, 30, "sfdisk", "mono", "middle") + T(360, 30, "mkfs", "mono", "middle") + T(550, 30, "mount", "mono", "middle") +
  T(90, 126, "lsblk", "mono", "middle") + T(270, 126, "sfdisk -l", "mono", "middle") + T(455, 126, "blkid", "mono", "middle") + T(655, 126, "findmnt, df -h", "mono", "middle") +
  B(380, 160, 360, 56, "ka", ["/etc/fstab: UUID=... /data ext4 defaults,nofail 0 2", "repeats the mount at boot; check with findmnt --verify"]) +
  A("sysadmin2", "M655 160 L655 98", "dash") +
  T(20, 190, "Grow later:", "b") + T(20, 210, "bigger volume, growpart, resize2fs / xfs_growfs", "sm")) },

sysadmin_boot:{ t:"The boot chain and where it breaks", cap:"Each stage hands over to the next, and each has its own typical failure. Where the messages stop tells you which stage to fix.", svg:S("sysadmin3", 300, "Boot stages from firmware to GRUB, kernel, initramfs and systemd, each with a typical failure below it",
  B(20, 40, 120, 56, "sp", ["Firmware", "UEFI, ESP"]) +
  B(170, 40, 120, 56, "fill", ["GRUB", "menu, cmdline"]) +
  B(320, 40, 120, 56, "fill", ["Kernel", "vmlinuz"]) +
  B(470, 40, 120, 56, "fill", ["initramfs", "find the root"]) +
  B(620, 40, 120, 56, "okf", ["systemd", "PID 1, fstab"]) +
  A("sysadmin3", "M140 68 L168 68") + A("sysadmin3", "M290 68 L318 68") + A("sysadmin3", "M440 68 L468 68") + A("sysadmin3", "M590 68 L618 68") +
  B(20, 150, 120, 70, "st", ["no bootable", "device"]) +
  B(170, 150, 120, 70, "st", ["grub rescue>", "fix: grub-install"]) +
  B(320, 150, 120, 70, "st", ["panic: cannot", "mount root"]) +
  B(470, 150, 120, 70, "st", ["(initramfs)", "fix: rebuild, UUID"]) +
  B(620, 150, 120, 70, "st", ["emergency mode", "fix: fstab, nofail"]) +
  A("sysadmin3", "M80 96 L80 148", "dash") + A("sysadmin3", "M230 96 L230 148", "dash") + A("sysadmin3", "M380 96 L380 148", "dash") + A("sysadmin3", "M530 96 L530 148", "dash") + A("sysadmin3", "M680 96 L680 148", "dash") +
  T(20, 260, "Tools: GRUB menu (e to edit), rescue.target, or a rescue instance with the volume mounted and chroot.", "sm") +
  T(20, 280, "Always run findmnt --verify before rebooting after an fstab edit.", "sm")) },

sysadmin_debug:{ t:"Debugging a host in order", cap:"Ask one question per layer, from the address up to the firewall. A timeout and a refusal point to different layers, so note which one you get.", svg:S("sysadmin4", 280, "Six checks in order: address, route, name lookup, listener, client connection, firewall, each with its command",
  B(20, 40, 105, 56, "sp", ["1 Address", "ip -br addr"]) +
  B(135, 40, 105, 56, "sp", ["2 Route", "ip route"]) +
  B(250, 40, 105, 56, "sp", ["3 Name", "getent hosts"]) +
  B(365, 40, 105, 56, "fill", ["4 Listener", "ss -tln"]) +
  B(480, 40, 125, 56, "fill", ["5 Connect", "curl -v host:port"]) +
  B(615, 40, 125, 56, "ka", ["6 Firewall", "nft list ruleset"]) +
  A("sysadmin4", "M125 68 L133 68") + A("sysadmin4", "M240 68 L248 68") + A("sysadmin4", "M355 68 L363 68") + A("sysadmin4", "M470 68 L478 68") + A("sysadmin4", "M605 68 L613 68") +
  B(20, 150, 330, 60, "okf", ["Connection refused", "host reached, nothing listens: check step 4"]) +
  B(410, 150, 330, 60, "pr", ["Timed out", "packets dropped: firewall, security group, route"]) +
  A("sysadmin4", "M540 96 L200 148", "dash") + A("sysadmin4", "M540 96 L575 148", "dash") +
  T(20, 250, "In the demo a drop rule on port 9000 turned a working curl (exit 0) into a timeout (exit 28).", "sm")) },
});
