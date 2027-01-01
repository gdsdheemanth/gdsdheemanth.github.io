Object.assign(FIGS, {
otheros_kernels:{ t:"Three kernel designs side by side", cap:"Linux is one monolithic kernel. Windows NT and macOS XNU are hybrids: layered kernels with services in kernel mode. XNU is Mach plus BSD plus the I/O Kit.", svc:0, svg:S("otheros1", 300, "Linux, Windows NT and macOS XNU kernel structure",
  T(130, 22, "Linux", "b", "middle") + T(380, 22, "Windows NT", "b", "middle") + T(630, 22, "macOS (XNU)", "b", "middle") +
  B(20, 36, 220, 40, "fill", ["Applications, libc"]) + B(270, 36, 220, 40, "fill", ["Applications, Win32 DLLs"]) + B(520, 36, 220, 40, "fill", ["Applications, libSystem"]) +
  B(270, 86, 220, 30, "sp", ["ntdll.dll (syscall stubs)"]) +
  B(20, 126, 220, 120, "ka", ["One kernel", "scheduler, VM, VFS, net", "drivers as modules", "/proc, cgroups, namespaces"]) +
  B(270, 126, 220, 120, "st", ["Executive (ntoskrnl)", "Object, I/O, memory, process", "managers, registry", "drivers (.sys), HAL below"]) +
  B(520, 126, 70, 120, "pr", ["Mach", "tasks", "ports", "VM"]) + B(595, 126, 70, 120, "sp", ["BSD", "POSIX", "net", "VFS"]) + B(670, 126, 70, 120, "okf", ["I/O Kit", "drivers"]) +
  T(130, 270, "syscalls: stable numbers", "sm", "middle") + T(380, 270, "syscalls: via DLLs only", "sm", "middle") + T(630, 270, "BSD calls + Mach traps", "sm", "middle") +
  A("otheros1", "M130 76 L130 124") + A("otheros1", "M380 76 L380 84") + A("otheros1", "M380 116 L380 124") + A("otheros1", "M630 76 L630 124")) },
otheros_wsl:{ t:"WSL2: a real Linux kernel in a lightweight VM", cap:"Windows runs a utility VM with a Microsoft-built Linux kernel. Your Linux files sit on an ext4 virtual disk; Windows drives are reached across a bridge, which is slower.", svg:S("otheros2", 260, "WSL2 architecture",
  B(20, 20, 720, 220, "fill", [" "]) + T(40, 42, "Windows host (NT kernel + hypervisor)", "b") +
  B(50, 62, 200, 60, "sp", ["Windows apps", "PowerShell, editors"]) +
  B(50, 150, 200, 60, "pr", ["NTFS drives (C:)"]) +
  B(330, 56, 380, 170, "ka", [" "]) + T(520, 78, "Lightweight utility VM", "b", "middle") +
  B(350, 100, 160, 50, "okf", ["Linux distro", "bash, Docker, Spark"]) + B(530, 100, 160, 50, "st", ["Linux kernel", "cgroups, namespaces"]) + B(350, 165, 340, 40, "box", ["ext4 virtual disk (fast for Linux files)"]) +
  A("otheros2", "M250 90 L328 120") + A("otheros2", "M250 180 L348 185", "dash") + T(290, 172, "/mnt/c (slow)", "sm", "middle")) },
otheros_isolation:{ t:"From shared kernel to almost no operating system", cap:"Isolation techniques arranged by how much operating system each one carries. The further right, the smaller and faster to start, and the less is on offer.", svg:S("otheros3", 270, "isolation spectrum",
  B(10, 40, 140, 150, "pr", ["Virtual machine", "own full kernel", "own drivers", "seconds to boot"]) + B(160, 40, 140, 150, "st", ["Micro-VM", "own small kernel", "fast boot"]) + B(310, 40, 140, 150, "ka", ["Unikernel", "app + library OS", "one address space"]) +
  B(460, 40, 140, 150, "sp", ["Container", "shares host kernel", "namespaces + cgroups"]) + B(610, 40, 140, 150, "okf", ["Wasm module", "sandboxed bytecode", "capabilities only"]) +
  A("otheros3", "M20 220 L740 220", "acc") + T(20, 245, "heavier, stronger boundary", "sm") + T(740, 245, "lighter, narrower interface", "sm", "end")) },
otheros_android:{ t:"Android: Linux kernel, Binder and app sandboxes", cap:"Each app runs as its own Linux user. To use a system service it sends a transaction through the Binder driver, which tells the service the caller's UID.", svg:S("otheros4", 280, "Android layers and Binder",
  B(20, 20, 160, 50, "fill", ["App A", "UID u0_a1"]) + B(200, 20, 160, 50, "fill", ["App B", "UID u0_a2"]) + B(480, 20, 260, 50, "sp", ["system_server", "location, activity manager"]) +
  B(20, 100, 340, 40, "st", ["Android Runtime (ART), Zygote forks apps"]) +
  B(20, 170, 720, 40, "ka", ["Binder driver: copies the transaction, attaches caller UID and PID"]) +
  B(20, 230, 720, 36, "box", ["Linux kernel + SELinux + seccomp + cgroups"]) +
  A("otheros4", "M100 70 L100 168") + A("otheros4", "M280 70 L280 168") + A("otheros4", "M610 168 L610 72"))},
});
