This section is about how a computer talks to the world outside the CPU: disks, network cards, keyboards, terminals, and the techniques that let one server handle thousands of clients at once. It assumes the earlier sections: you know what a process and a system call are (`procs`), how the kernel schedules work (`sched`), how virtual memory and the page cache behave (`mem`), and how files and file systems are laid out (`fs`). Everything here sits on top of those ideas. By the end you will know what happens between a keystroke and a character on screen, why `docker exec` sometimes needs `-t`, why Kafka and nginx can push gigabytes per second, and which of `select`, `poll`, `epoll` and `io_uring` to reach for.

**What you will be able to do afterwards**

- Explain port-mapped and memory-mapped I/O, interrupts, polling and DMA, and say when each one wins.
- Read `/dev`, `/proc/devices`, `/proc/interrupts` and `udevadm` output, explain major and minor numbers, and describe what a driver and a kernel module are.
- Explain what a TTY and a pseudo-terminal are, and why `ssh`, `docker exec`, `sudo` and `vim` behave differently with and without one.
- Write a non-blocking event loop with `poll` or `epoll`, and explain level-triggered against edge-triggered readiness.
- Describe how `io_uring` works (submission and completion rings) and where it differs from `epoll`.
- Explain `sendfile`, `splice` and `mmap`, count the copies each one avoids, and say why Kafka and nginx use them.
- Answer the classic C10K interview question and compare event loops with thread-per-connection servers.

**The big picture.** A device is a small computer with its own **registers** (tiny memory cells the CPU reads and writes to control it). The CPU reaches those registers either through special I/O ports or through ordinary memory addresses. Slow devices cannot be waited for by spinning, so they raise an **interrupt** when they need attention, and fast bulk transfers use **DMA** (direct memory access) so the device moves data into RAM without the CPU copying every word. The kernel hides all of this behind a **driver** and presents the device as a file under `/dev`. On top of that, a server that talks to many clients has a second problem: it must not block on one slow client while others wait. Readiness notification (`epoll`), completion-based rings (`io_uring`) and copy-avoiding calls (`sendfile`) are the three tools that answer it.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** The examples were run on a Mac (Apple clang and Python 3) and on an Ubuntu 24.04 Linux machine with kernel 6.8, the Linux virtual machine that Docker runs in on the Mac. Where a command is Linux-only it says so. The Linux machine had no compiler, so the few examples that need Linux-only system calls are written in Python, which exposes them directly (`select.epoll`, `os.sendfile`, `os.splice`).

## Talking to devices

A process never touches a device directly. It makes a system call, the kernel finds the right driver, and the driver programs the hardware. The three topics in this group go from the lowest level up: how the CPU and a device exchange data and signals, how the kernel names and manages devices, and how the terminal, the oldest and most familiar device, is built from those pieces.

[[fig:io_dma]]

### Ports, memory-mapped I/O, interrupts and DMA

::: plain
Think of a restaurant. You could stand at the kitchen hatch and ask "is my order ready?" every second (**polling**): you never get anything else done. Or you could sit down and let the kitchen ring a bell when the food is ready (an **interrupt**). For a big order, a porter could carry all the dishes to your table while you chat, and only tell you when everything is down (**DMA**). The CPU is you, the device is the kitchen, and the main memory is your table.
:::

**How the CPU reaches a device.** Every device has a **controller** with a few registers: a status register ("busy", "data ready", "error"), a command register, and a data register or buffer. The CPU needs a way to read and write them. There are two designs.

| Method | How the CPU addresses the device | Where you see it |
|---|---|---|
| **Port-mapped I/O** | A separate address space of ports, reached with special instructions (`in` and `out` on x86) | Older PC devices, the legacy serial ports, `/proc/ioports` on x86 |
| **Memory-mapped I/O** (MMIO) | The registers appear at ordinary physical addresses; normal load and store instructions reach them | PCIe devices, almost everything modern, and the only way on ARM and RISC-V |

With MMIO, a store to a certain address does not write RAM: the bus routes it to the device. That is why those memory regions are mapped **uncached** (caching a status register would return stale values) and why drivers use helper functions such as `readl` and `writel` instead of plain pointer access. On Linux, `/proc/iomem` lists which physical ranges belong to which device, and `/proc/ioports` does the same for ports. As an ordinary user the addresses are hidden (shown as zeros); as root you see the real ranges.

```bash
# Linux, as a normal user
head -5 /proc/iomem
```

```text
00000000-00000000 : GICD
00000000-00000000 : GICR
00000000-00000000 : ARMH0061:00
  00000000-00000000 : ARMH0061:00 ARMH0061:00
00000000-00000000 : PCI ECAM
```

The names are real (here `GICD` and `GICR` are the interrupt controller of an ARM machine); the addresses are zeroed because the command ran without root.

**Polling versus interrupts.** The simplest driver is **programmed I/O with polling**: write a command, then loop reading the status register until "ready". It is easy and has the lowest latency for a device that answers in a few nanoseconds, but it burns a CPU for the whole wait. The alternative is an **interrupt**: the device asserts a signal, the **interrupt controller** (APIC on x86, GIC on ARM) picks a CPU and the CPU stops what it is doing, saves its state, and jumps to a handler registered by the driver. When the handler returns, the interrupted code carries on as if nothing happened.

You can see the difference without any hardware knowledge. This C program stands in for a slow device with a child process that answers after one second. The parent waits either by polling (a non-blocking `read` in a loop) or by blocking (a `read` that puts the process to sleep until the kernel wakes it):

```c
#include <stdio.h>
#include <unistd.h>
#include <fcntl.h>
#include <errno.h>
#include <sys/resource.h>
#include <sys/wait.h>

static double cpu_seconds(void) {
    struct rusage r;
    getrusage(RUSAGE_SELF, &r);
    return r.ru_utime.tv_sec + r.ru_stime.tv_sec +
           (r.ru_utime.tv_usec + r.ru_stime.tv_usec) / 1e6;
}

int main(int argc, char **argv) {
    int polling = argc > 1 && argv[1][0] == 'p';
    int fd[2];
    pipe(fd);
    if (fork() == 0) {            /* stands in for a slow device: answers after 1 s */
        sleep(1);
        write(fd[1], "x", 1);
        _exit(0);
    }
    char c;
    if (polling) {
        fcntl(fd[0], F_SETFL, O_NONBLOCK);
        while (read(fd[0], &c, 1) < 0 && errno == EAGAIN)
            ;                     /* ask again and again */
    } else {
        read(fd[0], &c, 1);       /* sleep until the kernel wakes us */
    }
    printf("%s: CPU used %.3f s\n", polling ? "polling " : "blocking", cpu_seconds());
    wait(NULL);
    return 0;
}
```

```bash
clang -Wall -o pvb poll_vs_block.c && ./pvb p && ./pvb b
# Output:
# polling : CPU used 1.007 s
# blocking: CPU used 0.002 s
```

Both programs waited one second of wall-clock time. The polling one kept a CPU core 100% busy for all of it; the blocking one used two milliseconds. That is the whole argument for interrupts: the CPU is free to run other processes while the device works. (The exact numbers vary from run to run; the ratio does not.)

**DMA.** Even with interrupts, if the CPU must copy each word of a 4 KiB disk block from the device's data register into RAM, it is busy for the whole copy. With **DMA** the driver allocates a buffer in RAM, tells the device the buffer's address and length, and starts the transfer. The device (or a DMA engine on the bus) writes the block straight into memory and raises one interrupt at the end. The CPU ran other code the whole time. Disks, network cards and GPUs all work this way; it is how a network card can receive a million packets a second.

**What an interrupt costs, and what happens next.** An interrupt handler runs with other interrupts partly masked, so it must be short. Linux splits the work in two: the **top half** (the interrupt handler proper) acknowledges the device and records what happened; the **bottom half** (a softirq, tasklet or workqueue) does the heavy work a moment later with interrupts enabled. You can see both sides as counters:

```bash
# Linux: a few lines of /proc/interrupts (columns: IRQ number, count per CPU, controller, name)
grep -E 'arch_timer|virtio2-req|virtio6-rx|virtio6-tx' /proc/interrupts | cut -c1-100
```

```text
 10:     194255     177999     179111     179234     GICv3  27 Level     arch_timer
 30:      37130          0          0          0       MSI 98305 Edge      virtio2-req.0
 42:        755          0          0          0       MSI 163841 Edge      virtio6-rx
 43:       1233          0          0          0       MSI 163842 Edge      virtio6-tx
```

Read it like this. The timer interrupt (`arch_timer`) fires on every CPU, which is how the scheduler gets control for time slices. The disk queue (`virtio2-req.0`) and the network queues (`virtio6-rx`, `virtio6-tx`) raise interrupts, and all of them landed on CPU 0 here. **MSI** (message-signalled interrupts) means the device sends its interrupt as a small memory write instead of using a wire, which lets one device have many interrupt vectors, one per queue, and spread them over CPUs. `/proc/softirqs` shows the bottom halves (`NET_RX`, `BLOCK`, `TIMER`...).

> **Pitfall:** "Interrupts are always better than polling" is false. An interrupt costs a context switch into the handler, cache disturbance, and a bottom half. A device that delivers a million events a second can spend all its CPU time servicing interrupts and starve the rest of the system (**receive livelock**). Fast network and storage stacks therefore switch to polling when busy: the Linux network stack does this with NAPI, and SPDK and DPDK poll constantly on a dedicated core.

> **Tip:** When a Linux box feels slow with a busy network card, check `/proc/interrupts` (are all queues on one CPU?) and `/proc/softirqs` (is `NET_RX` growing fast on one CPU?). Spreading interrupts across CPUs (`irqbalance`, RSS queues, `/proc/irq/N/smp_affinity`) is a standard fix.

::: deeper
**What a keypress does.** The keyboard controller raises an interrupt. The handler reads the scan code from a register, queues it and returns. A bottom half turns it into a key event, the input layer turns that into a character, the terminal line discipline (next topics) buffers it, and the process blocked in `read` on the terminal is marked runnable. The scheduler then runs it. Nothing spins; the waiting process was asleep the whole time.

**DMA and the cache.** The CPU caches memory, and a DMA device writes memory behind the cache's back. The kernel's DMA API (`dma_map_single` and friends) makes sure the cache and RAM agree before and after a transfer (on x86 the hardware keeps them coherent; on many ARM systems software must flush or invalidate). An **IOMMU** is the device-side equivalent of the MMU: it translates and restricts the addresses a device may use, so a buggy or hostile device (or a VM guest with a passed-through device) cannot DMA into arbitrary kernel memory.

**Interrupt moderation.** Network cards batch: instead of one interrupt per packet, they wait a few microseconds or until N packets are queued (**interrupt coalescing**, tunable with `ethtool -C`), trading a little latency for far fewer interrupts.

> **Interview:** "Polling versus interrupt-driven I/O?" Polling repeatedly checks a device status register: no interrupt overhead and very low latency, but it wastes CPU while waiting, so it suits devices that answer within microseconds or systems that are always busy. Interrupt-driven I/O lets the CPU do other work and is signalled when the device is ready, which suits slow or sporadic devices but costs a handler invocation per event. High-rate devices combine the two: interrupt once, then poll until the queue is empty (Linux NAPI).

> **Interview:** "What is DMA and why does it matter?" DMA lets a device transfer a block of data to or from main memory without the CPU copying each word. The driver programs the address and length, the device moves the data, and one interrupt announces completion. It frees the CPU and is the reason disks and network cards can run at full speed. The costs are cache-coherence handling and the need for an IOMMU for safety.

> **Interview:** "What happens when you press a key?" The keyboard controller raises an interrupt, the top-half handler reads the scan code, a bottom half turns it into an input event, the terminal or windowing layer delivers a character to the foreground process that is blocked reading input, and the scheduler wakes that process.
:::

::: check
?? What is the difference between port-mapped I/O and memory-mapped I/O?
Port-mapped I/O uses a separate address space reached with special instructions (`in` and `out` on x86). Memory-mapped I/O places device registers at ordinary physical addresses, so normal loads and stores reach them. Modern devices and non-x86 architectures use MMIO.

?? In the C example, both versions waited one second. Why did the polling version use 1.007 s of CPU and the blocking one 0.002 s?
The polling version called a non-blocking `read` in a tight loop, so it was running on a CPU the whole time. The blocking version was put to sleep by the kernel and woken when the data arrived, so it used almost no CPU while waiting.

?? Why can a very busy network card make a system slow even though each interrupt handler is short?
Interrupts arrive so often that the CPU spends most of its time in handlers and bottom halves (receive livelock). The fix is to mix interrupts and polling (NAPI), coalesce interrupts, and spread queues across CPUs.
:::

::: resources
- Book: [OSTEP, chapter 36: I/O Devices](https://pages.cs.wisc.edu/~remzi/OSTEP/file-devices.pdf) · canonical device, interrupt, DMA and driver model, free PDF
- Video: [CS162 Lecture 18: General I/O, storage devices, performance](https://www.youtube.com/watch?v=obZ3HQaDly4) · Berkeley lecture on I/O devices, interrupts and DMA
- Video: [How Interrupts Work in Modern Computers](https://www.youtube.com/watch?v=G7bqvpAw7HE) · short visual walk through the interrupt path
- Docs: [Linux kernel: Dynamic DMA mapping guide](https://docs.kernel.org/core-api/dma-api-howto.html) · how drivers set up DMA buffers
- Article: [Linux Device Drivers, 3rd edition: Interrupt handling](https://lwn.net/Kernel/LDD3/) · free book, chapter 10 covers top and bottom halves
- Docs: [proc(5): /proc/interrupts and friends](https://man7.org/linux/man-pages/man5/proc.5.html) · what every column means
- Blog: [Brendan Gregg: Linux performance](https://www.brendangregg.com/linuxperf.html) · tools for seeing interrupts and softirqs under load
:::

### Device drivers, /dev, udev and kernel modules

::: plain
A device driver is a translator. Your program speaks a small, fixed language (open, read, write, close), and every piece of hardware speaks its own dialect. The driver sits in the kernel and converts one into the other. The `/dev` folder is the reception desk: each device has a labelled slot, and a **kernel module** is a translator you can hire while the office is open, without restarting the building.
:::

**Everything is a file, with a number.** A **device file** (or device node) under `/dev` is a special inode that holds no data. It has a type, `c` for a **character device** (a stream of bytes, such as a terminal, a keyboard or `/dev/null`) or `b` for a **block device** (read and written in fixed-size blocks, usually through the page cache, such as a disk or a loop device), and two numbers: a **major number** that selects the driver and a **minor number** that tells that driver which device. `ls -l` shows them where a file's size would be:

[[fig:io_devnode]]

```bash
# Linux
ls -l /dev/null /dev/zero /dev/ptmx /dev/loop0
```

```text
brw-rw---- 1 root disk 7, 0 Jan  1 23:20 /dev/loop0
crw-rw-rw- 1 root root 1, 3 Jan  1 20:05 /dev/null
crw-rw-rw- 1 root tty  5, 2 Jan  1 23:20 /dev/ptmx
crw-rw-rw- 1 root root 1, 5 Jan  1 20:05 /dev/zero
```

`/dev/null` is character device major 1, minor 3; `/dev/zero` is the same driver (major 1) with minor 5. `/dev/loop0` is a block device handled by the `loop` driver (major 7). The kernel lists which driver owns which major number in `/proc/devices`:

```text
Character devices:
  1 mem
  4 /dev/vc/0
  4 tty
  4 ttyS
  5 /dev/tty
  5 /dev/console
  5 /dev/ptmx
```

(That is the first seven lines of the file; the list goes on, and a block-devices section follows.) The memory device driver `mem` provides `null`, `zero`, `random` and others as different minor numbers of major 1. macOS uses the same idea with a different layout: `ls -l /dev/null` prints the packed value `0x3000002` in the size column, and `stat -f '%Hr %Lr'` splits it:

```bash
# macOS
stat -f '%N: major=%Hr minor=%Lr' /dev/null /dev/tty
# /dev/null: major=3 minor=2
# /dev/tty: major=2 minor=0
```

Because they are files, you use the normal tools on devices, subject to permissions:

```bash
head -c 8 /dev/zero | od -An -tx1    # Linux: 00 00 00 00 00 00 00 00
echo hi > /dev/null; echo "exit $?"  # the write succeeds and the data vanishes
```

**What a driver is.** A driver is kernel code that registers a table of functions for a major number: the Linux `struct file_operations` with entries such as `open`, `read`, `write`, `ioctl`, `mmap` and `poll`. When your program calls `read` on a descriptor for `/dev/zero`, the VFS (virtual file system layer) finds the inode, sees it is a character device with major 1, and calls the `mem` driver's `read` function, which fills your buffer with zeros. Network interfaces are the exception: they have no `/dev` node and are managed through sockets and `ip link`.

**Kernel modules.** Linux drivers can be compiled in or built as **loadable kernel modules**: `.ko` files that the kernel links in at run time. This is how one generic kernel supports thousands of devices while loading only what is present.

| Command | What it does |
|---|---|
| `lsmod` | List loaded modules, their size and "used by" count (reads `/proc/modules`) |
| `modinfo NAME` | Show the module's file, description, parameters and licence |
| `modprobe NAME` | Load a module and its dependencies (as root) |
| `modprobe -r NAME` | Unload it |
| `insmod FILE.ko`, `rmmod NAME` | Low-level load and unload of one file, with no dependency handling |
| `dmesg` | Show the kernel log, where driver messages appear |

```bash
# Linux
lsmod | head -3
modinfo -F description xt_statistic
modinfo -F filename ip_gre
```

```text
Module                  Size  Used by
xt_statistic           12288  0
xt_TCPMSS              12288  0
Xtables: statistics-based matching ("Nth", random)
/lib/modules/6.8.0-117-generic/kernel/net/ipv4/ip_gre.ko.zst
```

Modules live under `/lib/modules/<kernel version>/`. A module runs in kernel mode with full privileges, so a bug in one can crash the whole machine and a malicious one owns it. That is why loading modules needs root (`CAP_SYS_MODULE`) and why secure-boot systems only load signed modules.

**A hello-world module.** The following is the classic minimal module. It was **not compiled here**: building a module needs the kernel headers and a C toolchain for the running kernel, which the test machine did not have. It is the standard shape documented in the kernel and in the Linux Kernel Module Programming Guide, so treat it as a reading exercise and build it in a throwaway Linux VM:

```c
// hello.c
#include <linux/init.h>
#include <linux/module.h>
#include <linux/kernel.h>

MODULE_LICENSE("GPL");
MODULE_DESCRIPTION("Hello world module");

static int __init hello_init(void)
{
    pr_info("hello: loaded\n");
    return 0;                 /* non-zero would make insmod fail */
}

static void __exit hello_exit(void)
{
    pr_info("hello: unloaded\n");
}

module_init(hello_init);
module_exit(hello_exit);
```

```make
# Makefile
obj-m += hello.o
all:
	make -C /lib/modules/$(shell uname -r)/build M=$(PWD) modules
```

On a Linux VM with `build-essential` and the kernel headers installed you would run `make`, then `sudo insmod hello.ko`, read the message with `sudo dmesg | tail -1`, and remove it with `sudo rmmod hello`. The outputs of those steps are not shown because they were not run here.

**Who creates the `/dev` entries: udev.** Hardware appears and disappears (USB sticks, cloud disks, containers' virtual devices). The kernel reports each change as a **uevent**. Early in boot the kernel fills `/dev` itself as `devtmpfs`, with default names and permissions. Then **udev** (`systemd-udevd`) listens for uevents, matches them against rules in `/usr/lib/udev/rules.d` and `/etc/udev/rules.d`, and can set permissions, owners, extra names and symlinks (for example `/dev/disk/by-uuid/...`), and load the right module. You can ask udev what it knows about a device:

```bash
# Linux
udevadm info -q all -n /dev/null | head -9
```

```text
P: /devices/virtual/mem/null
M: null
U: mem
D: c 1:3
N: null
L: 0
E: DEVPATH=/devices/virtual/mem/null
E: DEVNAME=/dev/null
E: DEVMODE=0666
```

The `P:` line is the device's path in `/sys` (the kernel's device tree, browsable as `/sys/devices`), `D:` is its type and major:minor, and the `E:` lines are the properties rules can match on. macOS has no udev; it uses IOKit and dynamic `/dev` entries, and moves third-party drivers out of the kernel into user-space system extensions (DriverKit).

> **Pitfall:** Never `rm` a node in `/dev` on a running system to "free" a device, and do not use `mknod` on production boxes to recreate one by hand unless you know the major and minor. The node is only a name; removing it does not stop the driver, and a wrong number can point you at a different device.

> **Tip:** When a new disk or USB device does not show up, run `dmesg | tail` first (the driver usually says why), then `lsblk` and `udevadm monitor` while plugging it in to watch uevents arrive.

::: deeper
**Character versus block.** A block device driver exposes a request queue; the block layer merges and reorders requests (the I/O scheduler, see the file-systems section) and the page cache sits above it. A character driver handles each call itself and usually has no cache. Some devices (`/dev/sda`) can be read either way: a raw read of a disk file goes through the page cache unless opened with `O_DIRECT`.

**`/dev`, `/sys` and `/proc`.** `/dev` holds the nodes you open; `/sys` (sysfs) exposes the kernel's objects as files (`/sys/module/<name>/parameters`, `/sys/block/<disk>/queue/scheduler`); `/proc` holds older process and driver information (`/proc/devices`, `/proc/interrupts`). Tuning a driver usually means writing a value into a `/sys` file.

**Containers and devices.** A container gets a small private `/dev` (a tmpfs with `null`, `zero`, `tty`, `random`, `urandom` and a pseudo-terminal). Extra devices must be passed in explicitly (`docker run --device /dev/fuse`, GPU runtimes do this for `/dev/nvidia*`); the cgroup `devices` controller decides which nodes a container may open at all. That is the mechanism behind GPU access in containers.

> **Interview:** "What are major and minor numbers?" The major number identifies the driver that handles a device file; the minor number identifies which device or instance that driver should operate. `/dev/null` (1:3) and `/dev/zero` (1:5) share a driver but are different devices.

> **Interview:** "Character device versus block device?" A character device transfers a stream of bytes and is usually not cached or seekable (keyboard, terminal, `/dev/null`). A block device is accessed in fixed-size blocks, is randomly addressable and goes through the block layer and page cache (disk, SSD, loop device).

> **Interview:** "What does udev do?" It runs in user space, receives kernel uevents when devices appear or vanish, applies rules to name the device, set permissions, create symlinks and trigger actions such as loading modules, so `/dev` reflects the current hardware without manual work.
:::

::: check
?? A file `crw-rw-rw- 1 root root 1, 3 ... /dev/null` is listed. What do `c` and `1, 3` mean?
`c` means a character device. `1` is the major number (the driver, here the memory-device driver) and `3` is the minor number (which device that driver serves: `null`).

?? What is the difference between `insmod` and `modprobe`?
`insmod` loads one `.ko` file as given and fails if its dependencies are missing. `modprobe` looks up a module by name, loads its dependencies first, and can apply configuration from `/etc/modprobe.d`.

?? Why does the same minor-number trick not give a network card a `/dev` file?
Network interfaces are not byte streams or block stores, so they are not exposed as device files. They are reached through sockets, and managed with `ip` and `ethtool`.
:::

::: resources
- Docs: [The Linux Kernel Module Programming Guide](https://sysprog21.github.io/lkmpg/) · maintained guide with hello-world and character-device examples for modern kernels
- Video: [Let's code a Linux Driver: a minimal Hello World kernel module](https://www.youtube.com/watch?v=4tgluSJDA_E) · builds, loads and unloads a module step by step
- Video: [Linux Device Drivers Development Course for Beginners](https://www.youtube.com/watch?v=iSiyDHobXHA) · long free course from freeCodeCamp
- Book: [Linux Device Drivers, 3rd edition](https://lwn.net/Kernel/LDD3/) · free online; chapters 1 to 3 cover modules and char drivers
- Docs: [udev(7)](https://man7.org/linux/man-pages/man7/udev.7.html) · how uevents, rules and devtmpfs fit together
- Docs: [mknod(2) and device numbers](https://man7.org/linux/man-pages/man2/mknod.2.html) · what a device node is, in the system-call manual
- Blog: [Arch Wiki: udev](https://wiki.archlinux.org/title/Udev) · practical rules, debugging and examples
:::

### Terminals, TTYs and pseudo-terminals

::: plain
A terminal is a very old idea: a keyboard and a printer connected to a computer by a wire, so that several people could type at one machine. Today the wire is gone, but programs still expect a "terminal" on the other end, because they adjust behaviour for it: prompts, colours, Ctrl-C, line editing. A **pseudo-terminal** is a fake wire made of two connected ends inside the kernel: one end is held by something like `ssh`, the other looks like a real terminal to the shell. It is a telephone line with nobody at the far end but a program.
:::

**From teletypes to pseudo-terminals.** A **TTY** (from "teletype") is the kernel's abstraction of a terminal device: a character device that carries keystrokes to a program and output back. Three flavours exist today:

| Kind | Path example | What it is |
|---|---|---|
| Virtual console | `/dev/tty1` | The text consoles of a Linux machine (Ctrl-Alt-F1 to F6) |
| Serial line | `/dev/ttyS0`, `/dev/ttyUSB0` | A real serial port, used for embedded boards and server consoles |
| **Pseudo-terminal** (pty) | `/dev/pts/0` | A software terminal; what terminal emulators, `ssh`, `tmux`, `docker exec -t` and `script` use |

`/dev/tty` is a shortcut that always means "my controlling terminal", and the `tty` command prints the current one. On macOS the equivalents are `/dev/ttys000` and so on.

**Master, slave and the line discipline.** A pty is a pair. The **master** side is held by the program that plays the terminal (your terminal emulator, or `sshd` on the server, or the Docker runtime). The **slave** side (`/dev/pts/N`) is what the shell opens as its terminal. Bytes written to the master appear as input on the slave; bytes the shell writes come out of the master. In the middle sits the **line discipline**, code in the kernel that does the terminal-like things:

- **Echo:** characters you type are sent back so you can see them.
- **Line editing:** in the default **canonical mode** the program receives input only when you press Enter, and Backspace works before that. Programs such as `vim` and `less` switch to **raw mode** to get every key at once (`stty raw`, or `tcsetattr` in C).
- **Signals:** the byte Ctrl-C (`0x03`) is not delivered to the program; the line discipline turns it into `SIGINT` for the **foreground process group**. Ctrl-Z becomes `SIGTSTP`, Ctrl-\ becomes `SIGQUIT`, and Ctrl-D marks end of input.
- **Window size:** the terminal emulator tells the kernel the new size and the kernel sends `SIGWINCH`, so `vim` redraws.

[[fig:io_pty]]

You can see these settings with `stty -a`. Here it is inside a container, where a pty was allocated with `-t`:

```bash
docker run --rm -t --pull=never --entrypoint sh IMAGE -c \
  'if [ -t 0 ]; then echo "stdin is a tty"; tty; else echo "stdin is not a tty"; fi; stty -a | head -3'
```

```text
stdin is a tty
/dev/pts/0
speed 38400 baud; rows 0; columns 0; line = 0;
intr = ^C; quit = ^\; erase = ^?; kill = ^U; eof = ^D; eol = <undef>;
eol2 = <undef>; swtch = <undef>; start = ^Q; stop = ^S; susp = ^Z; rprnt = ^R;
```

(`IMAGE` stands for the small Linux image used in these tests. Any image with a shell works.) The `intr = ^C` setting is the mapping just described, and `[ -t 0 ]` is the shell's test for "is standard input a terminal". The same command without `-t` prints `stdin is not a tty`, and descriptor 0 is then `/dev/null`.

**What programs do differently with a terminal.** Programs call `isatty(fd)`. When it is true they print prompts, use colours, line-buffer their output, and ask for passwords. When it is false (a pipe or a file) they assume a machine is reading: no colours, full buffering, no prompts. This complete Python script, which runs unchanged on Linux and macOS, starts the same child first on a pipe and then on a pty, and then sends it the Ctrl-C byte through the master:

```python
import os, pty, sys, time, signal, select
signal.alarm(20)                          # safety net: never hang

child_code = "import os,sys; print('stdout is a tty:', os.isatty(1)); sys.stdout.flush()"

r, w = os.pipe()                          # 1. child whose stdout is a pipe
pid = os.fork()
if pid == 0:
    os.dup2(w, 1); os.close(r); os.close(w)
    os.execvp(sys.executable, [sys.executable, "-c", child_code])
os.close(w)
time.sleep(0.5)
print("via pipe:", os.read(r, 100).decode().strip())
os.waitpid(pid, 0)

pid, master = pty.fork()                  # 2. child whose stdout is a pty slave (forkpty)
if pid == 0:
    os.execvp(sys.executable, [sys.executable, "-c", child_code])
time.sleep(0.5)
print("via pty :", os.read(master, 100).decode().strip())
os.waitpid(pid, 0)

code2 = ("import time\n"                  # 3. the line discipline turns 0x03 into SIGINT
         "print('ready', flush=True)\n"
         "try:\n"
         "    time.sleep(10)\n"
         "except KeyboardInterrupt:\n"
         "    print('child got SIGINT', flush=True)\n")
pid, master = pty.fork()
if pid == 0:
    os.execvp(sys.executable, [sys.executable, "-c", code2])
out = b""
while b"ready" not in out:                # wait until the child really is running
    out += os.read(master, 200)
os.write(master, b"\x03")                 # the byte a terminal sends for Ctrl-C
while select.select([master], [], [], 0.3)[0]:
    try:
        data = os.read(master, 200)
    except OSError:                       # Linux reports EIO when the slave side is closed
        break
    if not data:                          # macOS reports end of file instead
        break
    out += data
print(repr(out.decode()))
os.waitpid(pid, 0)
```

```text
via pipe: stdout is a tty: False
via pty : stdout is a tty: True
'ready\r\n^Cchild got SIGINT\r\n'
```

Three facts are visible. The identical program reports different things depending on what its standard output is. The child received `SIGINT` although we only wrote one byte, so the conversion happens in the kernel, not in the child. And the output contains `^C` and `\r\n`: the line discipline echoed the control character as `^C` and turned each newline into carriage return plus line feed (`ONLCR`), as a real terminal expects. The pipe run has none of that.

**Why `ssh` and `docker exec` need a pty.** If you run `ssh host some-command`, `ssh` does not allocate a pty by default: the command is not interactive, so its input and output are plain pipes. An interactive shell, `vim`, `top` or `sudo` (which refuses to ask for a password without a terminal: "a terminal is required") needs one, so you add `-t`:

```bash
ssh -t host sudo systemctl restart myservice
docker exec -it mycontainer bash      # -i keeps stdin open, -t allocates a pty
docker run --rm -i -t IMAGE true      # if *your* stdin is not a terminal, Docker refuses
```

The last line really prints `cannot attach stdin to a TTY-enabled container because stdin is not a terminal` when run from a script or a CI job that has no terminal. The fix is to drop `-t` there. In CI and cron, leave `-t` off; at a terminal, use both.

> **Pitfall:** Piping a command through `ssh` or `docker exec` and comparing the output with an interactive run can mislead: without a pty, many tools change their output (no colours, different column layout, block-buffered output that appears late). A script that "works interactively but hangs in cron" is often waiting on a prompt that only exists when a terminal is attached.

> **Tip:** To force line-by-line output from a program that buffers when piped, run it under a pty with `script -q /dev/null command` on macOS (on Linux: `script -qc 'command' /dev/null`), or use `stdbuf -oL command` on Linux, or `python3 -u`.

::: deeper
**Sessions, controlling terminals and job control.** A terminal belongs to one **session** (a group of process groups, created with `setsid`). The session leader that opens the terminal makes it the **controlling terminal**. Exactly one process group in the session is the **foreground group**; it receives keyboard signals, and a background process that tries to read the terminal gets `SIGTTIN` and stops. This is the machinery behind `&`, `fg`, `bg` and Ctrl-Z in a shell. When the terminal goes away (the master is closed, for example the SSH connection drops) the kernel sends `SIGHUP` to the session's foreground group. That is why a long job started in a plain SSH session dies when the laptop sleeps, and why `nohup`, `setsid`, `tmux` and `screen` exist: they keep a pty alive independent of your connection.

**Creating a pty in code.** POSIX provides `posix_openpt`, `grantpt`, `unlockpt` and `ptsname` (Linux also exposes a multiplexer at `/dev/ptmx` that hands out a new master and its `/dev/pts/N` slave). The convenience functions `openpty` and `forkpty` wrap this, and Python's `pty.fork()` in the example above calls `forkpty`. On macOS the pty slaves are `/dev/ttys###` and the functions are in `<util.h>`; on Linux they are in `<pty.h>` and need `-lutil` on older glibc versions.

**Buffering.** C's `stdio` and many runtimes choose line buffering when `isatty` is true and full buffering otherwise. So `python script.py | tee log` delays output in blocks, while `python script.py` prints line by line. This is a classic "my logs appear late" cause in data pipelines.

> **Interview:** "Why does `docker exec` need `-it` for a shell?" `-i` keeps standard input open so keystrokes reach the process, and `-t` allocates a pseudo-terminal so the shell sees a terminal: it then prompts, edits lines and handles Ctrl-C. Without `-t` the shell runs non-interactively on pipes.

> **Interview:** "What is a pty and what does the line discipline do?" A pty is a master and slave pair inside the kernel. The emulator or sshd holds the master, the shell uses the slave. The line discipline between them handles echo, canonical line editing, special characters (Ctrl-C to `SIGINT`), newline translation and window-size signals, so programs get terminal behaviour without real hardware.

> **Interview:** "Why does a background job die when I close my SSH session?" The terminal closes, the kernel sends `SIGHUP` to the session's processes, and the default action is to terminate. `nohup`, `disown`, `setsid` or a terminal multiplexer keep the process alive.
:::

::: check
?? What happens to a program's `isatty(1)` when you pipe its output through `grep`?
It returns false, because standard output is then a pipe. Programs typically switch off colours and prompts and use full buffering.

?? Which component turns the Ctrl-C key press into `SIGINT`?
The terminal line discipline in the kernel. It sees the byte `0x03` and sends the signal to the foreground process group of that terminal; the program never receives the byte.

?? Why does `docker run -it` fail in a CI job with "stdin is not a terminal"?
`-t` asks for a pty and the client insists that its own standard input is a terminal too. A CI runner has none, so drop `-t` (and `-i` if nothing is piped in).
:::

::: resources
- Article: [The TTY demystified](https://www.linusakesson.net/programming/tty/) · the classic explanation of ttys, line disciplines, sessions and job control
- Docs: [pty(7)](https://man7.org/linux/man-pages/man7/pty.7.html) · master and slave, `/dev/ptmx`, how to create a pty
- Docs: [termios(3)](https://man7.org/linux/man-pages/man3/termios.3.html) · canonical and raw mode, every flag the line discipline obeys
- Video: [what is a tty? (anthonywritescode)](https://www.youtube.com/watch?v=SYwbEcNrcjI) · eight-minute tour of ttys and ptys
- Video: [Terminals, TTY, PTY, and ANSI Escape Codes](https://www.youtube.com/watch?v=4GBp_WTG66Q) · how emulators, ptys and escape codes fit together
- Docs: [docker container run: -t and -i](https://docs.docker.com/reference/cli/docker/container/run/) · the documented behaviour of pseudo-TTY allocation
- Blog: [Julia Evans: Pseudoterminals](https://jvns.ca/blog/2022/07/20/pseudoterminals/) · a short, friendly explanation of ptys with examples
:::

## Fast I/O for servers

A server spends most of its life waiting: for a client to send a request, for a disk to return a block, for a peer to accept data. The first job of high-performance I/O is to wait for many things at once without dedicating a thread to each. The second is to avoid pointless work while data moves: extra system calls and extra copies. This group covers the readiness APIs (`select`, `poll`, `epoll`), the newer completion-based `io_uring`, the copy-avoiding calls, and then puts them together in the C10K story that shaped nginx, Node.js and Netty.

### Blocking vs non-blocking I/O and the select, poll and epoll family

::: plain
A waiter with one table does nothing while the customer reads the menu: that is **blocking** I/O. A waiter with fifty tables cannot stand at any one of them. Instead, each table has a light that turns on when the customers want something, and the waiter looks at the board of lights and walks to whichever is lit. The board is `select`, `poll` or `epoll`; a faster board shows only the lit tables instead of all fifty.
:::

**Blocking and non-blocking.** By default `read` on a socket or pipe **blocks**: the kernel puts your thread to sleep until data arrives. That is simple, and it is why the simplest server uses one thread per client. Set the flag `O_NONBLOCK` (with `fcntl`, or `SOCK_NONBLOCK` in `socket`) and `read` returns immediately: with data if there is some, or with `-1` and `errno` set to `EAGAIN` (also called `EWOULDBLOCK`) if there is none. Non-blocking alone is not enough: calling `read` in a loop is just polling, which wastes a CPU as the first topic showed. What you need is a way to ask the kernel "tell me when any of these descriptors is ready" and sleep until then. That is **I/O multiplexing**. This C program uses `poll` and runs on Linux and macOS:

```c
#include <stdio.h>
#include <string.h>
#include <unistd.h>
#include <fcntl.h>
#include <errno.h>
#include <poll.h>
#include <sys/wait.h>

int main(void) {
    int fd[2];
    pipe(fd);
    fcntl(fd[0], F_SETFL, O_NONBLOCK);

    char buf[16];
    ssize_t n = read(fd[0], buf, sizeof buf);       /* nothing written yet */
    printf("1. read on empty pipe: n=%zd errno=%s\n", n, n < 0 && errno == EAGAIN ? "EAGAIN" : "other");

    if (fork() == 0) {
        usleep(300 * 1000);
        write(fd[1], "hello", 5);
        _exit(0);
    }

    struct pollfd p = { .fd = fd[0], .events = POLLIN };
    int ready = poll(&p, 1, 50);                     /* wait at most 50 ms */
    printf("2. poll after 50 ms: ready=%d\n", ready);

    ready = poll(&p, 1, 2000);                       /* wait up to 2 s */
    printf("3. poll up to 2 s: ready=%d, POLLIN=%s\n", ready, (p.revents & POLLIN) ? "yes" : "no");

    n = read(fd[0], buf, sizeof buf);
    printf("4. read now: n=%zd data=%.*s\n", n, (int)n, buf);
    wait(NULL);
    return 0;
}
```

```bash
clang -Wall -o nb nb.c && ./nb
# Output:
# 1. read on empty pipe: n=-1 errno=EAGAIN
# 2. poll after 50 ms: ready=0
# 3. poll up to 2 s: ready=1, POLLIN=yes
# 4. read now: n=5 data=hello
```

Step 1 is the non-blocking `read`: no data, so `EAGAIN` and no sleeping. Step 2 asks `poll` to wait at most 50 ms: nothing happened, it returns 0. Step 3 waits up to two seconds and wakes after about 300 ms when the child writes. Step 4 reads the data without blocking because `poll` promised it is there. Note that `poll` reports **readiness** ("a read would not block now"); you still do the `read` yourself.

**Three generations of readiness APIs.**

| | `select` | `poll` | `epoll` (Linux) |
|---|---|---|---|
| You pass | Three bitmaps (`fd_set`) of descriptors | An array of `struct pollfd` | Nothing per call: the set lives in the kernel |
| Limit | `FD_SETSIZE`, 1024 descriptors on Linux | None except the process limit | None except memory and the process limit |
| Cost per call | Copy the sets in, scan all N | Copy the array in, scan all N | Return only the ready ones: cost grows with ready count |
| Setup | None | None | `epoll_create1`, then `epoll_ctl` to add, change or remove |
| Portable | Everywhere, including Windows | POSIX systems | Linux only |

`select` and `poll` are stateless: every call hands the kernel the whole list and the kernel walks all of it. With 10,000 idle connections and 5 active ones, each call still does 10,000 units of work. `epoll` fixes this. You register a descriptor once with `epoll_ctl`; the kernel keeps the interest list and, when a device or socket becomes ready, adds it to a ready list. `epoll_wait` just returns that list. The BSD and macOS equivalent is **kqueue**; Windows uses completion ports (IOCP). Libraries such as libuv, Netty, Python's `selectors` (which picks `epoll` or `kqueue` for you) and Go's runtime hide the difference.

The limits are not theory. This script (run on Linux) pushes a descriptor number past 1024 and tries all three:

```python
import os, resource, select

soft, hard = resource.getrlimit(resource.RLIMIT_NOFILE)
resource.setrlimit(resource.RLIMIT_NOFILE, (min(hard, 4096), hard))   # allow fd numbers above 1024

r, w = os.pipe()
fds = [os.dup(r) for _ in range(1100)]        # push the descriptor numbers past 1024
big = fds[-1]
print("highest descriptor number:", big)

try:
    select.select([big], [], [], 0)
except ValueError as e:
    print("select:", e)

p = select.poll(); p.register(big, select.POLLIN)
print("poll:  registered descriptor", big)

ep = select.epoll(); ep.register(big, select.EPOLLIN)
print("epoll: registered descriptor", big)

f = open("/etc/hostname", "rb")               # a regular file
try:
    ep.register(f.fileno(), select.EPOLLIN)
except OSError as e:
    print("epoll on a regular file:", e)
```

```text
highest descriptor number: 1104
select: filedescriptor out of range in select()
poll:  registered descriptor 1104
epoll: registered descriptor 1104
epoll on a regular file: [Errno 1] Operation not permitted
```

`select` refuses descriptor 1104 (in C it would corrupt memory instead, because `FD_SET` writes past the bitmap). The last line is a useful surprise: `epoll` rejects **regular files** with `EPERM`. Files are considered always ready, so readiness notification makes no sense for them, and reading a file can still block on the disk. That gap is why runtimes use thread pools for file I/O, and why `io_uring` (next topic) exists.

**Level-triggered and edge-triggered.** `epoll` has two modes. **Level-triggered** (the default) reports a descriptor as ready for as long as the condition holds: while unread data remains, every `epoll_wait` returns it. **Edge-triggered** (`EPOLLET`) reports only the *change*: once when new data arrives. If you do not drain it, you hear nothing more until more data arrives. This script, run on Linux, sends ten bytes, reads only four, and waits three times:

```python
import os, select, socket

def demo(name, flags):
    a, b = socket.socketpair()
    a.setblocking(False)
    ep = select.epoll()
    ep.register(a.fileno(), select.EPOLLIN | flags)
    b.send(b"0123456789")                       # 10 bytes arrive
    print(name)
    for i in range(1, 4):
        events = ep.poll(0.2)                   # wait at most 0.2 s
        print(f"  epoll_wait #{i}: {'ready' if events else 'nothing'}", end="")
        if events and i == 1:
            print(f", we read only 4 bytes: {a.recv(4)!r}", end="")
        print()
    b.send(b"AB")                               # new data arrives
    events = ep.poll(0.2)
    print(f"  after 2 new bytes: {'ready' if events else 'nothing'}")
    ep.close(); a.close(); b.close()

demo("level-triggered (the default)", 0)
demo("edge-triggered (EPOLLET)", select.EPOLLET)
```

```text
level-triggered (the default)
  epoll_wait #1: ready, we read only 4 bytes: b'0123'
  epoll_wait #2: ready
  epoll_wait #3: ready
  after 2 new bytes: ready
edge-triggered (EPOLLET)
  epoll_wait #1: ready, we read only 4 bytes: b'0123'
  epoll_wait #2: nothing
  epoll_wait #3: nothing
  after 2 new bytes: ready
```

With edge-triggering, the six unread bytes sit in the socket and the program never hears about them until the next arrival. The rule for `EPOLLET` is therefore: make the descriptor non-blocking and **read until `EAGAIN`** every time. It gives fewer wake-ups but is easy to get wrong. Start with level-triggered.

> **Pitfall:** A non-blocking socket can still block your loop in a different way: the handler does heavy CPU work or calls a blocking function (a DNS lookup, a database call, `time.sleep`). One slow handler stalls every connection. Event loops need handlers that finish fast.

> **Tip:** In Python use `selectors.DefaultSelector()`; it chooses `epoll` on Linux and `kqueue` on macOS, so the same code runs on both, as the last topic of this section shows.

::: deeper
**How `epoll` works inside.** The epoll instance holds a red-black tree of registered descriptors (`epoll_ctl` is a cheap tree operation) and a ready list. Registering adds a callback to each file's wait queue; when the socket gets data, the network stack calls the callback, which links the entry into the ready list and wakes sleepers in `epoll_wait`. That is why the cost follows activity rather than the number of connections.

**Readiness versus completion.** `epoll` says "you may read now"; you then perform the I/O (the **reactor** pattern). Windows IOCP and `io_uring` say "the read you asked for is finished, here are the bytes" (the **proactor** pattern). Completion models can also cover files, which readiness cannot.

**Thundering herd.** If several threads wait on one listening socket, a new connection can wake all of them and only one wins. `EPOLLEXCLUSIVE` (Linux 4.5) wakes one waiter; `SO_REUSEPORT` gives each worker its own listening socket and lets the kernel spread connections, which nginx and many servers use.

**Edge-triggered and fairness.** A busy connection can starve others if you "read until `EAGAIN`" in a loop without a cap. Put a limit per wake-up. With multiple threads and `EPOLLET`, use `EPOLLONESHOT` so that only one thread handles a descriptor at a time.

**History.** `epoll` arrived in Linux 2.5.44 (2002) in response to the C10K work; kqueue was added to FreeBSD in 2000. POSIX only standardises `select` and `poll`.

> **Interview:** "`select` vs `poll` vs `epoll`?" All three wait for readiness on many descriptors. `select` takes bitmaps, is capped at `FD_SETSIZE` (1024) and must rebuild the sets each call; `poll` removes the cap with an array but the kernel still scans every entry per call. `epoll` keeps the interest set in the kernel and returns only ready descriptors, so it scales with active connections, not total ones. It is Linux-only (macOS has kqueue).

> **Interview:** "Level-triggered versus edge-triggered?" Level-triggered reports while data remains; you can read a little and be called again. Edge-triggered reports only on a state change, so you must use non-blocking descriptors and drain each one until `EAGAIN` or you can stall forever. Edge-triggered means fewer wake-ups at the price of more careful code.

> **Interview:** "Why not use `epoll` for regular files?" Regular files are always reported as ready, so `epoll_ctl` refuses them (`EPERM`); disk reads can still block. Use a thread pool, or `io_uring`, for file I/O.
:::

::: check
?? What does `read` return on an empty non-blocking pipe?
It returns -1 with `errno` set to `EAGAIN` (`EWOULDBLOCK`) instead of sleeping.

?? Why does `epoll` scale better than `poll` for 10,000 mostly idle connections?
`poll` copies and scans the whole array on every call, so the cost is proportional to all connections. `epoll` keeps the set in the kernel and returns only the ready descriptors, so the cost is proportional to activity.

?? In the edge-triggered demo, why did `epoll_wait` report nothing after we read only four of the ten bytes?
Edge-triggered mode reports state changes, and nothing changed after the first notification. The remaining bytes stay unread until the program drains the socket; a reader must loop until `EAGAIN`.
:::

::: resources
- Docs: [epoll(7)](https://man7.org/linux/man-pages/man7/epoll.7.html) · the official overview with the level and edge example
- Docs: [poll(2) and select(2) notes](https://man7.org/linux/man-pages/man2/select.2.html) · including the `FD_SETSIZE` warning
- Article: [Select is fundamentally broken](https://idea.popcount.org/2017-01-06-select-is-fundamentally-broken/) · Marek Majkowski on why `select` and `poll` do not scale
- Article: [Beej's Guide to Network Programming: poll](https://beej.us/guide/bgnet/html/#poll) · a gentle `poll` server in C
- Video: [I/O multiplexing with select, poll and epoll](https://www.youtube.com/watch?v=dEHZb9JsmOU) · twenty-minute explanation with code
- Spec: [Kqueue: a generic and scalable event notification facility](https://people.freebsd.org/~jlemon/papers/kqueue.pdf) · the original paper for the BSD and macOS counterpart
- Blog: [Julia Evans: async IO on Linux, select, poll and epoll](https://jvns.ca/blog/2017/06/03/async-io-on-linux--select--poll--and-epoll/) · a friendly walk through the three
:::

### io_uring and asynchronous file I/O

::: plain
With `epoll` you keep walking to the kitchen hatch to ask whether the food is ready, and then you still carry the plates yourself. `io_uring` is a pair of conveyor belts between you and the kitchen. You put a stack of order slips on the first belt; the kitchen takes them, cooks, and puts finished plates and receipts on the second belt. You only ring a bell to tell the kitchen "look at the belt now", and you can often skip even that.
:::

**The problem it solves.** `epoll` gives readiness for sockets, but every actual `read` and `write` is its own system call, and regular files are not supported at all. Linux's older asynchronous interface (`libaio`) works only for files opened with `O_DIRECT` and has its own quirks. Each system call also costs a mode switch (and more since the Spectre-era mitigations). A server doing 1,000,000 small I/Os per second pays for a million crossings into the kernel. `io_uring`, created by Jens Axboe and merged in Linux 5.1 (2019), attacks this directly.

**Two rings in shared memory.** Setup is one call, `io_uring_setup(entries, &params)`, which returns a file descriptor. The program maps memory from it with `mmap`. That memory holds:

- The **submission queue** (SQ): a ring buffer the *program writes* and the kernel reads. Each slot is a **submission queue entry** (SQE) of 64 bytes: an opcode (`READ`, `WRITE`, `ACCEPT`, `RECV`, `SEND`, `FSYNC`, `OPENAT`, and many more), a file descriptor, a buffer address and length, an offset, and a `user_data` value that is echoed back.
- The **completion queue** (CQ): a ring the *kernel writes* and the program reads. Each **completion queue entry** (CQE) holds your `user_data` and a `res` result: the byte count, or a negative `errno`.

[[fig:io_ring]]

The program fills in several SQEs, moves the SQ tail, and calls `io_uring_enter` once: "submit N, wait for at least M completions". The kernel performs the operations (in the same thread where it can, otherwise in kernel worker threads) and writes CQEs. The program drains the CQ. Completions can arrive in any order, which is why `user_data` exists. The following Python script does this by hand, using only the raw system calls (`ctypes` and `mmap`), because the Linux test machine had no C compiler or `liburing`. It queues three reads of a small file at different offsets and submits them with one call:

```python
import ctypes, mmap, os, struct, tempfile

libc = ctypes.CDLL(None, use_errno=True)
libc.syscall.restype = ctypes.c_long
NR_SETUP, NR_ENTER = 425, 426             # arm64 (and the generic table); x86-64 uses the same numbers
OFF_SQ_RING, OFF_SQES = 0, 0x10000000
OP_NOP, OP_READ = 0, 22
ENTER_GETEVENTS = 1

# --- a file to read ---------------------------------------------------------
tmp = tempfile.NamedTemporaryFile(delete=False)
tmp.write(b"alpha-----bravo-----charlie---"); tmp.close()
fd = os.open(tmp.name, os.O_RDONLY)

# --- 1. io_uring_setup: ask the kernel for a ring with 8 slots --------------
params = ctypes.create_string_buffer(120)  # struct io_uring_params
ring_fd = libc.syscall(NR_SETUP, 8, params)
assert ring_fd >= 0, os.strerror(ctypes.get_errno())
sq_entries, cq_entries, _, _, _, features = struct.unpack_from("6I", params, 0)
sq_off = struct.unpack_from("7IIQ", params, 40)  # head tail mask entries flags dropped array
cq_off = struct.unpack_from("7IIQ", params, 80)  # head tail mask entries overflow cqes flags
print(f"ring fd ok, sq_entries={sq_entries}, cq_entries={cq_entries}")

# --- 2. map the shared rings and the submission-entry array -----------------
sq_size = sq_off[6] + sq_entries * 4
cq_size = cq_off[5] + cq_entries * 16
single = features & 1                      # IORING_FEAT_SINGLE_MMAP
ring_len = max(sq_size, cq_size) if single else sq_size
sq_map = mmap.mmap(ring_fd, ring_len, mmap.MAP_SHARED, mmap.PROT_READ | mmap.PROT_WRITE, offset=OFF_SQ_RING)
cq_map = sq_map if single else mmap.mmap(ring_fd, cq_size, mmap.MAP_SHARED,
                                         mmap.PROT_READ | mmap.PROT_WRITE, offset=0x8000000)
sqes = mmap.mmap(ring_fd, sq_entries * 64, mmap.MAP_SHARED, mmap.PROT_READ | mmap.PROT_WRITE, offset=OFF_SQES)

def u32(m, off): return struct.unpack_from("I", m, off)[0]
def put32(m, off, v): struct.pack_into("I", m, off, v)

# --- 3. fill three submission queue entries (SQEs): read 5 bytes at 0, 10, 20
bufs = [ctypes.create_string_buffer(5) for _ in range(3)]
tail = u32(sq_map, sq_off[1]); mask = u32(sq_map, sq_off[2])
for i, off in enumerate((0, 10, 20)):
    idx = tail & mask
    struct.pack_into("BBHiQQIIQ", sqes, idx * 64, OP_READ, 0, 0, fd, off,
                     ctypes.addressof(bufs[i]), 5, 0, 100 + i)   # user_data = 100 + i
    put32(sq_map, sq_off[6] + idx * 4, idx)                      # the index array
    tail += 1
put32(sq_map, sq_off[1], tail)                                   # publish: move the tail

# --- 4. ONE syscall submits all three and waits for all three ---------------
n = libc.syscall(NR_ENTER, ring_fd, 3, 3, ENTER_GETEVENTS, None, 0)
print("io_uring_enter submitted:", n)

# --- 5. reap completions from the CQ ring -----------------------------------
head = u32(cq_map, cq_off[0]); ctail = u32(cq_map, cq_off[1]); cmask = u32(cq_map, cq_off[2])
while head != ctail:
    user_data, res, _ = struct.unpack_from("QiI", cq_map, cq_off[5] + (head & cmask) * 16)
    print(f"completion: user_data={user_data} res={res}")
    head += 1
put32(cq_map, cq_off[0], head)
print("data:", [b.raw for b in bufs])
os.close(ring_fd); os.close(fd); os.unlink(tmp.name)
```

```text
ring fd ok, sq_entries=8, cq_entries=16
io_uring_enter submitted: 3
completion: user_data=100 res=5
completion: user_data=101 res=5
completion: user_data=102 res=5
data: [b'alpha', b'bravo', b'charl']
```

Three reads, one `io_uring_enter` call. In real C code you would use `liburing`, whose helpers (`io_uring_get_sqe`, `io_uring_prep_read`, `io_uring_submit`, `io_uring_wait_cqe`) hide this bookkeeping; the script is only meant to show that there is no magic. (Python has no memory barriers here; C code must use acquire and release ordering on the ring indexes, which `liburing` does.) The constants (system call numbers 425 and 426, opcode 22 for `READ`) are those of the 64-bit ARM and x86-64 Linux ABI the script ran on; macOS has no `io_uring`.

**What it adds over `epoll`.**

| | `epoll` | `io_uring` |
|---|---|---|
| Model | Readiness, then you call `read` or `write` | You submit the operation; you get a completion |
| Regular files | Not supported | Supported (`READ`, `WRITE`, `FSYNC`, `OPENAT`, ...) |
| System calls | One `epoll_wait` plus one call per I/O | One `io_uring_enter` for many operations, or none with `SQPOLL` |
| Extras | | Linked operations, registered files and buffers, multishot `ACCEPT` and `RECV` |
| Age and maturity | Since 2002, ubiquitous | Since 2019, fast-moving, Linux only |

**Security and availability.** `io_uring` exposes a large attack surface in the kernel, and Google reported in 2023 that most of its kernel exploit bounty submissions involved it, leading it to disable it on ChromeOS and block it for Android apps. Linux gained a sysctl, `kernel.io_uring_disabled`: `0` allows everyone, `1` restricts creation to privileged processes or a chosen group, `2` disables it (kernel documentation checked for this guide). The Docker default seccomp profile does not list the `io_uring` system calls, so they fail inside a default container unless you relax the profile. Check before you rely on it in a containerised production setting.

> **Pitfall:** `io_uring` is not automatically faster. For a server with a few hundred connections doing small work, `epoll` is as fast and much better understood. The gains show up at high I/O rates, on NVMe storage and in syscall-bound workloads.

> **Tip:** Check support with `cat /proc/sys/kernel/io_uring_disabled` (the file is missing on older kernels that predate the sysctl) and `uname -r`. On the test machine (kernel 6.8) it printed `0`.

::: deeper
**Features worth knowing.** *Fixed buffers and files*: register buffers and descriptors once so the kernel avoids re-mapping them on every operation. *Linking* (`IOSQE_IO_LINK`): chain operations so the next starts only after the previous succeeds (for example write, then fsync). *Multishot*: one `ACCEPT` or `RECV` request keeps posting completions, and *provided buffers* let the kernel pick a buffer when data arrives. *`SQPOLL`*: a kernel thread polls the SQ, so a busy program submits work with no system call at all, at the price of a burning core.

**Ordering and overflow.** SQEs are started in order but may complete in any order. If the CQ fills faster than the program drains it, completions are held in an overflow list (and a flag is set) rather than lost; size the CQ for your peak.

**Versions.** The interface was added in 5.1 and grew with each kernel: plain `READ` and `WRITE` opcodes and network operations appeared in the 5.x series, and the sysctl above came later. The kernel.org front page on 1 January 2027 listed mainline 7.4 (released 2026-12-20) and long-term series such as 6.18, 6.12 and 6.6, so any current distribution has a mature `io_uring`; an enterprise kernel older than 5.10 may not.

**Who uses it.** Storage engines and proxies on Linux (through `liburing`, or Rust runtimes such as tokio-uring and glommio). Mainstream runtimes mostly still use `epoll` plus a thread pool. macOS offers `kqueue` and Grand Central Dispatch; Windows offers IOCP and its own I/O ring API.

> **Interview:** "What is `io_uring` and how is it different from `epoll`?" It is a Linux asynchronous I/O interface built on two ring buffers shared between user space and the kernel: a submission queue and a completion queue. The program queues operations and the kernel posts results, so many operations cost one system call (or none with `SQPOLL`), and regular files are supported. `epoll` only reports readiness and leaves each `read` and `write` as a separate system call.

> **Interview:** "Why would an administrator disable `io_uring`?" It makes a large part of the kernel reachable from unprivileged code and has had many vulnerabilities, so hardened environments restrict it with `kernel.io_uring_disabled` or seccomp.
:::

::: check
?? Name the two shared rings of `io_uring` and who writes each one.
The submission queue is written by the program (requests) and read by the kernel. The completion queue is written by the kernel (results) and read by the program.

?? Why does every SQE carry a `user_data` field?
Completions can arrive in a different order from submission, and the kernel copies `user_data` into the matching completion entry, so the program can tell which request finished.

?? In the script, how many system calls moved data for three reads?
One `io_uring_enter` call submitted and completed all three (plus the one-time `io_uring_setup` and the `mmap` calls to set the rings up).
:::

::: resources
- Article: [Lord of the io_uring](https://unixism.net/loti/) · free, hands-on guide with C examples and liburing
- Article: [Efficient IO with io_uring](https://kernel.dk/io_uring.pdf) · the design paper by its author
- Docs: [io_uring(7)](https://man7.org/linux/man-pages/man7/io_uring.7.html) · overview with a complete C example
- Repo: [axboe/liburing](https://github.com/axboe/liburing) · the helper library and its man pages
- Video: [The Design and Evolution of io_uring by Jens Axboe](https://www.youtube.com/watch?v=y4cb39pBp0I) · a talk by the author
- Blog: [Google Security Blog: Learnings from kCTF VRP's 42 Linux kernel exploits](https://security.googleblog.com/2023/06/learnings-from-kctf-vrps-42-linux.html) · why Google restricted io_uring
- Docs: [Kernel sysctl reference: io_uring_disabled](https://docs.kernel.org/admin-guide/sysctl/kernel.html) · the values 0, 1 and 2
:::

### Zero-copy I/O: sendfile, splice and mmap

::: plain
Suppose you must deliver a parcel from the warehouse to the post office. The slow way is to carry it to your desk, open it, repack it into a second box, and carry that to the post office. The fast way is to tell the warehouse to hand it straight to the post van. Every time the CPU copies bytes from one memory buffer to another it is repacking the parcel. Zero-copy calls skip the desk.
:::

**Where the copies come from.** Sending a file over a network with a plain loop, `read(file, buf)` then `write(socket, buf)`, involves:

1. The disk controller moves the data into the **page cache** by DMA (no CPU).
2. `read` copies it from the page cache into your user buffer (**CPU copy 1**).
3. `write` copies it from your buffer into the kernel's socket buffer (**CPU copy 2**).
4. The network card reads the socket buffer by DMA.

That is two CPU copies and four mode switches (two system calls, each crossing in and out), yet your program never looked at the bytes. The copies cost CPU time and pollute the CPU caches.

[[fig:io_zerocopy]]

**`sendfile`.** `sendfile(out_fd, in_fd, offset, count)` asks the kernel to move the data from a file to another descriptor (usually a socket) without going through user space. The kernel appends the page-cache pages, or references to them, to the socket buffer. On network cards that support scatter-gather DMA, the card gathers the data straight from the page cache, and the CPU does no copy at all. On Linux `sendfile` is the classic tool; the Java call `FileChannel.transferTo` uses it. On macOS `sendfile` exists with a different signature and works on sockets only. Compare the two loops with this script, run on Linux. It sends a 1 GiB file over the loopback network, twice with each method, and counts system calls in each loop:

```python
import os, socket, threading, time, resource, tempfile

SIZE = 1024 ** 3                                     # 1 GiB test file
path = os.path.join(tempfile.gettempdir(), "io_zc_test.bin")
with open(path, "wb") as f:
    block = os.urandom(1 << 20)
    for _ in range(SIZE >> 20):
        f.write(block)

def drain(conn):                                     # receiver: read and discard
    buf, got = bytearray(1 << 20), 0
    while got < SIZE:
        got += conn.recv_into(buf)

def run(name, send):
    srv = socket.socket(); srv.bind(("127.0.0.1", 0)); srv.listen(1)
    cli = socket.create_connection(srv.getsockname()); conn, _ = srv.accept()
    t = threading.Thread(target=drain, args=(conn,)); t.start()
    r0, w0 = resource.getrusage(resource.RUSAGE_SELF), time.perf_counter()
    calls = send(cli)
    t.join()
    r1, w1 = resource.getrusage(resource.RUSAGE_SELF), time.perf_counter()
    print(f"{name:20} calls={calls:6}  wall={w1-w0:.2f}s  cpu={(r1.ru_utime+r1.ru_stime)-(r0.ru_utime+r0.ru_stime):.2f}s")
    for s in (cli, conn, srv): s.close()

def read_send(sock):                                 # user-space copy: read() then send()
    calls = 0
    with open(path, "rb", buffering=0) as f:
        while data := f.read(64 * 1024):
            sock.sendall(data); calls += 2
    return calls

def with_sendfile(sock):                             # kernel-only path
    calls, off, fd = 0, 0, os.open(path, os.O_RDONLY)
    while off < SIZE:
        off += os.sendfile(sock.fileno(), fd, off, 1 << 20); calls += 1
    os.close(fd)
    return calls

for _ in range(2):                                   # second round: file is in the page cache
    run("read + send 64 KiB", read_send)
    run("sendfile 1 MiB", with_sendfile)
os.unlink(path)
```

```text
read + send 64 KiB   calls= 32768  wall=0.25s  cpu=0.39s
sendfile 1 MiB       calls=  1024  wall=0.08s  cpu=0.13s
read + send 64 KiB   calls= 32768  wall=0.24s  cpu=0.40s
sendfile 1 MiB       calls=  1024  wall=0.09s  cpu=0.13s
```

The `sendfile` loop used a thirtieth of the system calls and about a third of the CPU time, even though part of the `cpu` figure is the receiving thread in the same process. This is one run on a small virtual machine, in a process with Python overhead; treat the ratio, not the absolute numbers, as the lesson, and expect yours to differ. Different buffer sizes change the call counts (64 KiB versus 1 MiB here), which also matters.

**`splice` and `tee`.** `splice(fd_in, fd_out, len)` moves data between two descriptors inside the kernel, as long as **one of them is a pipe**. The kernel moves page *references* through the pipe buffer instead of copying bytes. It is more general than `sendfile` (for example socket to file, or socket to socket through a pipe). Python exposes it as `os.splice`:

```python
import os, socket, tempfile

path = os.path.join(tempfile.gettempdir(), "io_splice.txt")
with open(path, "wb") as f:
    f.write(b"hello from the page cache\n")

a, b = socket.socketpair()
pr, pw = os.pipe()
fd = os.open(path, os.O_RDONLY)

n1 = os.splice(fd, pw, 100)            # file -> pipe: the kernel moves page references
n2 = os.splice(pr, a.fileno(), n1)     # pipe -> socket
print("spliced", n1, "then", n2, "bytes; receiver got:", b.recv(100))
os.unlink(path)
```

```text
spliced 26 then 26 bytes; receiver got: b'hello from the page cache\n'
```

The data went file to pipe to socket without ever entering the script's memory. `os.splice` does not exist on macOS (`hasattr(os, "splice")` is `False` there). Related calls: `copy_file_range` copies between two files in the kernel (and lets the file system do it with reflinks where supported), and `MSG_ZEROCOPY` is a flag for `send` on sockets that avoids the copy into the socket buffer for large sends, with completion notifications.

**`mmap`.** `mmap` maps a file into your address space, so the page cache pages *are* your memory: no `read` copy, and you access the file with ordinary loads and stores. But a first access to each page triggers a **page fault**. This script (runs on macOS and Linux) touches one byte in each page of a 64 MiB file and counts the minor faults:

```python
import mmap, os, resource, tempfile

size = 64 * 1024 * 1024
path = os.path.join(tempfile.gettempdir(), "io_mm_test.bin")
with open(path, "wb") as f:
    f.write(b"\x01" * size)

def faults():
    return resource.getrusage(resource.RUSAGE_SELF).ru_minflt

with open(path, "rb") as f:
    m = mmap.mmap(f.fileno(), 0, prot=mmap.PROT_READ)
    before = faults()
    total = 0
    for off in range(0, size, mmap.PAGESIZE):     # touch one byte per page
        total += m[off]
    after = faults()
    print(f"pages in file: {size // mmap.PAGESIZE}, sum of first byte of each page: {total}")
    print(f"minor page faults while touching them: {after - before}")
    before = faults()
    for off in range(0, size, mmap.PAGESIZE):     # touch them again: mapping exists now
        total += m[off]
    print(f"second pass: {faults() - before} faults")
    m.close()
os.unlink(path)

```

```text
# macOS (16 KiB pages)
pages in file: 4096, sum of first byte of each page: 4096
minor page faults while touching them: 4096
second pass: 0 faults
# Linux (4 KiB pages)
pages in file: 16384, sum of first byte of each page: 16384
minor page faults while touching them: 1024
second pass: 0 faults
```

On the Mac, one fault per page (pages are 16 KiB on Apple silicon). On Linux there were 16,384 pages but only 1,024 faults: the kernel maps several neighbouring pages that are already in the page cache on each fault ("fault-around", 16 pages of 4 KiB by default), which fits the numbers. The second pass has no faults because the mappings exist. So `mmap` trades system calls for page faults, and it wins when you access the same data repeatedly or randomly; it is not automatically faster for one sequential pass.

**Why Kafka and nginx use it.** A Kafka broker appends messages to log files sequentially and serves consumers by reading those files. The recent data is in the page cache, and the broker sends it to consumers with `transferTo`, which is `sendfile`. The data never enters the JVM heap, so no garbage, no copies. nginx does the same for static files with the `sendfile on;` directive. Both gain CPU and memory bandwidth, which is what limits a fast network link.

> **Pitfall:** Zero-copy works only when the server does not need to touch the bytes. With TLS in user space (the server must encrypt), compression, or protocol rewriting, the data has to come into the process. Kafka's zero-copy path is therefore lost when brokers use TLS to consumers (kernel TLS, `kTLS`, can restore it on Linux), and nginx cannot `sendfile` a response it gzips on the fly.

> **Pitfall:** Reading through `mmap` a file that another process truncates makes your process receive `SIGBUS` when it touches a page beyond the new end. `read` would just return fewer bytes.

::: deeper
**Counting copies exactly.** Read and write: 2 CPU copies + 2 DMA. `sendfile` without scatter-gather: 1 CPU copy (page cache to socket buffer) + 2 DMA. `sendfile` with scatter-gather DMA: 0 CPU copies, and only descriptors (page pointer and length) are put in the socket buffer. Check your card's features with `ethtool -k eth0` (look for `scatter-gather: on`).

**Page cache and writes.** The page cache is what makes these tricks possible: the disk data is there once, and everyone (read, mmap, sendfile) shares it. A cold file has first to be read from disk, so zero-copy helps with *CPU*, not with slow disks. `O_DIRECT` does the opposite: it bypasses the cache, usually for databases that manage their own cache (the file-systems section covers it).

**`vmsplice`, `MSG_ZEROCOPY`, and the catch.** Zero-copy sends with `MSG_ZEROCOPY` pin user pages until the network stack is done, and notify you by a message on the socket's error queue; it pays off only for large sends (the kernel docs suggest around 10 KB and up) because of the bookkeeping. Modifying a buffer before the completion arrives is a bug.

**GPU and RDMA.** The same idea appears in data-centre hardware: RDMA lets a network card write directly into another machine's memory, and GPUDirect lets a card and a GPU exchange data without going through host memory. They all remove copies on the path.

> **Interview:** "Why is Kafka fast?" Sequential appends to log files (disks and page cache like sequential access), batching, and zero-copy reads: consumers are served from the page cache with `sendfile`, so data goes from the cache to the network card without passing through the broker's user space or the JVM heap.

> **Interview:** "Explain `sendfile`." It copies data between a file and a socket inside the kernel. It avoids the two user-space copies and the extra system call and context switches of `read` plus `write`. The limitation is that the application cannot transform the data on the way.

> **Interview:** "`mmap` versus `read`?" `mmap` makes the file part of your address space and avoids a copy, but pays page faults and TLB cost and gives no error handling on I/O failure except signals. `read` is simple and predictable and is often as fast for sequential access with large buffers.
:::

::: check
?? How many CPU copies does the `read` then `write` path make, and how many does `sendfile` make on a card with scatter-gather DMA?
Two for `read` and `write` (page cache to user buffer, user buffer to socket buffer). Zero for `sendfile` with scatter-gather DMA, because only references are queued and the card reads the page cache directly.

?? Why does `splice` need a pipe on one side?
It works by moving page references in the pipe's internal buffer instead of copying data, so the kernel needs a pipe as the intermediate holder.

?? Why did the Linux `mmap` run show fewer page faults than pages?
The kernel maps several neighbouring, already cached pages on each fault ("fault-around"), so one fault covers many pages.
:::

::: resources
- Docs: [sendfile(2)](https://man7.org/linux/man-pages/man2/sendfile.2.html) · semantics, limits and the note about what the input file must support
- Docs: [splice(2)](https://man7.org/linux/man-pages/man2/splice.2.html) · moving data through a pipe
- Article: [Zero copy I/O in Java, with sendfile](https://developer.ibm.com/articles/j-zerocopy/) · IBM article counting the copies with and without sendfile
- Docs: [Apache Kafka design: efficiency](https://kafka.apache.org/documentation/#maximizingefficiency) · the page cache and `sendfile` explanation by the Kafka authors
- Docs: [Linux kernel: MSG_ZEROCOPY](https://docs.kernel.org/networking/msg_zerocopy.html) · when zero-copy sends help and when they do not
- Video: [Why Is Kafka So Fast? Sequential I/O, Page Cache, Zero Copy](https://www.youtube.com/watch?v=V2tQ4kHZefw) · a nine-minute visual explanation
- Docs: [mmap(2)](https://man7.org/linux/man-pages/man2/mmap.2.html) · flags, `MAP_SHARED`, and the `SIGBUS` note
:::

### The C10K problem: how nginx, Node.js and Netty serve many connections

::: plain
A small restaurant can hire one waiter per table. That works for twenty tables and collapses at ten thousand: the payroll, the crowded aisles and the waiters bumping into each other cost more than the food. A better restaurant has a handful of waiters who each watch many tables and respond to whoever calls. The first is thread-per-connection. The second is an event loop.
:::

**The problem.** In 1999 Dan Kegel posted "The C10K problem": how can one server handle **ten thousand concurrent connections**? At the time the normal design was one process or thread per connection, and it did not scale. The number is a symbol; today's question is C100K or C1M, and the answer is the same family of ideas.

**Why thread-per-connection hurts.** Each thread needs a stack (often 1 to 8 MiB of reserved address space, with part of it actually used), kernel bookkeeping, and a scheduler slot. With thousands of threads the kernel spends more time switching than doing work, caches are thrashed, and most threads are idle anyway: a typical connection waits for the client far longer than it computes. That said, modern Linux (with the NPTL thread library) copes with many thousands of threads, so the problem is no longer a cliff but a steady cost in memory and latency.

**The event loop.** A small number of threads each run a loop: ask `epoll` (or `kqueue`) which connections are ready, handle each one briefly with non-blocking calls, go back to waiting. One thread can manage tens of thousands of connections because idle ones cost only a few kilobytes and no scheduling. This complete script runs both designs. It starts an echo server (first an event-loop one, then a thread-per-connection one) and a client that opens 2,000 connections and checks each echo:

```python
import resource, selectors, socket, subprocess, sys, threading, time

def raise_nofile(n):
    soft, hard = resource.getrlimit(resource.RLIMIT_NOFILE)
    want = n if hard == resource.RLIM_INFINITY else min(n, hard)
    resource.setrlimit(resource.RLIMIT_NOFILE, (want, hard))


def event_server(total):
    """One thread, one epoll/kqueue: the event loop."""
    sel = selectors.DefaultSelector()
    srv = socket.socket(); srv.bind(("127.0.0.1", 0)); srv.listen(4096); srv.setblocking(False)
    print(srv.getsockname()[1], flush=True)
    sel.register(srv, selectors.EVENT_READ)
    closed = 0
    while closed < total:
        for key, _ in sel.select():
            if key.fileobj is srv:
                while True:
                    try: c, _ = srv.accept()
                    except BlockingIOError: break
                    c.setblocking(False); sel.register(c, selectors.EVENT_READ)
            else:
                c = key.fileobj
                try: data = c.recv(4096)
                except BlockingIOError: continue
                if data: c.send(data)
                else: sel.unregister(c); c.close(); closed += 1
    print(f"event loop done, threads used = {threading.active_count()} (backend {type(sel).__name__})", flush=True)

def thread_server(total):
    """One thread per connection, each blocked in recv()."""
    srv = socket.socket(); srv.bind(("127.0.0.1", 0)); srv.listen(4096)
    print(srv.getsockname()[1], flush=True)
    peak_threads = [1]
    def handle(c):
        while True:
            data = c.recv(4096)
            if not data: break
            c.sendall(data)
        c.close()
    ts = []
    for _ in range(total):
        c, _ = srv.accept()
        t = threading.Thread(target=handle, args=(c,)); t.start(); ts.append(t)
        peak_threads[0] = max(peak_threads[0], threading.active_count())
    for t in ts: t.join()
    print(f"thread-per-connection done, peak threads = {peak_threads[0]}", flush=True)

def client(port, n):
    raise_nofile(n + 100)
    t0 = time.perf_counter()
    socks = []
    while len(socks) < n:
        try:
            socks.append(socket.create_connection(("127.0.0.1", port)))
        except ConnectionError:         # the listen backlog was full: wait and retry
            time.sleep(0.005)
    for i, s in enumerate(socks): s.sendall(b"ping %d\n" % i)
    ok = sum(1 for i, s in enumerate(socks) if s.recv(64) == b"ping %d\n" % i)
    dt = time.perf_counter() - t0
    for s in socks: s.close()
    print(f"client: {ok}/{n} echoes correct in {dt:.2f} s", flush=True)

if __name__ == "__main__":
    mode, n = sys.argv[1], int(sys.argv[2])
    if mode in ("event", "thread"):
        raise_nofile(n + 100)
        (event_server if mode == "event" else thread_server)(n)
    else:                                   # driver: start the server, then the client
        for m in ("event", "thread"):
            srv = subprocess.Popen([sys.executable, __file__, m, str(n)], stdout=subprocess.PIPE, text=True)
            port = int(srv.stdout.readline())
            client(port, n)
            print(srv.stdout.readline().strip())
            srv.wait()
```

Run on Linux (`python3 c10k.py drive 2000`):

```text
client: 2000/2000 echoes correct in 0.03 s
event loop done, threads used = 1 (backend EpollSelector)
client: 2000/2000 echoes correct in 0.26 s
thread-per-connection done, peak threads = 2001
```

Both servers answered all 2,000 clients correctly, which shows that thread-per-connection is not *broken* at this size. The difference is in the cost: the event loop served everything from **one** thread using `epoll`, the other needed 2,001 threads, and in this run it was several times slower to connect everyone. (This is a toy, not a benchmark, and the timings vary. On the Mac the event-loop server ran the same way with `kqueue`; the thread-per-connection variant was unreliable there because of the small default listen backlog, a useful reminder that the operating system has limits of its own.)

**How real servers do it.**

| Server | Design |
|---|---|
| **nginx** | A master process and several **worker processes** (often one per CPU core, `worker_processes auto;`). Each worker runs its own `epoll` loop over thousands of connections, never blocks, and uses `sendfile` for files. |
| **Node.js** | One JavaScript thread runs the event loop built on **libuv** (`epoll` on Linux, `kqueue` on macOS). Operations that cannot be made non-blocking, such as file system calls, DNS and some crypto, go to a small thread pool (four threads by default). |
| **Netty** (used by Spark's transport layer, Cassandra and many gateways) | An `EventLoopGroup` of threads; each connection (channel) is bound to **one** event loop for life, so its handlers run on a single thread and need no locks. Blocking work must be moved off the loop. |
| **Kafka broker** | An acceptor thread, a set of network threads (`num.network.threads`) each with a Java NIO selector, and a separate pool of I/O threads (`num.io.threads`) for request handling and disk. |
| **Go, Erlang, Java virtual threads** | You write thread-per-connection code, but the threads are cheap user-level tasks that the runtime multiplexes over a few OS threads and an event loop. Java 21 made virtual threads a standard feature. |

**What to watch when you run one.** A server hits operating-system limits well before CPU: the open-files limit (`ulimit -n`, per process; `fs.file-max`, system-wide), the **listen backlog** (`listen(fd, N)` capped by `net.core.somaxconn`), and ephemeral ports on the client side. Event-loop servers also need **back-pressure** (stop reading from a fast client when its replies cannot be sent), and a rule: **never block the loop**. One handler that calls a slow database or does heavy computation freezes every other connection on that loop.

> **Pitfall:** CPU-heavy work in Node.js (parsing a huge JSON, hashing in a loop) blocks all requests because they share the one thread. Move it to `worker_threads`, a separate service or a queue.

> **Tip:** When a server "cannot accept more connections" while CPU is idle, check `ulimit -n` for the process (in `/proc/<pid>/limits` on Linux), `ss -ltn` for accept queues that are full, and `dmesg` or `nstat` for listen-queue drops. Raising limits is often the whole fix.

::: deeper
**Multi-core event loops.** One loop uses one core. Servers run one loop per core and distribute connections: nginx workers share the listening socket or use `SO_REUSEPORT`; Netty's boss group accepts and hands connections to worker loops. Sharing no state between loops (shared-nothing) avoids locks, which is also how Redis-like systems scale by partitioning.

**Memory per connection.** An idle TCP connection costs kernel socket buffers (tunable, often tens of KiB when active, far less idle) plus application state. The event loop's advantage is mostly that its per-connection state is a small object, not a 1 MiB reserved stack and a scheduler entity.

**The cost of "just add threads".** Threads are fine when the work per request is blocking and long (a database call, a CPU-heavy job) and the concurrency is in the hundreds. Event loops shine when there are many mostly-idle connections (chat, WebSockets, proxies, streaming). Many systems combine them: an event loop for I/O and a worker pool for blocking or CPU work.

**From C10K to C10M.** At millions of connections the kernel's own network stack becomes the bottleneck, and systems bypass it with kernel-bypass libraries (DPDK, XDP) or with careful tuning (`SO_REUSEPORT`, RSS queues, interrupt affinity).

> **Interview:** "What is the C10K problem and how was it solved?" It is the challenge of serving ten thousand concurrent connections on one machine when the standard design used one process or thread per connection. It was solved by scalable readiness notification (`epoll`, `kqueue`) and event loops that handle many non-blocking connections per thread, plus fixes to the operating-system limits.

> **Interview:** "Why is Node.js single-threaded yet handles many connections?" Network I/O is non-blocking and driven by an `epoll`-based event loop, so the one JavaScript thread only runs short callbacks when data is ready. Blocking work goes to libuv's thread pool. CPU-bound JavaScript is the weak spot because it blocks the loop.

> **Interview:** "Event loop versus thread-per-connection: trade-offs?" Threads give simple sequential code and use all cores naturally, but cost memory and scheduling overhead at high connection counts. Event loops scale to many idle connections cheaply but need non-blocking code, and a blocking call stalls everything on that loop.
:::

::: check
?? Why can one event-loop thread serve thousands of connections?
Most connections are idle. The loop waits in `epoll` and only touches the few that are ready, using non-blocking calls, so an idle connection costs a small amount of memory and no thread or scheduling.

?? What does nginx do to use all cores?
It runs several worker processes, typically one per core, each with its own `epoll` event loop over its own set of connections.

?? Name two operating-system limits that cap connections before the CPU does.
The per-process open-files limit (`ulimit -n`) and the listen backlog (`somaxconn`); others are the system-wide file limit and ephemeral ports.
:::

::: resources
- Article: [The C10K problem](http://www.kegel.com/c10k.html) · Dan Kegel's original survey of I/O strategies
- Blog: [Inside NGINX: How We Designed for Performance and Scale](https://blog.nginx.org/blog/inside-nginx-how-we-designed-for-performance-scale) · the worker and event-loop architecture
- Docs: [Node.js: the event loop, timers and process.nextTick](https://nodejs.org/en/learn/asynchronous-work/event-loop-timers-and-nexttick) · the phases of the loop
- Docs: [libuv design overview](https://docs.libuv.org/en/v1.x/design.html) · the event loop and thread pool under Node.js
- Video: [Everything you need to know about the Node.js event loop (Bert Belder)](https://www.youtube.com/watch?v=PNa9OMajw9w) · keynote by a libuv author
- Video: [How NGINX handles millions of requests with just one process](https://www.youtube.com/watch?v=I6dpN0geIb4) · short visual on worker processes and event loops
- Docs: [Netty user guide for 4.x](https://netty.io/wiki/user-guide-for-4.x.html) · event loops, channels and handlers
:::


## Wrap-up

### Cheat sheet

| Task | Command or idea |
|---|---|
| See interrupt counts per CPU | `cat /proc/interrupts`; bottom halves in `/proc/softirqs` |
| See which device owns a major number | `cat /proc/devices` |
| Read a device node | `ls -l /dev/NAME` (`c` or `b`, then major, minor); macOS: `stat -f '%Hr %Lr' FILE` |
| Loaded modules and details | `lsmod`, `modinfo NAME`, `sudo modprobe NAME`, `dmesg \| tail` |
| Ask udev about a device | `udevadm info -q all -n /dev/NAME`; watch events with `udevadm monitor` |
| Is stdin a terminal (shell) | `[ -t 0 ]`; in code `isatty(0)`; the name: `tty` |
| Interactive remote or container shell | `ssh -t host cmd`, `docker exec -it NAME bash`; drop `-t` in cron and CI |
| Terminal settings | `stty -a` (`intr = ^C`, `icanon`, `echo`) |
| Make a descriptor non-blocking | `fcntl(fd, F_SETFL, O_NONBLOCK)`; empty read gives `EAGAIN` |
| Wait on many descriptors | `select` (max 1024), `poll`, `epoll` (Linux), `kqueue` (macOS, BSD) |
| Edge-triggered rule | `EPOLLET` plus non-blocking plus read until `EAGAIN` |
| Portable event loop in Python | `selectors.DefaultSelector()` |
| Async file I/O on Linux | `io_uring` (`liburing`); check `/proc/sys/kernel/io_uring_disabled` |
| Send a file without copying it to user space | `sendfile(out_fd, in_fd, off, n)`; Java `FileChannel.transferTo` |
| Move data between fds in the kernel | `splice` (one side must be a pipe), `copy_file_range` for file to file |
| Map a file into memory | `mmap`; touching pages causes page faults, `SIGBUS` if the file shrinks |
| Copies in read plus write | 2 CPU copies + 2 DMA; `sendfile` with scatter-gather: 0 CPU copies |
| Connection limits to check | `ulimit -n`, `/proc/PID/limits`, `net.core.somaxconn`, `ss -ltn` |
| Why nginx and Node.js scale | Few threads, each an `epoll` or `kqueue` loop over non-blocking sockets |

### Practice

::: try
**1. Build an event-loop server (interview classic).** Write a TCP server that handles many clients in **one thread** with `selectors`. It must accept new connections, answer each message with the same text in upper case, and clean up when a client closes. Test it with three clients in the same script and print the answers.
:::

?? A solution to 1

```python
import selectors, socket, threading

def serve(srv):
    sel = selectors.DefaultSelector()
    srv.setblocking(False)
    sel.register(srv, selectors.EVENT_READ)
    while True:
        for key, _ in sel.select():
            sock = key.fileobj
            if sock is srv:
                conn, _ = srv.accept()
                conn.setblocking(False)
                sel.register(conn, selectors.EVENT_READ)
            else:
                data = sock.recv(4096)
                if data:
                    sock.send(data.upper())      # "echo" in upper case, so we can see it worked
                else:
                    sel.unregister(sock)
                    sock.close()

srv = socket.socket()
srv.bind(("127.0.0.1", 0))
srv.listen()
threading.Thread(target=serve, args=(srv,), daemon=True).start()

clients = [socket.create_connection(srv.getsockname()) for _ in range(3)]
for i, c in enumerate(clients):
    c.sendall(f"client {i}".encode())
for c in clients:
    print(c.recv(100).decode())
```

Run with `python3 echo_sel.py`, it printed:

```text
CLIENT 0
CLIENT 1
CLIENT 2
```

Every socket is non-blocking (the client sockets are set with `setblocking(False)` on accept; the listening one too), the only blocking call is `sel.select()`, and a zero-byte `recv` means the peer closed. A real server would also buffer partial writes, because `send` on a non-blocking socket may accept only part of the data. In the interview, say that out loud.

::: try
**2. Wait for input or a timeout.** Write a C program that waits up to three seconds for data on standard input. If data arrives, print it; if not, print a timeout message. Use `poll`, not `sleep` and not a blocking `read`. Run it once with input and once without.
:::

?? A solution to 2

```c
#include <stdio.h>
#include <unistd.h>
#include <poll.h>

int main(void) {
    struct pollfd p = { .fd = STDIN_FILENO, .events = POLLIN };
    int n = poll(&p, 1, 3000);                 /* wait up to 3 seconds */
    if (n == 0) {
        puts("timeout: no input in 3 s");
    } else if (p.revents & POLLIN) {
        char buf[64];
        ssize_t got = read(STDIN_FILENO, buf, sizeof buf - 1);
        if (got > 0) { buf[got] = 0; printf("got: %s", buf); }
        else puts("end of input");
    }
    return 0;
}
```

```bash
clang -Wall -o waitin waitin.c
echo hello | ./waitin
sleep 5 | ./waitin
# Output:
# got: hello
# timeout: no input in 3 s
```

`poll` returns 0 on timeout and otherwise sets `revents`. In the second run `sleep 5` keeps the pipe open without writing anything, so the program waits the full three seconds.

::: try
**3. Colour only for terminals.** Write a Python script that prints `build OK` in green when standard output is a terminal and in plain text when it is not. Show the output through a pipe and through a pseudo-terminal, and explain why they differ.
:::

?? A solution to 3

```python
import sys
msg = "build OK"
if sys.stdout.isatty():
    msg = "\033[32m" + msg + "\033[0m"
print(msg)
```

```bash
python3 colour.py | cat -v
python3 -c "
import pty, sys
pty.spawn([sys.executable, 'colour.py'])" | cat -v
# Output:
# build OK
# ^[[32mbuild OK^[[0m^M
```

With a pipe, `isatty` is false and the text is plain. `pty.spawn` runs the script on a pseudo-terminal, so `isatty` is true and the escape codes appear (`cat -v` shows the escape byte as `^[`). The trailing `^M` is the carriage return the line discipline adds. This is the reason `grep --color=auto` and `ls --color=auto` colour only terminal output.

::: try
**4. Scenario: "the server refuses new connections but CPU is idle".** A Java service behind nginx stops accepting clients at about 1,000 connections. List what you would check on Linux, in order, and what each check tells you.
:::

?? A solution to 4

1. `cat /proc/<pid>/limits` and `ls /proc/<pid>/fd | wc -l`: is the open-files limit (`Max open files`, often 1024 by default) reached? Every connection is a descriptor. Raise the limit in the systemd unit (`LimitNOFILE=`) or the container settings.
2. `ss -ltn` for the listening port: a `Recv-Q` close to `Send-Q` on a LISTEN socket means the accept queue is full, so the application is not calling `accept` fast enough (blocked threads or a stuck event loop).
3. `sysctl net.core.somaxconn` and the backlog the application passes to `listen`: the queue is capped by the smaller of the two.
4. `ss -s` and `dmesg`: many connections in TIME_WAIT, or kernel messages about dropped SYNs or conntrack, point to network limits rather than the service.
5. A thread dump (`jstack`) or the list of threads in state `D` or waiting: a thread-per-connection pool that is exhausted looks exactly like this, and the fix is a larger pool or a non-blocking design.

These commands are listed without output because the answer depends on the machine in front of you.

### What comes next

You now know how the CPU and the kernel talk to devices, how a terminal is built from a pseudo-terminal pair and a line discipline, and how servers wait for thousands of clients with `epoll`, `io_uring`, `sendfile` and event loops. The next section, **Linux administration**, takes that knowledge to a real machine: users and permissions, services with systemd, packages, logs, cron, networking tools and the habits of troubleshooting a server, where `/dev`, `/proc`, `ulimit`, `dmesg` and `ss` from this section become everyday tools.
