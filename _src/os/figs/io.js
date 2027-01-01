Object.assign(FIGS, {
io_dma:{ t:"Programmed I/O versus DMA", cap:"With programmed I/O the CPU copies every word between the device and memory. With DMA the CPU only programs the transfer, the device writes the block into RAM by itself, and an interrupt says it is finished.", svg:S("io1", 270, "Programmed I/O has the CPU copy each word from the device to RAM, while DMA lets the device write to RAM and then interrupt the CPU",
  T(20, 24, "1. Programmed I/O: the CPU moves every word", "b") +
  B(20, 36, 150, 50, "sp", ["Device", "data register"]) +
  B(305, 36, 150, 50, "fill", ["CPU", "copies each word"]) +
  B(590, 36, 150, 50, "sp", ["RAM", "buffer"]) +
  A("io1", "M170 61 L305 61") + A("io1", "M455 61 L590 61") +
  T(237, 53, "read", "sm", "middle") + T(522, 53, "store", "sm", "middle") +
  T(20, 130, "2. DMA: the device moves the block, then interrupts", "b") +
  B(20, 146, 150, 50, "fill", ["CPU", "free to run code"]) +
  B(305, 146, 150, 50, "sp", ["Device", "with DMA engine"]) +
  B(590, 146, 150, 50, "sp", ["RAM", "buffer"]) +
  A("io1", "M170 171 L305 171") + A("io1", "M455 171 L590 171") +
  T(237, 163, "1. address, length", "sm", "middle") + T(522, 163, "2. writes block", "sm", "middle") +
  A("io1", "M380 196 L380 236 L95 236 L95 198", "acc") +
  T(240, 230, "3. interrupt: transfer finished", "sm", "middle")) },

io_devnode:{ t:"From open() to hardware through a device node", cap:"A device file is only a name with a type and a major and minor number. The major number selects the driver, the minor number selects which device that driver should use.", svg:S("io2", 250, "A program opens a device node, the kernel looks up the driver by major number and the driver talks to the hardware",
  B(30, 30, 120, 56, "fill", ["Your program", "read(fd, ...)"]) +
  B(175, 30, 120, 56, "sp", ["/dev node", "c or b, 8:1"]) +
  B(320, 30, 120, 56, "st", ["VFS", "finds the driver"]) +
  B(465, 30, 120, 56, "ka", ["Driver", "owns major 8"]) +
  B(610, 30, 120, 56, "okf", ["Hardware", "controller"]) +
  A("io2", "M150 58 L175 58") + A("io2", "M295 58 L320 58") + A("io2", "M440 58 L465 58") + A("io2", "M585 58 L610 58") +
  T(30, 126, "Examples you can check with ls -l /dev:", "b") +
  T(30, 150, "c 1:3   /dev/null   character device, driver 'mem', minor 3 = null", "mono") +
  T(30, 172, "c 1:5   /dev/zero   same driver, minor 5 = zero", "mono") +
  T(30, 194, "b 7:0   /dev/loop0  block device, loop driver, first loop device", "mono") +
  T(30, 224, "Character devices move a stream of bytes. Block devices are read and written in fixed blocks and are cached.", "sm")) },

io_pty:{ t:"A pseudo-terminal pair", cap:"The terminal emulator, sshd or docker holds the master side. The shell sees the slave side as its terminal. The line discipline in between handles echo, line editing and Ctrl-C.", svg:S("io3", 250, "A terminal emulator writes to a pty master, the line discipline processes the bytes, and the shell reads from the pty slave",
  B(20, 70, 150, 64, "sp", ["Terminal emulator", "sshd, docker exec"]) +
  B(200, 40, 360, 124, "box", []) + T(380, 58, "kernel", "sm", "middle") +
  B(212, 80, 105, 50, "st", ["pty master", "/dev/ptmx"]) +
  B(332, 80, 96, 50, "ka", ["line", "discipline"]) +
  B(443, 80, 105, 50, "st", ["pty slave", "/dev/pts/N"]) +
  B(590, 70, 150, 64, "sp", ["Shell or program", "bash, vim, less"]) +
  A("io3", "M170 102 L212 102") + A("io3", "M317 105 L332 105") + A("io3", "M428 105 L443 105") + A("io3", "M548 102 L590 102") +
  T(380, 146, "byte 0x03 becomes SIGINT here", "sm", "middle") +
  T(20, 196, "Keystrokes travel left to right. Program output travels the same path in reverse.", "sm") +
  T(20, 218, "A pipe has no such middle layer, so a program on a pipe does not see a terminal.", "sm")) },

io_ring:{ t:"io_uring: two rings shared with the kernel", cap:"The program writes requests into the submission ring and reads results from the completion ring. Both live in memory shared with the kernel, so one system call can submit many requests and wait for several results.", svg:S("io4", 260, "A program adds entries to the submission queue, the kernel performs the I/O and adds entries to the completion queue",
  B(20, 50, 170, 90, "fill", ["Your program", "fills SQEs", "reads CQEs"]) +
  B(300, 30, 160, 50, "ka", ["Submission ring", "SQ, shared memory"]) +
  B(300, 110, 160, 50, "okf", ["Completion ring", "CQ, shared memory"]) +
  B(570, 50, 170, 90, "st", ["Kernel", "runs the I/O", "posts the result"]) +
  A("io4", "M190 75 L300 55") + A("io4", "M460 55 L570 75") + A("io4", "M570 115 L460 135") + A("io4", "M300 135 L190 115") +
  T(245, 58, "1. add SQE", "sm", "middle") + T(515, 58, "2. consume", "sm", "middle") +
  T(515, 140, "3. add CQE", "sm", "middle") + T(245, 146, "4. read CQE", "sm", "middle") +
  T(20, 196, "io_uring_enter() is the one system call: submit N requests, wait for M results.", "sm") +
  T(20, 218, "Each completion carries the user_data value you put in the request, so you can match them.", "sm")) },

io_zerocopy:{ t:"read and write versus sendfile", cap:"A read and send loop moves the data through a user-space buffer with two CPU copies. sendfile keeps the data inside the kernel: the disk is read into the page cache by DMA and the network card reads it from there.", svg:S("io5", 270, "Comparison of the read and write path with two CPU copies and the sendfile path with none",
  T(20, 24, "1. read() then send(): two CPU copies, four mode switches", "b") +
  B(30, 40, 120, 46, "sp", ["Disk"]) + B(175, 40, 120, 46, "st", ["Page cache", "kernel"]) +
  B(320, 40, 120, 46, "fill", ["App buffer", "user space"]) + B(465, 40, 120, 46, "st", ["Socket buffer", "kernel"]) +
  B(610, 40, 120, 46, "sp", ["Network card"]) +
  A("io5", "M150 63 L175 63") + A("io5", "M295 63 L320 63") + A("io5", "M440 63 L465 63") + A("io5", "M585 63 L610 63") +
  T(162, 34, "DMA", "sm", "middle") + T(307, 34, "copy", "sm", "middle") + T(452, 34, "copy", "sm", "middle") + T(597, 34, "DMA", "sm", "middle") +
  T(20, 144, "2. sendfile(): no copy through user space, two mode switches", "b") +
  B(30, 160, 120, 46, "sp", ["Disk"]) + B(175, 160, 120, 46, "st", ["Page cache", "kernel"]) +
  B(465, 160, 120, 46, "st", ["Socket buffer", "references"]) + B(610, 160, 120, 46, "sp", ["Network card"]) +
  A("io5", "M150 183 L175 183") + A("io5", "M295 183 L465 183", "acc") + A("io5", "M585 183 L610 183") +
  T(162, 154, "DMA", "sm", "middle") + T(380, 176, "pages passed by reference", "sm", "middle") + T(597, 154, "DMA", "sm", "middle") +
  T(20, 244, "The application never sees the bytes, which is also why it cannot encrypt or change them on this path.", "sm")) },
});
