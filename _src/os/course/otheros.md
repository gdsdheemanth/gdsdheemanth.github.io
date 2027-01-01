This section steps outside Linux. It is written for a data engineer who now knows Linux well (the earlier sections) and who works on a Mac every day, meets Windows laptops and Windows servers at client sites, deploys to Android and iOS users through event pipelines, and sometimes hears words such as "RTOS", "unikernel", "WASI" or "mainframe" in a design meeting. You do not need to become an expert in any of these systems. You need a map: what each one is built from, how it differs from the Linux you know, and what to say when an interviewer asks for a comparison.

**What you will be able to do afterwards**

- Explain the structure of Windows (NT kernel, registry, services, handles) and of macOS (XNU, Mach, BSD, `launchd`, APFS), and say which Linux idea each one matches.
- Read a PowerShell pipeline, explain how it differs from a Unix text pipeline, and describe what WSL2 really is.
- Run Linux tools on a Mac or Windows laptop and know where the Linux kernel actually lives when you do.
- Compare Android and iOS (app sandbox, lifecycle, memory killing) and explain Binder in two sentences.
- Define "real-time", "hard deadline" and "tickless", and explain why Linux with a standard kernel is not a hard real-time system.
- Place containers, virtual machines, unikernels and WebAssembly on one line from "lots of shared kernel" to "almost no operating system".
- Explain why banks still run mainframes, and read a short JCL job.

**The big picture.** Every operating system in this section answers the same questions you met earlier: how are programs run as processes and threads, how is memory protected, how are files stored, how do programs talk to each other and to hardware, and who is allowed to do what. The answers differ because the goals differ. Windows wants to run any third-party application and driver from a huge market, so it has a rich object model and a stable user-level interface. macOS wants a polished desktop on Apple hardware, so it joins a Unix layer to a Mach core and wraps both in tight signing rules. Android and iOS add a strict sandbox and kill background apps to save battery. An RTOS trades features for predictable timing. Unikernels and WebAssembly ask whether a general operating system is needed at all. Mainframes put reliability and batch throughput first. Keep asking "what was this system optimised for?" and most of its design will make sense.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** Everything run in this section was run on an Apple silicon Mac (macOS 27, the Darwin kernel), or on a small Linux VM on that Mac. Windows, Android, iOS, RTOS, unikernel and mainframe commands are shown as text and each one is labelled **not run** in the prose next to it. Where a tiny program of my own could demonstrate the idea honestly, I wrote and ran it. Times in the examples will differ on your machine.

## Desktop and server operating systems

Three systems cover almost every desktop and server you will touch outside Linux: Windows, macOS and, through containers, Linux running inside both. Windows and macOS are not "Linux with a different skin". They come from different families (VMS-influenced NT on one side, Mach and BSD on the other), so the same word can mean different things. A "service" on Windows is not a `systemd` unit, and a Mac "kernel" is a hybrid of two older projects. This group gives you the internal structure of each and then shows how to work on them with the Linux habits you already have.

[[fig:otheros_kernels]]

### Windows architecture: the NT kernel, registry, services and processes

::: plain
Think of Windows as a large office building with strict floors. The ground floor (the **kernel**) is staffed by a few trusted workers who control the doors, the clocks and the mail room. Upstairs, every company (a **process**) gets its own locked office, and the workers hand each company a numbered key ring (**handles**) for the things it is allowed to touch: files, windows, timers, other offices. A central filing cabinet (the **registry**) holds every setting. A night-shift team (**services**) runs without anyone logged in. Linux has the same parts, but Windows gives them different names and a more uniform "everything is an object" feel.
:::

**What Windows is built from.** Modern desktop and server Windows is the **NT** family (NT stands for "New Technology"; it started in the early 1990s). Its kernel image is `ntoskrnl.exe`. Below it sits the **HAL** (hardware abstraction layer) that hides differences between motherboards. Above it sits a user-mode layer: `ntdll.dll` is the thin library that contains the system call stubs, and the familiar Win32 library (`kernel32.dll` and friends) calls into it. The design is usually called a **hybrid kernel**: a lot of services (the file system, the network stack, drivers) run in kernel mode like a monolithic kernel, but the code is organised in layers with message-passing interfaces like a microkernel. Do not spend interview time arguing labels; describe what runs in kernel mode and what does not.

Windows calls the parts of the kernel **executive components**: the **Object Manager** (names and tracks every kernel object), the **Process and Thread Manager**, the **Memory Manager**, the **I/O Manager** (which sends **I/O request packets**, IRPs, down a stack of drivers), the **Security Reference Monitor** and the **Configuration Manager** (which owns the registry).

| Idea | Linux | Windows |
|---|---|---|
| Kernel image | `vmlinuz`, loadable modules | `ntoskrnl.exe`, drivers (`.sys`) |
| System call interface | Stable syscall numbers | Not public: programs call documented Win32 functions in DLLs |
| Reference to an open resource | File descriptor (small integer) | **Handle** (per-process table entry, works for files, processes, events, mutexes, registry keys) |
| Creating a process | `fork()` then `exec()` | `CreateProcess()`: one call, new address space and program |
| Unit of scheduling | Thread (a task) | Thread; a process is only a container |
| Configuration | Text files in `/etc`, `/proc`, `/sys` | The **registry**, a hierarchical database of keys and values |
| Background daemons | `systemd` units | **Services**, managed by the Service Control Manager |
| Path style | `/usr/bin`, case-sensitive | `C:\Windows\System32`, case-insensitive by default, `\` separator |
| Executable format | ELF | PE (Portable Executable) |

**Processes and threads.** Windows has no `fork`. A process is created already pointing at an image file, with a fresh address space, and it starts with one thread. This is why porting shell scripts that fork a lot is slow on Windows. Each thread has a priority from 0 to 31: levels 1 to 15 are "variable" (the scheduler nudges them to keep the interface responsive), and 16 to 31 are the "real-time" class, which means *high priority*, not the hard-deadline meaning you will meet later in this section. The scheduler is a preemptive priority scheduler with time slices, so it resembles the priority part of Linux's design rather than the CFS or EEVDF fair-share idea.

**Handles.** A handle is an index into a table the kernel keeps for your process. Closing it with `CloseHandle` drops your reference; the kernel object (a process, a mutex, an event) is freed when the last reference goes. This is the same idea as a file descriptor, but handles cover many more object types, and they carry an **access mask** (which operations are allowed) chosen when the handle was created. A classic Windows problem, "I cannot delete this file, it is in use", means some process holds an open handle without sharing permission. The Sysinternals tool **Process Explorer** (or `handle.exe`) answers "who has this open?", much like `lsof` on Linux.

**The registry.** The registry is a tree stored in files called **hives**, with five well-known roots. The two you will use are `HKEY_LOCAL_MACHINE` (`HKLM`, settings for the whole computer, including every service) and `HKEY_CURRENT_USER` (`HKCU`, settings for the logged-in user). Values have types such as `REG_SZ` (string), `REG_DWORD` (32-bit number) and `REG_MULTI_SZ`. Where Linux scatters text files, Windows keeps one database with access control on every key.

**Services.** A **service** is a program that runs in the background, has no window, and can start at boot before any user logs in. The **Service Control Manager** (`services.exe`) reads the service definitions from the registry (under `HKLM\SYSTEM\CurrentControlSet\Services`) and starts, stops and restarts them. Many built-in services share one host process called `svchost.exe`, which is why Task Manager shows a dozen of them. Since Windows Vista, services run in **session 0**, which has no interactive desktop, so a service cannot pop up a dialog for the user.

The commands below are Windows commands, **not run** here (there is no Windows machine in this setup). They are the ones you would try first:

```text
tasklist /svc                      (processes and the services inside each svchost.exe)
sc query type= service state= all  (list services and their state)
reg query HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion /v ProgramFilesDir
handle.exe -p notepad              (Sysinternals: open handles of a process)
```

**Task Manager, Resource Monitor, Sysinternals.** Task Manager shows CPU, memory, disk and network per process, plus the **Details** tab where you can see PID, priority and handle counts (add columns). Resource Monitor (`resmon`) shows which process is touching which file or connection. The free **Sysinternals** suite from Microsoft (Process Explorer, Process Monitor, Autoruns, `handle`, `vmmap`, `PsExec`) is what Windows engineers use in place of `strace`, `lsof` and `top`. Process Monitor records every file, registry and network operation of a process, which makes it the closest match to `strace` for "what is this program doing?".

> **Pitfall:** Windows is case-insensitive but case-preserving on its usual file system (NTFS). A Git repository checked out on Windows can hide two files called `Readme.md` and `README.md` that collide. Containers and CI on Linux will then break. Keep file names lower-case and consistent, and note that WSL can mark folders case-sensitive.

::: deeper
**User mode and kernel mode, Windows style.** Just like Linux, the CPU runs user code in a restricted ring and kernel code in a privileged ring. A Win32 call such as `ReadFile` goes through `kernel32.dll` and `ntdll.dll`, which execute the processor's system call instruction with a service number; the kernel dispatches it to a function such as `NtReadFile`. Microsoft does not promise stable numbers between versions, so other programs must go through the DLLs. That is the opposite of Linux, where the syscall numbers are a public, stable contract (the reason static Go binaries run everywhere).

**IRQL.** Inside the kernel, Windows tracks an **interrupt request level** (IRQL) per processor. Code running at a high IRQL cannot be pre-empted by lower-level work, and it must not touch pageable memory (a page fault there would crash the system). It is the Windows equivalent of the rule "do not sleep in an interrupt handler" on Linux.

**Object namespace.** The Object Manager has a hierarchical namespace you can browse with Sysinternals `WinObj`: `\Device`, `\BaseNamedObjects`, `\KernelObjects`. The path `C:\file.txt` is really a symbolic link to `\Device\HarddiskVolume3\file.txt`. Knowing this helps when an error message shows a strange `\Device\...` path.

**Containers on Windows.** Windows has **job objects** (group processes and limit CPU, memory and handles, like cgroups), **silos** and a layered file system filter. Windows containers come in two forms: *process isolation*, which shares the host kernel (so the image's Windows build must match the host), and *Hyper-V isolation*, which puts each container in a tiny VM with its own kernel. Linux containers on a Windows laptop run inside a Linux VM (see the WSL topic), never directly on the NT kernel.

**Security model.** Every object has a **security descriptor** with a discretionary access control list (DACL). Users and groups are identified by **SIDs** (security identifiers), not small integers like UIDs. A logon produces an **access token** listing your SID, group SIDs and privileges; every process you start carries a copy. **UAC** (User Account Control) gives an administrator two tokens, a filtered one for daily work and a full one after consent. Root on Linux is one identity (UID 0); on Windows, power comes from privileges in the token (for example debug or load-driver) and from the SYSTEM account.

> **Interview:** "How does process creation differ between Linux and Windows?" On Linux, `fork` clones the calling process (copy-on-write) and `exec` replaces its program, so a shell can set up redirections between the two calls. Windows creates a process from an image in one `CreateProcess` call and passes the settings as parameters, so it has no fork. Fork is cheap on Linux thanks to copy-on-write; process creation on Windows is heavier, which is why Windows programs lean more on threads.

> **Interview:** "What is a handle?" A per-process reference to a kernel object, used instead of a raw pointer so that user code cannot touch kernel memory. It carries an access mask, it is duplicated into child processes only if marked inheritable, and the object lives until the last handle closes. The Linux parallel is the file descriptor, with more object types.
:::

::: check
?? What is the Windows registry, and what is its closest Linux counterpart?
It is a hierarchical database of keys and typed values (stored in hive files) that holds settings for the system, services, hardware and users, with access control on each key. Linux has no single equivalent: the role is spread across text files in `/etc`, user dotfiles, and kernel interfaces such as `/proc` and `/sys`.

?? Why can a Windows service not show a window to the logged-in user?
Since Windows Vista, services run in session 0, which is isolated from the interactive user sessions. A service has to talk to a helper process in the user's session if it needs a visible interface.

?? A file cannot be deleted because "it is in use". How do you find out why?
Some process holds a handle to it without delete sharing. Use Resource Monitor (the Associated Handles search), Process Explorer's handle search, or `handle.exe filename` from Sysinternals, then close the program or stop the service.
:::

::: resources
- Book: *Windows Internals* by Pavel Yosifovich, Alex Ionescu, Mark Russinovich and David Solomon · the standard deep reference (Part 1 covers what is above)
- Docs: [Processes and threads (Win32)](https://learn.microsoft.com/en-us/windows/win32/procthread/processes-and-threads) · Microsoft's own model of processes, threads, priorities and scheduling
- Docs: [Services (Win32)](https://learn.microsoft.com/en-us/windows/win32/services/services) · the Service Control Manager and the service lifecycle
- Docs: [Sysinternals suite](https://learn.microsoft.com/en-us/sysinternals/) · Process Explorer, Process Monitor, Autoruns and the rest, free from Microsoft
- Video: [Sysinternals Video Library](https://www.youtube.com/playlist?list=PL96F5PDvO1HHuVewlKWQDzzTUrhMm-wGS) · talks and tool walkthroughs, including Mark Russinovich
- Article: [Process Explorer](https://learn.microsoft.com/en-us/sysinternals/downloads/process-explorer) · what each column shows, and the handle and DLL views
- Docs: [Registry (Win32)](https://learn.microsoft.com/en-us/windows/win32/sysinfo/registry) · hives, keys, value types and the predefined roots
:::

### PowerShell and WSL2 for people who know Linux

::: plain
A Unix pipe passes a stream of plain text from one tool to the next, so every tool has to guess where the columns are. PowerShell passes **objects**: small records with named fields, so the next tool asks for "the memory field" by name. It is the difference between handing someone a printed table and handing them a spreadsheet. **WSL2** answers a different question: what if the Windows laptop simply contained a real Linux machine? It does: a lightweight virtual machine with a genuine Linux kernel, wired into Windows so that you can type `bash` in a terminal.
:::

**PowerShell in five ideas.** PowerShell is a shell and scripting language built on .NET. Modern PowerShell (`pwsh`, version 7 and later) also runs on macOS and Linux, so you can learn it on your own Mac. The Windows-only "Windows PowerShell 5.1" is the older edition that still ships with Windows.

1. **Cmdlets** are commands named `Verb-Noun`: `Get-Process`, `Stop-Service`, `Get-ChildItem`. The verb list is small and consistent, so guessing a name usually works.
2. **Pipelines carry objects.** `Get-Process` emits process objects with properties (`Name`, `Id`, `WorkingSet`, `CPU`). The next command receives those objects, not text.
3. **Selecting and filtering use property names.** `Where-Object` filters, `Sort-Object` orders, `Select-Object` picks fields, `ForEach-Object` does work per item; inside a script block `$_` is "the current object".
4. **Discoverability is built in.** `Get-Help Get-Process -Examples`, `Get-Command *service*`, and `Get-Member` (shows an object's properties and methods).
5. **Structured output is free.** `ConvertTo-Json`, `ConvertTo-Csv` and `Export-Csv` turn objects into data formats without any parsing.

Here is the same task in both styles, "the three biggest processes by memory". The PowerShell is **not run** (no `pwsh` on this Mac); the Unix line is a real command on Linux:

```text
# PowerShell (not run)
Get-Process | Sort-Object WorkingSet -Descending | Select-Object -First 3 Name, Id, WorkingSet

# Linux (procps)
ps -eo pid,comm,rss --sort=-rss | head -4
```

The Linux line works because `ps` has a built-in `--sort`. The moment you need "sum the memory of all processes called `java`", you start piping to `awk` and counting columns. In PowerShell it is `Get-Process java | Measure-Object WorkingSet -Sum`. The toy program below shows the idea behind an object pipeline in plain Python (it is a toy, not PowerShell): records keep their field names, so the filter and the sort refer to fields, and nothing is parsed.

```python
processes = [
    {"Name": "spark", "Id": 1, "WorkingSet": 900},
    {"Name": "shell", "Id": 2, "WorkingSet": 50},
    {"Name": "kafka", "Id": 3, "WorkingSet": 300},
]
big = [p for p in processes if p["WorkingSet"] > 100]      # Where-Object { $_.WorkingSet -gt 100 }
big.sort(key=lambda p: -p["WorkingSet"])                   # Sort-Object WorkingSet -Descending
print([(p["Name"], p["WorkingSet"]) for p in big])
# Output:
# [('spark', 900), ('kafka', 300)]
```

> **Tip:** You do not have to choose. `pwsh` runs on a Mac (`brew install powershell`, **not run** here), and on Windows you can use PowerShell for system administration and Git Bash or WSL for Unix tools. For data work, PowerShell's `ConvertFrom-Json` and `Import-Csv` are handy when you are stuck on a Windows server without Python.

**PowerShell versus Bash, the short table.**

| Need | Bash | PowerShell |
|---|---|---|
| List files | `ls -l` | `Get-ChildItem` (aliases `ls`, `dir`) |
| Search text | `grep -r pattern .` | `Select-String -Path * -Pattern pattern -Recurse` |
| Kill a process | `kill 1234` | `Stop-Process -Id 1234` |
| Environment variable | `$HOME`, `export X=1` | `$env:USERPROFILE`, `$env:X = "1"` |
| Condition | `[ -f file ]` | `Test-Path file` |
| Errors | exit codes, `set -e` | Exception records, `-ErrorAction Stop`, `try`/`catch` |

**What WSL2 is.** Windows Subsystem for Linux comes in two generations. **WSL1** (2016) translated Linux system calls into NT calls with no Linux kernel at all. It was fast on Windows files but never complete (no real `iptables`, incomplete `/proc`, no Docker). **WSL2** (2019) threw that away: it runs a **real Linux kernel**, built and shipped by Microsoft, inside a lightweight utility virtual machine managed by Windows' hypervisor. Your distribution (Ubuntu, Debian and others) lives in a virtual disk formatted as ext4. Windows starts the VM when needed and shuts it down when idle.

[[fig:otheros_wsl]]

What this means in practice:

- **Full Linux compatibility:** Docker, `systemd` (now supported in WSL), cgroups and namespaces work, since it is a real kernel.
- **Two file systems with a border between them.** Your Linux files are fast inside `~` (the ext4 disk). Windows drives appear under `/mnt/c`, but each access crosses a network-like bridge and is much slower. Keep your code inside the Linux side when you work in WSL, and reach it from Windows through `\\wsl$\` or `\\wsl.localhost\`.
- **Memory is taken from Windows** as the VM needs it, and it is limited by a `.wslconfig` file (for example a `memory=8GB` cap), so a large Spark test can starve the host if you do not set a limit.
- **Networking:** the VM has its own virtual network. Recent versions support a "mirrored" mode that shares the host's network identity; which mode you get depends on the Windows build and settings.

These are the usual commands, **not run** here (they need Windows):

```text
wsl --install                 (enable the feature and install the default distribution)
wsl -l -v                     (list distributions and whether each is WSL 1 or 2)
wsl --shutdown                (stop the utility VM and free its memory)
wsl --set-version Ubuntu 2    (convert a distribution)
```

> **Pitfall:** A Windows editor that writes CRLF line endings into a shell script makes Linux fail with `bad interpreter` or `\r: command not found`. Configure Git (`core.autocrlf` or `.gitattributes`) and store scripts with LF endings.

::: deeper
**Why WSL2 needs virtualisation.** The lightweight VM depends on the hardware virtualisation features of the CPU and on Microsoft's hypervisor. This is also the mechanism that Docker Desktop on Windows uses: containers run in Linux, Linux runs in a VM, and the Windows side only forwards ports and files. If someone says "Docker on Windows is not native", they mean that.

**Interop.** From inside WSL you can run Windows programs (`notepad.exe`, `explorer.exe .`) and pipe their output into Linux tools; from Windows you can run `wsl ls -l`. Both directions are a translation layer over sockets, not a shared kernel. File permissions on `/mnt/c` are synthesised from Windows ACLs via mount options (`metadata`), which is why `chmod` may appear to do nothing there.

**PowerShell remoting and execution policy.** Windows restricts running script files by default through an **execution policy** (for example `RemoteSigned`). It is a safety net against accidental double-clicks, not a security boundary, because a user can bypass it. PowerShell also supports remoting over WS-Man or SSH (`Enter-PSSession`, `Invoke-Command`) to manage many servers at once.

> **Interview:** "WSL1 versus WSL2?" WSL1 is a translation layer: Linux system calls are mapped onto the NT kernel with no Linux kernel involved; file access to Windows drives is fast but compatibility is partial. WSL2 runs an actual Linux kernel in a lightweight VM with an ext4 virtual disk, so compatibility is complete (containers, cgroups, `iptables`) and Linux file I/O is fast, but cross-boundary file access (`/mnt/c`) is slower and the VM has its own memory and network.

> **Interview:** "Why does PowerShell not need `awk` the way Bash does?" Because its pipeline passes typed .NET objects with named properties instead of text, so filtering, sorting and formatting refer to properties, not to character positions.
:::

::: check
?? What flows through a PowerShell pipeline, and why does that matter?
Objects (typed records with properties and methods), not text. The next cmdlet can use a property by name (`$_.WorkingSet`), so you avoid column-splitting with `cut` or `awk`, and the output stays correct when formatting changes.

?? Where should you keep your source code when developing inside WSL2, and why?
On the Linux file system (for example under your Linux home directory). Access there is native ext4 inside the VM. Files under `/mnt/c` cross the Windows/Linux boundary, which makes tools that touch many small files (`git status`, `npm install`, Spark builds) much slower.

?? Is there a real Linux kernel in WSL2? And in WSL1?
Yes in WSL2: a Microsoft-built Linux kernel in a lightweight virtual machine. No in WSL1, which translates Linux system calls to Windows ones.
:::

::: resources
- Docs: [What is the Windows Subsystem for Linux?](https://learn.microsoft.com/en-us/windows/wsl/about) · overview, install and first steps
- Docs: [Comparing WSL 1 and WSL 2](https://learn.microsoft.com/en-us/windows/wsl/compare-versions) · the official table of differences, file performance and system calls
- Docs: [Advanced settings configuration in WSL](https://learn.microsoft.com/en-us/windows/wsl/wsl-config) · `.wslconfig` (memory, processors) and `wsl.conf`
- Docs: [PowerShell 101](https://learn.microsoft.com/en-us/powershell/scripting/learn/ps101/00-introduction) · free book-style course on cmdlets, the pipeline and objects
- Article: [What is PowerShell?](https://learn.microsoft.com/en-us/powershell/scripting/overview) · official overview: cmdlets, the object pipeline and cross-platform support
- Video: [Windows Subsystem for Linux: your enterprise-ready multitool](https://www.youtube.com/watch?v=3cIFHrJX0gg) · a talk with members of the WSL team about the architecture
- Repo: [microsoft/WSL](https://github.com/microsoft/WSL) · issue tracker and release notes, useful when something breaks
:::

### macOS: XNU, Mach, launchd, Apple silicon and APFS

::: plain
macOS is a sandwich. The bottom slice is **Mach**, a small core from a university research project that knows about tasks, threads, memory and messages. The top slice is **BSD**, the Unix layer that gives you processes with PIDs, files, sockets and the commands you type. Together with a driver framework they form one kernel called **XNU**. Above that, Apple adds its own start-up manager (`launchd`), a copy-on-write file system (APFS) and heavy code-signing rules. That is why your Mac feels like Linux in the terminal (you have `ls`, `ps`, `fork`) but not underneath (no `/proc`, no `systemd`, no cgroups).
:::

**XNU.** The macOS kernel, **XNU** ("X is Not Unix"), is part of the open-source **Darwin** system, whose source Apple publishes. It combines three parts in one kernel address space:

1. **Mach**: tasks and threads, virtual memory, scheduling and **ports** (one-way message queues, the basis of inter-process communication).
2. **BSD**: the POSIX layer: process IDs, signals, users, the VFS (virtual file system), the TCP/IP stack and system calls.
3. **I/O Kit**: the object-oriented driver framework (newer drivers run in user space as **DriverKit** extensions).

A system call on macOS is either a BSD call (for example `read`) or a Mach trap (for example `mach_msg`). The same process has a BSD view (a PID) and a Mach view (a task port). The program below looks at both. It uses the Mach APIs to ask the kernel about its own task; compile it with plain `clang` (it only runs on macOS):

```c
#include <stdio.h>
#include <unistd.h>
#include <mach/mach.h>
#include <mach/mach_time.h>

int main(void) {
    printf("BSD pid: %s\n", getpid() > 1 ? "> 1" : "1");
    mach_port_t self = mach_task_self();
    printf("task port is a small integer name: %s\n", self != MACH_PORT_NULL ? "valid" : "null");

    mach_task_basic_info_data_t info;
    mach_msg_type_number_t cnt = MACH_TASK_BASIC_INFO_COUNT;
    kern_return_t kr = task_info(self, MACH_TASK_BASIC_INFO, (task_info_t)&info, &cnt);
    printf("task_info: %s, resident > 0: %d, virtual > resident: %d\n",
           mach_error_string(kr), info.resident_size > 0, info.virtual_size > info.resident_size);

    mach_port_t p;
    kr = mach_port_allocate(self, MACH_PORT_RIGHT_RECEIVE, &p);
    printf("allocate receive right: %s\n", mach_error_string(kr));
    mach_port_deallocate(self, p);

    mach_timebase_info_data_t tb;
    mach_timebase_info(&tb);
    printf("timebase numer/denom: %u/%u\n", tb.numer, tb.denom);

    vm_size_t ps; host_page_size(mach_host_self(), &ps);
    printf("page size via Mach: %lu\n", (unsigned long)ps);

    thread_act_array_t th; mach_msg_type_number_t n;
    task_threads(self, &th, &n);
    printf("threads in task: %u\n", n);
    return 0;
}
// Output (clang -Wall -o t1 t1.c && ./t1):
// BSD pid: > 1
// task port is a small integer name: valid
// task_info: (os/kern) successful, resident > 0: 1, virtual > resident: 1
// allocate receive right: (os/kern) successful
// timebase numer/denom: 125/3
// page size via Mach: 16384
// threads in task: 1
```

Three facts fall out of the output. First, a Mach **port** is created with `mach_port_allocate`: a "receive right" is the ability to read messages from that queue, and other tasks can be handed a "send right". Second, the page size is **16 KiB** on this Apple silicon Mac, not the 4 KiB you know from x86 Linux (`sysctl hw.pagesize` agrees). Third, the time unit from `mach_absolute_time` needs the `numer/denom` ratio to become nanoseconds (125/3 here; on Intel Macs it is 1/1).

> **Pitfall:** Code that assumes a 4 KiB page (alignment, `mmap` sizes, database page tuning) can misbehave on Apple silicon Macs. Use `sysconf(_SC_PAGESIZE)` (or `getpagesize()`), never a hard-coded 4096. Linux on arm64 can also use 16 KiB or 64 KiB pages, depending on the kernel build.

**`launchd`: PID 1 and much more.** On macOS the first process is `launchd`. Confirm it with `ps -o pid,ppid,comm -p 1`:

```text
  PID  PPID COMM
    1     0 /sbin/launchd
```

It plays the roles of `init`, `systemd`, `cron`, `inetd` and a service registry at once. Jobs are described in **property list** (plist) XML files in these folders: `/System/Library/LaunchDaemons` and `/Library/LaunchDaemons` (system daemons, run as root at boot), `/Library/LaunchAgents` and `~/Library/LaunchAgents` (agents, run in a user's login session). You control them with `launchctl`. The example below creates a harmless agent in a scratch folder, loads it into the current user's GUI domain, inspects it and removes it. I ran it; the user number is replaced by `$(id -u)` in the commands, and it appears in the output as `gui/501` (a default first-user id, not private):

```bash
plutil -lint com.example.otheros.plist
launchctl bootstrap gui/$(id -u) /tmp/oscheck/otheros/com.example.otheros.plist
sleep 1; cat /tmp/oscheck/otheros/out.log
launchctl list | awk 'NR==1 || /com.example.otheros/'
launchctl print gui/$(id -u)/com.example.otheros
launchctl bootout gui/$(id -u)/com.example.otheros
```

The plist contains `Label`, `ProgramArguments` (a `/bin/sh -c "echo hello from launchd; sleep 300"`), `RunAtLoad` and `StandardOutPath`. Output:

```text
com.example.otheros.plist: OK
hello from launchd
PID     Status  Label
50842   0       com.example.otheros
    type = LaunchAgent
    state = running
    program = /bin/sh
    domain = gui/501 [100020]
    runs = 1
    pid = 50842
    properties = runatload | inferred program
```

(I kept the relevant lines of the long `launchctl print` output and removed the path lines, which contain a home folder.) After `bootout` the label was gone from `launchctl list`. The older commands `launchctl load` and `unload` still work but are deprecated in favour of `bootstrap` and `bootout`. The idea of **domains** is the useful part: `system` (boot-time daemons), `gui/<uid>` (one logged-in user's graphical session) and `user/<uid>`. Compared with `systemd`, `launchd` has no dependency ordering between jobs. Jobs are expected to start whenever they like and to look up the others through the Mach bootstrap service when needed. Many system services start lazily on demand (on this Mac `launchctl print system` listed several hundred services), when the first message arrives on their port.

**Apple silicon.** Current Macs use Arm-based chips (M-series) with a **unified memory** design: the CPU, GPU and Neural Engine share one pool of memory, so a GPU task does not copy data across a PCIe bus. The chips mix **performance** and **efficiency** cores; the kernel places threads using a **quality-of-service** class (`QOS_CLASS_USER_INTERACTIVE` down to `BACKGROUND`), which you set per thread or queue. `sysctl machdep.cpu.brand_string hw.ncpu hw.memsize` reads the chip name, core count and memory on your own Mac. For old Intel programs, **Rosetta 2** translates x86-64 code to Arm at install or run time (it is an optional install; on this Mac it was not installed, and `arch -x86_64 true` failed with `Bad CPU type in executable`, which is exactly what it prints when Rosetta is missing).

**APFS.** The Apple File System is the default on every modern Mac. It is a **copy-on-write** file system (like Btrfs or ZFS) with cheap **snapshots**, strong encryption per volume and **space sharing**: several volumes live in one container and share free space. The system itself sits on a **sealed, read-only system volume**, verified by a cryptographic seal; you can see it with `mount | grep ' / '`, which reported `(apfs, sealed, local, read-only, journaled)` on this Mac. **System Integrity Protection** (SIP, `csrutil status` said "enabled") stops even root from changing protected system files.

The clone feature is easy to demonstrate. I created a 200 MB file and compared free space after an APFS clone (`cp -c`) and after a normal copy:

```bash
df -k . | awk 'NR==2{print "free KB", $4}'      # before
cp -c big.bin clone.bin                          # clone: shares the data blocks
df -k . | awk 'NR==2{print "free KB", $4}'      # after clone
cp big.bin copy.bin                              # real copy
df -k . | awk 'NR==2{print "free KB", $4}'      # after copy
# free KB 273766856
# free KB 273776952   <- no space used (the number moved by noise from other activity)
# free KB 273572060   <- about 200 MB less (204,892 KB)
```

The clone took no space (free space even rose slightly from background activity), while the ordinary copy used about 200 MB. Both files report 209,715,200 bytes in `ls -l`. Cloning is also why `cp -c` of a big dataset is instant on a Mac, and why `du` can over-count on APFS.

**Working with Linux tools on a Mac.** Your Mac has BSD versions of `sed`, `date`, `ps`, `find` and friends. Their flags differ from the GNU ones that Linux scripts expect (`sed -i ''` needs an empty suffix on macOS, `date -d` does not exist, `ps --sort` does not exist, `readlink -f` is missing on older systems). Homebrew installs the GNU versions as `gsed`, `gdate`, `gfind` (or with a `gnubin` path). For a **real Linux kernel**, for containers, `epoll`, cgroups, namespaces or `perf`, you run a Linux virtual machine:

| Tool | What it gives you | Notes |
|---|---|---|
| Docker Desktop | Containers via a hidden Linux VM | Licence terms apply to larger companies |
| Colima | Containers through a small Lima VM | Free and open source, command line |
| Lima | General Linux VMs with file sharing | Colima is built on it; supports several distributions |
| Multipass | Ubuntu VMs by one command | Canonical's tool |
| Cloud VM | A real Linux server | Cheap by the hour |

The next check ran in the Linux VM that this guide's author uses behind Docker, through `colima ssh`:

```bash
uname -srm     # on the Mac:       Darwin 27.0.0 arm64
colima ssh -- uname -srm
# Linux 6.8.0-117-generic aarch64
```

The container on your Mac is a **Linux** process, and its kernel is in that VM: the Mac kernel sees only the VM as one process. This has three consequences: a Docker image must match the VM's architecture (arm64 on Apple silicon unless emulated), file sharing from the Mac into the VM is slower than a native disk, and the VM has a fixed memory and CPU allowance that you set.

> **Tip:** When a shell script works on your Mac and fails in a Linux container (or the reverse), suspect BSD versus GNU tools first: `sed -i`, `grep -P`, `date -d`, `xargs -r`, `readlink -f`, `stat -c`, `sort -V`, and a different default shell (`zsh` on the Mac; `bash` or `dash` on Linux).

::: deeper
**Hybrid kernel, in detail.** Mach was designed as a microkernel, where file systems and drivers would live in user space and talk to the kernel with messages. In XNU, Apple merged the BSD code into the Mach address space for speed, so a BSD system call does not need a Mach message. You get Mach's abstractions with the cost profile of a monolithic kernel. The newer direction is the reverse: moving drivers (DriverKit) and file system code out of the kernel for safety.

**Mach ports and XPC.** Most macOS services talk over Mach ports. Apps normally use **XPC**, a higher-level framework that runs a service in its own process with its own sandbox. That structure is why one crashed helper does not bring down the app. The "bootstrap server" (inside `launchd`) is a name service: a process asks for `com.example.thing` and receives a send right to the port.

**`fsync` does not mean "on disk" on macOS.** `fsync(fd)` on macOS pushes data to the drive but the drive may keep it in its volatile cache. For durability, Apple documents `fcntl(fd, F_FULLFSYNC)`, which asks the drive to flush its cache. It is much slower, and databases (SQLite, PostgreSQL) use it on macOS. A small program measured both on this Mac (200 calls each, 1-byte writes to a temporary file, two runs):

```c
#include <stdio.h>
#include <fcntl.h>
#include <unistd.h>
#include <time.h>
static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + t.tv_nsec / 1e9; }
int main(void) {
    int fd = open("/tmp/oscheck/otheros/sync.dat", O_CREAT | O_WRONLY | O_TRUNC, 0600);
    enum { N = 200 };
    double t0 = now();
    for (int i = 0; i < N; i++) { write(fd, "x", 1); fsync(fd); }
    double t1 = now();
#ifdef F_FULLFSYNC
    for (int i = 0; i < N; i++) { write(fd, "x", 1); fcntl(fd, F_FULLFSYNC); }
#endif
    double t2 = now();
    printf("fsync:        %.3f ms per call\n", (t1 - t0) * 1000 / N);
    printf("F_FULLFSYNC:  %.3f ms per call\n", (t2 - t1) * 1000 / N);
    close(fd); unlink("/tmp/oscheck/otheros/sync.dat");
}
// Output, run 1:  fsync 0.034 ms,  F_FULLFSYNC 1.337 ms
// Output, run 2:  fsync 0.029 ms,  F_FULLFSYNC 1.219 ms
```

`fsync` was about forty times cheaper. That gap is the cost of really reaching durable storage. On Linux, `fsync` itself flushes the device cache (when the file system uses barriers), so there is no `F_FULLFSYNC`; the C guard `#ifdef F_FULLFSYNC` in the program makes it compile on both.

**Kernel extensions and security.** Apple has been removing third-party kernel extensions in favour of user-space **system extensions** (DriverKit, EndpointSecurity, NetworkExtension). Programs must be **code-signed**, and **Gatekeeper** and notarisation check downloaded apps. `codesign -dv /bin/ls` shows identifier `com.apple.ls` and a universal (multi-architecture) binary format: Apple's binaries are "fat" Mach-O files holding code for several CPU types.

**Memory.** macOS compresses inactive memory before it swaps (`vm_stat` lists "Pages stored in compressor"), and a **jetsam** mechanism kills processes under memory pressure, the mobile-style relative of the Linux OOM killer. "Memory pressure" in Activity Monitor is a better health signal than "free memory", which is nearly always small on purpose.

> **Interview:** "Is macOS Linux? What is XNU?" No. macOS is a certified Unix (Darwin) built on XNU, a hybrid kernel that combines the Mach microkernel (tasks, threads, virtual memory, ports for IPC), a BSD layer (POSIX processes, files, sockets, the network stack) and the I/O Kit driver framework. It looks like Linux at the shell because both follow POSIX, but it has no `/proc`, cgroups, namespaces or `epoll` (it has `kqueue`), and it starts services with `launchd`, not `systemd`.

> **Interview:** "Why can't Docker use the Mac kernel?" Containers use Linux kernel features (namespaces, cgroups). macOS has neither, so Docker Desktop, Colima and similar tools run a small Linux VM and place the containers inside it.
:::

::: check
?? What are the parts of XNU?
Mach (tasks, threads, virtual memory, message-passing ports and scheduling), a BSD layer (POSIX process model, file systems, networking, syscalls) and I/O Kit (driver framework, with DriverKit in user space).

?? Which macOS program starts and supervises system services, and how does it differ from `systemd`?
`launchd`, PID 1. It reads plists, handles daemons and per-user agents, launches on demand through Mach ports, and is controlled with `launchctl`. Unlike `systemd`, it has no unit dependency ordering, no cgroups, and no journal of its own (logging is the unified log).

?? You `cp` a 50 GB dataset on an APFS Mac and it takes minutes. How could it be instant?
Use `cp -c` to make an APFS clone. The copy shares the data blocks with the original until one of them is modified (copy-on-write), so it finishes at once and uses almost no extra space.
:::

::: resources
- Repo: [apple-oss-distributions/xnu](https://github.com/apple-oss-distributions/xnu) · the kernel source, readable C
- Docs: [Kernel architecture overview (Apple Archive)](https://developer.apple.com/library/archive/documentation/Darwin/Conceptual/KernelProgramming/Architecture/Architecture.html) · Mach, BSD and I/O Kit from Apple's own guide
- Docs: [Daemons and services programming guide](https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/Introduction.html) · `launchd`, plists and the agent and daemon folders
- Video: [Inside the Mac OS X Kernel (24C3)](https://www.youtube.com/watch?v=zZC8JyAhle8) · classic talk that separates the myths about XNU from the facts
- Article: [Rosetta translation environment](https://developer.apple.com/documentation/apple-silicon/about-the-rosetta-translation-environment) · how Intel code runs on Apple silicon
- Docs: [Apple File System Reference](https://developer.apple.com/support/downloads/Apple-File-System-Reference.pdf) · the on-disk format, clones and snapshots
- Article: [Lima documentation](https://lima-vm.io/docs/) · the Linux VM tool that Colima builds on
:::

## Mobile, embedded and emerging systems

The next group moves to machines you cannot log into as an administrator and to systems that deliberately do less. Phones add a sandbox and an aggressive power policy to a kernel you already know (Android uses Linux; iOS uses XNU). Embedded devices may have 64 KiB of memory and need the answer to arrive on time, every time. Unikernels and WebAssembly push the idea of isolation in the opposite direction, asking how little operating system you can get away with. The last topic is the opposite of all of these: a very old system that still moves the world's money.

[[fig:otheros_isolation]]

### Android and iOS: how mobile operating systems differ

::: plain
A phone is a shared flat where every app is a tenant who must never read another tenant's post, and the landlord constantly turns off lights in empty rooms to save electricity. Each app gets its own locked room (**sandbox**), can only ask the landlord for things through an official hatch (**Binder** on Android, **XPC and system frameworks** on iOS), and may be evicted at any time when memory runs low. Programs do not run forever in the background as they do on a server; the system decides when they run.
:::

**Android is Linux, with a very different user space.** Android uses a modified Linux kernel and its own user space. Apps are usually written in Kotlin or Java and run on the **Android Runtime** (ART), which compiles bytecode ahead of time and just in time. The C library is **Bionic**, not glibc, and the init system is Android's own `init` with `.rc` files. There is no GNU user space, no `/etc/passwd` in the usual sense and no package manager for users. A thin layer called the **HAL** (hardware abstraction layer) hides vendor hardware behind defined interfaces, which is why the same Android release can run on many chips.

**The sandbox is plain Linux security.** When an app is installed, Android gives it its own **Linux user ID**. Every process of that app runs as that UID, and its private data directory (`/data/data/<package>` or the per-user equivalent) is owned by it, so ordinary file permissions stop another app reading it. **SELinux** in enforcing mode adds mandatory rules on top. Permissions (camera, location, contacts) are checked when the app asks for a protected service, and the user can revoke them at run time.

**Zygote.** Starting a new Java process from nothing is slow. Android starts one early process, **Zygote**, which loads the framework classes and shared resources once. To launch an app, the system **forks** Zygote: the child starts with everything preloaded, sharing pages copy-on-write. You can measure the idea with a small C program: allocate and touch 512 MiB (the "preloaded framework"), fork, and compare against a fork plus `exec` of a new program. I ran it on the Mac (timings vary from run to run):

```c
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <sys/wait.h>
#include <time.h>
static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec * 1000.0 + t.tv_nsec / 1e6; }
int main(void) {
    size_t sz = 512u << 20;               /* the "preloaded framework": 512 MiB, touched */
    char *heap = malloc(sz); memset(heap, 7, sz);
    double t0 = now();
    pid_t p = fork();
    if (p == 0) { printf("child sees preloaded byte %d\n", heap[sz / 2]); fflush(stdout); _exit(0); }
    double t1 = now(); waitpid(p, NULL, 0);
    double t2 = now();
    p = fork();
    if (p == 0) { execl("/usr/bin/true", "true", (char *)0); _exit(1); }
    waitpid(p, NULL, 0);
    double t3 = now();
    printf("fork of a 512 MiB process: %.2f ms\n", t1 - t0);
    printf("fork+exec of /usr/bin/true: %.2f ms\n", t3 - t2);
    return 0;
}
// Output:
// child sees preloaded byte 7
// fork of a 512 MiB process: 1.69 ms
// fork+exec of /usr/bin/true: 2.47 ms
```

The child sees the 512 MiB of data instantly: no pages were copied, because fork only copies page tables and marks the pages copy-on-write. Apple's kernel and Linux both do this. This toy shows only the *sharing*, not Android's code: a real Zygote also saves the cost of loading and initialising classes, which this program does not model.

**Binder.** Apps cannot call system services directly; they call them through **Binder**, Android's IPC (inter-process communication) mechanism. A small kernel driver (`/dev/binder`, or per-container devices under `binderfs`) moves a transaction from the client process to a thread in the service process, copying the data once, and it attaches the caller's UID and PID so that the service can check permissions without trusting what the caller says. Programmers describe the interface in **AIDL** (Android Interface Definition Language) and the generated code hides the parcels. Conceptually, Binder is a remote procedure call (RPC) across a process boundary, inside one machine. On the Ubuntu VM used for this guide `ls /dev | grep -c binder` printed 0: stock Linux distributions do not create Binder devices, and the driver is built into Android kernels. Whether a given Linux kernel has it depends on its configuration.

[[fig:otheros_android]]

**App lifecycle and process death.** An Android app does not have a `main` loop that runs until the user quits. It is a set of components (activities, services, receivers) that the system starts and stops by callbacks such as `onCreate`, `onStart`, `onResume`, `onPause`, `onStop`, `onDestroy`. When a user leaves an app, it goes to the background; when memory is short, the **low memory killer daemon** (`lmkd`) ends background processes in order of importance, and the app must save state and be able to restart in the middle of a task. iOS has the same pattern with different names: not running, inactive, active, background and **suspended**, with a kernel process-killing mechanism (**jetsam**) that terminates apps when memory is short, plus strict limits on background execution.

| Question | Android | iOS |
|---|---|---|
| Kernel | Linux (modified, long-term support branches) | XNU (Darwin), same family as macOS |
| App languages | Kotlin, Java, C/C++ (NDK) | Swift, Objective-C |
| Install source | Google Play, other stores, side-loading | App Store, plus regional alternatives in some markets |
| Isolation | One UID per app, SELinux, seccomp | Sandbox profiles, entitlements, mandatory code signing |
| IPC | Binder (AIDL, Intents) | XPC, Mach ports, URL schemes |
| Background work | Foreground services, WorkManager, Doze, App Standby | Background modes, BGTaskScheduler, strict time limits |
| Memory pressure | `lmkd` kills background processes | Jetsam kills processes by priority |
| Updates | Fragmented by vendor and device | Centrally shipped to supported devices |

**Why a data engineer should care.** Mobile apps are the source of much event data. Background limits mean events are queued on the device and arrive late or in bursts; a process can be killed between "event happened" and "event sent", so clients batch, persist and retry, and pipelines must tolerate **late, duplicate and out-of-order events** (you will see dedupe by event ID, and event time versus processing time). Clock and time-zone values come from the user's device and can be wrong, so servers record their own receive time too.

The commands below are for an Android device or emulator with USB debugging, **not run** here (no Android tools on this machine):

```text
adb shell ps -A | head                 (processes; note the per-app user names such as u0_a123)
adb shell dumpsys activity processes   (process states and importance as the system sees them)
adb shell dumpsys meminfo <package>    (memory by category)
adb logcat | grep -i lowmemorykiller   (see background kills)
```

> **Pitfall:** "My background job runs on my test phone but not for users." Manufacturers add their own battery savers on top of Android's Doze and App Standby, and iOS stops most background work after a short time. Design for the system to stop you: schedule work through the official job APIs, not through a long-running loop.

::: deeper
**Android Runtime.** ART compiles apps using a mix of ahead-of-time, just-in-time and profile-guided compilation. Modern devices can update some core components independently of the full OS image through **Project Mainline** modules, which is a partial answer to update fragmentation. The kernel follows Linux long-term branches with vendor additions; the **Generic Kernel Image** (GKI) effort separates the common kernel from vendor modules.

**Security layers.** Android verifies the boot chain (**Verified Boot**), encrypts user data with file-based encryption, runs services in restricted domains under SELinux, and filters system calls with **seccomp**. iOS has a hardware root of trust, a **Secure Enclave** for keys, mandatory signing for all executable code and a per-app sandbox configured by **entitlements** (a signed list of what the app may use). Both systems treat the user's app as untrusted code that runs on a device the user owns.

**Scheduling on a phone.** Both systems use big.LITTLE style scheduling on mixed cores. Android uses the Linux scheduler with energy-aware extensions and **cgroups** to give the foreground app priority over background ones (a direct use of Linux cgroups for a mobile purpose). iOS and macOS use QoS classes. Power, not throughput, is the tightest budget.

> **Interview:** "How is the Android security model different from a desktop Linux?" On desktop Linux, one user's programs all run with that user's rights and can read that user's files. On Android, each app is a separate Linux user with a private data directory, so an app cannot read another app's files; SELinux and seccomp confine it further; and access to sensors or contacts goes through permission-checked system services reached over Binder, which can read the caller's UID from the kernel and so cannot be fooled.

> **Interview:** "What is Binder and why not use sockets?" Binder is Android's kernel-assisted IPC. It does one copy of the data between processes, identifies the caller reliably (UID and PID come from the kernel), supports object references that can be passed between processes and revoked, and manages a thread pool in the receiving process. Plain sockets would need extra work for all of that.
:::

::: check
?? How does Android isolate one app from another?
Each app is installed with its own Linux user ID and a private data directory, so the normal file permissions protect it. SELinux policies and seccomp filters narrow what each process can do, and sensitive operations go through permission-checked system services.

?? What is Zygote and why does Android have it?
A preloaded process that the system forks to start each app. The child inherits the framework classes and resources copy-on-write, so apps start faster and share memory rather than loading everything again.

?? Why must a mobile data pipeline handle late and duplicate events?
The operating system can suspend, throttle or kill an app at any time, and phones lose network. Clients queue events and retry, so events arrive late, in bursts, out of order or twice. Servers need event IDs for deduplication and separate event time from arrival time.
:::

::: resources
- Docs: [Android platform architecture](https://developer.android.com/guide/platform) · the official layer diagram from kernel to apps
- Docs: [Application sandbox (Android Open Source Project)](https://source.android.com/docs/security/app-sandbox) · UIDs, SELinux and the sandbox rules
- Docs: [The activity lifecycle](https://developer.android.com/guide/components/activities/activity-lifecycle) · every callback and what the system does between them
- Docs: [binderfs (Linux kernel documentation)](https://www.kernel.org/doc/html/latest/admin-guide/binderfs.html) · how Binder devices are exposed by the Linux kernel
- Video: [Deep dive into Android IPC/Binder framework](https://www.youtube.com/watch?v=NWhyADzgoiI) · a long and classic conference talk
- Video: [Inside Android: Context, Binder IPC, Zygote](https://www.youtube.com/watch?v=AXUu-_fEyD0) · a newer droidcon talk that joins the three ideas
- Docs: [Apple Platform Security](https://support.apple.com/guide/security/welcome/web) · secure boot, Secure Enclave, code signing and the app sandbox on iOS
:::

### Real-time and embedded operating systems: FreeRTOS, Zephyr and Linux on small devices

::: plain
A normal operating system is like a busy restaurant kitchen: dishes come out quickly on average, but during a rush a plate may be late and nobody is hurt. An air-bag controller is a different job. If it must fire within 20 milliseconds of a crash, "fast on average" is useless; it needs a **guaranteed worst case**. A **real-time operating system** (RTOS) is built for that promise. It is small, predictable and strict about priorities, and it often runs on chips with kilobytes of memory.
:::

**What "real-time" means.** Real-time does not mean fast. It means **the answer is correct only if it arrives before a deadline**, and the system can prove how late it might be. **Hard real-time**: a missed deadline is a failure (air bags, motor control, pacemakers). **Soft real-time**: a miss reduces quality but does not break anything (video playback, audio). The measure that matters is the **worst-case** latency and its **jitter** (variation), not the average.

You can see why a general-purpose OS is not real-time with a short program. It sleeps 1 ms, 2,000 times, and records how late it wakes up. I ran it on the Mac, twice:

```c
#include <stdio.h>
#include <stdlib.h>
#include <time.h>
static int cmp(const void *a, const void *b) {
    double x = *(const double *)a, y = *(const double *)b;
    return (x > y) - (x < y);
}
static double now_ms(void) {
    struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t);
    return t.tv_sec * 1000.0 + t.tv_nsec / 1e6;
}
int main(void) {
    enum { N = 2000 };
    static double late[N];
    struct timespec one_ms = {0, 1000000};
    for (int i = 0; i < N; i++) {
        double t0 = now_ms();
        nanosleep(&one_ms, NULL);
        late[i] = now_ms() - t0 - 1.0;      /* how much later than 1 ms we woke */
    }
    qsort(late, N, sizeof late[0], cmp);
    printf("wake-up lateness over %d sleeps of 1 ms (ms)\n", N);
    printf("median %.3f  p99 %.3f  worst %.3f\n", late[N/2], late[N*99/100], late[N-1]);
    return 0;
}
// Output, run 1:  median 0.507  p99 0.523  worst 1.065
// Output, run 2:  median 0.506  p99 0.518  worst 0.556
```

The median is steady, but the **worst case doubled** between two runs of the same program on an otherwise idle machine, and nothing in the OS bounds it. On a busy Mac or Linux server, with other processes, interrupts and power management, the tail grows further. An RTOS is designed so that this worst-case number has a known upper limit.

**How an RTOS achieves determinism.**

- **Fixed-priority pre-emptive scheduling.** The highest-priority ready task always runs, and it pre-empts a lower one at once (on the next tick or interrupt). There is no "fairness" to upset the order. In FreeRTOS, a larger number is a higher priority; Zephyr uses lower numbers for higher priority for its normal threads, so read each system's documentation.
- **Small, bounded kernel operations.** Kernel calls take a known, short time, and interrupt handlers do the minimum work and hand the rest to a task.
- **Static allocation.** Many RTOS projects avoid `malloc` at run time, since heap allocation can take a variable time and fragment memory. FreeRTOS offers static creation of tasks and queues for this purpose.
- **No virtual memory.** Microcontrollers often have no MMU at all, so no page faults, no swapping and no surprises; some have a simpler **MPU** (memory protection unit) to fence off regions.

Here is the typical shape of a FreeRTOS program. It is C for a microcontroller, **not run** here (it needs the FreeRTOS kernel and a board or an emulator). It shows the style, not a complete project:

```c
#include "FreeRTOS.h"
#include "task.h"

void sensor_task(void *arg) {
    TickType_t last = xTaskGetTickCount();
    for (;;) {
        read_sensor();                              /* hypothetical function */
        vTaskDelayUntil(&last, pdMS_TO_TICKS(10));  /* run every 10 ms with no drift */
    }
}

int main(void) {
    xTaskCreate(sensor_task, "sensor", 256, NULL, 3, NULL);  /* stack words, priority 3 */
    vTaskStartScheduler();                                   /* never returns */
}
```

`vTaskDelayUntil` wakes the task on a fixed schedule instead of "10 ms after the last run finished", which is what a control loop needs.

**Can you prove it meets its deadlines?** For fixed-priority tasks with periodic deadlines, **rate-monotonic scheduling** gives the shortest-period task the highest priority. The classic Liu and Layland result says that if total CPU utilisation is at most `n(2^(1/n) - 1)` for `n` tasks, every deadline is met (about 78% for three tasks). The bound is sufficient, not necessary; exact **response-time analysis** tells you more. This small Python program does both for three tasks (sensor every 10 ms using 2 ms, control every 20 ms using 5 ms, log every 50 ms using 10 ms). I ran it:

```python
tasks = [("sensor", 10, 2), ("control", 20, 5), ("log", 50, 10)]   # name, period ms, worst-case ms
n = len(tasks)
u = sum(c / p for _, p, c in tasks)
bound = n * (2 ** (1 / n) - 1)
print(f"utilisation {u:.3f}, Liu-Layland bound for {n} tasks {bound:.3f}")
print("guaranteed schedulable" if u <= bound else "bound not met: needs exact response-time analysis")
tasks.sort(key=lambda t: t[1])                 # shortest period = highest priority
for i, (name, p, c) in enumerate(tasks):
    r = c
    while True:
        nxt = c + sum(-(-r // pj) * cj for _, pj, cj in tasks[:i])   # own work + pre-emption
        if nxt == r or nxt > p: break
        r = nxt
    print(f"{name}: worst response {nxt} ms, deadline {p} ms ->", "ok" if nxt <= p else "MISS")
# Output:
# utilisation 0.650, Liu-Layland bound for 3 tasks 0.780
# guaranteed schedulable
# sensor: worst response 2 ms, deadline 10 ms -> ok
# control: worst response 7 ms, deadline 20 ms -> ok
# log: worst response 19 ms, deadline 50 ms -> ok
```

This kind of guarantee is impossible on a general-purpose scheduler, and it rests on knowing each task's **worst-case execution time** (WCET), which is hard to measure on chips with caches and deep pipelines.

**FreeRTOS, Zephyr and the others.**

| System | Character | Typical use |
|---|---|---|
| FreeRTOS | Tiny scheduler and queue library, MIT-licensed, maintained with Amazon | Microcontrollers of every kind, IoT devices |
| Zephyr | Full RTOS with drivers, networking and a device-tree and build system; run as a Linux Foundation project | Connected devices, wearables, industrial sensors |
| VxWorks, QNX | Commercial, certified for safety standards | Aerospace, medical and automotive |
| Embedded Linux | A full Linux kernel trimmed for small boards | Routers, set-top boxes, gateways, infotainment |

**Tickless kernels.** A classic RTOS wakes on a periodic **tick** (a timer interrupt every 1 to 10 ms) to check whether a task is ready. On a battery device the wake-ups waste power. A **tickless** kernel stops the periodic tick while idle and programs the timer to fire exactly when the next task or timeout is due, so the CPU can sleep for long stretches. FreeRTOS has a tickless idle mode (`configUSE_TICKLESS_IDLE`), and Zephyr has a tickless kernel option. Linux has the same idea for its own idle CPUs (`NO_HZ`, "dynamic ticks").

**Priority inversion.** A low-priority task holds a lock that a high-priority task needs, and a medium-priority task keeps the low one from running, so the high-priority task is stuck behind the medium one. The NASA Mars Pathfinder spacecraft reset itself repeatedly in 1997 for this reason, and was fixed by enabling **priority inheritance** (the lock holder temporarily receives the waiter's priority). RTOS mutexes usually offer it.

**Linux on small devices.** Where the device has an MMU and tens of megabytes of memory, a trimmed Linux is common. You build the whole image rather than installing a distribution: **Buildroot** makes a small root file system, **Yocto** makes a full custom distribution, and **BusyBox** provides hundreds of commands in one small binary. C libraries such as **musl** replace glibc to save space. For timing, Linux has **PREEMPT_RT**, a set of patches that make the kernel almost fully pre-emptible; it was merged into the mainline kernel in version 6.12, so a standard kernel can now be built with the real-time option. It is a *very good soft* and *often firm* real-time system, but it still depends on drivers and hardware behaving well, so safety-critical products often use a separate RTOS core next to Linux.

> **Pitfall:** "Real-time" in a big-data context (real-time dashboards, real-time streaming) means low latency, not deadlines. In an operating-systems interview, ask which meaning is intended before you answer.

> **Tip:** Measure tail latency, not the mean. On Linux, `cyclictest` (from the rt-tests package, **not run** here) reports the maximum wake-up latency of a real-time thread and is the standard way to compare kernel configurations.

::: deeper
**Interrupts and the top/bottom-half pattern.** In an RTOS, an interrupt service routine (ISR) must be short. It reads the hardware and signals a task through a queue, semaphore or notification (the FreeRTOS functions that end `FromISR`); the task does the long work. Linux uses the same split with hard IRQs and softirqs, tasklets or threaded IRQs.

**Memory models.** An MCU has a few hundred kilobytes of flash for code and tens of kilobytes of RAM. The RTOS image may be 10 KiB. Stacks are allocated per task and sized by hand; a stack overflow silently corrupts the neighbour, so RTOSs offer a check (FreeRTOS `configCHECK_FOR_STACK_OVERFLOW`). Memory protection in Zephyr (user mode with an MPU) is optional and must be enabled.

**Hypervisor and mixed-criticality designs.** Cars and industrial controllers often run Linux (for the user interface and connectivity) and an RTOS (for control) on different cores of one chip, or under a small hypervisor, with a clear message channel between the two.

> **Interview:** "Hard versus soft real-time, and why is Linux not hard real-time out of the box?" Hard real-time means a missed deadline is a system failure, so latency needs a proven worst-case bound. Soft means late results only reduce quality. A stock Linux kernel optimises throughput and fairness, and many kernel paths (long critical sections, interrupt handling, page faults, drivers) have no bounded time. PREEMPT_RT shrinks the non-preemptible sections and makes interrupt handlers threads, which brings worst-case latency down to tens or hundreds of microseconds on good hardware, but a hard guarantee still depends on the whole system, including firmware.

> **Interview:** "What is priority inversion and how do you fix it?" A high-priority task waits for a lock held by a low-priority task that a medium-priority task keeps pre-empting. Fixes: priority inheritance (the holder temporarily inherits the waiter's priority), priority ceiling (the lock has a ceiling priority), or restructuring to avoid the shared lock.
:::

::: check
?? Is "real-time" the same as "fast"?
No. Real-time means meeting deadlines with a bounded worst case. A system can be slower on average than a desktop and still be real-time, because what matters is the guarantee.

?? What is a tickless kernel and why does it help?
A kernel that turns off the periodic timer interrupt when idle and sets the timer for the next needed wake-up. The CPU stays in a low-power sleep longer, which saves battery.

?? What happened to Mars Pathfinder in 1997, and what was the lesson?
The system reset repeatedly because of priority inversion: a high-priority task was blocked on a mutex held by a low-priority task that medium-priority tasks kept pre-empting. Enabling priority inheritance on the mutex fixed it, so RTOS locks should support it.
:::

::: resources
- Docs: [The FreeRTOS kernel](https://www.freertos.org/Documentation/02-Kernel/01-About-the-FreeRTOS-kernel/01-FreeRTOS-kernel) · scheduling, tasks, queues and the tickless option
- Book: [Mastering the FreeRTOS real time kernel](https://www.freertos.org/Documentation/02-Kernel/07-Books-and-manual/01-RTOS_book) · free PDF book from the FreeRTOS project
- Docs: [Zephyr kernel services](https://docs.zephyrproject.org/latest/kernel/index.html) · threads, scheduling, timing and the tickless kernel
- Video: [Introduction to RTOS, Part 2: getting started with FreeRTOS](https://www.youtube.com/watch?v=JIr7Xm_riRs) · one episode of a hands-on series (start with Part 1)
- Video: [Introduction to Zephyr, Part 1](https://www.youtube.com/watch?v=mTJ_vKlMS_4) · install, build and blink an LED
- Article: [What really happened on Mars?](https://www.cs.cmu.edu/~rajkumar/mars.html) · the Pathfinder priority inversion story with a first-hand account
- Docs: [Buildroot manual](https://buildroot.org/downloads/manual/manual.html) · build a small embedded Linux image
:::

### Unikernels, WebAssembly and WASI: operating systems without the operating system

::: plain
A normal server is a big hotel: lots of shared services (a kernel, a shell, users, drivers) that your single guest rarely needs. A **unikernel** is a tent built for one guest: you compile your program together with only the operating-system parts it needs, and the result boots directly on a hypervisor. **WebAssembly** goes further: your program becomes a compact, sandboxed instruction file that can do nothing except what the host explicitly hands it. Both trade the convenience of a full operating system for small size, quick start and a smaller attack surface.
:::

**A spectrum of isolation.** Every technique here answers "how do I keep my program away from others, cheaply?". From strongest and heaviest to lightest:

| Approach | What is isolated | Kernel | Start time (order of magnitude) | Main cost |
|---|---|---|---|---|
| Virtual machine | Whole OS with virtual hardware | Own full kernel per VM | Seconds | Memory and disk per guest |
| Micro-VM (for example Firecracker) | Minimal VM | Own small kernel | Tens to hundreds of ms | Still a kernel to patch |
| Unikernel | One app plus a library OS, one VM | Linked into the app | Tens of ms | One app, no shell |
| Container | Namespaces and cgroups | **Shared** host kernel | Tens of ms | Weaker boundary (shared kernel) |
| WebAssembly module | Sandboxed bytecode in a runtime | Host's, via runtime | Sub-millisecond to ms | Only what the runtime and WASI expose |

The start times are rough ranges that depend heavily on the implementation; treat them as orders of magnitude, not benchmarks. I did not measure them here.

**Unikernels.** A unikernel is a **library operating system**: instead of a kernel that all programs call into, the operating-system functions (network stack, file system, scheduler) are libraries linked into your application at build time. The result is a single image that runs in **one address space, with no user/kernel boundary and no processes**. It boots on a hypervisor (Xen, KVM) or, less often, on bare hardware. Projects include **MirageOS** (OCaml, aimed at type-safe network services), **Unikraft** (a modular build system that can run existing C, C++, Go, Python or Node programs) and **OSv** (a Java-friendly image).

*What you gain:* tiny images (megabytes), very fast boot, a small attack surface (no shell, no unused drivers, no other users), and lower overhead since a call into "the OS" is a function call. *What you give up:* there is no `fork` and usually one process and no shell to log in to, debugging and observability tools (`strace`, `perf`, `top`) mostly do not exist, a bug anywhere in the image corrupts everything because there is no protection boundary inside it, and a program that assumes a full Linux may not run unchanged. Production use is still niche: edge functions, network appliances and high-security microservices.

**WebAssembly (Wasm).** WebAssembly is a compact **binary instruction format** for a stack-based virtual machine, designed in 2015 to 2017 for browsers and now used elsewhere. Languages such as C, C++, Rust and Go compile to it; a **runtime** (a browser engine, Wasmtime, Wasmer, WasmEdge, Node.js) loads and runs it. Its safety comes from the design: a module has its own linear memory that it cannot escape, it cannot make system calls, and it can only call functions that the host **imports** for it. Permission is a *capability*: a module that was not given a function to write files simply cannot write files.

You can see this with a 54-byte module that I assembled by hand. It imports one function, `env.log`, and exports one function, `run`, which calls `log(42)`. I loaded it in Node.js (which includes a WebAssembly engine):

```javascript
const bytes = new Uint8Array([
  0x00,0x61,0x73,0x6d, 0x01,0x00,0x00,0x00,               // magic "\0asm", version 1
  0x01,0x08,0x02, 0x60,0x01,0x7f,0x00, 0x60,0x00,0x00,     // types: (i32)->() and ()->()
  0x02,0x0b,0x01, 0x03,0x65,0x6e,0x76, 0x03,0x6c,0x6f,0x67, 0x00,0x00, // import env.log
  0x03,0x02,0x01,0x01,                                      // one function of type 1
  0x07,0x07,0x01, 0x03,0x72,0x75,0x6e, 0x00,0x01,           // export "run"
  0x0a,0x08,0x01, 0x06,0x00, 0x41,0x2a, 0x10,0x00, 0x0b    // body: i32.const 42; call 0; end
]);
const mod = new WebAssembly.Module(bytes);
console.log("imports:", JSON.stringify(WebAssembly.Module.imports(mod)));
console.log("exports:", JSON.stringify(WebAssembly.Module.exports(mod)));
try { new WebAssembly.Instance(mod, {}); } catch (e) { console.log("no capability granted ->", e.constructor.name); }
const inst = new WebAssembly.Instance(mod, { env: { log: (x) => console.log("host received", x) } });
inst.exports.run();
// Output:
// imports: [{"module":"env","name":"log","kind":"function"}]
// exports: [{"name":"run","kind":"function"}]
// no capability granted -> TypeError
// host received 42
```

Reading the output: the module declares exactly what it needs from outside (`env.log`). Without that import, the engine refuses to create it (a `TypeError`). With it, the module can do one thing, call the function you supplied, and nothing else. A real program does more, but the mechanism is the same.

**WASI.** The WebAssembly System Interface is a standard set of **capability-based** interfaces that let Wasm programs outside the browser reach files, clocks, random numbers, sockets and the command line, *only through handles the host passes in*. A runtime can open one directory and pass it as a pre-opened handle; the module then has no path to anything else. It is like a tiny POSIX with no ambient authority. WASI has had two generations: "preview 1" (a flat set of functions that look like POSIX) and "preview 2", also written 0.2 (built on the **component model**, with typed interfaces and composition between modules). WASI and the component model are still evolving, and sockets, threads and async support differ between runtimes, so check what your runtime supports before promising anything.

The commands below show how a Rust program is compiled and run on WASI with Wasmtime. They are **not run** (no Rust toolchain or Wasmtime here):

```text
rustup target add wasm32-wasip1
cargo build --release --target wasm32-wasip1
wasmtime run --dir=./data target/wasm32-wasip1/release/app.wasm   (only ./data is visible to it)
```

**Where these show up for a data engineer.** Wasm is used for user-defined functions and plug-ins that must run untrusted code safely inside a database or stream processor, for edge functions (Cloudflare Workers, Fastly Compute), and as a portable plug-in format. A container gives you a whole Linux user space; a Wasm module gives you only a function and the capabilities you hand it. Neither makes the other obsolete.

> **Pitfall:** "Wasm is faster than native" is wrong. Wasm typically runs close to native speed for compute, but it adds a sandbox (bounds checks, a separate linear memory) and its system interface is narrower. Its advantages are safety, portability and start-up time.

::: deeper
**Why a shared kernel is a risk.** Containers share one kernel, so a kernel bug or a misconfigured capability can let a process escape to the host. Micro-VMs, gVisor (which reimplements the Linux system call interface in user space) and unikernels each reduce that risk by putting a stronger boundary between the guest and the host kernel. For multi-tenant platforms (running other people's code) this matters more than raw speed. See the networking and security course for container escape scenarios.

**Memory safety in Wasm.** Wasm has a single linear memory per instance, and every load and store is bounds-checked (often with hardware help), so a buffer overflow in a module cannot read the host. It can still corrupt the module's own data, because the language inside (for example C) is still unsafe. Control-flow integrity is built in, since calls go through typed tables and functions, not arbitrary addresses.

**Component model.** The component model adds *interface types* described in WIT (WebAssembly Interface Type) files, so modules written in different languages can call each other with rich types (strings, records, lists) and no shared memory.

**Unikernel operations.** Because there is no shell, you deploy a unikernel like a VM image: build, push, boot, read the serial console and metrics. Tools such as Unikraft's `kraft` build and run images. Observability comes from what the application exports.

> **Interview:** "Container, VM, unikernel and Wasm: compare their isolation." A VM isolates with hardware virtualisation and a separate kernel: strong but heavy. A container shares the host kernel and is isolated by namespaces and cgroups: light but with a larger shared attack surface. A unikernel is a VM whose "operating system" is a library compiled with one application: small and fast to boot, with no internal isolation. A Wasm module is sandboxed bytecode that can only use capabilities the host passes in, very light and portable, with a narrower system interface.

> **Interview:** "What does WASI add to WebAssembly?" Wasm alone has no I/O. WASI defines standard, capability-based interfaces for files, clocks, random, sockets and environment, so a module can run on any compliant runtime and can only touch what the host grants.
:::

::: check
?? What is a unikernel, and name one thing you lose compared with a normal Linux VM.
A single-purpose image where a library operating system is linked together with one application and runs in one address space, usually on a hypervisor. You lose multiple processes (`fork`), a shell and the usual debugging tools, and there is no protection boundary between the application and its OS code.

?? What does it mean that Wasm is "capability-based"?
A module cannot do anything the host does not explicitly give it. It has no system calls; it only calls functions that the host imports into it (or WASI handles such as a pre-opened directory), so authority is passed in, never ambient.

?? Why do multi-tenant platforms prefer micro-VMs or Wasm over plain containers for untrusted code?
Containers share the host kernel, so a kernel vulnerability affects all tenants. A micro-VM has its own kernel behind a hypervisor boundary, and Wasm exposes only a narrow, capability-controlled interface.
:::

::: resources
- Spec: [WebAssembly specification site](https://webassembly.org/) · overview, the core spec and the proposals
- Docs: [WASI](https://wasi.dev/) · the interfaces, the preview 2 releases and the component model
- Docs: [Unikraft concepts](https://unikraft.org/docs/concepts) · how a modular unikernel build works
- Video: [Bringing WebAssembly outside the web with WASI (Lin Clark)](https://www.youtube.com/watch?v=fh9WXPu0hw8) · the talk that explained why WASI exists, with cartoons
- Video: [Unikernels: functional infrastructure with MirageOS (Anil Madhavapeddy)](https://www.youtube.com/watch?v=bC7rTUEZfmI) · a talk from the MirageOS creators
- Article: [Unikernels: rise of the virtual library operating system (ACM Queue)](https://queue.acm.org/detail.cfm?id=2566628) · the argument for unikernels, written by their authors
- Docs: [WebAssembly concepts (MDN)](https://developer.mozilla.org/en-US/docs/WebAssembly/Guides/Concepts) · the plain explanation of modules, memory and imports
:::

### Mainframes and z/OS: why banks still run them

::: plain
A mainframe is less like a very big computer and more like a freight railway: built to move a huge, steady amount of cargo safely, on schedule, for decades, with spare tracks and engines so that nothing stops. Banks and airlines run their core accounts on these machines because the price of a wrong or lost transaction is enormous, and because the programs written for them in the 1970s and later still work today with little change. The main operating system is IBM's **z/OS**, and much of its work is **batch**: big scheduled jobs that run overnight.
:::

**What a mainframe is.** An IBM Z mainframe is a family of very reliable, very high-throughput servers. Their strengths are not clock speed but: huge **I/O bandwidth** (dedicated I/O processors offload the main processors), hardware redundancy (components fail over without stopping the workload), **hardware cryptography**, and the ability to run many isolated workloads (**LPARs**, logical partitions) on one machine at high utilisation. Clustering several machines as a **Parallel Sysplex** lets them act as one system, with work moved between them when one fails. Banks, insurers, airlines and governments depend on them; the reason is a mix of reliability, a huge investment in working software and the risk of rewriting it, not fashion.

**The software stack.**

- **z/OS** is the flagship operating system, a descendant of IBM's MVS line. Unlike Unix, it has a long tradition of workload management: the **Workload Manager** assigns resources according to goals you set for each kind of work.
- **COBOL**, PL/I and assembler are the classic languages; Java runs well, and Linux runs on Z hardware as well (commonly called Linux on Z or LinuxONE), including containers.
- **CICS** and **IMS** are transaction monitors: they run thousands of short online transactions per second (a card payment, an account query) with ACID guarantees. **Db2 for z/OS** is the main relational database.
- **Batch** runs under **JES** (Job Entry Subsystem), the job queue, and is described in **JCL** (Job Control Language).
- **Data sets** are z/OS's files: sequential files, **partitioned data sets** (libraries of members, like folders) and **VSAM** (indexed and key-sequenced files). They are record-oriented, not byte streams, so a "record" of 80 or 100 bytes is the basic unit.
- Text is **EBCDIC**, not ASCII. Numbers are often stored as **packed decimal** (two digits per byte plus a sign nibble), which gives exact decimal arithmetic for money.

**EBCDIC and packed decimal, in Python.** These are exactly the conversions a data engineer needs when extracting mainframe files (Python calls the common EBCDIC code page `cp037`). I ran this:

```python
print("HELLO".encode("cp037").hex(), "vs ascii", "HELLO".encode().hex())
def comp3(n, digits):                      # packed decimal: 2 digits per byte, last nibble = sign
    s = f"{n:0{digits}d}" + ("C" if n >= 0 else "D")
    s = s if len(s) % 2 == 0 else "0" + s
    return bytes.fromhex(s)
print("12345 packed:", comp3(12345, 5).hex(), "len", len(comp3(12345, 5)))
print("record:", ("ACME".ljust(10) + "0000150000").encode("cp037").hex())
# Output:
# c8c5d3d3d6 vs ascii 48454c4c4f
# 12345 packed: 12345c len 3
# record: c1c3d4c5404040404040f0f0f0f0f1f5f0f0f0f0
```

The letter `H` is byte `c8` in EBCDIC and `48` in ASCII. The packed number 12345 needs three bytes: `12 34 5C`, where `C` means positive. A fixed-width record is padded with spaces (`40` in EBCDIC). If you copy such a file in binary mode and open it in a text editor, you see nonsense, and if you convert bytes to text without knowing which fields are packed, you corrupt them. That is why the **copybook** (a COBOL description of the record layout) is essential.

**JCL in one example.** A batch job is a text file of JCL statements, each starting `//`. This job sorts a file. It is **not run** (no z/OS system here) and shown only to read the structure:

```text
//NIGHTLY  JOB (ACCT),'SORT ACCOUNTS',CLASS=A,MSGCLASS=X
//STEP1    EXEC PGM=SORT
//SYSOUT   DD SYSOUT=*
//SORTIN   DD DSN=BANK.ACCOUNTS.DAILY,DISP=SHR
//SORTOUT  DD DSN=BANK.ACCOUNTS.SORTED,DISP=(NEW,CATLG,DELETE),
//            SPACE=(CYL,(10,5)),RECFM=FB,LRECL=100
//SYSIN    DD *
  SORT FIELDS=(1,10,CH,A)
/*
```

Read it like this: `JOB` names the job and gives accounting information; `EXEC PGM=SORT` runs a program as a step; each `DD` (data definition) connects a name the program uses (`SORTIN`) to a real data set (`DSN=`) with a disposition (`DISP=SHR` means shared read; `(NEW,CATLG,DELETE)` means create and catalogue it if the step succeeds and delete it if it fails). `SPACE`, `RECFM` (record format, `FB` is fixed-blocked) and `LRECL` (record length) describe the new file. The `SYSIN` lines are in-stream data for the sort control card. JES queues the job, runs it when resources allow, and stores the output for you to view. The idea matches an orchestrated data pipeline: named inputs and outputs, explicit success and failure handling, and one step per program.

**Why it persists.** Mainframes are not kept out of inertia alone. Decades of tested business logic and data are embedded in COBOL programs; a rewrite is expensive and risky, and a failed migration of a payments system can cost more than the machine. The hardware offers proven availability and security features, and modern Z systems add Linux, containers, open-source tools and AI accelerators. For a data engineer in finance the practical points are: mainframe data arrives as EBCDIC fixed-width or VSAM extracts with copybooks; batch windows (for example overnight) set hard time limits on your downstream jobs; and **Change Data Capture** from Db2 or IMS feeds modern pipelines.

> **Pitfall:** Converting a whole EBCDIC file to ASCII as text corrupts packed-decimal and binary fields. Decode field by field using the copybook, and keep the raw bytes until your parser is verified.

> **Tip:** You can practise safely and free. IBM runs learning programmes for z/OS (IBM Z Xplore and the older Master the Mainframe) that give you an account on a real system, and the open-source **Zowe** project gives you a command line and APIs for z/OS from your own laptop.

::: deeper
**Address spaces and storage.** z/OS gives each job and many system services its own **address space** (its virtual memory map), with storage protection keys for extra isolation between them. Programs run in a mode with a choice of addressing (24, 31 or 64 bits), a relic of history that still shows up in old code.

**Reliability features.** Hardware and software cooperate to keep running: redundant power and components, dynamic sparing, concurrent maintenance, and in a Sysplex, **coupling facilities** that let several systems share data with locking and caching while one may fail. The goal is that planned and unplanned outages of a single component do not stop the service. Vendors publish availability figures; quote them only with a source.

**Workload handling.** Batch and online work share the machine, and the Workload Manager steers CPU and I/O by **service class** goals, for example "90% of payments within 0.5 seconds". Batch is scheduled by tools such as IBM's Tivoli Workload Scheduler or Control-M, with dependencies between jobs, much like Airflow DAGs.

**Modernisation paths.** Teams keep the core, wrap it with APIs (z/OS Connect), replicate data to a warehouse, or gradually move functions out. Moving data out means reading Db2 or VSAM, applying copybooks and handling EBCDIC, exactly the steps shown above.

> **Interview:** "Why do banks still use mainframes?" Reliability (redundant hardware and a Parallel Sysplex that survives single failures), very high transaction throughput and I/O bandwidth, strong security and crypto in hardware, and a very large base of working COBOL and transaction code whose rewrite would be costly and risky. They are also increasingly combined with Linux, APIs and cloud tools.

> **Interview:** "What is the difference between batch and online processing?" Batch processes large volumes of data in scheduled jobs with no user waiting, judged on throughput and finishing inside a window (overnight settlement). Online (transaction) processing answers many small requests interactively with an immediate response, judged on latency and correctness for each transaction.
:::

::: check
?? What are JCL's `JOB`, `EXEC` and `DD` statements?
`JOB` names a batch job and supplies accounting information and class; `EXEC` starts a step, that is, a program or a catalogued procedure; `DD` connects a file name used by the program to a real data set (or in-stream data) with its disposition and attributes.

?? A mainframe extract opens as garbage in a text editor. What are the likely causes?
The file is EBCDIC (not ASCII), and it may contain packed-decimal or binary fields and fixed-length records with no newlines. It has to be decoded field by field, using the COBOL copybook for the layout.

?? Give two reasons a bank keeps a mainframe rather than moving the core to commodity servers.
Proven availability and throughput for high-volume transactions (Sysplex, hardware redundancy and I/O offload), and the cost and risk of rewriting decades of tested COBOL and transaction code and migrating its data.
:::

::: resources
- Course: [z/OS Basic skills (IBM Docs)](https://www.ibm.com/docs/en/zos-basic-skills) · free, structured introduction to z/OS concepts and tools
- Book: [Introduction to the New Mainframe: z/OS Basics (IBM Redbooks)](https://www.redbooks.ibm.com/abstracts/sg246366.html) · free book-length overview of z/OS and the mainframe world
- Video: [MainFrame Computers z/OS 03: Introduction to JCL](https://www.youtube.com/watch?v=tfpCB0bhp_Q) · a first look at JCL and how jobs are run
- Video: [MainFrame Computers z/OS 01: Introduction and Setup](https://www.youtube.com/watch?v=6I2_Ulsp7dI) · getting free access to a real z/OS system for practice
- Article: [Job Control Language (Wikipedia)](https://en.wikipedia.org/wiki/Job_Control_Language) · history and the statement types
- Article: [EBCDIC (Wikipedia)](https://en.wikipedia.org/wiki/EBCDIC) · the character encoding and its code pages
- Repo: [Zowe](https://www.zowe.org/) · open-source tools and APIs for z/OS from a laptop
:::

## Wrap-up

### Cheat sheet

| Question | Short answer |
|---|---|
| Windows kernel and its layers | `ntoskrnl.exe` on a HAL; `ntdll.dll` holds the syscall stubs; Win32 DLLs sit above |
| Process creation, Windows vs Linux | `CreateProcess` (one call) vs `fork` then `exec` |
| Windows handle | Per-process reference to a kernel object with an access mask (like an fd, more types) |
| Where Windows settings live | The registry: hives under `HKLM` (machine) and `HKCU` (user) |
| Background programs on Windows | Services, run by the Service Control Manager, in session 0 |
| "Who has this file open?" on Windows | Process Explorer handle search, Resource Monitor, `handle.exe` |
| PowerShell pipeline | Passes objects; use `Where-Object`, `Sort-Object`, `Select-Object`, `$_` |
| WSL2 | Real Linux kernel in a lightweight VM with an ext4 disk; keep code on the Linux side |
| XNU | Mach (tasks, ports, VM) + BSD (POSIX) + I/O Kit (drivers) |
| macOS init | `launchd` (PID 1), plists, `launchctl bootstrap gui/$(id -u) file.plist` |
| Apple silicon page size | 16 KiB: never hard-code 4096 |
| Clone a big file on APFS | `cp -c src dst` (copy-on-write, instant) |
| Durable write on macOS | `fcntl(fd, F_FULLFSYNC)`; plain `fsync` may leave data in the drive's cache |
| Docker on a Mac | Linux containers run in a hidden Linux VM (Docker Desktop, Colima, Lima) |
| Android app isolation | One Linux UID per app, SELinux, Binder for system services |
| Zygote | Preloaded process forked for each app (copy-on-write sharing) |
| Hard vs soft real-time | Missed deadline = failure vs reduced quality; judge by worst case, not mean |
| Tickless kernel | No periodic timer while idle; timer set for the next event to save power |
| Priority inversion fix | Priority inheritance (or ceiling) on the mutex |
| Unikernel | One app plus a library OS in one address space on a hypervisor |
| Wasm and WASI | Sandboxed bytecode; capabilities passed in by the host; no ambient authority |
| Mainframe batch | JCL `JOB`/`EXEC`/`DD` statements run by JES; data sets, EBCDIC, packed decimal |

### Practice

::: try
**1. Compare the systems (interview).** A panel asks: "You know Linux. Explain how a process, a file open, a background daemon and a configuration change work on (a) Windows and (b) macOS." Prepare a 60-second answer for each, using the right terms.
:::

?? Answer to 1
Windows: a process is a container for threads, created with `CreateProcess` (no fork); an open file is represented by a handle; background work is a service started by the Service Control Manager (often inside `svchost.exe`); configuration is mostly in the registry (`HKLM` for the machine, `HKCU` for the user). macOS: XNU combines Mach and BSD, so a process has a PID and a Mach task, and `fork` and `exec` work as on Linux; a file is a POSIX file descriptor; daemons and agents are `launchd` jobs described by plists and managed with `launchctl`; configuration is in plists and `defaults`. Finish with one sentence on what is shared with Linux (POSIX on macOS, threads and virtual memory in all three) and one on what is not (no `/proc` and no cgroups on macOS, no fork on Windows).

::: try
**2. Measure the cost of durability.** Compile the `fsync` versus `F_FULLFSYNC` program from the macOS topic on your Mac, run it twice, and report the ratio. Then explain in two sentences why a database on macOS must use `F_FULLFSYNC` to be crash-safe, and what the Linux equivalent is.
:::

?? A solution to 2
On the author's machine, `fsync` took about 0.03 ms per call and `F_FULLFSYNC` about 1.2 to 1.3 ms, a ratio of roughly forty (your ratio will depend on the drive). On macOS, `fsync` only hands data to the drive, which may hold it in a volatile write cache, so a power cut can lose data the database believed was durable; `F_FULLFSYNC` asks the drive to flush that cache. On Linux you call `fsync` or `fdatasync`, and the kernel flushes the device cache as part of it when the file system is mounted with barriers (the default for common file systems); that is why the macOS-only `#ifdef F_FULLFSYNC` guard is the portable way to write the code.

::: try
**3. Will these tasks meet their deadlines?** Three periodic tasks on one CPU: A every 5 ms using 1 ms, B every 10 ms using 3 ms, C every 20 ms using 4 ms. Compute the utilisation, compare it with the rate-monotonic bound for three tasks, and run a response-time analysis. Adapt the Python program from the real-time topic.
:::

?? A solution to 3

```python
tasks = [("A", 5, 1), ("B", 10, 3), ("C", 20, 4)]
n = len(tasks)
u = sum(c / p for _, p, c in tasks)
print(f"utilisation {u:.3f}, bound {n * (2 ** (1 / n) - 1):.3f}")
tasks.sort(key=lambda t: t[1])
for i, (name, p, c) in enumerate(tasks):
    r = c
    while True:
        nxt = c + sum(-(-r // pj) * cj for _, pj, cj in tasks[:i])
        if nxt == r or nxt > p: break
        r = nxt
    print(name, "response", nxt, "deadline", p, "ok" if nxt <= p else "MISS")
```

The utilisation is 0.2 + 0.3 + 0.2 = 0.7, which is below the three-task bound of about 0.780, so the set is schedulable by the Liu and Layland test. Running the response-time analysis confirms it: A responds in 1 ms, B in 4 ms and C in 9 ms, each within its deadline. I ran this program and got exactly those numbers.

::: try
**4. Decode a mainframe record.** A bank file has fixed 20-byte EBCDIC records: a 10-character name padded with spaces, then 10 digits holding an amount in paise with no decimal point. The hex of one record is `c1c3d4c5404040404040f0f0f0f0f1f5f0f0f0f0`. Write Python to decode it into `(name, amount_in_rupees)`.
:::

?? A solution to 4

```python
raw = bytes.fromhex("c1c3d4c5404040404040f0f0f0f0f1f5f0f0f0f0")
text = raw.decode("cp037")
name, paise = text[:10].strip(), int(text[10:])
print(name, paise / 100)
# Output:
# ACME 1500.0
```

The `cp037` codec maps EBCDIC bytes to characters: `c1c3d4c5` is `ACME`, `40` is a space and `f0` to `f9` are the digits. Use `Decimal` rather than `float` for real money. If the amount field were packed decimal (COMP-3), decoding it as text would fail, and you would need the copybook to know which bytes to unpack as nibbles.

::: try
**5. Translate and explain (interview).** Rewrite this PowerShell as a Linux pipeline and say which is more robust when the output format changes: `Get-Service | Where-Object Status -eq Running | Sort-Object Name | Select-Object -First 5 Name`.
:::

?? Answer to 5
Linux with systemd: `systemctl list-units --type=service --state=running --no-legend | awk '{print $1}' | sort | head -5`. (Not run here, because this Mac has no `systemctl`; it is correct for systemd-based Linux.) The PowerShell version refers to the `Status` and `Name` properties of objects, so it is robust to column layout, spacing and localisation of headers. The Linux version depends on the column positions of `systemctl`'s text output, which is why scripts prefer options such as `--no-legend` and, where possible, machine-readable forms such as `systemctl show` or JSON tools.

### What comes next

You can now compare Windows, macOS, Android and iOS with the Linux you have learned, say what WSL2 and Colima really run, explain real-time and tickless kernels, place containers, virtual machines, unikernels and WebAssembly on one isolation scale, and speak sensibly about mainframes. The next section, **Operating systems for data and AI engineers**, brings everything back to your daily work: how Spark, Kafka, databases and machine-learning jobs use processes, memory, the page cache, file systems, networking and cgroups, and how to tune a Linux host for them.
