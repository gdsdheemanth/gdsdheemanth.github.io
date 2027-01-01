This section is about the layer that turns "packets that might arrive" into something programs can use. You already know from the network layer section that IP delivers packets between hosts on a best-effort basis: a packet can be dropped, duplicated, delayed or reordered, and IP does not care. The transport layer sits on top and decides what the applications get: a reliable ordered stream (TCP), single unreliable messages (UDP), or a modern mix of both built on UDP (QUIC). Every database connection, Kafka broker link, Spark shuffle fetch and HTTPS call you make rides on this layer, so slow queries, hung connections and "connection reset by peer" errors are very often transport-layer stories. You need no networking background beyond the earlier sections, and a little Python helps because most examples use the `socket` module.

**What you will be able to do afterwards**

- Explain what a port, a socket and a five-tuple are, and why a server can hold tens of thousands of connections on one port.
- Walk through the TCP handshake, the connection states and teardown, and explain `TIME_WAIT`, `CLOSE_WAIT`, RST and SYN-queue problems.
- Explain how TCP achieves reliability (sequence numbers, ACKs, retransmission, SACK), flow control (the receive window) and congestion control (slow start, AIMD, CUBIC, BBR), and why throughput depends on round-trip time and loss.
- Diagnose latency spikes caused by Nagle's algorithm, delayed ACK, small buffers or dead keepalives, and know which settings to change.
- Decide when UDP or QUIC is the better choice, and describe what QUIC fixes compared with TCP and TLS over TCP.
- Read a packet capture and recognise retransmissions, resets and zero windows.

**The big picture.** A program does not send packets. It writes bytes to a **socket**, and the operating system's TCP code cuts them into **segments**, numbers them, sends them, waits for acknowledgements, resends what went missing, and slows down when the network looks congested. Three ideas explain almost everything in this section. First, TCP is a **byte stream** with no message boundaries: the receiver gets the same bytes in the same order, but not the same `send` calls. Second, TCP is controlled by **two windows**: the receiver's window says what the *receiving program* can take, and the congestion window says what the *network* can take; the sender obeys the smaller one. Third, **time is the currency**: every round trip costs latency, and TCP's reaction to loss is built around round trips, so distance and loss matter more than raw bandwidth for many transfers.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** Every example here ran on a Mac (Python 3, `netstat`, `curl`, `openssl`) or on the Linux virtual machine that Docker Desktop-style tools use on a Mac (Ubuntu with kernel 6.8, `ss`, `nstat`, `tc`). Lossy and delayed networks were made with `tc netem` inside a throw-away container. Commands that only work on one system are labelled. You can reproduce all of it with no installs beyond Docker and Python.

## TCP in depth

TCP is the workhorse of the internet, and most of its behaviour looks odd until you see the machinery. This group goes from the outside in: how a program names a connection (ports and sockets), how a connection starts and ends (the handshake and the state machine), how TCP guarantees delivery (sequence numbers and retransmission), how it protects the receiver (flow control), how it protects the network (congestion control), and finally the tuning knobs and classic problems that appear in production.

Keep one experiment in mind throughout. On Linux, with a 10 ms delay added to the loopback interface, a plain Python client and server produced the packet traces you will see in the next topics. They are real captures, not diagrams, and they make the abstract rules visible.

### Ports, sockets and the socket API

::: plain
An IP address gets a packet to the right building; a **port** is the flat number inside it. A **socket** is one end of a conversation, like a phone handset: the server has a "reception desk" socket that only answers new calls (a *listening* socket), and every caller gets their own private line (a *connected* socket). The operating system tells conversations apart by the full set of four numbers on the line: who is calling from which port, and which address and port they called.
:::

**Ports.** A port is a 16-bit number (0 to 65535) carried in the TCP or UDP header. It tells the operating system which program should receive the data. IANA splits the range into **well-known ports** (0 to 1023, such as 22 for SSH, 80 for HTTP, 443 for HTTPS), **registered ports** (1024 to 49151, such as 5432 for PostgreSQL or 9092 for Kafka) and **dynamic or ephemeral ports** (49152 to 65535). On Unix systems, binding a port below 1024 normally needs administrator rights.

**The five-tuple.** A connection is identified by five values: the protocol (TCP or UDP), the source IP, the source port, the destination IP and the destination port. Two connections are different if any of the five differ. This is why a web server listening on port 443 can serve thousands of browsers at once: each browser arrives from a different source address or source port.

**The socket API.** The programming interface comes from BSD Unix and is the same in C, Python, Java and Go. A server does four things: `socket()` creates the socket, `bind()` attaches it to an address and port, `listen()` marks it as passive and sets the **backlog** (how many waiting connections the kernel may queue), and `accept()` takes one finished connection and returns a *new* socket for it. A client does `socket()` then `connect()`, which triggers the TCP handshake. After that both sides call `send` and `recv` (or `read` and `write`), and finally `close`.

You can see all of this in a few lines of Python. The program below starts a listening socket, connects two clients, and prints the addresses on each end:

```python
import socket, time

srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
srv.bind(("127.0.0.1", 9103))
srv.listen(5)
print("listening socket :", srv.getsockname())

keep = []                      # keep every socket alive, or Python closes it
for i in (1, 2):
    c = socket.create_connection(("127.0.0.1", 9103))
    conn, peer = srv.accept()
    keep += [c, conn]
    print(f"client {i}: local={c.getsockname()} remote={c.getpeername()}")
    print(f"  accepted socket: local={conn.getsockname()} peer={peer}")
time.sleep(3)                  # leave time to run netstat in another terminal
```

Output on macOS:

```text
listening socket : ('127.0.0.1', 9103)
client 1: local=('127.0.0.1', 49714) remote=('127.0.0.1', 9103)
  accepted socket: local=('127.0.0.1', 9103) peer=('127.0.0.1', 49714)
client 2: local=('127.0.0.1', 49715) remote=('127.0.0.1', 9103)
  accepted socket: local=('127.0.0.1', 9103) peer=('127.0.0.1', 49715)
```

Notice three things. The server-side accepted sockets use the *same* local port (9103) as the listener. The clients got different **ephemeral ports** (49714, 49715) that the operating system picked. And the accepted socket is a different object from the listener, which keeps listening. While the script slept, `netstat -an -p tcp | grep -E "Proto|9103"` on macOS showed one `LISTEN` row and four `ESTABLISHED` rows, two per connection, one from each end's point of view:

```text
Proto Recv-Q Send-Q  Local Address          Foreign Address        (state)    
tcp4       0      0  127.0.0.1.9103         127.0.0.1.49715        ESTABLISHED
tcp4       0      0  127.0.0.1.49715        127.0.0.1.9103         ESTABLISHED
tcp4       0      0  127.0.0.1.9103         127.0.0.1.49714        ESTABLISHED
tcp4       0      0  127.0.0.1.49714        127.0.0.1.9103         ESTABLISHED
tcp4       0      0  127.0.0.1.9103         *.*                    LISTEN     
```

On Linux the same view comes from `ss -tan` (TCP, all states, numeric) and `ss -ltnp` (listening sockets with the owning process). On macOS you can also use `lsof -nP -iTCP -sTCP:LISTEN` to see which program holds a port.

**Ephemeral ports and how many connections fit.** The client's source port comes from a range that differs by system: 49152 to 65535 on macOS (`sysctl net.inet.ip.portrange.first` and `.last`), and 32768 to 60999 on the Linux kernel used here (`sysctl net.ipv4.ip_local_port_range`). For one client IP talking to one server IP and port, the source port is the only free variable, so roughly 28,000 simultaneous connections is the ceiling on that Linux range. That is the real cause of "cannot assign requested address" errors in load generators and in proxies that open many connections to a single upstream. The fixes are more source addresses, a wider port range, or reusing connections (keep-alive and pooling).

**Listening on which address.** Binding to `127.0.0.1` accepts only local connections. Binding to `0.0.0.0` (or `::`) accepts connections arriving on any interface. A very common deployment bug is a service that works on a laptop but is unreachable from another machine, or the opposite: a database accidentally bound to `0.0.0.0` and exposed to the network. Always check with `ss -ltn` or `netstat -an`.

> **Pitfall:** `Address already in use` when you restart a server is usually not another program: the old connections are still in `TIME_WAIT` (see the next topic). Set `SO_REUSEADDR` on the listening socket before `bind()`. Every serious server does.

> **Tip:** "Connection refused" means something answered with a TCP reset: the host is up but nothing listens on that port (the Python error is `ConnectionRefusedError`, and `curl` reports exit code 7). "Timed out" means nothing answered at all: a firewall dropped the packets or the host is unreachable. The two point in different directions when you debug.

::: deeper
**Blocking and non-blocking sockets.** By default `accept()` and `recv()` block the calling thread until something happens. A server that uses one thread per connection is simple but spends memory on thousands of threads. The alternative is to make sockets non-blocking and ask the kernel which sockets are ready: `select` and `poll` scan a list every time, while `epoll` on Linux and `kqueue` on macOS and BSD report only the ready ones. Python's `asyncio`, Node.js, Nginx and Netty are built on this. The last topic of this section shows 3,000 simultaneous connections handled by one thread.

**`SO_REUSEADDR` and `SO_REUSEPORT`.** `SO_REUSEADDR` lets you bind a port that has old connections in `TIME_WAIT`. `SO_REUSEPORT` (Linux 3.9 and later, BSDs, macOS) goes further: several sockets, usually in different processes, can bind the same address and port, and the kernel spreads incoming connections across them. Nginx and many modern servers use it to scale accept across cores.

**Sockets are file descriptors.** On Unix each socket uses one file descriptor, so the per-process limit (`ulimit -n`) caps the connections a server can hold. The Linux shell used here started with a soft limit of 1024. A classic outage is "Too many open files" during a traffic spike.

**Unix domain sockets.** Programs on the same machine can skip the network stack with a Unix domain socket (a file path instead of an address and port). PostgreSQL, Docker and many proxies offer them; they are a little faster and are protected by file permissions instead of firewall rules.

> **Interview:** "How can a server handle 10,000 clients on port 443?" The port is shared, but a connection is identified by the five-tuple. Each client has a different source IP or source port, so each gets its own connection and its own accepted socket. The real limits are file descriptors, memory per connection, and CPU, not port numbers. The ceiling on *ports* only bites on the client side, when one client IP connects to a single server IP and port.
:::

::: check
?? What five values identify a TCP connection?
The protocol, the source IP and port, and the destination IP and port. Change any one and it is a different connection.

?? What is the difference between a listening socket and a connected socket?
The listening socket only waits for new connections and is created by `listen()`. Each `accept()` returns a new connected socket that carries the data of one client. Both share the server's local port.

?? What does "Connection refused" tell you, compared with a timeout?
Refused means the host answered with a TCP reset: it is reachable but no program listens on that port. A timeout means no answer came back, typically because a firewall dropped the packets or the host or route is down.
:::

::: resources
- Book: [Beej's Guide to Network Programming](https://beej.us/guide/bgnet/) · the classic free introduction to the socket API, in C
- Docs: [Python `socket` module](https://docs.python.org/3/library/socket.html) · every call used above, with platform notes
- Docs: [IANA service name and port number registry](https://www.iana.org/assignments/service-names-port-numbers/service-names-port-numbers.xhtml) · the official list of well-known and registered ports
- Article: [Julia Evans: Networking! ACK! (zine)](https://jvns.ca/networking-zine.pdf) · a friendly illustrated guide to sockets, ports and the tools for inspecting them
- Video: [Socket Management in Backend System Design (Hussein Nasser)](https://www.youtube.com/watch?v=x9iHwoAbwiA) · listening and connected sockets, file descriptors and backlog in backend terms
- Docs: [ss(8) man page](https://man7.org/linux/man-pages/man8/ss.8.html) · the Linux tool for inspecting sockets
- Docs: [socket(7) man page](https://man7.org/linux/man-pages/man7/socket.7.html) · socket options such as `SO_REUSEADDR` and `SO_REUSEPORT`
:::

### The TCP three-way handshake, connection teardown and the state machine

::: plain
Opening a TCP connection is like a phone call that starts with "Hello? Can you hear me?", "Yes, I can hear you. Can you hear me?", "Yes." Both sides must agree on where to start counting bytes and confirm that the other can hear them. Hanging up is also polite and two-sided: each person says "I'm done talking", and the one who hangs up first waits a little while in case a late echo arrives.
:::

**Why a handshake.** TCP must make sure both ends are alive and ready, and must agree on the starting **sequence numbers** (the counters used to number the bytes of each direction). Each side picks its own **initial sequence number** (ISN) at random, which also makes it hard for an attacker to inject forged packets into a connection (RFC 6528). The handshake has three segments:

1. **SYN**: the client says "I want to connect, my bytes will be numbered from x" and lists options: its maximum segment size (MSS), window scaling, selective acknowledgements (SACK) and timestamps.
2. **SYN-ACK**: the server says "OK, mine start at y, and I expect your next byte to be x+1", with its own options.
3. **ACK**: the client confirms "I expect y+1". Now both sides are in the `ESTABLISHED` state and the client can already send data in this third segment or right after it.

[[fig:transport_handshake]]

A real capture shows it. This was made with a small Python script reading raw packets on Linux, because `tcpdump` is not installed on the test machine (the matching command would be `sudo tcpdump -i lo -nn 'tcp port 9001'`). The loopback interface had a 10 ms delay added, and sequence numbers are shown relative to each side's start:

```text
    0.0ms 127.0.0.1.50268 > 127.0.0.1.9001 [S] seq 0 win 65495 len 0 [mss 65495, sackOK, TS, wscale 7]
   14.5ms 127.0.0.1.9001 > 127.0.0.1.50268 [S.] seq 0 ack 1 win 65483 len 0 [mss 65495, sackOK, TS, wscale 7]
   27.5ms 127.0.0.1.50268 > 127.0.0.1.9001 [.] seq 1 ack 1 win 512 len 0 [TS]
   27.6ms 127.0.0.1.50268 > 127.0.0.1.9001 [P.] seq 1:5 ack 1 win 512 len 4 [TS]
   39.4ms 127.0.0.1.9001 > 127.0.0.1.50268 [.] seq 1 ack 5 win 512 len 0 [TS]
   39.5ms 127.0.0.1.9001 > 127.0.0.1.50268 [P.] seq 1:10 ack 5 win 512 len 9 [TS]
   39.6ms 127.0.0.1.9001 > 127.0.0.1.50268 [F.] seq 10 ack 5 win 512 len 0 [TS]
   51.2ms 127.0.0.1.50268 > 127.0.0.1.9001 [.] seq 1 ack 10 win 512 len 0 [TS]
```

Read the flags as `S` = SYN, `.` = ACK, `P` = PUSH (deliver to the application now), `F` = FIN. The SYN carries `seq 0` (relative; the real value is a random 32-bit number) and the options. The SYN-ACK arrives one round trip later, the final ACK goes out, and the request `ping` (4 bytes, `seq 1:5`) follows at once. The `win 512` with `wscale 7` means a window of 512 x 128 = 65,536 bytes: the window field is only 16 bits, so it is multiplied by a scale agreed in the handshake.

**The cost: one round trip.** Data cannot flow before the SYN-ACK returns, so every new TCP connection costs at least one round-trip time (RTT) before the first request byte is useful, and TLS adds more on top. The simple timing below, against a real public site, shows it: the DNS lookup, then the TCP connect, then the TLS handshake (the TCP step is the gap between DNS and `tcp-connected`):

```bash
curl -so /dev/null -w 'dns %{time_namelookup}s  tcp-connected %{time_connect}s  tls-done %{time_appconnect}s  first-byte %{time_starttransfer}s\n' https://example.com
```

```text
dns 0.003295s  tcp-connected 0.009541s  tls-done 0.023536s  first-byte 0.035178s
```

This is why connection pools, HTTP keep-alive and HTTP/2 multiplexing exist: they avoid paying the handshake for every request.

**Teardown.** Each direction closes independently. The side that calls `close()` first sends a **FIN**; the other side acknowledges it, may keep sending for a while (a **half-close**), and later sends its own FIN, which is acknowledged in turn. In the diagram the closer goes `FIN_WAIT_1`, `FIN_WAIT_2`, then `TIME_WAIT`; the other side goes `CLOSE_WAIT`, `LAST_ACK`, `CLOSED`.

**`TIME_WAIT`.** The side that closes first keeps the connection's record for twice the maximum segment lifetime (2 x MSL; Linux fixes it at 60 seconds, and macOS showed `net.inet.tcp.msl` of 15,000 ms, so 30 seconds). It does this so that a delayed duplicate from the old connection cannot be mistaken for data of a new one on the same five-tuple, and so that the final ACK can be resent if it was lost. This experiment shows it, and it ran on both macOS and Linux:

```python
import socket
PORT = 9111
def listener(reuse):
    s = socket.socket()
    if reuse: s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.bind(("127.0.0.1", PORT)); s.listen(5); return s

srv = listener(reuse=True)
cli = socket.create_connection(("127.0.0.1", PORT))
conn, _ = srv.accept()
conn.close()          # the SERVER closes first, so the server side ends in TIME_WAIT
print("client read:", cli.recv(10), "(empty bytes = the peer sent FIN)")
cli.close(); srv.close()
for reuse in (False, True):
    try:
        listener(reuse); print(f"bind with SO_REUSEADDR={reuse}: ok")
    except OSError as e:
        print(f"bind with SO_REUSEADDR={reuse}: {e}")
```

```text
client read: b'' (empty bytes = the peer sent FIN)
bind with SO_REUSEADDR=False: [Errno 98] Address already in use
bind with SO_REUSEADDR=True: ok
```

That output is from Linux (macOS printed `[Errno 48]` for the first line and the rest identical), and `ss -tan` on Linux showed the leftover entry as `TIME-WAIT 0 0 127.0.0.1:9111 127.0.0.1:45210`. A few `TIME_WAIT` entries are normal and harmless. Tens of thousands on a busy proxy or load generator can exhaust ephemeral ports, and the cure is connection reuse, not turning off the safety mechanism.

**Reset (RST).** A RST aborts a connection at once with no orderly close. It is sent when a segment arrives for a port where nothing listens (this is "connection refused"), when a program aborts a socket, or when a stateful device forgets a connection. Two captures from the same Linux test, with no delay on the interface:

```text
    0.0ms 127.0.0.1.56924 > 127.0.0.1.9300 [S] seq 0 win 65495 len 0 [mss 65495, sackOK, TS, wscale 7]
    0.1ms 127.0.0.1.9300 > 127.0.0.1.56924 [R.] seq 0 ack 1 win 0 len 0
```

The first is a SYN to a closed port: the answer is RST+ACK, and the client's `connect()` fails at once with `ConnectionRefusedError`. In the second, a program closed a socket with `SO_LINGER` set to zero seconds, which sends a RST instead of a FIN, and the peer's next read failed with `ConnectionResetError: [Errno 104] Connection reset by peer`. In production that message means the other end (or a firewall, load balancer or proxy in between) dropped the connection abruptly, often because of an idle timeout, a crash, or a restart.

> **Pitfall:** Many connections stuck in `CLOSE_WAIT` are an application bug, not a network problem. It means the peer closed and the kernel is waiting for *your program* to call `close()`. Here is a real Linux listing where the server closed but the client never did:
> ```text
> State      Recv-Q Send-Q Local Address:Port  Peer Address:Port Process
> LISTEN     0      5          127.0.0.1:9120       0.0.0.0:*           
> CLOSE-WAIT 1      0          127.0.0.1:40124    127.0.0.1:9120        
> FIN-WAIT-2 0      0          127.0.0.1:9120     127.0.0.1:40124
> ```
> Leaked `CLOSE_WAIT` sockets usually mean a missing `close()` or a connection pool that never checks for closed connections.

> **Tip:** A quick health view on Linux: `ss -tan | awk 'NR>1 {print $1}' | sort | uniq -c`. A large number of `SYN-RECV` hints at a flood or a full accept queue, many `CLOSE-WAIT` a leaking application, many `TIME-WAIT` a client that opens a new connection per request.

::: deeper
**The state machine.** RFC 9293 (2022, which replaced the original RFC 793) defines eleven states: `CLOSED`, `LISTEN`, `SYN_SENT`, `SYN_RCVD`, `ESTABLISHED`, `FIN_WAIT_1`, `FIN_WAIT_2`, `CLOSE_WAIT`, `CLOSING`, `LAST_ACK` and `TIME_WAIT`. `CLOSING` appears when both sides send FIN at the same time (simultaneous close). A simultaneous open, where both sides send SYN at once, is also legal and ends in `ESTABLISHED`.

**SYN queue and accept queue.** A listening socket has two queues. When a SYN arrives, the kernel answers with a SYN-ACK and keeps a half-open entry in the **SYN queue** (state `SYN_RCVD`). When the final ACK arrives, the connection moves to the **accept queue** and waits for the program to call `accept()`. If the accept queue is full, Linux drops the ACK (or the SYN), and the client retries: that is the mechanism behind backlog problems, shown in the last topic of this section. The SYN queue is also what a **SYN flood** attacks; **SYN cookies** (RFC 4987 describes the family of defences) encode the needed state into the sequence number so that no queue entry is needed until a valid ACK returns.

**Retries on the handshake.** If the SYN is lost, the client retransmits after an initial timeout of one second (RFC 6298) and doubles the wait each time. A capture from a lossy test showed the second SYN leaving almost exactly 1,000 ms after the first. Linux retries the SYN `tcp_syn_retries` times (6 on the test machine), which is why connecting to a black-holed address hangs for about two minutes before failing.

**Half-close.** `shutdown(SHUT_WR)` sends a FIN but keeps the socket readable. HTTP clients and tools such as `nc` use it to say "that's the whole request" and then read the response.

> **Interview:** "Walk me through the TCP handshake and what `TIME_WAIT` is for." SYN, SYN-ACK, ACK: the client proposes its initial sequence number and options, the server answers with its own and acknowledges the client's, the client acknowledges. `TIME_WAIT` is held by the side that closed first, for two maximum segment lifetimes, so late duplicate segments from the old connection die out before the same five-tuple is reused, and so the last ACK can be retransmitted if lost.

> **Interview:** "Thousands of connections are in `TIME_WAIT` on a server. Is that a problem?" Usually not by itself: they cost a little memory, not a port, on the *server* side (the server's port is shared). It matters on a client or proxy that opens a new connection for every request to the same destination, because each one occupies a source port for 60 seconds. Fix it with connection pooling or keep-alive, and do not disable the mechanism.
:::

::: check
?? Why does TCP need three segments to open a connection and not two?
Both sides must choose their own initial sequence number and confirm that the other received it. SYN and SYN-ACK confirm the client's number and announce the server's, and the final ACK confirms the server's number.

?? Which side enters `TIME_WAIT`, and why?
The side that sends the first FIN (the active closer). It waits two maximum segment lifetimes so stray old segments disappear and the final ACK can be resent.

?? A server shows thousands of `CLOSE_WAIT` sockets. What is likely wrong?
The application is not closing sockets after the peer closed its side, for example a leaked connection or a missing `close()` in an error path. The network is not the cause.
:::

::: resources
- Spec: [RFC 9293: Transmission Control Protocol](https://www.rfc-editor.org/rfc/rfc9293) · the current TCP standard, including the state diagram
- Spec: [RFC 6298: Computing TCP's retransmission timer](https://www.rfc-editor.org/rfc/rfc6298) · the initial one-second timeout and exponential back-off
- Video: [How TCP Works: The Handshake (Chris Greer)](https://www.youtube.com/watch?v=HCHFX5O1IaQ) · the handshake read in a real Wireshark capture
- Video: [What is the TCP 3-Way Handshake and why backend engineers should understand it (Hussein Nasser)](https://www.youtube.com/watch?v=bW_BILl7n0Y) · the handshake from a backend point of view
- Article: [Cloudflare: SYN packet handling in the wild](https://blog.cloudflare.com/syn-packet-handling-in-the-wild/) · how the Linux kernel processes SYNs, queues and cookies
- Article: [Vincent Bernat: Coping with the TCP TIME-WAIT state on busy Linux servers](https://vincent.bernat.ch/en/blog/2014-tcp-time-wait-state-linux) · what `TIME_WAIT` does and which fixes are safe
- Docs: [tcp(7) man page](https://man7.org/linux/man-pages/man7/tcp.7.html) · Linux TCP socket options and sysctls
:::

### Reliable delivery: sequence numbers, acknowledgements and retransmission

::: plain
Imagine mailing a 1,000-page book one numbered page at a time to a friend who writes back "got everything up to page 37". If a page goes missing, your friend keeps saying "still waiting for page 38", and after a few of those complaints you resend page 38 without waiting for your timer to run out. TCP works exactly like this: every byte has a number, the receiver reports how far it has got, and the sender resends whatever is missing.
:::

**Sequence numbers count bytes.** TCP numbers *bytes*, not segments. The sequence number in a segment is the number of its first data byte, and the **acknowledgement number** is the number of the next byte the receiver expects. So "ack 5793" means "I have every byte before 5793". This is a **cumulative acknowledgement**: it says nothing about data that arrived after a gap. Sequence numbers are 32 bits and wrap around, and the handshake and SYN/FIN flags each consume one number (that is why the first data byte after the handshake is relative `seq 1`).

**How loss is detected.** A sender has two ways to learn that a segment was lost:

- **Timeout.** The sender keeps a **retransmission timeout** (RTO) based on the measured round-trip time (RFC 6298): roughly the smoothed RTT plus four times its variation, never below a minimum (200 ms on Linux; you can see `rto:204` in `ss -ti`), and doubling after each failed attempt. Timeouts are slow, so TCP treats them as a serious signal of congestion.
- **Duplicate ACKs (fast retransmit).** When a segment is missing, later segments still arrive, and every one triggers an ACK that repeats the same number. Three duplicate ACKs (RFC 5681) mean "a later packet arrived, but an earlier one did not", so the sender resends the missing segment immediately, long before any timer fires.

**Selective acknowledgement (SACK).** With only cumulative ACKs the sender sees which bytes arrived in order but not what arrived after the gap, so it may resend data the receiver already has. SACK (RFC 2018), negotiated in the handshake (`sackOK` in the capture above), lets the receiver report blocks of received data beyond the gap. Modern Linux, macOS and Windows all use it, and the test machine had `net.ipv4.tcp_sack = 1`.

A real example makes this concrete. A 10 ms delay and 10% random loss were added to the loopback interface in a container, and a server sent about 43 KB with a maximum segment size (MSS) of 1,460 bytes. The lossy queue drops packets *before* the capture point, so the lost originals never show up in the trace; the retransmissions do. Excerpt (server at port 9140, client at 52562; `len 2896` is two segments sent together):

```text
 1051.3ms ...9140 > ...52562 [P.] seq 1:2897 ack 1 win 510 len 2896 [TS]
 1051.5ms ...9140 > ...52562 [P.] seq 5793:8689 ack 1 win 510 len 2896 [TS]
 1051.5ms ...9140 > ...52562 [P.] seq 11585:14481 ack 1 win 510 len 2896 [TS]
 1063.8ms ...52562 > ...9140 [.] seq 1 ack 2897 win 548 len 0 [TS]
 1063.9ms ...52562 > ...9140 [.] seq 1 ack 2897 win 593 len 0 [TS, sack {5793:8689}]
 1064.0ms ...52562 > ...9140 [.] seq 1 ack 2897 win 638 len 0 [TS, sack {11585:14481} {5793:8689}]
 1075.8ms ...9140 > ...52562 [P.] seq 14481:17377 ack 1 win 510 len 2896 [TS]
 1076.1ms ...9140 > ...52562 [P.] seq 2897:5793 ack 1 win 510 len 2896 [TS]
 1087.9ms ...52562 > ...9140 [.] seq 1 ack 2897 win 683 len 0 [TS, sack {11585:17377} {5793:8689}]
 1102.9ms ...9140 > ...52562 [P.] seq 8689:11585 ack 1 win 510 len 2896 [TS]
 1117.9ms ...52562 > ...9140 [.] seq 1 ack 23169 win 672 len 0 [TS]
```

Read it as a story. The server sent three blocks: bytes 1 to 2,896, 5,793 to 8,688 and 11,585 to 14,480 (the blocks between them, 2,897 to 5,792 and 8,689 to 11,584, were dropped by the lossy link). The client keeps answering `ack 2897` (the next byte it needs), and each repeat carries a `sack` field describing what *did* arrive beyond the gap. After these duplicate ACKs the server resends `seq 2897:5793` at 1076 ms and `seq 8689:11585` at 1103 ms: that is fast retransmit, about one round trip after the loss became visible. Then the client's ACK jumps to 23,169 in one step, because the gaps are filled and everything before that is in order. The Linux counters agreed: after this run `nstat` showed `TcpRetransSegs 4`, `TcpExtTCPFastRetrans 4` and `TcpExtTCPTimeouts 0`, meaning four segments were retransmitted, all by fast retransmit, with no timer expiry.

The `win 510`, `548`... values are the receive window announced by each side; they change because the receiver's buffer fills as data arrives, which is the subject of the next topic.

**What the receiver does.** TCP delivers bytes to the application **in order**. Out-of-order segments are kept in a buffer until the gap is filled. This is why one lost packet delays all later data on that connection even though it already arrived: that is **head-of-line blocking**, and it is the main reason QUIC was designed (see the QUIC topic).

**ACK behaviour.** A receiver does not always acknowledge every segment. It may wait briefly to combine acknowledgements (delayed ACK, RFC 1122), typically acknowledging every second full segment. That saves packets but has a side effect that matters in the tuning topic.

> **Pitfall:** "TCP is reliable" means *the bytes arrive in order or the connection fails*. It does not mean the *other program* processed them. If the receiver crashes after the kernel has acknowledged data, that data is lost. Applications that need to know the work was done need their own acknowledgements, as Kafka and HTTP status codes provide.

> **Tip:** On Linux, `nstat -az TcpRetransSegs TcpExtTCPTimeouts` and `ss -ti` (which shows `retrans`, `rto`, `rtt`, `cwnd`) tell you quickly whether a slow connection is losing packets. On macOS, `netstat -s -p tcp` prints the same kind of counters.

::: deeper
**Modern loss detection.** Classic fast retransmit needs three duplicate ACKs, which fails for small transfers and when the *last* packets are lost (no later packets means no duplicate ACKs). Linux therefore also uses **RACK-TLP** (RFC 8985): RACK marks a segment lost when a later-sent segment has already been acknowledged and enough time has passed, and the **tail loss probe** sends a probe shortly after the last segment if no ACK arrives, instead of waiting for the full RTO. QUIC's loss recovery (RFC 9002) uses the same ideas.

**Spurious retransmissions and D-SACK.** A retransmission is *spurious* when the original was only delayed. D-SACK (RFC 2883) lets the receiver report duplicate data so the sender can detect this and undo the window reduction. Reordering (multi-path links, Wi-Fi) is the usual cause; Linux adapts its "reordering" threshold (default 3, `net.ipv4.tcp_reordering`).

**Timestamps and PAWS.** The `TS` option (RFC 7323) gives the sender a fresh RTT sample on every ACK, even during retransmission, and lets the receiver reject old duplicates whose sequence numbers wrapped (Protection Against Wrapped Sequences). At 10 Gbit/s the 32-bit sequence space wraps in under four seconds, so timestamps are essential on fast links.

**How long will TCP keep trying?** On an established connection Linux retransmits up to `tcp_retries2` times (15 on the test machine), which is roughly 15 minutes with the doubling RTO. A peer that vanishes without a RST is therefore noticed slowly; application timeouts and keepalives exist for this reason. `TCP_USER_TIMEOUT` sets a shorter bound per socket.

> **Interview:** "How does TCP detect and recover from packet loss?" Each byte is numbered and the receiver sends cumulative ACKs, optionally with SACK blocks for data beyond a gap. The sender retransmits when an RTO expires or when it sees three duplicate ACKs (fast retransmit); modern stacks add RACK and tail loss probes. A timeout also collapses the congestion window, a fast retransmit reduces it more gently.

> **Interview:** "Is TCP reliable?" In the sense that it delivers every byte exactly once and in order, or reports an error, yes. It cannot guarantee the *application* processed the data, it can take minutes to notice a dead peer, and it gives no timing guarantee: a lost packet delays everything behind it.
:::

::: check
?? What does an acknowledgement number mean?
It is the sequence number of the next byte the receiver expects: all bytes before it have arrived in order. It is cumulative and says nothing about data beyond a gap unless SACK blocks are present.

?? What triggers a fast retransmit, and why is it faster than a timeout?
Three duplicate ACKs (or, with SACK and RACK, evidence that later segments were delivered). The sender resends about one round trip after the loss instead of waiting for the retransmission timer, which is at least 200 ms on Linux.

?? Why can one lost packet slow down a whole download even though later packets arrived?
TCP must hand bytes to the application in order. Later segments wait in the receiver's buffer until the missing one is retransmitted (head-of-line blocking).
:::

::: resources
- Spec: [RFC 5681: TCP congestion control (includes fast retransmit)](https://www.rfc-editor.org/rfc/rfc5681) · the three-duplicate-ACK rule and recovery
- Spec: [RFC 2018: TCP selective acknowledgement options](https://www.rfc-editor.org/rfc/rfc2018) · the SACK option as used in the capture above
- Spec: [RFC 8985: The RACK-TLP loss detection algorithm](https://www.rfc-editor.org/rfc/rfc8985) · what modern stacks do beyond three duplicate ACKs
- Video: [How TCP RETRANSMISSIONS Work: analyzing packet loss (Chris Greer)](https://www.youtube.com/watch?v=HTQLipAG27I) · retransmissions shown in Wireshark
- Video: [How TCP Works: Selective Acknowledgment (Chris Greer)](https://www.youtube.com/watch?v=VERgI8QaYPY) · SACK blocks explained on real traffic
- Article: [Cloudflare: The story of one latency spike](https://blog.cloudflare.com/the-story-of-one-latency-spike/) · a latency spike traced to TCP behaviour
- Book: [Computer Networking: A Top-Down Approach, chapter 3](https://gaia.cs.umass.edu/kurose_ross/) · reliable data transfer principles and TCP, with free companion material
:::

### Flow control and the sliding window

::: plain
Flow control is a polite listener saying "slow down, I can only write so fast". The receiver has a fixed-size in-tray (its receive buffer). It tells the sender in every acknowledgement how much space is left, and the sender never has more than that amount unacknowledged. If the tray is full, the sender must stop and wait until the receiver says there is room again.
:::

**The receive window.** Every segment a host sends carries a **window** field: the number of bytes it is willing to receive beyond the acknowledged point. The sender can have at most that many unacknowledged bytes in flight. As the receiving application reads data, space frees up and later ACKs announce a bigger window; as data arrives faster than it is read, the window shrinks. This is **flow control**: it protects the *receiver* from being overwhelmed and is separate from congestion control, which protects the *network*.

[[fig:transport_window]]

The window slides because each new ACK moves the left edge forward and the right edge moves with it. The key consequence is a speed limit: with one window of data per round trip, a connection can never be faster than **window divided by RTT**. The amount of data that fills a path is the **bandwidth-delay product** (BDP): bandwidth x round-trip time. The numbers below come from simple arithmetic:

| Link | RTT | BDP (bytes in flight to fill the pipe) | Max speed with a 65,535-byte window |
|---|---|---|---|
| 100 Mbit/s | 50 ms | 625,000 | 10.5 Mbit/s |
| 1 Gbit/s | 10 ms | 1,250,000 | 52.4 Mbit/s |
| 1 Gbit/s | 100 ms | 12,500,000 | 5.2 Mbit/s |

So a 1 Gbit/s line across an ocean would crawl at about 5 Mbit/s if the window were limited to the original 65,535 bytes. That limit exists because the window field is only 16 bits.

**Window scaling.** The fix is the **window scale option** (RFC 7323), sent only in the SYN and SYN-ACK. It sets a shift count (0 to 14) that both sides apply to the window field, allowing windows up to about 1 GiB. You saw it in the handshake capture: `wscale 7` and `win 512` together mean 65,536 bytes. Because it is negotiated only in the handshake, a middlebox that strips TCP options silently limits connections to 64 KiB, a classic cause of mysteriously slow transfers on one path.

**A zero window, live.** The experiment below makes a receiver that does not read for 2.5 seconds, with a tiny 4,096-byte receive buffer, and a client that keeps writing. Real program output:

```text
client could queue 57920 bytes while the server was not reading
server finally read 77920 bytes
```

The client could push only about 58 KB (the two buffers and the window) before its `send` would have blocked, and the packet capture of the same run shows the receiver closing the window and the sender probing it:

```text
   15.1ms 127.0.0.1.9150 > 127.0.0.1.40520 [S.] seq 0 ack 1 win 2896 len 0 [mss 1460, sackOK, TS, wscale 0]
   60.3ms 127.0.0.1.40520 > 127.0.0.1.9150 [P.] seq 2897:4345 ack 1 win 512 len 1448 [TS]
   71.5ms 127.0.0.1.9150 > 127.0.0.1.40520 [.] seq 1 ack 4345 win 0 len 0 [TS]
  324.6ms 127.0.0.1.40520 > 127.0.0.1.9150 [.] seq 4344 ack 1 win 512 len 0 [TS]
  339.6ms 127.0.0.1.9150 > 127.0.0.1.40520 [.] seq 1 ack 4345 win 0 len 0 [TS]
  826.2ms 127.0.0.1.40520 > 127.0.0.1.9150 [.] seq 4344 ack 1 win 512 len 0 [TS]
  841.1ms 127.0.0.1.9150 > 127.0.0.1.40520 [.] seq 1 ack 4345 win 0 len 0 [TS]
 1790.2ms 127.0.0.1.40520 > 127.0.0.1.9150 [.] seq 4344 ack 1 win 512 len 0 [TS]
 1804.0ms 127.0.0.1.9150 > 127.0.0.1.40520 [.] seq 1 ack 4345 win 0 len 0 [TS]
 2543.3ms 127.0.0.1.9150 > 127.0.0.1.40520 [.] seq 1 ack 4345 win 2896 len 0 [TS]
 2556.7ms 127.0.0.1.40520 > 127.0.0.1.9150 [P.] seq 4345:5793 ack 1 win 512 len 1448 [TS]
```

At 71 ms the server's ACK says `win 0`: stop. The client then sends tiny **zero-window probes** (the one-byte-behind `seq 4344`, no data) with growing gaps (about 250 ms, 500 ms, 1 s) and each is answered with `win 0` until the application finally reads at about 2.5 s; the server then announces `win 2896` in a **window update** and data flows again. Note that this server used a 4 KiB buffer, so it did not even negotiate window scaling (`wscale 0`). Real connections that keep showing zero windows in a capture point at a slow *application*, such as a database client that is not reading results or a consumer stuck on a blocking call, not at the network.

**Where the window comes from.** The receive window is limited by the socket's receive buffer. Linux grows it automatically (`tcp_moderate_rcvbuf = 1`) between the minimum, default and maximum in `net.ipv4.tcp_rmem` (on the test machine 4096, 131072 and 6,291,456 bytes). The sender's send buffer (`tcp_wmem`) bounds how much unacknowledged data it can hold. Setting `SO_RCVBUF` in a program usually *disables* auto-tuning for that socket, which is why forcing small or fixed buffers often hurts throughput.

> **Pitfall:** Tuning by copying huge values into `tcp_rmem` and `tcp_wmem` on every host wastes memory across thousands of connections and can add queueing delay. Size buffers for the BDP of the paths you actually use and let auto-tuning do the rest.

> **Tip:** When a transfer is slow, ask "who is the limit?" in this order: the application (not reading or writing), the receive window (`ss -ti` shows `rcv_space` and the window), the congestion window (`cwnd`), or the link itself. A capture that shows `win 0` or a full window with no more data points to the first two.

::: deeper
**Silly window syndrome.** If a receiver announces tiny windows and a sender sends tiny segments, the header overhead dominates. The receiver avoids announcing small increases, and the sender avoids sending small segments when the window is small; Nagle's algorithm (next-but-one topic) is the sender-side half.

**Persist timer.** The zero-window probes above are driven by the **persist timer**. It exists because a window update is just an ACK with no data, and ACKs are not retransmitted; if the update were lost, both sides would wait forever. Linux does not give up on a persistent zero window as long as the peer keeps answering the probes, which is why a stuck consumer can hold connections open indefinitely.

**Advertised window versus send window.** The amount a sender may actually send is the *minimum* of the receive window and the congestion window (the next topic), minus the bytes already in flight.

**The limits of window scaling.** A shift of 14 gives a maximum window of 65,535 x 2^14, about 1.07 billion bytes. Linux caps the receive window at the buffer size, and memory per connection is the practical limit, not the protocol.

> **Interview:** "What is the difference between flow control and congestion control?" Flow control stops a fast sender from overrunning a slow *receiver*, using the receive window the receiver advertises. Congestion control stops the sender from overrunning the *network*, using a congestion window the sender computes itself from loss and delay signals. The sender obeys the smaller of the two.

> **Interview:** "Why is my 1 Gbit/s transatlantic transfer slow?" Compute the BDP: at 100 ms RTT it is 12.5 MB. If the window (after scaling and buffer auto-tuning) is smaller, throughput is window divided by RTT. Check that window scaling is enabled and not stripped by a middlebox, that buffers can grow, and that loss is not shrinking the congestion window.
:::

::: check
?? What is the bandwidth-delay product and why does it matter?
It is bandwidth multiplied by round-trip time: the amount of data that must be in flight to keep a link full. A TCP window smaller than the BDP caps throughput at window divided by RTT.

?? What does a segment with `win 0` mean, and what happens next?
The receiver's buffer is full and the sender must stop. The sender starts the persist timer and sends zero-window probes until a window update arrives after the application reads data.

?? Why is the window scale option negotiated only in the handshake?
The window field is fixed at 16 bits, so both sides must agree on a shift before any data flows. Because it appears only in SYN segments, a device that removes TCP options from SYNs disables scaling for the whole connection.
:::

::: resources
- Spec: [RFC 7323: TCP extensions for high performance](https://www.rfc-editor.org/rfc/rfc7323) · window scaling, timestamps and PAWS
- Article: [High Performance Browser Networking: Building blocks of TCP](https://hpbn.co/building-blocks-of-tcp/) · flow control, slow start and the bandwidth-delay product, free online
- Video: [TCP: Sliding Windows (Rick Graziani)](https://www.youtube.com/watch?v=klDhO9N01c4) · a university lecture on the window mechanism
- Video: [TCP Internals: flow control, congestion control, sliding windows (ArnabBir)](https://www.youtube.com/watch?v=Icdr9xd_S5c) · a combined walkthrough of the windows
- Article: [Cloudflare: Optimizing TCP for high WAN throughput while preserving low latency](https://blog.cloudflare.com/optimizing-tcp-for-high-throughput-and-low-latency/) · how buffer sizing and auto-tuning interact in production
- Docs: [Linux kernel ip-sysctl documentation](https://docs.kernel.org/networking/ip-sysctl.html) · every `tcp_*` setting used in this section, with defaults
- Book: [Computer Networking: A Top-Down Approach, chapter 3](https://gaia.cs.umass.edu/kurose_ross/) · flow control in TCP, with animations and interactive quizzes
:::

### Congestion control: slow start, AIMD, CUBIC and BBR

::: plain
Picture a motorway on-ramp with no traffic lights. If every driver floors it, the road jams and everyone crawls. TCP drivers cooperate without talking: they start slowly, speed up while the road seems clear, and ease off sharply the moment they see brake lights (a lost packet). The **congestion window** is the number of cars a sender allows itself on the road at once, and it is a guess that the sender keeps correcting.
:::

**Why it exists.** In the mid-1980s the early internet suffered "congestion collapse": senders retransmitted lost packets into an already overloaded network, making the overload worse. Van Jacobson's 1988 fixes made TCP treat packet loss as a sign of congestion and slow down. The sender keeps a **congestion window** (cwnd), measured in bytes or segments, and never has more unacknowledged data than `min(cwnd, receive window)`.

**Slow start.** A new connection does not know the path's capacity, so it starts small: an **initial window** of 10 segments on modern systems (RFC 6928) and then grows quickly, adding one segment of window for every segment acknowledged, which *doubles the window every round trip*. "Slow" refers to the start being small, not to the growth. This trace is the real congestion window of a Linux sender, read from the kernel with `getsockopt(TCP_INFO)` every few milliseconds, over a path with about 22 ms round-trip time (10 ms delay each way added with `tc netem`) and no loss:

```text
    1 ms  cwnd=10   ssthresh=2147483647  rtt= 23.8 ms  total_retrans=0
   25 ms  cwnd=20   ssthresh=2147483647  rtt= 22.6 ms  total_retrans=0
   47 ms  cwnd=40   ssthresh=2147483647  rtt= 22.0 ms  total_retrans=0
   67 ms  cwnd=80   ssthresh=2147483647  rtt= 22.1 ms  total_retrans=0
   89 ms  cwnd=146  ssthresh=2147483647  rtt= 21.9 ms  total_retrans=0
```

Ten, 20, 40, 80, then 146 segments, one step per round trip. The huge `ssthresh` (about 2.1 billion) means "no threshold yet". This is also why short transfers never reach full speed: a 20 KB response finishes in two or three round trips, long before the window opens. It is the reason page-load time depends more on latency than on bandwidth.

**Congestion avoidance and AIMD.** Slow start ends when the window reaches the **slow-start threshold** (`ssthresh`) or a loss occurs. After that, TCP switches to **congestion avoidance**: it adds about one segment per round trip (*additive increase*) and cuts the window sharply on loss (*multiplicative decrease*, classically to half). This **AIMD** rule is stable and fair: flows sharing a bottleneck converge towards equal shares. Plotted over time it forms the famous sawtooth.

[[fig:transport_sawtooth]]

**Loss is the signal.** After a fast retransmit (three duplicate ACKs) the sender sets `ssthresh` to about half the window, reduces cwnd, and continues in *fast recovery*. After a retransmission *timeout* the situation looks worse (no ACKs are coming back at all), so the window collapses to one segment and slow start begins again. The same Linux test with 1% random loss added shows the cut in action (the window never gets big, because every few dozen segments a loss resets it):

```text
    3 ms  cwnd=10   ssthresh=2147483647  rtt= 25.8 ms  total_retrans=0
   28 ms  cwnd=7    ssthresh=7           rtt= 23.9 ms  total_retrans=2
   72 ms  cwnd=8    ssthresh=7           rtt= 22.6 ms  total_retrans=2
  178 ms  cwnd=10   ssthresh=7           rtt= 21.5 ms  total_retrans=2
  241 ms  cwnd=12   ssthresh=7           rtt= 21.3 ms  total_retrans=2
  293 ms  cwnd=11   ssthresh=8           rtt= 21.5 ms  total_retrans=3
  305 ms  cwnd=8    ssthresh=8           rtt= 21.6 ms  total_retrans=4
```

**Why loss and latency set the speed.** A useful rule of thumb, the Mathis formula, says steady-state throughput is at most about `1.22 x MSS / (RTT x sqrt(loss rate))`. Throughput falls with distance (RTT) and with the *square root* of loss. The next table is from real transfers of 8 MB over the same 22 ms path with random loss added in the container (one to three runs each; the loss is random, so times varied a lot from run to run, and `netem` drops ACKs as well as data):

| Random loss added | Transfer time for 8 MB | Rough average speed |
|---|---|---|
| 0% | 571 ms, 568 ms | about 14 MB/s |
| 0.1% | 294 ms, 411 ms, 552 ms | similar to 0%: too few drops to matter |
| 0.5% | 5,490 ms | about 1.5 MB/s |
| 1% | 2,134 ms, 7,793 ms | 1 to 4 MB/s |
| 3% | 18,700 ms | about 0.4 MB/s |

A few percent of loss turned a sub-second transfer into many seconds. The Mathis estimate for 1% loss at this RTT is about 0.8 MB/s and for 3% about 0.46 MB/s, the same order as the measured results. The lesson for data engineers: a lossy Wi-Fi or a flaky cross-region link can cut a single TCP stream's throughput by 10x or more, and parallel streams (as Spark, `gsutil -m` and multipart uploads use) help because each stream has its own window.

**Algorithms in use.**

| Algorithm | Idea | Where |
|---|---|---|
| **Reno / NewReno** | AIMD: +1 segment per RTT, halve on loss | The textbook baseline; still selectable |
| **CUBIC** | After a loss, grow the window along a cubic curve that rises fast, flattens near the previous peak, then probes beyond it; reduces the window by a factor of 0.7 instead of 0.5 | Default on Linux, and used by recent Windows; RFC 9438 |
| **BBR** | Ignore loss as the main signal; estimate the bottleneck bandwidth and the minimum RTT and send at that rate, keeping little data queued | Developed at Google; in Linux since 4.9; used on Google services; good on long, slightly lossy paths |

You can pick the algorithm per socket. This Python check ran on the Linux machine, as a normal user:

```python
import socket
s = socket.socket()
print("default for a new socket :", s.getsockopt(socket.IPPROTO_TCP, socket.TCP_CONGESTION, 16).rstrip(b"\0").decode())
for name in (b"reno", b"bbr"):
    try:
        s.setsockopt(socket.IPPROTO_TCP, socket.TCP_CONGESTION, name)
        print("set", name.decode(), "-> now", s.getsockopt(socket.IPPROTO_TCP, socket.TCP_CONGESTION, 16).rstrip(b"\0").decode())
    except OSError as e:
        print("set", name.decode(), "->", e)
```

```text
default for a new socket : cubic
set reno -> now reno
set bbr -> [Errno 2] No such file or directory
```

CUBIC was the default, Reno worked, and BBR failed because that kernel ships the `tcp_bbr` module but it was not loaded, and an unprivileged program cannot load it (`net.ipv4.tcp_available_congestion_control` listed only `reno cubic`). System administrators enable it with `sysctl net.ipv4.tcp_congestion_control=bbr` after loading the module; that changes the whole host, so it was not done here.

> **Pitfall:** Congestion control acts on the *sender*. To speed up a download you must tune the server that sends, not the client that receives. When you upload to a cloud bucket, your machine's algorithm and window matter; when you download, the provider's do.

> **Tip:** `ss -ti` on Linux shows the live values for each connection: the algorithm (`cubic`), `cwnd`, `rtt`, `retrans` and `delivery_rate`. It is the quickest way to see whether a slow transfer is window-limited, loss-limited or app-limited.

::: deeper
**Loss-based versus delay-based signals.** Reno and CUBIC fill the bottleneck queue until a packet is dropped, which is the cause of **bufferbloat**: large router buffers create hundreds of milliseconds of queueing delay when one flow saturates a home link. Active queue management (CoDel, `fq_codel`, which is this machine's default qdisc) and ECN (explicit congestion notification, where routers mark packets instead of dropping them) keep queues short. BBR tries to avoid building the queue at all, but BBRv1 can be unfair to loss-based flows and to itself with different RTTs; newer BBR versions exist and are being standardised at the IETF (no RFC yet).

**HyStart.** CUBIC on Linux exits slow start early when it sees the round-trip time begin to rise (HyStart), to avoid overshooting the buffer and losing many packets at once.

**Slow start after idle.** By default Linux resets the window after a connection has been idle for about an RTO (`net.ipv4.tcp_slow_start_after_idle = 1`). For long-lived connections that alternate bursts and silence (persistent HTTP, database links over a WAN) this throws away a tuned window; some operators set it to 0. Measure first.

**Application-limited flows.** If the application does not have data to send, the window is not used and is not "earned": `ss` reports `app_limited`. A slow job that produces data slowly is not a congestion problem.

**Fairness and datacentres.** Inside a datacentre, RTTs are microseconds, loss-based control behaves differently, and protocols such as DCTCP (ECN-based) are used. Between clouds and regions, the long-RTT behaviour above matters most.

> **Interview:** "Explain slow start and AIMD." A new connection starts with a small congestion window (10 segments today) and doubles it every round trip until a loss or the slow-start threshold. Afterwards it grows by about one segment per round trip (additive increase) and cuts the window sharply on loss (multiplicative decrease). The result is a sawtooth that is stable and shares a bottleneck fairly between flows.

> **Interview:** "Why is one TCP connection slow across a long, lossy link, and what can you do?" Throughput is roughly proportional to window over RTT and shrinks with the square root of loss. Options: use multiple parallel connections, enable a model-based algorithm such as BBR on the sender, make sure window scaling and buffers are large enough for the bandwidth-delay product, move the data closer (CDN, regional replicas), or use QUIC whose loss recovery is more precise.
:::

::: check
?? Why is slow start called "slow" if the window doubles every round trip?
It starts from a small window (10 segments) rather than sending at full rate. Growth is exponential, but a short transfer can finish before the window gets large.

?? What happens to the congestion window after a fast retransmit and after a timeout?
After a fast retransmit it is reduced (halved for Reno, multiplied by 0.7 for CUBIC) and the connection continues in congestion avoidance. After a timeout it collapses to one segment and slow start restarts, because the loss looks more severe.

?? How does BBR differ from CUBIC?
CUBIC reacts to packet loss. BBR builds a model from measured delivery rate and minimum RTT and paces packets at the estimated bottleneck rate, so it does not depend on losses to find the limit and keeps queues shorter.
:::

::: resources
- Spec: [RFC 5681: TCP congestion control](https://www.rfc-editor.org/rfc/rfc5681) · slow start, congestion avoidance, fast retransmit and recovery
- Spec: [RFC 9438: CUBIC for fast and long-distance networks](https://www.rfc-editor.org/rfc/rfc9438) · the algorithm behind the Linux default
- Spec: [RFC 6928: Increasing TCP's initial window](https://www.rfc-editor.org/rfc/rfc6928) · why new connections start at 10 segments
- Video: [TCP Congestion Control: hands-on deep dive with Wireshark (Chris Greer)](https://www.youtube.com/watch?v=IRXP1vJ6-vM) · slow start and congestion avoidance seen in a capture
- Video: [3.7 TCP Congestion Control (Jim Kurose)](https://www.youtube.com/watch?v=cIHiSR4j3g4) · the textbook author's lecture on AIMD
- Article: [Google: BBR congestion-based congestion control (ACM Queue)](https://queue.acm.org/detail.cfm?id=3022184) · the BBR design paper
- Article: [High Performance Browser Networking: Building blocks of TCP](https://hpbn.co/building-blocks-of-tcp/) · slow start, AIMD and their impact on web performance
:::

### TCP tuning and common problems: Nagle, delayed ACK, buffers and keepalives

::: plain
TCP's defaults were chosen to be safe for everyone, which means a few of them clash in surprising ways. Nagle's rule ("do not send a tiny parcel while another is still in transit, wait to pack more in") and the receiver's habit of holding back acknowledgements ("I'll tell you I got it in a moment, maybe I can reply at the same time") can each be sensible, yet together they produce a pause of tens of milliseconds on every small request. Most "mystery latency" tickets come from a handful of these interactions.
:::

**Nagle's algorithm (RFC 896).** Sending a one-byte segment costs 40 bytes of TCP and IP headers. In 1984 telnet sessions flooded networks with such packets. Nagle's rule: if there is unacknowledged data in flight, hold small writes and combine them until the outstanding data is acknowledged or a full segment has accumulated. It is on by default for every socket.

**Delayed ACK (RFC 1122).** A receiver may wait up to 500 ms (in practice 40 ms minimum on Linux, often 200 ms elsewhere) before acknowledging, hoping to piggyback the ACK on a reply or to acknowledge two segments with one packet.

**The clash.** A client writes a small header, then a small body in two separate `send` calls, then waits for a reply. The first write goes out immediately. The second is held by Nagle until the first is acknowledged. The server's kernel holds that ACK for up to its delayed-ACK time, hoping to piggyback it, and the server application has not replied because it needs the second write. Each waits for the other until the delayed-ACK timer fires. This "write-write-read" pattern is the classic cause of 40 ms or 200 ms stalls in database drivers, RPC clients and hand-written protocols. The experiment below measures it: the client sends `HEAD` then `BODY12` in two writes and waits for a two-byte reply, eight times, with and without `TCP_NODELAY`.

```python
def run(nodelay, rounds=8):
    c = socket.create_connection(("127.0.0.1", PORT))
    if nodelay: c.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    times = []
    for _ in range(rounds):
        t = time.perf_counter()
        c.sendall(b"HEAD")        # first small write: goes out at once
        c.sendall(b"BODY12")      # second small write: Nagle may hold it back
        c.recv(2)
        times.append((time.perf_counter() - t) * 1000)
    c.close()
    return times
```

Results, measured on loopback (the server replied after reading all ten bytes):

```text
Linux loopback, request = two small writes, then wait for the reply
TCP_NODELAY=False per-request ms: 0.1 51.0 49.0 41.3 46.6 48.0 41.6 41.3
TCP_NODELAY=True  per-request ms: 0.4 0.3 0.2 0.4 0.2 0.1 0.1 0.1

Darwin loopback, request = two small writes, then wait for the reply
TCP_NODELAY=False per-request ms: 0.1 0.1 0.1 0.1 0.1 0.1 0.1 0.1
TCP_NODELAY=True  per-request ms: 0.1 0.1 0.1 0.1 0.1 0.1 0.1 0.1
```

On Linux the requests took 41 to 51 ms (the first is fast because a new connection starts in "quick ACK" mode) and `TCP_NODELAY` removed the stall: 0.1 to 0.4 ms. On macOS, the same program showed no stall at all; its stack handles this pattern differently, so do not assume a macOS laptop reproduces what Linux servers do. The fixes, in order of preference: write the whole message with **one** `send` (or `writev`); otherwise set `TCP_NODELAY` on latency-sensitive connections. Most RPC and database libraries (gRPC, Kafka clients, Redis clients, many JDBC drivers) already set it, but a hand-rolled client often does not.

> **Pitfall:** `TCP_NODELAY` is not a speed switch. It lets tiny packets go out at once, which is right for interactive request-response traffic and wrong for code that writes a byte at a time in a loop (thousands of tiny packets). Buffer in the application first and write in larger pieces.

**Buffers.** The kernel's send and receive buffers bound how much data can be in flight and how much an application can write before it blocks. Linux auto-tunes them between the limits in `net.ipv4.tcp_rmem` and `tcp_wmem`. To see them: `sysctl net.ipv4.tcp_rmem net.ipv4.tcp_wmem` on Linux printed `4096 131072 6291456` and `4096 16384 4194304` (minimum, default, maximum). On macOS, `sysctl net.inet.tcp.sendspace net.inet.tcp.recvspace` printed 131072 for both. Raise the *maximums* for high bandwidth-delay paths; avoid giant fixed `SO_SNDBUF` values that defeat auto-tuning and add latency (the "bufferbloat" inside the host; `TCP_NOTSENT_LOWAT` limits unsent data).

**Keepalives and idle connections.** A TCP connection with no traffic sends nothing, so a crashed peer or a middlebox that silently discarded the flow is not noticed. **TCP keepalive** sends a probe after an idle time and gives up after several unanswered probes. The defaults are conservative: on Linux `tcp_keepalive_time 7200` seconds (two hours), `tcp_keepalive_intvl 75`, `tcp_keepalive_probes 9`; macOS printed `net.inet.tcp.keepidle: 7200000` (milliseconds), `keepintvl: 75000` and `keepcnt: 8`. Keepalive is **off** unless the program enables it with `SO_KEEPALIVE`. This Linux check sets per-socket values and reads the kernel's timer:

```python
c.setsockopt(socket.SOL_SOCKET, socket.SO_KEEPALIVE, 1)
c.setsockopt(socket.IPPROTO_TCP, socket.TCP_KEEPIDLE, 30)    # first probe after 30 s idle (Linux name)
c.setsockopt(socket.IPPROTO_TCP, socket.TCP_KEEPINTVL, 5)    # then every 5 s
c.setsockopt(socket.IPPROTO_TCP, socket.TCP_KEEPCNT, 3)      # give up after 3 unanswered probes
```

```text
State Recv-Q Send-Q Local Address:Port  Peer Address:PortProcess
ESTAB 0      0          127.0.0.1:39154    127.0.0.1:9180 timer:(keepalive,29sec,0)
```

`ss -o` shows `timer:(keepalive,29sec,0)`: the next probe is due in 29 seconds. On macOS the idle option is named `TCP_KEEPALIVE` rather than `TCP_KEEPIDLE`; Python exposes `TCP_KEEPINTVL` and `TCP_KEEPCNT` on both. Keepalive matters most for **idle connections through NATs, firewalls and cloud load balancers**, which drop flows that stay silent for minutes (the exact value depends on the product: check its documentation). The symptom is a connection pool handing out a connection that hangs or fails with "connection reset" on first use after a quiet period. Remedies: enable keepalive with an interval shorter than the shortest idle timeout on the path, or configure the pool to test or retire idle connections (HikariCP `maxLifetime` and `keepaliveTime`, the PostgreSQL client option `keepalives_idle`, Kafka clients' `connections.max.idle.ms`).

**A tuning checklist.** Start from symptoms, not from sysctls:

| Symptom | First things to check |
|---|---|
| Steady 40 ms or 200 ms added to small requests | Two writes per request; `TCP_NODELAY`; delayed ACK |
| First request after idle fails or hangs | Idle timeout on NAT or load balancer; keepalive; pool validation |
| Slow bulk transfer on a long path | Window scaling, buffer maximums, BBR, parallel streams |
| Many `TIME_WAIT` on a client | Connection reuse, keep-alive |
| `Cannot assign requested address` | Ephemeral port range, source addresses, reuse |
| Slow only for a few clients | Loss or MTU problems on their path (capture it) |

> **Tip:** Change one thing at a time, keep the old value, and measure with the real application. Settings copied from a blog post written for a different kernel and workload often make things worse. Kernel documentation for each sysctl is in `ip-sysctl` (linked below).

::: deeper
**Autocorking and `MSG_MORE`.** Linux can merge small writes automatically (`tcp_autocorking = 1` on the test machine), and `TCP_CORK` or `MSG_MORE` tells the kernel to hold data until you are ready. They are the server-side answer to "I have a header and a file to send": cork, write both, uncork.

**Quick ACK and pingpong mode.** Linux tracks whether a connection looks interactive and switches between immediate and delayed ACKs accordingly. `TCP_QUICKACK` disables delayed ACK for the next acknowledgements (it is not sticky). Changing it is a last resort compared with fixing the writes.

**MTU and MSS problems.** A path whose real MTU is smaller than expected, combined with blocked ICMP "fragmentation needed" messages, produces connections that work for small requests and hang on large responses. Symptoms: the handshake and small exchanges succeed, and a capture shows big segments retransmitted again and again. Fixes are MSS clamping on the router or firewall and allowing the required ICMP messages.

**`tcp_tw_reuse` and the old advice.** Some guides tell you to enable `tcp_tw_recycle`; it was **removed in Linux 4.12** because it broke clients behind NAT. `tcp_tw_reuse` (safe for outgoing connections with timestamps) defaults to 2 on the test kernel, meaning it applies only to loopback traffic. Prefer connection reuse.

**TCP Fast Open and user timeout.** TCP Fast Open lets the client send data in the SYN on repeat connections (RFC 7413), saving one round trip; adoption was limited by middleboxes and is overtaken by QUIC's 0-RTT. `TCP_USER_TIMEOUT` sets how long unacknowledged data may remain before the connection is aborted, which is far more useful than `tcp_retries2` for failover.

> **Interview:** "A service sees exactly 40 ms extra latency on small requests. What is your theory?" Nagle's algorithm interacting with the peer's delayed ACK: the client sends a small header and then a small body as two writes, and the second write waits for an ACK that the receiver delays. Fix by coalescing into one write or by setting `TCP_NODELAY`; confirm in a capture by looking for a 40 ms gap before the second segment.

> **Interview:** "Connections from a pool fail on the first use after lunchtime. Why?" An idle timeout in a NAT, firewall or load balancer has silently dropped the flow, and the client still thinks it is open. The first write gets a reset or hangs until a timeout. Enable TCP keepalive with an interval below the idle timeout, validate connections before use, or cap their lifetime below it.
:::

::: check
?? What is Nagle's algorithm and when does it hurt?
It delays small writes while earlier data is still unacknowledged, to combine them into bigger packets. It hurts request-response protocols that send a request in two small writes, because the second waits for the receiver's delayed ACK, adding tens of milliseconds.

?? What does `TCP_NODELAY` do, and what is the better fix when you can change the code?
It disables Nagle so small writes are sent immediately. The better fix is usually to build the whole message and send it with one write, which avoids both the stall and the tiny packets.

?? Why can an idle connection be dead although no error was reported?
TCP sends nothing on an idle connection, so a crashed peer or a NAT or firewall that dropped the flow is not noticed until the next write. Keepalive probes (or application heartbeats) detect it sooner.
:::

::: resources
- Spec: [RFC 896: Congestion control in IP/TCP internetworks (Nagle)](https://www.rfc-editor.org/rfc/rfc896) · the original short description of the algorithm
- Spec: [RFC 1122: Requirements for internet hosts (delayed ACK and keepalive)](https://www.rfc-editor.org/rfc/rfc1122) · the rules for delayed ACKs and keepalive defaults
- Article: [Marc Brooker: It's always TCP_NODELAY](https://brooker.co.za/blog/2024/05/09/nagle.html) · why latency-sensitive systems end up disabling Nagle
- Video: [Wireshark tutorial of TCP Nagle and delayed ACK interaction (Hansang Bae)](https://www.youtube.com/watch?v=adDC5T-RzR4) · the 200 ms stall shown in a packet trace
- Video: [KeepAlive, The Backend Engineering Show (Hussein Nasser)](https://www.youtube.com/watch?v=TWlJlZKokAs) · TCP and HTTP keepalive and idle timeouts in practice
- Docs: [Linux kernel ip-sysctl documentation](https://docs.kernel.org/networking/ip-sysctl.html) · every `tcp_*` parameter with defaults and warnings
- Article: [Cloudflare: The story of one latency spike](https://blog.cloudflare.com/the-story-of-one-latency-spike/) · a production latency problem traced to TCP memory and buffer behaviour
:::

## UDP, QUIC and designing on top

TCP gives you a great deal, and you pay for it in round trips, head-of-line blocking and rules you cannot change. This group looks at the alternative: UDP, a thin layer that gives you almost nothing, and QUIC, a modern protocol that rebuilds the good parts of TCP and TLS on top of UDP. Then two practical topics that tie the whole section together: reading packet captures to see all of this happen, and the limits a busy server meets (queues, file descriptors and floods).

### UDP: datagrams, when to choose it and how to make it reliable

::: plain
TCP is a phone call: you dial, you talk, the line stays open, and nothing is lost. UDP is sending postcards: you write an address, drop it in the box, and you never find out whether it arrived, whether it arrived twice, or whether postcard two got there before postcard one. Postcards are cheap, fast and need no set-up, and for some jobs (a quick question, a live video frame that is stale a moment later) that is exactly right.
:::

**What UDP is.** The User Datagram Protocol (RFC 768, 1980) adds only four things to IP: a source port, a destination port, a length and a checksum, in an 8-byte header. There is no handshake, no connection state, no acknowledgement, no retransmission, no ordering, no flow control and no congestion control. Each `sendto` becomes one **datagram**, and the receiver gets it whole or not at all. That last property is the big difference from TCP, and you can see it in a few lines of Python (the same output appeared on macOS and Linux):

```python
import socket, time
u_srv = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); u_srv.bind(("127.0.0.1", 9200))
u_cli = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
for word in (b"one", b"two", b"three"): u_cli.sendto(word, ("127.0.0.1", 9200))
time.sleep(0.1)
print("UDP reads:", [u_srv.recvfrom(100)[0] for _ in range(3)])

t_srv = socket.socket(); t_srv.bind(("127.0.0.1", 9201)); t_srv.listen(1)
t_cli = socket.create_connection(("127.0.0.1", 9201)); t_conn, _ = t_srv.accept()
for word in (b"one", b"two", b"three"): t_cli.sendall(word)
time.sleep(0.1)
print("TCP read :", [t_conn.recv(100)])
```

```text
UDP reads: [b'one', b'two', b'three']
TCP read : [b'onetwothree']
```

UDP kept three messages as three datagrams, while TCP delivered one run of bytes with the boundaries gone. Protocols over TCP must mark their own message boundaries (a length prefix, a delimiter, or HTTP's `Content-Length`).

**No handshake, and little feedback.** A UDP sender gets no error for an unreachable destination unless the operating system hears back an ICMP "port unreachable" message and the socket is **connected** (`connect()` on a UDP socket just remembers the peer address). Same program, Linux run:

```text
sendto closed port returned 6 (no error, the datagram just vanished)
connected UDP socket, next recv(): ConnectionRefusedError [Errno 111] Connection refused
```

macOS printed the same with `Errno 61`. Do not rely on this: firewalls commonly drop UDP silently, so a missing reply usually just looks like silence.

**Size limits.** A UDP payload can be up to 65,507 bytes over IPv4, but anything bigger than the path MTU is split into IP fragments, and losing any fragment loses the whole datagram. With a 1,500-byte Ethernet MTU, the largest payload that avoids fragmentation is 1,500 - 20 (IPv4) - 8 (UDP) = 1,472 bytes; applications that need to work across the internet (QUIC, DNS with EDNS) keep datagrams near or below about 1,200 bytes.

**When to choose UDP.**

| Use case | Why UDP fits |
|---|---|
| **DNS** (port 53), DHCP, NTP | One small question, one small answer; a handshake would double the cost. Retry is the client's job. (DNS falls back to TCP for large answers and zone transfers.) |
| **Live audio and video, games** | A late packet is worthless: retransmitting old video delays the new frames. Better to skip it. |
| **Metrics and logs** (StatsD, syslog) | Losing a sample is acceptable; blocking the application is not. |
| **Service discovery, multicast and broadcast** | TCP cannot do one-to-many; UDP can. |
| **Building a new transport** (QUIC, WireGuard, many game protocols) | You want your own reliability, congestion control or encryption and need to run in user space. |

**Making UDP reliable yourself.** If you need reliability you must rebuild the pieces of TCP you need. The minimum design is: a **sequence number** on each message, an **acknowledgement** from the receiver, a **retransmission timer** on the sender, and **duplicate detection** at the receiver, because a retransmitted message may arrive twice. The toy below is a stop-and-wait protocol (one message in flight at a time). To test it on one machine, it deliberately drops 30% of datagrams in both directions with a random number generator. It is real code and the output is from a real run:

```python
import random, socket, struct, threading, time
random.seed(42)
LOSS = 0.3                                        # we drop 30% of datagrams ourselves, in both directions

def lossy_sendto(sock, data, addr):
    if random.random() >= LOSS: sock.sendto(data, addr)

def receiver(sock, expect):
    got = []
    while True:                                               # keep ACKing duplicates even after the last message
        data, addr = sock.recvfrom(2048)
        seq = struct.unpack("!I", data[:4])[0]
        lossy_sendto(sock, struct.pack("!I", seq), addr)      # always ACK, even duplicates
        if seq == len(got):                                   # accept only the next in-order message
            got.append(data[4:])
            if len(got) == expect: print("receiver got:", [g.decode() for g in got])

rx = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); rx.bind(("127.0.0.1", 9210))
t = threading.Thread(target=receiver, args=(rx, 5), daemon=True); t.start()

tx = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); tx.settimeout(0.05)
sent = 0
for seq, msg in enumerate(["alpha", "bravo", "charlie", "delta", "echo"]):
    attempts = 0
    while True:
        attempts += 1; sent += 1
        lossy_sendto(tx, struct.pack("!I", seq) + msg.encode(), ("127.0.0.1", 9210))
        try:
            ack = struct.unpack("!I", tx.recvfrom(2048)[0])[0]
            if ack == seq: break
        except socket.timeout:
            pass                                               # timer fired: send the same message again
    print("message %d (%s) needed %d attempt(s)" % (seq, msg, attempts))
time.sleep(0.2)
print("5 messages, %d datagrams sent" % sent)
```

```text
message 0 (alpha) needed 4 attempt(s)
message 1 (bravo) needed 6 attempt(s)
message 2 (charlie) needed 2 attempt(s)
message 3 (delta) needed 2 attempt(s)
receiver got: ['alpha', 'bravo', 'charlie', 'delta', 'echo']
message 4 (echo) needed 2 attempt(s)
5 messages, 16 datagrams sent
```

All five messages arrived in order and exactly once, at the cost of 16 datagrams instead of 5. My first draft of this program hung forever: the receiver exited after the last message, the final ACK was lost, and the sender retried into silence. That is the classic "two generals" problem: neither side can ever be sure the last acknowledgement arrived, so a receiver must keep answering duplicates for a while, just as TCP keeps `TIME_WAIT`.

What this toy still lacks is the list of what TCP does for you: a window (sending several messages before an ACK), fast retransmit, an adaptive timeout (the fixed 50 ms here is wrong for most networks), ordering across reordered datagrams, and above all **congestion control**. Without it, a UDP application can overload the network and harm others, which is why production designs such as QUIC include it.

> **Pitfall:** "UDP is faster" is only true per packet. A reliable protocol on UDP pays the same round trips and recovery costs as TCP, usually with less tuning and no kernel optimisations. Choose UDP for its *semantics* (messages, no head-of-line blocking, multicast, custom control), not because you expect free speed.

> **Tip:** If you only need "one request, one reply, retry if lost" (service discovery, simple RPC), UDP with a client-side timeout and a request ID is a few lines and stays simple. If you need streams or large transfers, use TCP or QUIC.

::: deeper
**UDP amplification.** A reply is bigger than the request for some UDP services (open DNS resolvers, misconfigured NTP and memcached servers). Since UDP has no handshake, an attacker can forge the victim's source address and make the service send large replies to the victim. Defences: do not run open resolvers or expose such services to the internet, rate-limit responses, and filter spoofed source addresses at the network edge (BCP 38). QUIC forces a client's first packet to be at least 1,200 bytes and limits what a server may send before the address is validated, for the same reason.

**Checksums.** The UDP checksum is mandatory in IPv6 and optional in IPv4 (a zero means "not used"), and it covers the data and a pseudo-header with the IP addresses. Corruption discards the datagram silently.

**Socket buffers and drops.** If a receiver is slow, datagrams pile up in the socket receive buffer and the kernel drops new ones silently. On Linux, `nstat -az UdpRcvbufErrors` and `netstat -su` show the count. High-rate UDP receivers (metrics, logs, video) raise `SO_RCVBUF` and `net.core.rmem_max` and read in tight loops.

**Path MTU discovery.** TCP adjusts its segment size with the path MTU; UDP applications must do it themselves or stay small. IPv6 routers never fragment, so oversized IPv6 datagrams rely on ICMPv6 "packet too big" messages, which firewalls must not block.

**UDP-Lite, DTLS and friends.** DTLS is TLS for datagrams (used by WebRTC). WireGuard and QUIC run their own encryption over UDP.

> **Interview:** "TCP versus UDP: when would you choose UDP?" UDP when the application wants messages rather than a byte stream, tolerates or handles loss itself, or cannot afford a handshake or head-of-line blocking: DNS queries, real-time media, games, telemetry, multicast, and as the base for protocols like QUIC. TCP when you need ordered, reliable bytes and are happy to let the kernel handle reliability and congestion control.

> **Interview:** "How would you make UDP reliable?" Add sequence numbers, acknowledgements, a retransmission timer with back-off, duplicate suppression and, if more than one message is in flight, a sliding window. For anything that shares the internet, add congestion control too. In practice, use an existing design (QUIC, or a library such as a reliable-UDP layer) rather than inventing one.
:::

::: check
?? Name three things TCP provides that UDP does not.
Any of: connection set-up, reliable delivery with retransmission, ordered delivery, flow control, congestion control. UDP only adds ports and a checksum to IP.

?? Why do message boundaries survive in UDP but not in TCP?
A UDP `sendto` creates one datagram that is delivered as one unit. TCP is a byte stream: segments are merged or split freely, so an application protocol must add its own framing.

?? A UDP sender receives no error after sending to a host that is down. Why?
UDP has no acknowledgements and no connection. Nothing tells the sender the datagram was lost unless an ICMP error comes back and the socket is connected, and many firewalls drop silently anyway.
:::

::: resources
- Spec: [RFC 768: User Datagram Protocol](https://www.rfc-editor.org/rfc/rfc768) · the whole specification is about three pages
- Spec: [RFC 8085: UDP usage guidelines](https://www.rfc-editor.org/rfc/rfc8085) · what applications must do when they use UDP, including congestion control
- Video: [TCP vs UDP: explaining facts and debunking myths (Practical Networking)](https://www.youtube.com/watch?v=jE_FcgpQ7Co) · a careful comparison from a well-regarded networking channel
- Article: [Cloudflare Learning Center: What is UDP?](https://www.cloudflare.com/learning/ddos/glossary/user-datagram-protocol-udp/) · short overview, including the DDoS angle
- Article: [Gaffer On Games: UDP vs TCP](https://gafferongames.com/post/udp_vs_tcp/) · why real-time games avoid TCP, with the reasoning in detail
- Book: [Beej's Guide to Network Programming: datagram sockets](https://beej.us/guide/bgnet/html/split/client-server-background.html#datagram) · `sendto` and `recvfrom` in C
- Docs: [Python `socket` module](https://docs.python.org/3/library/socket.html) · `SOCK_DGRAM` and connected UDP sockets
:::

### QUIC and HTTP/3: streams over UDP with built-in TLS

::: plain
TCP and TLS are two separate layers that each start with their own "hello", like registering at a hotel desk and then again at the spa. QUIC combines them into one check-in. It also splits a conversation into several independent lanes, so a stalled lane does not hold up the others, and it gives each conversation a badge number instead of tying it to your exact address, so it survives moving from Wi-Fi to mobile data.
:::

**What QUIC is.** QUIC is a general-purpose transport protocol standardised by the IETF in 2021 (RFC 9000 for the protocol, RFC 9001 for the use of TLS 1.3, RFC 9002 for loss detection and congestion control). It runs over **UDP** (usually port 443), is **always encrypted**, and provides **multiple independent streams** inside one connection. **HTTP/3** (RFC 9114, 2022) is HTTP carried over QUIC. Google started QUIC in 2012 and it is now used by a large fraction of web traffic from Google, Cloudflare, Meta and others.

**Why not just improve TCP?** TCP lives in operating-system kernels, middleboxes inspect and modify it, and changes take years to deploy. Running over UDP and encrypting nearly everything lets QUIC evolve in user-space libraries and updates with the application, and prevents middleboxes from depending on (and freezing) its details.

**What it fixes.**

1. **Fewer round trips to start.** A new TCP plus TLS 1.3 connection needs one round trip for TCP and one for TLS before the first request; with TLS 1.2, two for TLS. QUIC combines the transport and cryptographic handshakes: **one round trip** for a new connection, and **0-RTT** for a returning client, which can send request data in its first flight using keys from a previous session. You can see a real QUIC handshake with OpenSSL (version 3.2 or later has a QUIC client); this ran on macOS against a public test site:

```bash
echo | openssl s_client -quic -alpn h3 -connect example.com:443 -servername example.com
```

```text
New, TLSv1.3, Cipher is TLS_AES_256_GCM_SHA384
Protocol: QUICv1
ALPN protocol: h3
Verification: OK
```

`QUICv1` is the RFC 9000 protocol, `h3` is the application protocol negotiated inside TLS (HTTP/3), and the certificate verified as normal. A separate `curl` showed how a website advertises it:

```bash
curl -sI https://example.com | grep -i alt-svc
```

```text
alt-svc: h3=":443"; ma=86400
```

The server replied over ordinary HTTP/2 and added an `Alt-Svc` header meaning "I also speak HTTP/3 on UDP port 443, remember that for 86,400 seconds". Browsers then try QUIC on the next visit and fall back to TCP if UDP is blocked. (The macOS `curl` 8.7.1 on the test machine was built without HTTP/3, so it could not make the request over QUIC; its feature list had no `HTTP3`.)

2. **No head-of-line blocking between streams.** On TCP, HTTP/2 multiplexes many requests on one connection, but TCP delivers one ordered byte stream, so one lost packet stalls *every* request. QUIC tracks each stream separately: a lost packet delays only the stream it belongs to.

[[fig:transport_hol]]

3. **Connection migration.** A TCP connection is bound to a five-tuple, so moving from Wi-Fi to cellular breaks it. A QUIC connection is identified by a **connection ID** chosen by the endpoints, so the same connection continues after the client's IP address or port changes, after a path-validation exchange. Servers and load balancers can route on the connection ID, which also lets a load balancer keep a client on the same backend.

4. **Better loss recovery.** Every QUIC packet has a fresh, ever-increasing packet number, so the sender can tell an original from a retransmission (TCP's "was that ACK for the first or second copy?" ambiguity disappears). It uses acknowledgement ranges and time-based loss detection in the style of RACK and tail loss probes (RFC 9002), and congestion control is pluggable (CUBIC and BBR are common).

5. **Encrypted transport headers.** Almost everything, including acknowledgements and flow-control information, is encrypted. Middleboxes cannot meddle, which also means an on-path network operator sees far less (the connection ID, packet sizes, timing and the unencrypted parts of the first packets).

**Costs and catches.**

| Issue | Detail |
|---|---|
| UDP may be blocked or throttled | Some corporate and public networks block or rate-limit UDP 443. Clients therefore race or fall back to TCP, so HTTP/3 needs HTTP/2 or 1.1 support as a backup. |
| More CPU | Encryption of every packet and user-space processing make QUIC heavier than kernel TCP, though offloads and libraries keep improving. |
| Harder to observe | A firewall or IDS cannot read transport details; debugging uses endpoint logs (`qlog`) and keys exported for Wireshark (`SSLKEYLOGFILE`). |
| 0-RTT replay | Early data can be replayed by an attacker, so only safe, idempotent requests (a GET) should use it. |
| Amplification | Servers may send only three times the bytes received until the client's address is validated, which is why a client's first packet must be padded to at least 1,200 bytes. |

> **Pitfall:** "HTTP/3 is always faster" is false. It shines on high-latency, lossy or mobile paths and for pages with many requests. On a fast, clean datacentre link, HTTP/2 over TCP is often just as quick and cheaper in CPU. Measure the paths your users really have.

> **Tip:** To check a site, look for the `alt-svc: h3=` response header, or open the browser developer tools network panel and enable the Protocol column (`h3` versus `h2`). On the server side, nginx, Caddy, Envoy, HAProxy and most CDNs and cloud load balancers now offer HTTP/3 as an option; remember to open **UDP** 443 in the firewall and security group, not only TCP 443.

::: deeper
**Packet structure.** A QUIC packet carries *frames*: `STREAM`, `ACK`, `CRYPTO` (the TLS handshake), `MAX_DATA` and `MAX_STREAM_DATA` (flow control, per connection and per stream), `CONNECTION_CLOSE` and more. Stream IDs encode who started the stream and whether it is bidirectional. Long-header packets (Initial, Handshake, 0-RTT) are used while the connection is being established; short-header packets carry the rest.

**The handshake in detail.** The client's Initial packet carries the TLS ClientHello; the server answers with its ServerHello and handshake messages in Initial and Handshake packets. Initial packets are protected with keys derived from the destination connection ID and a fixed salt (RFC 9001), which obscures them but is not secrecy: anyone on the path could decrypt them. Everything after the handshake keys is properly protected.

**HTTP/3 and QPACK.** HTTP/2's HPACK header compression assumes in-order delivery, which QUIC does not give between streams, so HTTP/3 uses QPACK, which can tolerate reordering. HTTP/3 has no `GOAWAY`-style per-connection multiplexing limits beyond QUIC's stream limits.

**Is head-of-line blocking really solved?** Between streams, yes. Within one stream, order is still enforced. Measurements show the advantage is largest on lossy networks; on clean links, stream priorities and server behaviour often matter more than lost-packet effects.

**Deployment notes for operators.** Connection IDs break load balancers that hash on the five-tuple when a client migrates; QUIC-aware load balancers (or the QUIC-LB drafts) route by connection ID. UDP receive buffers on the server may need raising (`net.core.rmem_max`), and DDoS defences must understand UDP floods on port 443.

> **Interview:** "What problems does QUIC solve compared with TCP and TLS?" Connection set-up latency (transport and TLS 1.3 handshakes are combined, 1-RTT, with 0-RTT on resumption), head-of-line blocking (independent streams, per-stream loss recovery), connection migration (connection IDs instead of five-tuples), ossification (encrypted headers, user-space evolution), and ambiguous retransmissions (unique packet numbers).

> **Interview:** "Why does QUIC run on UDP instead of being a new IP protocol?" Routers, NATs and firewalls across the internet only reliably pass TCP and UDP. A new IP protocol number would be dropped, and changing TCP is blocked by kernels and middleboxes. UDP is a minimal, universally allowed wrapper that lets QUIC be deployed in user space immediately.
:::

::: check
?? How many round trips does a fresh QUIC connection need before the client can send a request, compared with TCP plus TLS 1.3?
One round trip for QUIC (transport and TLS combined), compared with two for TCP plus TLS 1.3 (one for TCP, one for TLS). With 0-RTT resumption QUIC can send the request in the first flight.

?? What is head-of-line blocking, and how does QUIC avoid it?
A lost packet delays later data because delivery must stay in order. TCP orders the whole connection, so all multiplexed requests wait. QUIC orders each stream separately, so only the stream that lost data waits.

?? What keeps a QUIC connection alive when a phone switches from Wi-Fi to mobile data?
The connection ID. Packets are matched to the connection by that ID, not by the client's address and port, so after the address changes (and the new path is validated) the connection continues.
:::

::: resources
- Spec: [RFC 9000: QUIC, a UDP-based multiplexed and secure transport](https://www.rfc-editor.org/rfc/rfc9000) · the core protocol
- Spec: [RFC 9114: HTTP/3](https://www.rfc-editor.org/rfc/rfc9114) · HTTP mapped onto QUIC streams
- Spec: [RFC 9002: QUIC loss detection and congestion control](https://www.rfc-editor.org/rfc/rfc9002) · the recovery rules summarised above
- Video: [HOW QUIC WORKS: intro to the QUIC transport protocol (Chris Greer)](https://www.youtube.com/watch?v=HnDsMehSSY4) · QUIC packets seen in Wireshark
- Video: [Horrible, Helpful, http3 Hack (Computerphile)](https://www.youtube.com/watch?v=wV9FSyFB8tk) · a clear explanation of what HTTP/3 over QUIC changes
- Video: [Everything You Need to Know About QUIC and HTTP3 (NGINX)](https://www.youtube.com/watch?v=_QQX0Ezpq8U) · a vendor talk on deployment
- Article: [Cloudflare: The road to QUIC](https://blog.cloudflare.com/the-road-to-quic/) · how and why QUIC was built, with diagrams
:::

### Reading TCP in a packet capture: a guided walkthrough

::: plain
A packet capture is a recording of everything that crossed a wire, like a security-camera tape for a network. You do not need to read every frame. You learn to recognise a few tell-tale patterns: a repeated opening message means someone is not answering, a sudden "stop" means a refusal, a sequence of "I'm still waiting for number 38" means a lost packet. Once you know those patterns, a capture answers most "why is it slow?" questions in minutes.
:::

**How to capture.** The standard tools are `tcpdump` (command line, on every Unix) and **Wireshark** (graphical; `tshark` is its command-line form). Capturing needs privileges, because it reads raw packets. On the Mac used for this course, a plain `tcpdump -i lo0` failed with `You don't have permission to capture on that device (cannot open BPF device) /dev/bpf0: Permission denied`, so it needs `sudo`. Common commands (Linux uses `-i any` or an interface name such as `eth0`; macOS uses `en0` for Wi-Fi and `lo0` for loopback):

```bash
sudo tcpdump -i lo0 -nn 'tcp port 9001'                 # live, numeric, one service
sudo tcpdump -i eth0 -nn -w trace.pcap 'host 10.0.0.5'  # save to a file for Wireshark
sudo tcpdump -nn -r trace.pcap 'tcp[tcpflags] & tcp-rst != 0'   # read a file, show resets only
```

> **Not run here:** these three `tcpdump` commands are shown from the tool's documentation. They were not run for this guide, because capturing needs administrator rights and `tcpdump` is not installed on the Linux test machine. Run them yourself in a Linux VM or container where it is available.

`-nn` stops name and port lookups (slow and confusing), `-w` writes a `.pcap` file, and the quoted text is a **BPF filter** applied in the kernel. Only capture traffic you own or are authorised to inspect: captures contain other people's data, so on shared networks you need permission, and you must protect saved files, which may hold passwords and tokens in clear text.

**Reading one line.** The captures in this section came from a small Python script because `tcpdump` was unavailable on the Linux test machine. Its lines are deliberately `tcpdump`-like. Take this line:

```text
 1063.9ms 127.0.0.1.52562 > 127.0.0.1.9140 [.] seq 1 ack 2897 win 593 len 0 [TS, sack {5793:8689}]
```

The time since the first packet; sender address and port, then receiver; the flags (`S` SYN, `.` ACK, `P` PUSH, `F` FIN, `R` RST); the sequence number of the first byte and (for data) the range `seq 1:2897`; the acknowledgement number; the window field (before scaling); the payload length; and options. Wireshark shows the same facts with *relative* sequence numbers by default and adds its own analysis labels.

**Pattern 1: a lost SYN (slow connect).** A lossy-network test produced this real trace. The client sent a SYN at 0 ms and nothing came back, so it resent at about 1,000 ms (the one-second initial timeout) and again at 2,040 ms. The server's SYN-ACK was also lost once:

```text
    0.0ms 127.0.0.1.55940 > 127.0.0.1.9140 [S] seq 0 win 64240 len 0 [mss 1460, sackOK, TS, wscale 7]
 1010.7ms 127.0.0.1.55940 > 127.0.0.1.9140 [S] seq 0 win 64240 len 0 [mss 1460, sackOK, TS, wscale 7]
 2041.9ms 127.0.0.1.9140 > 127.0.0.1.55940 [S.] seq 0 ack 1 win 65160 len 0 [mss 1460, sackOK, TS, wscale 7]
 2042.1ms 127.0.0.1.55940 > 127.0.0.1.9140 [S] seq 0 win 64240 len 0 [mss 1460, sackOK, TS, wscale 7]
 2056.8ms 127.0.0.1.55940 > 127.0.0.1.9140 [.] seq 1 ack 1 win 502 len 0 [TS]
 2057.0ms 127.0.0.1.9140 > 127.0.0.1.55940 [S.] seq 0 ack 1 win 65160 len 0 [mss 1460, sackOK, TS, wscale 7]
```

The connection took about two seconds to establish. The signature is **repeated identical SYNs with gaps of 1 s, 2 s, 4 s** and so on. In real life this means a drop somewhere (a firewall, a full accept queue, a black hole) and the user sees a connection that hangs for seconds.

**Pattern 2: a reset.** A `[R.]` in reply to a `[S]` is "connection refused": the host is up, no process listens on that port (the trace appeared earlier, with the RST arriving 0.1 ms after the SYN). An `[R]` or `[R.]` in the middle of an established flow means someone aborted it: an application crash, a firewall or load balancer expiring the flow, or a TLS failure handled by abort. Note *which side* sends it and the time since the last data.

**Pattern 3: loss and recovery.** Look for the same `ack` number repeated (duplicate ACKs), `sack` blocks growing, and then data with an old `seq` reappearing. In the earlier excerpt the server resent `seq 2897:5793` after three duplicate ACKs. A resend after a *long* silent gap (200 ms or more, then 400, 800) is a timeout retransmission and is far more damaging to throughput.

**Pattern 4: window problems.** Window values shrinking to `win 0` and zero-window probes (a segment with no data and a sequence number one below the current one) mean the receiving application is slow (earlier topic). A sender that stops with a *full* window and waits for ACKs means the network or the window is the limit.

**Pattern 5: keepalives and idle timeouts.** A keepalive probe looks like an empty ACK with a sequence number one below normal, repeated at the keepalive interval. A connection that goes quiet and then sees a `[R]` from a middlebox has hit an idle timeout.

**Wireshark filters.** These display filters are documented in the Wireshark manual and are the fastest way to find the patterns in a big file (they were not run here, because Wireshark is not installed on the test machine):

| Filter | Finds |
|---|---|
| `tcp.analysis.retransmission` | All retransmitted segments |
| `tcp.analysis.fast_retransmission` | Those triggered by duplicate ACKs |
| `tcp.analysis.duplicate_ack` | Duplicate acknowledgements |
| `tcp.analysis.zero_window` | Receiver announcing a zero window |
| `tcp.analysis.window_full` | Sender has filled the receiver's window |
| `tcp.flags.reset == 1` | Resets |
| `tcp.flags.syn == 1 && tcp.flags.ack == 0` | Connection attempts |

Useful graphs under *Statistics, TCP Stream Graphs* show sequence numbers over time (a smooth line is healthy, flat stretches are stalls), round-trip time and throughput. `tshark -r trace.pcap -Y 'tcp.analysis.retransmission' -q -z io,stat,1` counts retransmissions per second.

> **Pitfall:** Where you capture matters. A capture on the *sender* shows segments as sent, including those the network later drops; one on the *receiver* shows only what arrived. In this section's lossy-link traces the drops happen before the capture point, so the lost originals never appear and only their retransmissions do. Capture on both ends when you can, and remember that offloads such as TSO can make a capture on a host show segments larger than the MTU (the `len 2896` above).

> **Tip:** Start with the handshake: its round-trip time (SYN to SYN-ACK) is your baseline latency, and its options (MSS, window scale, SACK, timestamps) tell you what both ends support. Then look at the rate of retransmissions, then at zero windows, then at the application's own pauses between request and response.

::: deeper
**What the capture library does.** `tcpdump` uses libpcap, which on Linux reads from an `AF_PACKET` socket and on macOS and BSD from Berkeley Packet Filter (BPF) devices, applying a compiled filter in the kernel so that only matching packets are copied to user space. The script used for these traces did the Linux equivalent in about 40 lines of Python with an `AF_PACKET` raw socket, and it sees segments *before* segmentation offload, hence the occasional 2,896-byte segment.

**Decrypting TLS.** Most traffic today is encrypted, so the payload is opaque. Browsers and many libraries can write session keys to a file named by the `SSLKEYLOGFILE` environment variable; Wireshark can read that file and show the decrypted HTTP. Use this only on your own traffic and test systems.

**Reading timing.** The gap between a request and the first response byte, measured from the capture, separates network delay from server processing: the handshake RTT is the network part, everything above it is the server's.

**Capturing in containers and Kubernetes.** Capture inside the container's network namespace (`nsenter -t PID -n tcpdump ...`), or run a sidecar with the needed capability. The traces here used exactly that method: the Python capture ran inside the network namespace of a throw-away container.

> **Interview:** "A service call is slow. How would you use a packet capture to find out why?" Capture at the client (and server if possible), filter to that flow, and check in order: handshake RTT (network latency), any retransmissions or repeated SYNs (loss), the `win` values and zero-window events (slow receiver), and the time between the request's last byte and the first response byte (server time). The pattern points at network, receiver or application.

> **Interview:** "What does a burst of duplicate ACKs followed by a retransmission tell you?" A segment was lost or delayed while later ones arrived. After three duplicate ACKs the sender fast-retransmits. It indicates packet loss (or reordering), and the congestion window will have been reduced.
:::

::: check
?? What does a repeated SYN one second, then two seconds after the first indicate?
The SYN is not being answered (lost, dropped by a firewall or by a full accept queue). The sender retries with a doubling timeout starting at one second.

?? A capture shows `[R.]` arriving right after a SYN. What happened?
The destination host is reachable but nothing listens on that port, so its TCP stack replied with a reset: "connection refused".

?? Why might a capture on a server show fewer losses than the client experienced?
A capture shows what passed that capture point. Packets dropped before reaching the server, or lost on the way back, are not seen there, so the view differs by location.
:::

::: resources
- Docs: [Wireshark User's Guide](https://www.wireshark.org/docs/wsug_html_chunked/) · capturing, filtering and the TCP analysis flags
- Docs: [Wireshark display filter reference: tcp](https://www.wireshark.org/docs/dfref/t/tcp.html) · every `tcp.*` field, including `tcp.analysis.*`
- Docs: [tcpdump man page and filter syntax (pcap-filter)](https://www.tcpdump.org/manpages/pcap-filter.7.html) · the BPF filter language
- Video: [TCP Duplicate Acks Explained: how to troubleshoot them (Chris Greer)](https://www.youtube.com/watch?v=Hq-nOMEPh4U) · duplicate ACKs in real traces
- Video: [How TCP RETRANSMISSIONS Work: analyzing packet loss (Chris Greer)](https://www.youtube.com/watch?v=HTQLipAG27I) · retransmission patterns, step by step
- Video: [TCP Retransmissions, Resets and Slow Networks in Wireshark (10-Minute IT Roadmap)](https://www.youtube.com/watch?v=B9OYX2FsZyk) · a short walkthrough of the same patterns
- Lab: [Wireshark sample captures wiki](https://wiki.wireshark.org/SampleCaptures) · free `.pcap` files to practise on
:::

### Load, connection limits and the C10K problem from the network side

::: plain
A restaurant has limits that are not about the food: the number of tables, the length of the queue at the door, and how many waiters can watch tables at once. A server has the same. Before a request ever reaches your code, it must get past a waiting line in the kernel (the backlog), find a free file descriptor and, in the end, be noticed by a thread or event loop. Most "the server fell over under load" stories are about one of these limits, not about CPU.
:::

**The C10K problem.** In 1999 Dan Kegel posed the "C10K problem": how can one server handle **10,000 concurrent connections**? Thread-per-connection designs failed because each thread costs memory and scheduling, and `select` and `poll` scan every socket on each call. The answer was **event-driven I/O**: keep sockets non-blocking and ask the kernel, with `epoll` (Linux), `kqueue` (BSD and macOS), or IOCP (Windows), only for the sockets that are ready. Nginx, Node.js, Netty, Go's runtime and Python's `asyncio` all work this way. Today the goal is often called C10M, but the bottlenecks below are the same.

One Python thread, 3,000 simultaneous connections, measured on the Linux machine (the client and server are in the same process, so each connection uses two file descriptors):

```text
RLIMIT_NOFILE soft/hard at start: 1024 1048576
soft limit now: 9100
3000 connections open at once, all echoed, one thread, 0.26 s; server sees live=3000
```

The script raised the soft file-descriptor limit first, because the default 1,024 would have failed well short of that. Without raising it, the failure looks like this, from a program limited to 40 descriptors:

```text
client 37 failed: [Errno 24] Too many open files
```

`Errno 24` (`EMFILE`) on `accept` or `connect` is the signal that a process hit its descriptor limit. Check the running limit with `ulimit -n` for a shell, `cat /proc/PID/limits` on Linux, and raise it in the service manager (`LimitNOFILE=` in a systemd unit, or Kubernetes container runtime settings), not with a blind global change.

**The accept queue and backlog.** When the three-way handshake finishes, the kernel parks the new connection in the listening socket's **accept queue** until the program calls `accept()`. Its size is the `backlog` argument to `listen()`, capped on Linux by `net.core.somaxconn` (4,096 on the test kernel; macOS uses `kern.ipc.somaxconn`, 128 here). If the application is slow to accept, the queue fills. This experiment listens with a backlog of 2 and *never* calls `accept()`, then tries eight connections, each with a 1.5 s timeout:

```python
srv.bind(("127.0.0.1", 9130)); srv.listen(2)          # backlog 2, and we never call accept()
```

```text
client 1: connected after 0.00s
client 2: connected after 0.00s
client 3: connected after 0.00s
client 4: TimeoutError after 1.51s
client 5: TimeoutError after 1.50s
client 6: TimeoutError after 1.51s
client 7: TimeoutError after 1.51s
client 8: TimeoutError after 1.51s
State  Recv-Q Send-Q Local Address:Port Peer Address:PortProcess
LISTEN 3      2          127.0.0.1:9130      0.0.0.0:*
```

Three connections succeeded (Linux lets the queue reach backlog plus one), the rest were silently ignored so clients saw only timeouts and retransmitted SYNs. For a *listening* socket, `ss` shows the current accept-queue length in `Recv-Q` (3) and the configured limit in `Send-Q` (2). `nstat` counted 23 `TcpExtListenOverflows` and `TcpExtListenDrops` from the clients' repeated retries. The two counters and a non-zero `Recv-Q` close to `Send-Q` on a listener are the evidence of an overloaded accept loop. The fix is a faster accept path (more workers, `SO_REUSEPORT`, a larger backlog and `somaxconn`), not only a bigger queue, because a queue full of stale connections just adds delay. Note the default `tcp_abort_on_overflow = 0` on this kernel: the server drops silently instead of sending a reset, which is why clients see timeouts.

**SYN floods in brief.** A **SYN flood** sends huge numbers of SYNs (often from forged addresses) so the server fills its half-open (SYN) queue with connections that never complete, and real clients cannot get in. The kernel's defence is **SYN cookies** (`net.ipv4.tcp_syncookies = 1` on the test machine): when the queue is full, the server encodes the needed connection state in the initial sequence number of its SYN-ACK and keeps nothing, so only a client that returns a valid ACK creates a connection. Other layers help: rate limiting and connection limits at the edge, cloud DDoS services, and upstream filtering. It is a resource-exhaustion attack, so you defend it by capacity, cookies and filtering, and you test defences only on systems you own.

**Other limits to know.**

| Limit | Where it bites | What to look at |
|---|---|---|
| File descriptors | `accept` fails with `EMFILE` | `ulimit -n`, `/proc/PID/limits`, service unit settings |
| Accept queue | Clients time out while the server looks idle | `ss -ltn` Recv-Q versus Send-Q, `somaxconn`, accept loop speed |
| SYN queue | Connection storms, floods | `tcp_max_syn_backlog` (512 here), SYN cookies, `nstat` |
| Ephemeral ports | Proxies and load generators (about 28,000 to one destination on Linux) | Port range, more source IPs, connection reuse |
| Connection tracking | NAT gateways and stateful firewalls drop new flows when the table is full | `nf_conntrack` count against its maximum on Linux |
| Memory per connection | Buffers multiply by connection count | Buffer auto-tuning limits, `ss -m` |
| Proxy or load-balancer limits | Managed balancers have their own connection and rate limits | Provider documentation and metrics |

> **Pitfall:** Raising `somaxconn` does nothing if the program asks for a small backlog in `listen()`; the smaller value wins. Many frameworks have their own setting (for example the `backlog` option of an HTTP server).

> **Tip:** When a service "hangs under load but the CPU is idle", check the listener queue (`ss -ltn`), the file-descriptor count against its limit, and the `nstat` overflow counters before you scale anything.

::: deeper
**`epoll` in short.** With `epoll`, a program registers interest in sockets once; the kernel keeps a ready list and `epoll_wait` returns only ready descriptors, so the cost depends on the number of *active* sockets, not all sockets. Edge-triggered mode reports changes once and requires draining the socket; level-triggered repeats until handled. Newer Linux interfaces (`io_uring`) batch operations further.

**Thundering herd.** If many worker processes block in `accept()` on one socket, older kernels woke them all for each connection. Modern kernels and `EPOLLEXCLUSIVE` reduce this, and `SO_REUSEPORT` gives each worker its own queue so the kernel load-balances connections between workers.

**The two queues.** Linux keeps a SYN queue (`SYN_RECV`, sized by `tcp_max_syn_backlog` and the backlog) and an accept queue (established, waiting for `accept`). Since kernel 2.2 the `backlog` argument means the accept queue; SYN-queue limits are separate and are bypassed by SYN cookies when full. `TCP_DEFER_ACCEPT` and `TCP_FASTOPEN` can change when a connection becomes visible to the application.

**Idle connections cost little, active ones cost a lot.** A million mostly idle connections (chat, push, IoT) are feasible with careful memory tuning, while a few thousand busy connections can saturate CPU. Plan capacity with *requests per second* and *bytes per second*, not connection counts alone.

**Load balancers and connection behaviour.** A layer-4 balancer forwards TCP connections and does not terminate them; a layer-7 balancer terminates the client connection and opens separate connections to the backends, which changes everything above (keepalive, timeouts, idle limits and source ports). These are covered in the cloud networking section.

> **Interview:** "What is the C10K problem and how was it solved?" Handling ten thousand concurrent connections on one machine. Thread-per-connection and `select` or `poll` do not scale, because memory and per-call scanning grow with the number of connections. The solution is event-driven non-blocking I/O with `epoll` or `kqueue`, where the kernel reports only ready sockets and a few threads serve many connections. Limits that remain: file descriptors, memory and CPU per request.

> **Interview:** "Clients get connection timeouts but the server's CPU is idle. What do you check?" The listen queue: `ss -ltn` for Recv-Q near Send-Q, `nstat` for ListenOverflows and ListenDrops, whether the application accepts fast enough and whether it is at its file-descriptor limit. Then the SYN queue and SYN cookies, and any firewall or load-balancer limit in front.
:::

::: check
?? What is the accept queue, and what happens when it is full?
The queue of fully established connections waiting for the application to call `accept()`. Its size is capped by the `backlog` argument and `somaxconn`. When full, Linux by default drops the incoming handshake packets, so clients retry and eventually time out.

?? What does `Too many open files` (`EMFILE`) mean for a network server?
The process has reached its file-descriptor limit, and each socket uses one descriptor. Raise the limit for that service and look for leaked connections.

?? How do SYN cookies protect a server, and what is the trade-off?
When the SYN queue is full the server encodes the connection state into the SYN-ACK sequence number and stores nothing, creating state only when a valid ACK returns. The trade-off is that some TCP options from the SYN cannot be remembered, so a connection set up through cookies may lose features such as large windows.
:::

::: resources
- Article: [The C10K problem (Dan Kegel)](http://www.kegel.com/c10k.html) · the original page that named the problem and surveyed solutions
- Article: [Cloudflare: SYN packet handling in the wild](https://blog.cloudflare.com/syn-packet-handling-in-the-wild/) · SYN and accept queues, cookies and the counters to watch
- Article: [Cloudflare: How to receive a million packets per second](https://blog.cloudflare.com/how-to-receive-a-million-packets/) · where the kernel and the socket layer become the bottleneck
- Spec: [RFC 4987: TCP SYN flooding attacks and common mitigations](https://www.rfc-editor.org/rfc/rfc4987) · how floods work and how SYN cookies and other defences compare
- Video: [SYN Flood Attack Explained (Hussein Nasser)](https://www.youtube.com/watch?v=tClcCMrXzek) · the attack and the kernel's defences
- Video: [Breaking the C10K Barrier: how Linux architected epoll (The Shadow Brains)](https://www.youtube.com/watch?v=jlgSbyfuL9E) · why epoll scales
- Docs: [listen(2) man page](https://man7.org/linux/man-pages/man2/listen.2.html) · the backlog and `somaxconn` rules, straight from the source
:::

## Wrap-up

### Cheat sheet

| Task | Command or fact |
|---|---|
| List listening TCP sockets (Linux) | `ss -ltnp` |
| All TCP connections with state (Linux, macOS) | `ss -tan` (Linux), `netstat -an -p tcp` (macOS) |
| Count connections by state | `ss -tan \| awk 'NR>1 {print $1}' \| sort \| uniq -c` |
| Per-connection detail: window, RTT, retransmits | `ss -ti` (Linux) |
| Retransmission and overflow counters | `nstat -az TcpRetransSegs TcpExtListenOverflows` (Linux), `netstat -s -p tcp` (macOS) |
| Who owns a port | `lsof -nP -iTCP:9000 -sTCP:LISTEN` |
| Connection identity | Protocol, source IP, source port, destination IP, destination port |
| Ephemeral port range | Linux `sysctl net.ipv4.ip_local_port_range`; macOS `sysctl net.inet.ip.portrange.first` |
| Handshake options to remember | MSS, window scale, SACK permitted, timestamps |
| Connection refused vs timeout | Refused: RST from a reachable host with nothing listening. Timeout: no answer (drop or down) |
| `TIME_WAIT` | Held by the side that closed first for 2 x MSL (60 s on Linux); use `SO_REUSEADDR` on servers, reuse connections on clients |
| Many `CLOSE_WAIT` | Application is not closing sockets after the peer closed |
| Throughput cap from the window | window / RTT; bandwidth-delay product = bandwidth x RTT |
| Loss detection | RTO timeout (slow) or three duplicate ACKs / SACK (fast retransmit) |
| Congestion control in one line | Slow start doubles per RTT, then +1 segment per RTT, cut on loss; CUBIC default on Linux, BBR optional |
| Throughput vs loss | About 1.22 x MSS / (RTT x sqrt(loss)) |
| Constant extra latency on small requests | Nagle plus delayed ACK: one write per message or `TCP_NODELAY` |
| Dead connections after idle | Keepalive below the shortest idle timeout on the path, or pool validation |
| Listener overload | `ss -ltn` Recv-Q vs Send-Q, `somaxconn`, `nstat` ListenOverflows |
| UDP vs TCP | UDP: datagrams, no state, no reliability. TCP: ordered reliable byte stream |
| QUIC in one line | UDP, TLS 1.3 built in, streams, connection IDs, 1-RTT start, 0-RTT resumption |

### Practice

::: try
**1. Count the limits.** A client proxy on Linux (default port range) connects to one backend at `10.0.0.5:8080` and closes each connection after a request. It makes 1,000 new connections per second. Roughly how many connections can it have in `TIME_WAIT` at steady state, how many distinct source ports does that need, and what happens? Give two fixes.
:::

?? Answer to 1
With `TIME_WAIT` lasting 60 seconds and 1,000 closes per second, about 60,000 entries would accumulate. The default Linux range `32768 60999` gives only 60999 - 32768 + 1 = 28,232 source ports for one destination IP and port, so the proxy runs out after about 28 seconds and new connects fail with `Cannot assign requested address` (Linux can reuse `TIME_WAIT` ports for outgoing connections in some cases, but you cannot depend on it). Fixes: reuse connections (keep-alive and a pool) so far fewer connections are created; add more source IP addresses or more backend addresses; widen the port range; or spread across several proxies. Disabling the safety mechanism is not a fix.

::: try
**2. Window arithmetic (interview classic).** A link between two datacentres runs at 200 Mbit/s with an 80 ms round-trip time. What is the bandwidth-delay product? What is the best throughput of a connection limited to a 65,535-byte receive window? What window scale factor (shift count) is the smallest that lets one connection fill the link?
:::

?? A solution to 2
BDP = 200,000,000 / 8 x 0.080 = 2,000,000 bytes. With a 65,535-byte window the cap is 65,535 x 8 / 0.080 = about 6.55 Mbit/s. To reach 2,000,000 bytes you need 2,000,000 / 65,535 = 30.5, so a shift of 5 (2^5 = 32, giving a maximum window of 2,097,120 bytes). The receive buffer must also be able to grow that large, and the window scale must be negotiated in the handshake.

::: try
**3. Write an echo server that serves many clients on one thread.** Use `asyncio`. It should upper-case whatever it receives and print a line when each client disconnects. Test it with three concurrent clients in the same script.
:::

?? A solution to 3

```python
import asyncio

async def handle(reader, writer):
    peer = writer.get_extra_info("peername")
    while data := await reader.read(1024):       # b"" means the client sent FIN
        writer.write(data.upper())
        await writer.drain()                     # respects the client's receive window
    writer.close()
    await writer.wait_closed()
    print("closed", peer)

async def client(n):
    r, w = await asyncio.open_connection("127.0.0.1", 9400)
    w.write(f"hello from client {n}".encode()); await w.drain()
    print("client", n, "got", (await r.read(100)).decode())
    w.close(); await w.wait_closed()

async def main():
    server = await asyncio.start_server(handle, "127.0.0.1", 9400)
    await asyncio.gather(*(client(n) for n in range(3)))
    await asyncio.sleep(0.1)
    server.close()

asyncio.run(main())
# Output (the port numbers on the last three lines vary):
# client 0 got HELLO FROM CLIENT 0
# client 1 got HELLO FROM CLIENT 1
# client 2 got HELLO FROM CLIENT 2
# closed ('127.0.0.1', 51729)
# closed ('127.0.0.1', 51730)
# closed ('127.0.0.1', 51731)
```

`drain()` is the flow-control hook: if the client is slow to read, `drain()` pauses the coroutine until the kernel buffer has room, so one slow client cannot make the server buffer unbounded data. In an interview, also mention the backlog (`start_server(..., backlog=...)`) and that an empty read means the peer closed.

::: try
**4. Diagnose a stall.** A Python client talks to a Linux server over TCP. Every request is written as `sock.send(header)` followed by `sock.send(body)`, then `sock.recv()`. Latency is about 40 ms per request even on a LAN, and CPU is idle on both sides. Explain the cause, how you would confirm it in a capture, and give two fixes.
:::

?? Answer to 4
It is the Nagle and delayed-ACK interaction: the first small write goes out at once, the second waits because data is unacknowledged, and the server holds its ACK (about 40 ms on Linux) hoping to piggyback it on a reply that cannot be sent until the body arrives. In a capture you see the header segment, then a gap of about 40 ms, then the body segment sent only after an ACK arrives. In the test for this section the same pattern measured 41 to 51 ms per request on Linux and 0.1 to 0.4 ms with `TCP_NODELAY`. Fixes: build the full message and send it with one `sendall(header + body)` (best), or set `sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)` on the client.

::: try
**5. Tune the toy reliable-UDP sender.** Run the stop-and-wait program from the UDP topic with loss rates of 0, 0.3 and 0.6, and record how many datagrams it needs for five messages. Then explain what would go wrong if the receiver did not acknowledge duplicates.
:::

?? A solution to 5
Passing the loss rate as a command-line argument instead of the constant, the runs printed `5 messages, 5 datagrams sent` at 0% loss, `5 messages, 16 datagrams sent` at 30% and `5 messages, 27 datagrams sent` at 60%. Each retransmission costs a timeout, so higher loss costs more datagrams and a lot more time. If the receiver did not re-acknowledge duplicates, a lost ACK would leave the sender retrying forever: the receiver already has the message, ignores the copy, and never answers again. Always acknowledge what you have already received, and keep answering for a while after the last message, which is the same reason TCP has `TIME_WAIT`.

### What comes next

You now understand how a program's bytes become a connection: ports and sockets, the handshake and teardown, reliable delivery, flow and congestion control, the settings and habits that cause latency, and how UDP and QUIC make different trade-offs, plus how to see it all in a capture and how a server's limits show up under load. The next section, **Application layer: DNS, HTTP and the protocols you use daily**, builds directly on this: DNS runs over the UDP and TCP behaviour you just learned, HTTP/1.1, HTTP/2 and HTTP/3 are defined by how they use connections, handshakes and streams, and TLS sits on top of all of it. Everything you will debug there ("the page is slow", "the API times out") starts with the questions from this section.
