Object.assign(FIGS, {
osintro_layers:{ t:"The layers of a computer", cap:"Programs never touch the hardware. Everything they do passes through the system call interface into the kernel, and only the kernel drives the devices.", svg:S("osintro1", 330, "Layers from user programs through system calls and the kernel to hardware",
  T(20, 22, "User space (unprivileged)", "sm") +
  B(20, 32, 220, 52, "sp", ["Your programs", "Python, Spark, Postgres"]) +
  B(270, 32, 220, 52, "sp", ["Shell and tools", "bash, ls, ps"]) +
  B(520, 32, 220, 52, "sp", ["C library", "glibc, musl, libSystem"]) +
  B(20, 96, 720, 28, "fill", ["System call interface: the only door into the kernel"]) +
  B(20, 134, 720, 110, "box", []) +
  T(34, 152, "Kernel space (privileged)", "b") +
  B(32, 164, 132, 66, "st", ["Scheduler", "who runs on a CPU"]) +
  B(174, 164, 132, 66, "st", ["Memory manager", "pages, mappings"]) +
  B(316, 164, 132, 66, "st", ["File systems", "files, caches"]) +
  B(458, 164, 132, 66, "st", ["Network stack", "TCP/IP, sockets"]) +
  B(600, 164, 132, 66, "st", ["Drivers", "disk, NIC, GPU"]) +
  A("osintro1", "M380 246 L380 268") +
  B(20, 272, 165, 44, "fill", ["CPU and caches"]) +
  B(205, 272, 165, 44, "fill", ["RAM"]) +
  B(390, 272, 165, 44, "fill", ["Disks and SSDs"]) +
  B(575, 272, 165, 44, "fill", ["Network cards"])) },

osintro_hierarchy:{ t:"The memory and storage hierarchy", cap:"Each step down is bigger, cheaper per byte and slower. The bars are not to scale; the times are typical orders of magnitude.", svg:S("osintro2", 330, "Memory hierarchy from registers to spinning disk with typical latencies",
  B(20, 10, 110, 34, "fill", ["Registers"]) + T(144, 32, "under 1 ns (about one clock cycle)", "sm") +
  B(20, 55, 150, 34, "fill", ["L1 cache"]) + T(184, 77, "about 1 ns, tens of KB per core", "sm") +
  B(20, 100, 200, 34, "fill", ["L2 / L3 cache"]) + T(234, 122, "about 4 to 15 ns, MBs shared", "sm") +
  B(20, 145, 270, 34, "sp", ["RAM"]) + T(304, 167, "about 80 to 100 ns, GBs", "sm") +
  B(20, 190, 350, 34, "st", ["NVMe SSD"]) + T(384, 212, "about 20 to 100 microseconds, TBs", "sm") +
  B(20, 235, 440, 34, "st", ["Data centre network round trip"]) + T(474, 257, "about 0.5 ms", "sm") +
  B(20, 280, 530, 34, "st", ["Spinning disk seek"]) + T(564, 302, "about 5 to 10 ms", "sm")) },

osintro_syscall:{ t:"What happens on a system call", cap:"A system call is a controlled jump from user mode into the kernel and back. The CPU flips its privilege level on the way in and out.", svg:S("osintro3", 330, "A write system call moving from user mode into the kernel and back",
  B(10, 14, 740, 116, "box", []) + T(22, 34, "User mode", "b") +
  B(10, 160, 740, 116, "box", []) + T(22, 180, "Kernel mode", "b") +
  B(40, 50, 170, 60, "sp", ["1. Your code", "write(1, buf, n)"]) +
  B(250, 50, 170, 60, "sp", ["2. libc wrapper", "number in a register"]) +
  B(460, 50, 170, 60, "ok" + "f", ["5. Back in user mode", "result in a register"]) +
  A("osintro3", "M210 80 L248 80") +
  A("osintro3", "M335 112 L335 196", "acc") +
  T(345, 150, "syscall / svc", "sm") +
  B(250, 198, 170, 60, "st", ["3. Trap into kernel", "saves user state"]) +
  B(460, 198, 170, 60, "st", ["4. Kernel does work", "checks fd, copies"]) +
  A("osintro3", "M420 228 L458 228") +
  A("osintro3", "M545 196 L545 112", "acc") +
  T(555, 150, "return (sysret / eret)", "sm") +
  T(380, 308, "The kernel never trusts arguments: it validates every descriptor and pointer.", "sm", "middle")) },

osintro_designs:{ t:"Three kernel designs", cap:"The same services live in different places. Monolithic and hybrid kernels keep them in one privileged address space; a microkernel pushes most of them out to user space.", svg:S("osintro4", 330, "Monolithic, microkernel and hybrid kernel structure compared",
  T(135, 20, "Monolithic", "b", "middle") + T(380, 20, "Microkernel", "b", "middle") + T(625, 20, "Hybrid", "b", "middle") +
  B(20, 34, 230, 50, "sp", ["Applications"]) +
  B(20, 104, 230, 156, "st", ["One big kernel", "scheduler, memory, files,", "network and drivers", "in one address space"]) +
  A("osintro4", "M135 86 L135 102") +
  B(265, 34, 70, 70, "sp", ["Apps"]) +
  B(345, 34, 70, 70, "sp", ["File", "server"]) +
  B(425, 34, 70, 70, "sp", ["Disk", "driver"]) +
  A("osintro4", "M380 106 L380 140", "acc") +
  T(390, 128, "messages (IPC)", "sm") +
  B(265, 144, 230, 116, "st", ["Tiny kernel", "scheduling, address spaces", "and message passing"]) +
  B(510, 34, 230, 50, "sp", ["Applications"]) +
  B(510, 104, 230, 156, "st", ["Hybrid kernel", "Mach core or NT executive", "plus BSD or Win32 layers", "and drivers, one space"]) +
  A("osintro4", "M625 86 L625 102") +
  T(135, 288, "Linux, FreeBSD", "sm", "middle") +
  T(380, 288, "Minix 3, QNX, seL4", "sm", "middle") +
  T(625, 288, "macOS (XNU), Windows NT", "sm", "middle")) },

osintro_boot:{ t:"From power button to login", cap:"Each stage finds the next one, loads it and hands over. Only init stays alive for the whole life of the machine.", svg:S("osintro5", 250, "Boot chain from firmware to bootloader, kernel, initramfs, init and login",
  B(20, 20, 108, 64, "fill", ["1 Firmware", "UEFI, POST"]) +
  B(150, 20, 108, 64, "fill", ["2 Bootloader", "GRUB"]) +
  B(280, 20, 108, 64, "st", ["3 Kernel", "vmlinuz"]) +
  B(410, 20, 108, 64, "st", ["4 initramfs", "early userland"]) +
  B(540, 20, 108, 64, "sp", ["5 init", "PID 1, systemd"]) +
  B(670, 20, 70, 64, "sp", ["6 Login"]) +
  A("osintro5", "M128 52 L148 52") + A("osintro5", "M258 52 L278 52") + A("osintro5", "M388 52 L408 52") +
  A("osintro5", "M518 52 L538 52") + A("osintro5", "M648 52 L668 52") +
  T(74, 112, "Flash on the", "sm", "middle") + T(74, 128, "motherboard", "sm", "middle") +
  T(204, 112, "EFI system", "sm", "middle") + T(204, 128, "partition (FAT)", "sm", "middle") +
  T(334, 112, "/boot/vmlinuz", "sm", "middle") + T(334, 128, "loaded into RAM", "sm", "middle") +
  T(464, 112, "optional: finds", "sm", "middle") + T(464, 128, "the real root", "sm", "middle") +
  T(594, 112, "/sbin/init", "sm", "middle") + T(594, 128, "starts services", "sm", "middle") +
  T(705, 112, "getty, SSH", "sm", "middle") + T(705, 128, "desktop", "sm", "middle") +
  T(380, 190, "Firmware and bootloader run before any OS exists. From stage 3 on, Linux is in charge.", "sm", "middle")) },
});
