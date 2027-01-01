This page turns the course into one project you build yourself: a small network of containers (a client, a router, a reverse proxy, a DNS server, two web servers and a database) that you capture, wrap in TLS, balance, firewall, attack on purpose, repair and then watch. Each phase takes an evening or a weekend, names the sections it uses, and ends with tests you can run.

You need the basics from `netintro` (especially *Building a practice network*) and a Mac or Linux machine with Docker. The finished project is also the best answer to "tell me about a security project you built".

**What you will have at the end**

- A repository with a lab you can create with one script and remove with another, and a test script that prints PASS or FAIL for each phase.
- A packet capture you can read line by line, a certificate authority you created, a working reverse proxy with TLS, DNS you control, a load balancer and a default-deny firewall.
- A small web app with three real flaws (injection, broken access control, cross-site scripting), the fix for each, a WAF rule that blocks two of them, and a detection rule and incident write-up built on the logs.

**How honest this page is.** The lab below was built and run in throwaway containers from one local image (`kindest/node`, a Debian image that happened to be on the machine). That image has `ip`, `ss`, `iptables`, `nft`, `curl`, `openssl`, `conntrack` and Perl, but no `tcpdump`, `dig`, Python, nginx or Juice Shop. So the lab is built from what exists: tiny Perl programs you can read in a minute each, `openssl s_server` for TLS, and real kernel firewalls. Anything that needs a download (Wireshark, tcpdump, nginx, HAProxy, Juice Shop, ModSecurity or Coraza, Suricata, a real DNS server) is shown as a command labelled **Not run here**, with no output invented. Nothing touched the Internet: the lab networks are created with `--internal`, and a test confirms the containers cannot reach `example.com`.

> **Pitfall:** never point a scanner, a fuzzer or an attack tool at a machine you do not own. Everything here runs on `10.77.0.0/16` networks inside Docker on your own computer. `secfund` ends with the legal and ethical rules; read them before phase 6.

## The lab network

The whole lab is this picture. Two Docker networks stand in for two subnets, the router container joins both, and every container gets a fixed address so the examples are repeatable. The addresses `10.77.1.0/24` and `10.77.2.0/24` are private ranges chosen for the lab (check with `docker network ls` that they do not clash with yours).

[[fig:labs_topology]]

| Container | Address | Job |
|---|---|---|
| `client` | 10.77.1.10 | the browser stand-in: runs `curl` |
| `proxy` | 10.77.1.3 | TLS-terminating reverse proxy and load balancer (phases 3 and 4) |
| `dns` | 10.77.1.4 | authoritative DNS for `labs.test` (phase 4) |
| `router` | 10.77.1.2 and 10.77.2.2 | forwards between the two subnets, holds the firewall (phase 5) |
| `web1`, `web2` | 10.77.2.20, 10.77.2.21 | the toy web app (phase 6 flaws) |
| `db` | 10.77.2.30 | a toy database on port 9000 |

The name `labs.test` is safe to invent: `.test` is reserved (RFC 6761) so it can never clash with a real domain.

## Build plan: 7 phases

Create the folder `netlab/` and save each program below into it as you go. The script `lab-up.sh` needs all of them, so read it now and run it after phase 4; phases 1 and 2 only need the parts they mention.

### Phase 1: a network of containers

**Goal:** two subnets, a router between them, four hosts, and routes so that traffic from `client` to `web1` crosses the router.

**Uses:** `netintro` (what a network is, practice networks), `link` (switches, ARP), `ip` (subnets, forwarding, longest-prefix match), `nettools` (`ip`, `ss`, `curl`).

**Starting point (`lab-up.sh`)**, which creates the lab in phases 1 to 4. Read it as the phase 1 content: two `--internal` networks (no route out), a router with `net.ipv4.ip_forward=1`, and explicit routes on every host:

```bash
#!/bin/bash
# lab-up.sh: build the lab network and start everything (phases 1 to 4). Run it in the folder that holds the lab files.
set -e
IMG=${IMG:-a1ed56cfb0e7}      # any image with perl, curl, openssl, iproute2, iptables and nft
docker network create --internal --subnet 10.77.1.0/24 labs-front >/dev/null
docker network create --internal --subnet 10.77.2.0/24 labs-back  >/dev/null

mk() {  # mk NAME IP NETWORK [extra docker flags]
  local n=$1 ip=$2 net=$3; shift 3
  docker run -d --rm --pull=never --name labs-$n --hostname $n --cap-add NET_ADMIN \
    --network $net --ip $ip "$@" --entrypoint sleep $IMG 3600 >/dev/null
}
mk router 10.77.1.2  labs-front --sysctl net.ipv4.ip_forward=1
docker network connect --ip 10.77.2.2 labs-back labs-router
mk client 10.77.1.10 labs-front
mk proxy  10.77.1.3  labs-front
mk dns    10.77.1.4  labs-front
mk web1   10.77.2.20 labs-back
mk web2   10.77.2.21 labs-back
mk db     10.77.2.30 labs-back

for n in client proxy dns;    do docker exec labs-$n ip route add 10.77.2.0/24 via 10.77.1.2; done
for n in web1 web2 db;        do docker exec labs-$n ip route add 10.77.1.0/24 via 10.77.2.2; done
for n in router client proxy dns web1 web2 db; do
  docker cp "$PWD/." labs-$n:/lab >/dev/null
  docker exec labs-$n sh -c 'echo "nameserver 10.77.1.4" > /etc/resolv.conf'
done

docker exec -d labs-dns    sh -c 'perl /lab/dns.pl > /tmp/dns.log 2>&1'
docker exec -d labs-db     sh -c 'perl /lab/db.pl  > /tmp/db.log 2>&1'
docker exec -d labs-web1   sh -c "MODE=${MODE:-vuln} NAME=web1 perl /lab/web.pl > /tmp/web.log 2>&1"
docker exec -d labs-web2   sh -c "MODE=${MODE:-vuln} NAME=web2 perl /lab/web.pl > /tmp/web.log 2>&1"
docker exec -d labs-proxy  sh -c "WAF=${WAF:-0} BACKENDS='web1.labs.test web2.labs.test' perl /lab/tlsproxy.pl > /tmp/proxy.log 2>&1"
sleep 1; echo "lab is up"
```

The apps it starts are written in phases 2 to 4. Until then, the network part can be checked alone. After the script ran on the author's machine, this is what the client saw:

```bash
docker exec labs-client ip route
docker exec labs-client curl -s http://10.77.2.20/health
docker exec labs-client ip route get 10.77.2.20
```

```text
10.77.1.0/24 dev eth0 proto kernel scope link src 10.77.1.10 
10.77.2.0/24 via 10.77.1.2 dev eth0 
ok web1
10.77.2.20 via 10.77.1.2 dev eth0 src 10.77.1.10 uid 0 
    cache
```

(The first run of this check used a single container called `web`; the output above has it renamed to `web1`, which is what the script produces. The address and route lines are unchanged.)

**Acceptance tests:**

1. `ip route get 10.77.2.20` on `client` says `via 10.77.1.2`: the packet goes to the router, not straight to the web server.
2. `cat /proc/sys/net/ipv4/ip_forward` on `router` prints `1`. Delete the route on `client` (`ip route del 10.77.2.0/24`) and the request fails with `Failed to connect`; add it back and it works. This is the cheapest way to feel what a routing table does.
3. `curl -m 3 http://example.com/` from `client` fails, proving the lab is sealed.

**Stretch:** add a third subnet for a management host; add an IPv6 prefix to both networks; replace the static routes with a tiny routing daemon (`ip`, `bird`: not run here).

### Phase 2: capture and read the traffic

**Goal:** watch one HTTP request cross the router, name every packet, and then see what changes when TLS is added.

**Uses:** `transport` (the three-way handshake, teardown, *Reading TCP in a packet capture*), `nettools` (tcpdump, Wireshark and tshark), `appnet` (HTTP/1.1), `link` (frames).

The toy app comes first. It is deliberately small and flawed (phase 6 uses the flaws), and it writes one log line per request, which phase 7 reads. `MODE=vuln` is the flawed version and `MODE=fixed` the repaired one; `db.pl` is the database it talks to:

```perl
#!/usr/bin/perl
# web.pl: toy web app on port 80. MODE=vuln (default) or MODE=fixed. NAME labels the instance.
use strict; use warnings; use IO::Socket::INET;
$SIG{CHLD} = 'IGNORE'; $| = 1;
my $mode = $ENV{MODE} // 'vuln'; my $name = $ENV{NAME} // 'web';
my %notes = (1 => ['alice', 'alice: dentist on Friday'], 2 => ['bob', 'bob: rotate the API key']);
sub db { my $s = IO::Socket::INET->new(PeerAddr=>'db.labs.test', PeerPort=>9000, Timeout=>3) or return "db unreachable";
         print $s shift, "\n"; my $r = <$s>; $r //= ''; chomp $r; $r }
sub esc { my $t = shift; $t =~ s/&/&amp;/g; $t =~ s/</&lt;/g; $t =~ s/>/&gt;/g; $t =~ s/"/&quot;/g; $t }
sub unq { my $t = shift; $t =~ tr/+/ /; $t =~ s/%([0-9a-fA-F]{2})/chr hex $1/ge; $t }
my $srv = IO::Socket::INET->new(Listen=>20, LocalPort=>80, ReuseAddr=>1) or die $!;
while (my $c = $srv->accept) {
  next if fork;
  my $req = <$c> // ''; my %h;
  while (my $l = <$c>) { last if $l =~ /^\r?\n$/; $h{lc $1} = $2 if $l =~ /^([^:]+):\s*(.*?)\r?$/ }
  my ($path, $qs) = $req =~ m{^GET ([^? ]*)(?:\?(\S*))? HTTP} ? ($1, $2 // '') : ('/bad', '');
  my %q = map { my ($k,$v) = split /=/, $_, 2; ($k, unq($v // '')) } split /&/, $qs // '';
  my ($code, $type, $body, @extra) = (200, 'text/plain', '');
  if    ($path eq '/health') { $body = "ok $name\n" }
  elsif ($path eq '/')       { $body = "toy app on $name (mode $mode)\n" }
  elsif ($path eq '/search') {
    $body = $mode eq 'vuln' ? db("FIND public='yes' AND name='" . ($q{q}//'') . "'")
                            : db("FINDP name\t" . ($q{q}//'')); $body .= "\n" }
  elsif ($path eq '/note') {
    my $n = $notes{$q{id} // ''}; my $who = $h{'x-user'} // '';
    if (!$n) { ($code, $body) = (404, "no such note\n") }
    elsif ($mode eq 'fixed' && $n->[0] ne $who) { ($code, $body) = (403, "not your note\n") }
    else { $body = "$n->[1]\n" } }
  elsif ($path eq '/hello') {
    $type = 'text/html';
    $body = $mode eq 'vuln' ? "<p>Hello, " . ($q{name}//'') . "</p>\n" : "<p>Hello, " . esc($q{name}//'') . "</p>\n";
    push @extra, "Content-Security-Policy: default-src 'none'" if $mode eq 'fixed' }
  else { ($code, $body) = (404, "not found\n") }
  my $peer = $h{'x-forwarded-for'} // $c->peerhost;
  print STDOUT "$name $peer \"GET $path" . ($qs ? "?$qs" : "") . "\" $code\n";
  print $c join("\r\n", "HTTP/1.1 $code OK", "Content-Type: $type", "Content-Length: " . length($body),
                "X-Served-By: $name", @extra, "Connection: close", "", $body);
  exit 0;
}
```

```perl
#!/usr/bin/perl
# db.pl: toy line-protocol database. Listens on 9000.
#   FIND <where-clause>      naive: parses a SQL-shaped clause (the flawed interface)
#   FINDP <field>\t<value>   safe: field and value are separate, nothing is parsed
use strict; use warnings; use IO::Socket::INET;
$SIG{CHLD} = 'IGNORE'; $| = 1;
my @rows = (
  { owner=>'alice', public=>'yes', name=>'widget'     },
  { owner=>'bob',   public=>'yes', name=>'gadget'     },
  { owner=>'admin', public=>'no',  name=>'secret-plan' },
);
my $srv = IO::Socket::INET->new(Listen=>20, LocalPort=>9000, ReuseAddr=>1) or die $!;
while (my $c = $srv->accept) {
  next if fork;
  my $l = <$c>; $l =~ s/\r?\n$// if defined $l;
  my @hit;
  if (($l//'') =~ /^FIND (.*)$/) {
    my $w = $1;
    for my $r (@rows) {
      for my $grp (split / OR /, $w) {
        my $ok = 1;
        for my $cond (split / AND /, $grp) {
          $ok = 0 unless $cond =~ /^(\w+)='([^']*)'$/ && ($r->{$1}//'') eq $2;
        }
        if ($ok) { push @hit, $r; last }
      }
    }
  } elsif (($l//'') =~ /^FINDP (\w+)\t(.*)$/) {
    @hit = grep { ($_->{public} eq 'yes') && ($_->{$1}//'') eq $2 } @rows;
  }
  print $c join(",", map { $_->{name} } @hit), "\n";
  exit 0;
}
```

Now the capture tool. The lab image has no `tcpdump`, so `sniff.pl` reads raw packets with a Linux `AF_PACKET` socket and prints them in a `tcpdump`-like line. It is a teaching stand-in: IPv4, TCP and UDP only, one interface, no filters.

```perl
#!/usr/bin/perl
# sniff.pl: a small stand-in for tcpdump (Linux AF_PACKET, IPv4 TCP/UDP only). Needs NET_RAW.
use strict; use warnings; use Socket;
my ($dev, $secs) = (shift // 'eth0', shift // 5);
socket(my $s, 17, 3, 0x0300) or die "socket: $!";        # PF_PACKET, SOCK_RAW (3), htons(ETH_P_ALL)
my $t0 = time; my %f = (1=>'F', 2=>'S', 4=>'R', 8=>'P', 16=>'.', 32=>'U');
open my $fh, '<', "/sys/class/net/$dev/ifindex" or die "no such device $dev"; chomp(my $ix = <$fh>);
bind($s, pack 'S n i S C C a8', 17, 3, $ix, 0, 0, 0, '') or die "bind: $!";
$SIG{ALRM} = sub { exit 0 }; alarm $secs;
while (1) {
  recv($s, my $p, 2048, 0) or next;
  next unless length($p) >= 34 && unpack('n', substr $p, 12, 2) == 0x0800;   # IPv4 only
  my ($vihl, $proto, $src, $dst) = unpack 'C x8 C x2 a4 a4', substr $p, 14, 20;
  my $o = 14 + ($vihl & 15) * 4; my $len = length($p) - $o;
  if ($proto == 6 && $len >= 20) {
    my ($sp, $dp, $seq, $ack, $fl) = unpack 'n n N N x C', substr $p, $o, 14;
    my $fs = join '', map { $fl & $_ ? $f{$_} : () } 2, 1, 4, 8, 16;
    my $hl = (unpack 'C', substr $p, $o+12, 1) >> 4; $hl *= 4; my $pl = $len - $hl;
    printf "IP %s.%d > %s.%d: TCP [%s] seq %u len %d\n", inet_ntoa($src), $sp, inet_ntoa($dst), $dp, $fs, $seq, $pl;
    if ($ENV{DUMP} && $pl > 0) { (my $d = substr $p, $o+$hl, 60) =~ s/[^ -~]/./g; print "    $d\n" }
  } elsif ($proto == 17 && $len >= 8) {
    my ($sp, $dp) = unpack 'n n', substr $p, $o, 4;
    printf "IP %s.%d > %s.%d: UDP len %d\n", inet_ntoa($src), $sp, inet_ntoa($dst), $dp, $len - 8;
  }
}
```

Capture on the router's client-side interface while the client makes one request:

```bash
docker exec -d labs-router sh -c 'perl /lab/sniff.pl eth0 4 > /tmp/cap.txt'
docker exec labs-client curl -s 'http://10.77.2.20/search?q=widget'
sleep 4; docker exec labs-router cat /tmp/cap.txt
```

```text
widget
IP 10.77.1.10.34326 > 10.77.2.20.80: TCP [S] seq 702967408 len 0
IP 10.77.2.20.80 > 10.77.1.10.34326: TCP [S.] seq 1520162322 len 0
IP 10.77.1.10.34326 > 10.77.2.20.80: TCP [.] seq 702967409 len 0
IP 10.77.1.10.34326 > 10.77.2.20.80: TCP [P.] seq 702967409 len 89
IP 10.77.2.20.80 > 10.77.1.10.34326: TCP [.] seq 1520162323 len 0
IP 10.77.2.20.80 > 10.77.1.10.34326: TCP [P.] seq 1520162323 len 108
IP 10.77.1.10.34326 > 10.77.2.20.80: TCP [.] seq 702967498 len 0
IP 10.77.2.20.80 > 10.77.1.10.34326: TCP [F.] seq 1520162431 len 0
IP 10.77.1.10.34326 > 10.77.2.20.80: TCP [F.] seq 702967498 len 0
IP 10.77.2.20.80 > 10.77.1.10.34326: TCP [.] seq 1520162432 len 0
```

(This was captured while phase 1 had a single web server, so the destination port is 80 on `10.77.2.20`; sequence numbers and the client port are random and will differ.) Read it in order: `[S]` is the client's SYN, `[S.]` the server's SYN-ACK, `[.]` the final ACK of the handshake; the first `[P.]` with `len 89` is the HTTP request (push plus ACK), the reply `len 108` is the response; then each side sends `[F.]` (FIN plus ACK) to close. That is the handshake, data and teardown from `transport`, and the numbers show that the server's sequence number moves by exactly the bytes it sent (`1520162323 + 108 = 1520162431`).

Setting `DUMP=1` also prints the first 60 bytes of each payload. For the plain HTTP request that showed the request line and headers in the clear:

```text
IP 10.77.1.10.54514 > 10.77.2.20.80: TCP [P.] seq 1658919015 len 98
    GET /note?id=1 HTTP/1.1..Host: 10.77.2.20..User-Agent: curl/
```

With a real `tcpdump` (**Not run here**, it is not in the image) the equivalent command is:

```bash
tcpdump -i eth0 -nn -s0 -w lab.pcap 'tcp port 80 or udp port 53'
tshark -r lab.pcap -Y http          # read it back, HTTP packets only
```

Open `lab.pcap` in Wireshark and use *Follow TCP Stream*. Expect the same packets as above, with Wireshark adding the decoded HTTP. Repeat the capture after phase 3 and compare.

**Acceptance tests:** you can name the SYN, SYN-ACK and ACK in your capture; you can point to the packet that carries the HTTP request and state its length; you can explain why the capture shows the client port changing on every request; you can say which packets a middlebox (the router) could read and alter.

**Stretch:** add ARP and ICMP decoding to `sniff.pl`; capture a reset by connecting to a closed port; add a BPF-like filter; save a capture on a real Linux host and study it in Wireshark.

### Phase 3: a reverse proxy with TLS and your own certificate authority

**Goal:** create a certificate authority (CA), issue a certificate for `app.labs.test`, and put a proxy in front of the app so that the client talks HTTPS and the app stays on plain HTTP behind it.

**Uses:** `crypto` (public keys, signatures, PKI and X.509, the TLS 1.3 handshake, TLS in practice), `netinfra` (reverse proxies), `appnet` (proxies and forwarding headers), `nettools` (`openssl s_client`, `curl`).

Create the CA and the certificate with OpenSSL (these ran on the Mac; the same commands work in the lab containers):

```bash
mkdir -p pki && cd pki
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out ca.key
openssl req -x509 -new -key ca.key -sha256 -days 365 -subj "/O=Labs/CN=Labs Local CA" \
  -addext "basicConstraints=critical,CA:TRUE,pathlen:0" -addext "keyUsage=critical,keyCertSign,cRLSign" -out ca.crt
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out app.key
openssl req -new -key app.key -subj "/CN=app.labs.test" -out app.csr
printf "subjectAltName=DNS:app.labs.test\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature\nextendedKeyUsage=serverAuth\n" > ext.cnf
openssl x509 -req -in app.csr -CA ca.crt -CAkey ca.key -CAcreateserial -days 90 -sha256 -extfile ext.cnf -out app.crt
openssl verify -CAfile ca.crt app.crt
```

```text
app.crt: OK
```

The name a client checks is the *subject alternative name* (SAN), not the common name: the extension file is the important part. Keep `ca.key` private; anyone who holds it can mint certificates your lab trusts. Never install this CA into your real browser or system trust store.

The proxy is another toy. It lets `openssl s_server` do all the TLS, reads the decrypted request, and forwards it as plain HTTP to the next backend, adding `X-Forwarded-For`. It serves one connection at a time, which is fine for a lab and wrong for production:

```perl
#!/usr/bin/perl
# tlsproxy.pl: a toy TLS-terminating reverse proxy, one connection at a time.
# openssl s_server does the TLS; this script forwards plain HTTP to the backends in turn (round robin).
# Env: BACKENDS="web1 web2"  WAF=1 to turn on the deny list.  Not for production: use nginx or HAProxy.
use strict; use warnings; use IO::Socket::INET; use IPC::Open2; $| = 1; $SIG{PIPE} = 'IGNORE';
my @be = split ' ', $ENV{BACKENDS} // 'web'; my $n = 0;
my @waf = ([q{(?i)['"]\s*or\s}, 'sql-or'], [q{(?i)<\s*script}, 'script-tag'], [q{(?i)on\w+\s*=}, 'event-handler']);
sub unq { my $t = shift; $t =~ tr/+/ /; $t =~ s/%([0-9a-fA-F]{2})/chr hex $1/ge; $t }
while (1) {
  my $pid = open2(my $from, my $to, 'openssl', 's_server', '-quiet', '-accept', '443', '-naccept', '1',
                  '-cert', '/lab/pki/app.crt', '-key', '/lab/pki/app.key') or die;
  my ($req, %h) = (scalar <$from>);
  next unless defined $req;
  while (my $l = <$from>) { last if $l =~ /^\r?\n$/; $h{lc $1} = $2 if $l =~ /^([^:]+):\s*(.*?)\r?$/ }
  my ($peer) = `ss -Htn state established 'sport = :443'` =~ /^\s*\S+\s+\S+\s+\S+\s+\[?(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)\]?:\d+/; $peer //= '?';
  my ($target) = $req =~ m{^GET (\S+)};
  my ($resp, $be);
  my ($rule) = $ENV{WAF} && defined $target ? map { $_->[1] } grep { unq($target) =~ /$_->[0]/ } @waf : ();
  if ($rule) { print STDOUT "proxy $peer \"GET $target\" 403 waf=$rule\n";
               $resp = "HTTP/1.1 403 Forbidden\r\nContent-Length: 8\r\nConnection: close\r\n\r\nblocked\n" }
  else {
    $be = $be[$n++ % @be];
    my $s = IO::Socket::INET->new(PeerAddr => $be, PeerPort => 80, Timeout => 3);
    if ($s) { print $s "GET $target HTTP/1.1\r\nHost: $be\r\nX-Forwarded-For: $peer\r\n" .
                       ($h{'x-user'} ? "X-User: $h{'x-user'}\r\n" : '') . "Connection: close\r\n\r\n";
              local $/; $resp = <$s>; print STDOUT "proxy $peer \"GET $target\" -> $be\n" }
    else { $resp = "HTTP/1.1 502 Bad Gateway\r\nContent-Length: 4\r\nConnection: close\r\n\r\nbad\n"; print STDOUT "proxy $peer 502 $be\n" }
  }
  print $to $resp; close $to; waitpid $pid, 0;
}
```

Test it from the client. Without the CA, curl refuses; with the CA, it works, and the name must match:

```bash
docker exec labs-client curl -sS https://app.labs.test/health
docker exec labs-client curl -sS --cacert /lab/pki/ca.crt https://app.labs.test/health
docker exec labs-client curl -sS --cacert /lab/pki/ca.crt https://10.77.1.3/health
```

```text
curl: (60) SSL certificate problem: unable to get local issuer certificate
ok web1
curl: (60) SSL: no alternative certificate subject name matches target ipv4 address '10.77.1.3'
```

(`ok web1` could also be `ok web2` once phase 4 balances. The two errors are expected, and are the point: an unknown CA and a wrong name both stop the connection.) Look at the handshake from the client side:

```bash
docker exec labs-client sh -c 'echo | openssl s_client -connect 10.77.1.3:443 -servername app.labs.test -CAfile /lab/pki/ca.crt -verify_hostname app.labs.test 2>&1 | grep -E "Verification|Protocol|Cipher is|depth|s:|i:"'
```

```text
depth=1 O=Labs, CN=Labs Local CA
depth=0 CN=app.labs.test
 0 s:CN=app.labs.test
   i:O=Labs, CN=Labs Local CA
Verification: OK
New, TLSv1.3, Cipher is TLS_AES_256_GCM_SHA384
Protocol: TLSv1.3
```

Capture again (phase 2's `sniff.pl` with `DUMP=1`, on the proxy) and the payload lines are random bytes, not `GET /note`. The first packet from the client was 1,573 bytes: this `curl` (8.14 with OpenSSL 3.5) offers a hybrid post-quantum key share (`X25519MLKEM768`), which makes the ClientHello much larger than a classic key share would.

What you would run in production (**Not run here**: needs an nginx image):

```text
server {
    listen 443 ssl;
    server_name app.labs.test;
    ssl_certificate     /etc/nginx/pki/app.crt;
    ssl_certificate_key /etc/nginx/pki/app.key;
    ssl_protocols       TLSv1.2 TLSv1.3;
    location / {
        proxy_pass http://pool;
        proxy_set_header X-Forwarded-For $remote_addr;
    }
}
```

**Acceptance tests:** curl fails without the CA (exit code 60) and succeeds with it; the IP-address URL fails with a name mismatch; `openssl s_client` shows the two-certificate chain and `Verification: OK`; a capture of the proxy shows no readable HTTP. Then explain why the hop from the proxy to the web server is still plain text and what an attacker on `labs-back` could read (this is why some designs re-encrypt to the backend, or use mutual TLS between services).

**Stretch:** issue a client certificate and require it (mTLS); shorten the certificate lifetime to 1 day and write the renewal script; make the CA sign with an intermediate; add `Strict-Transport-Security` in the proxy.

### Phase 4: DNS and a load balancer

**Goal:** give every name in the lab a DNS record served from your own server, then make one name map to two web servers and balance between them.

**Uses:** `appnet` (DNS fundamentals, caching and TTLs, running DNS, round-robin), `netinfra` (load balancing algorithms and health checks, reverse proxies), `cloudnet` (cloud load balancers, for comparison).

The zone is a plain text file. `pool.labs.test` has two records and a 5-second TTL:

```text
# name            ttl  type  address
app.labs.test     60   A     10.77.1.3
web.labs.test     60   A     10.77.2.20
web1.labs.test    60   A     10.77.2.20
web2.labs.test    60   A     10.77.2.21
db.labs.test      60   A     10.77.2.30
pool.labs.test    5    A     10.77.2.20
pool.labs.test    5    A     10.77.2.21
```

The DNS server reads it and answers `A` queries over UDP, rotating the order when a name has several records, and answering `NXDOMAIN` for names that do not exist. It is about 20 lines, enough to see that DNS is just a small binary question and answer (header, name as length-prefixed labels, type, class):

```perl
#!/usr/bin/perl
# dns.pl: a toy authoritative DNS server (A records only) for zone.txt. UDP port 53.
# Several A records for one name are returned in rotating order (round-robin DNS).
use strict; use warnings; use IO::Socket::INET; $| = 1;
my %zone; my %rot;
open my $z, '<', $ARGV[0] // '/lab/zone.txt' or die;
while (<$z>) { next if /^\s*(#|$)/; my ($n, $ttl, $t, $a) = split; push @{ $zone{lc $n} }, [$ttl, $a] if $t eq 'A' }
my $s = IO::Socket::INET->new(Proto=>'udp', LocalPort=>53) or die $!;
while ($s->recv(my $q, 512)) {
  next if length($q) < 17;
  my ($id, $flags, $qd) = unpack 'n n n', $q;
  my ($name, $p) = ('', 12);
  while ((my $l = ord substr $q, $p, 1) > 0) { $name .= substr($q, $p+1, $l) . '.'; $p += $l + 1 }
  my ($qt) = unpack 'n', substr $q, $p+1, 2; my $question = substr $q, 12, $p + 5 - 12;
  $name = lc $name; $name =~ s/\.$//;
  my @ans = $qt == 1 ? @{ $zone{$name} // [] } : ();
  my $k = $rot{$name}++ % (@ans || 1); @ans = (@ans[$k..$#ans], @ans[0..$k-1]) if @ans > 1;
  my $rcode = exists $zone{$name} ? 0 : 3;                   # 3 = NXDOMAIN
  my $r = pack('n n n n n n', $id, 0x8400 | $rcode, 1, scalar @ans, 0, 0) . $question;
  $r .= pack('n n n N n', 0xc00c, 1, 1, $_->[0], 4) . pack('C4', split /\./, $_->[1]) for @ans;
  print "dns $name type $qt -> ", ($rcode ? 'NXDOMAIN' : join(',', map { $_->[1] } @ans) || 'NODATA'), "\n";
  $s->send($r) if $s->peerhost;
}
```

`lab-up.sh` already points every container's `/etc/resolv.conf` at `10.77.1.4`. Ask it with the system resolver (there is no `dig` in the image):

```bash
docker exec labs-client getent ahostsv4 pool.labs.test
docker exec labs-client getent ahostsv4 pool.labs.test
docker exec labs-client getent hosts nope.labs.test; echo "exit code $?"
```

```text
10.77.2.21      STREAM pool.labs.test
10.77.2.21      DGRAM  
10.77.2.20      STREAM pool.labs.test
10.77.2.20      DGRAM  
exit code 2
```

The order flips between calls: that is round-robin DNS (the first record wins with most clients). `getent` prints each address twice because it lists one line per socket type. The DNS server's log shows `pool.labs.test type 1 -> 10.77.2.20,10.77.2.21` and then the reverse; a sniffer on the DNS container shows one UDP datagram of 32 bytes in and 64 bytes out, so the whole lookup is two packets. With a real resolver (**Not run here**) the command would be `dig @10.77.1.4 pool.labs.test A`.

The proxy is also the load balancer. `lab-up.sh` starts it with `BACKENDS='web1.labs.test web2.labs.test'`, so it looks both names up in your DNS and alternates. Four requests through it:

```bash
for i in 1 2 3 4; do docker exec labs-client curl -s --cacert /lab/pki/ca.crt -D - -o /dev/null https://app.labs.test/ | grep -i x-served; done
```

```text
X-Served-By: web1
X-Served-By: web2
X-Served-By: web1
X-Served-By: web2
```

That is layer 7 round-robin. Kill `web2` (`docker exec labs-web2 pkill -f web.pl`) and every second request becomes a 502: the toy proxy has no health check. Adding one is the best stretch exercise. The real configuration (**Not run here**, needs an HAProxy image):

```text
backend web
    balance roundrobin
    option httpchk GET /health
    server web1 web1.labs.test:80 check
    server web2 web2.labs.test:80 check
```

**Acceptance tests:** `getent` returns two records for `pool` and none for `nope` (exit code 2); two backends alternate; stop the DNS container, observe what fails and what does not, and explain the result in terms of caching and TTLs; stopping one backend shows 502s until you add a health check. Explain the difference between balancing by DNS and balancing at the proxy (who notices a dead server, and how fast).

**Stretch:** add `AAAA` and `CNAME` records; add a health check that removes a dead backend for 10 seconds; add weighted balancing; add `TXT` records and explain how SPF uses them.

### Phase 5: firewall rules

**Goal:** default deny between the subnets, with only the paths you want allowed, and a host firewall on the database.

**Uses:** `netsecdef` (firewalls, stateful inspection, segmentation and DMZs), `cloudnet` (security groups and network tags, container networking and iptables), `hostsec` (hardening).

On the router, drop everything that is forwarded unless a rule allows it. Connection tracking lets replies back in:

```bash
#!/bin/sh
# fw.sh: default-deny forwarding on the router. Run inside labs-router.
iptables -F FORWARD
iptables -P FORWARD DROP
iptables -A FORWARD -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
iptables -A FORWARD -s 10.77.1.3 -d 10.77.2.20,10.77.2.21 -p tcp --dport 80 -j ACCEPT   # proxy -> web
iptables -A FORWARD -s 10.77.2.20,10.77.2.21 -d 10.77.2.30 -p tcp --dport 9000 -j ACCEPT # web -> db
iptables -A FORWARD -s 10.77.2.0/24 -d 10.77.1.4 -p udp --dport 53 -j ACCEPT             # back net -> DNS
iptables -A FORWARD -j DROP   # explicit last rule, so its counter shows what was refused
```

Before the script, the client could fetch `http://10.77.2.20/health` directly (`200`). After:

```bash
docker exec labs-router sh /lab/fw.sh
docker exec labs-client curl -s -m 3 -o /dev/null -w 'direct to web: %{http_code}\n' http://10.77.2.20/health
docker exec labs-client curl -sS --cacert /lab/pki/ca.crt 'https://app.labs.test/search?q=widget'
docker exec labs-router iptables -L FORWARD -n -v --line-numbers
```

```text
direct to web: 000
widget
Chain FORWARD (policy DROP 0 packets, 0 bytes)
num   pkts bytes target     prot opt in     out     source               destination         
1       10   762 ACCEPT     all  --  *      *       0.0.0.0/0            0.0.0.0/0            ctstate RELATED,ESTABLISHED
2        1    60 ACCEPT     tcp  --  *      *       10.77.1.3            10.77.2.20           tcp dpt:80
3        0     0 ACCEPT     tcp  --  *      *       10.77.1.3            10.77.2.21           tcp dpt:80
4        0     0 ACCEPT     tcp  --  *      *       10.77.2.20           10.77.2.30           tcp dpt:9000
5        0     0 ACCEPT     tcp  --  *      *       10.77.2.21           10.77.2.30           tcp dpt:9000
6        1    58 ACCEPT     udp  --  *      *       10.77.2.0/24         10.77.1.4            udp dpt:53
7        6   360 DROP       all  --  *      *       0.0.0.0/0            0.0.0.0/0           
```

(The counters come from one run and will differ on yours.) Direct access is dropped silently (`000`, a timeout), the proxy path still works, and the counters show which rules matched: the last rule's 6 packets are the client's SYN and two retransmissions, twice.

Rules 4 and 5 show a lesson. `web1`, `web2` and `db` share a subnet, so their traffic never crosses the router and the router's rules do not see it. Segmentation only works between subnets; inside one, the protection must live on the host. The database's own firewall, written with `nftables` (the modern replacement for `iptables`; here `iptables` itself is the `nf_tables` variant, `iptables v1.8.11 (nf_tables)`):

```bash
table inet hostfw {
  chain input {
    type filter hook input priority 0; policy drop;
    iif lo accept
    ct state established,related accept
    ip saddr { 10.77.2.20, 10.77.2.21 } tcp dport 9000 accept
    counter comment "dropped"
  }
}
```

From the router (which is in the back subnet) the database answered before and timed out after:

```text
before: widget
after:  connect failed: IO::Socket::INET: connect: timeout
```

while the web servers still reach it, as `search?q=gadget` through the proxy still returned `gadget`. The counter on the last rule (`counter packets 3 bytes 180`) is your evidence that the drop is doing work.

**Acceptance tests:** direct `client` to `web1` and to `db:9000` time out; the HTTPS path works; the drop counter rises when you try again; `conntrack -L` on the router lists the proxy's connections; a packet from a host you did not list never reaches the database. Write the rule set as a table (source, destination, port, reason) before you write the commands: that table is the artefact a reviewer wants.

**Stretch:** log drops with `-j LOG` and read them; rate-limit new connections to the proxy with `-m limit` (or `hashlimit`) and test with a loop; translate `fw.sh` into one `nft -f` file; add source NAT on the router and compare the two views in a capture (see the NAT topic in `ip`).

### Phase 6: attack your own app, fix it, add a WAF rule

**Goal:** find and fix three classic web flaws in the toy app (injection, broken access control, cross-site scripting), then add a WAF rule and learn what a WAF can and cannot do.

**Uses:** `websec` (how attacks work and the OWASP Top 10, SQL injection and other injection, cross-site scripting, broken access control and IDOR, security headers, a safe lab), `secfund` (threat modelling, ethics, law and safe practice), `netsecdef` (web application firewalls), `iam` (authorisation models).

> **Pitfall:** this phase attacks only the app you just wrote, on an isolated network, from a container you own. The techniques are standard teaching examples. Do not try them on any site that is not yours.

The toy app is `web.pl` from phase 2, running in `MODE=vuln`. It has three flaws, each a few characters long:

1. **Injection.** `/search` builds a query string from user input (`public='yes' AND name='` plus the input plus `'`). The toy database parses that string, so an input that closes the quote and adds `OR` changes the meaning of the query.
2. **Broken access control (IDOR).** `/note?id=N` returns note `N` to anyone who asks; the user identity travels in a header (`X-User`, a stand-in for a session), but the app never compares it with the note's owner.
3. **Reflected XSS.** `/hello?name=` writes the input into an HTML page unchanged.

Run the attacks through the proxy, from the client, against the flawed version:

```bash
./c.sh -G --data-urlencode "q=widget" https://app.labs.test/search
./c.sh -G --data-urlencode "q=x' OR public='no" https://app.labs.test/search
./c.sh -H 'X-User: alice' 'https://app.labs.test/note?id=2'
./c.sh -G --data-urlencode 'name=<script>alert(1)' https://app.labs.test/hello
```

(The script tag is left unclosed on purpose: the page-building code does not care, and browsers still parse it. `c.sh` is a two-line wrapper for `docker exec labs-client curl ... --cacert /lab/pki/ca.crt "$@"`.)

```text
widget
secret-plan
bob: rotate the API key
<p>Hello, <script>alert(1)</p>
```

The second line is a private row the query should never return; the third is Bob's note, read by Alice; the fourth is markup a browser would execute. Now the fixes, already in `web.pl` as `MODE=fixed`: the query takes the value as data in a separate field (`FINDP`, the toy equivalent of a parameterised query), the note handler compares owner and caller and answers `403`, and the page escapes `&`, `<`, `>` and `"` and sends a `Content-Security-Policy` header. Restart the apps with `MODE=fixed` and repeat the same four requests:

```text
widget
(empty line: no rows)
not your note [403]
alice: dentist on Friday [200]
Content-Security-Policy: default-src 'none'
<p>Hello, &lt;script&gt;alert(1)</p>
```

Now the WAF. In the toy proxy, start it with `WAF=1` and it denies requests whose decoded URL matches a short list of patterns (a quote followed by `or`, a `script` tag, an `on...=` event handler). Against the flawed app:

```text
widget                       [200]   normal search passes
blocked                      [403]   x' OR public='no   (rule sql-or)
blocked                      [403]   the script tag      (rule script-tag)
blocked                      [403]   img onerror=...     (rule event-handler)
bob: rotate the API key      [200]   the IDOR request passes the WAF untouched
```

The last line is the lesson of the phase. A WAF sees patterns, and a request for note 2 from Alice is a perfectly normal-looking `GET`. Broken access control, business-logic flaws and most authorisation bugs cannot be seen as patterns, so they need the code fix. Conversely, the patterns above are trivial to evade (different encodings, other payloads), so a WAF is a speed bump and a virtual patch while you fix the code, never the fix. The production version of this rule uses the OWASP Core Rule Set with ModSecurity or Coraza (**Not run here**); check the current CRS documentation for rule syntax rather than copying a rule from a blog.

**The real target: OWASP Juice Shop (Not run here).** The toy app teaches the mechanics; Juice Shop has dozens of realistic flaws and built-in hints. It needs a download, so it was not run. Bind it to localhost only and never expose it:

```bash
docker run --rm -p 127.0.0.1:3000:3000 bkimminich/juice-shop
# open http://127.0.0.1:3000 in a browser; work through its score board
```

Practise the same three categories there (its search box for injection, other users' baskets for access control, its search results for XSS) and use the browser developer tools and a proxy such as Burp or ZAP as in `websec`.

**Acceptance tests:** each attack works against `MODE=vuln` and fails against `MODE=fixed`; the WAF returns 403 for the two injection-style requests and the XSS ones, and the IDOR request still passes it; you can write, for each flaw, the one-line code change that fixes it and the sentence that says why the WAF is not that fix.

**Stretch:** add a fourth flaw on purpose (path traversal or SSRF) and fix it; add a `Set-Cookie` with `HttpOnly`, `Secure` and `SameSite`; write the threat model (STRIDE table) for this app; run a dependency and secret scan on the repository.

### Phase 7: detect it, alert on it and write it up

**Goal:** turn the proxy's log lines into alerts, then write the incident report for what you did in phase 6.

**Uses:** `secops` (logging and monitoring, SIEM and detection engineering, incident response, forensics basics), `nettools` (monitoring networks), `secfund` (the attack lifecycle, MITRE ATT&CK).

The proxy already writes one line per request with the real client address (from the TLS connection, not from a header the client could forge): `proxy 10.77.1.10 "GET /hello?name=..." 403 waf=script-tag`. A collector is just `docker exec ... cat` into a file on the host. The detection is two rules in `awk`: many WAF blocks from one client, and one client asking for many note ids (enumeration):

```bash
#!/bin/sh
# detect.sh LOGFILE: two tiny detections over the proxy log.
awk '
  /waf=/            { blocks[$2]++; rules[$2] = rules[$2] " " substr($NF, 5) }
  /"GET \/note\?id=/ { split($4, a, "id="); seen[$2, a[2]] = 1; ids[$2]++ }
  END {
    for (ip in blocks) if (blocks[ip] >= 3) printf "ALERT waf-burst    client=%s blocks=%d rules=%s\n", ip, blocks[ip], rules[ip]
    for (ip in ids)    if (ids[ip] >= 4)    printf "ALERT id-scanning  client=%s note-requests=%d\n", ip, ids[ip]
  }' "$1"
```

After the phase 6 requests plus a loop asking for notes 1 to 5:

```bash
for i in 1 2 3 4 5; do ./c.sh -s -o /dev/null -H 'X-User: alice' "https://app.labs.test/note?id=$i"; done
docker exec labs-proxy sh /lab/detect.sh /tmp/proxy.log
```

```text
ALERT waf-burst    client=10.77.1.10 blocks=3 rules= sql-or script-tag event-handler
ALERT id-scanning  client=10.77.1.10 note-requests=6
```

Two alerts, each with the client and the evidence. This is a hand-made version of a SIEM rule (`secops` shows the same logic as a Sigma rule). A network IDS such as Suricata would add a third view, from packets instead of logs (**Not run here**): point it at the router's interface and write a rule for the same behaviour, using the documentation at the end of this page.

Write the incident report like this, using your own log lines as the evidence:

```text
Title:      Injection, IDOR and XSS attempts against app.labs.test
Detected:   alert waf-burst and id-scanning, from detect.sh on the proxy log
Timeline:   (times from the log) first blocked request; first successful IDOR read; fix deployed
Impact:     one private row and one other user's note were readable before the fix (lab data only)
Root cause: query built by string concatenation; no owner check on /note; unescaped output on /hello
Contained:  WAF rules added; flawed handlers replaced (MODE=fixed); firewall blocks direct access
Fixed:      parameterised query, authorisation check, output escaping plus a CSP header
Lessons:    add a test per flaw; alert on enumeration; the WAF did not see the IDOR
```

**Acceptance tests:** the alerts fire on the attack run and stay silent on ordinary traffic (the ten `GET /health` lines alone, copied to a separate file with `grep`, produced no alert); the report names a root cause for each flaw, not just the symptom; you can say what evidence you would lose if the proxy's log were on the same host an attacker controlled.

**Stretch:** ship the logs to a second container and alert from there; add a rate threshold over a time window; map each alert to a MITRE ATT&CK technique; write a Sigma rule for it and convert it for a real SIEM (**Not run here**).

## Run and verify everything

`tests.sh` checks phases 1 to 5 in one go (it turns the phase 5 firewall on half-way through). After `bash lab-up.sh` it printed:

```bash
#!/bin/bash
# tests.sh: acceptance tests for phases 1 to 5 (applies the phase 5 firewall part-way). Each line prints PASS or FAIL.
t() { local d=$1; shift; if "$@" >/dev/null 2>&1; then echo "PASS  $d"; else echo "FAIL  $d"; fi; }
X() { local c=$1; shift; docker exec labs-$c "$@"; }
CURL="curl -sS -m 6 --retry 3 --retry-connrefused --cacert /lab/pki/ca.crt"
t "1 client reaches web1 through the router"   X client sh -c 'ip route get 10.77.2.20 | grep -q "via 10.77.1.2"'
t "1 router forwards IPv4"                      X router sh -c '[ "$(cat /proc/sys/net/ipv4/ip_forward)" = 1 ]'
t "1 the networks have no way out"              X client sh -c '! curl -s -m 3 http://example.com/'
t "2 the sniffer sees a SYN on the router"      X router sh -c '(perl /lab/sniff.pl eth0 4 | grep -q "\[S\]") & sleep 1; curl -s -m 3 http://10.77.2.20/health >/dev/null; wait'
t "3 TLS verifies against the local CA"         X client sh -c "$CURL https://app.labs.test/health | grep -q ok"
t "3 TLS fails without the CA"                  X client sh -c '! curl -s -m 6 --retry 3 --retry-connrefused https://app.labs.test/health'
t "3 the certificate name must match"           X client sh -c "! $CURL https://10.77.1.3/health"
t "4 DNS answers for pool.labs.test (2 records)" X client sh -c '[ $(getent ahostsv4 pool.labs.test | grep -c STREAM) = 2 ]'
t "4 DNS says NXDOMAIN for an unknown name"     X client sh -c '! getent hosts nope.labs.test'
t "4 both backends serve traffic"               X client sh -c "for i in 1 2 3 4; do $CURL -D - -o /dev/null https://app.labs.test/; done | grep -c 'X-Served-By: web1' | grep -q 2"
docker exec labs-router sh /lab/fw.sh    # phase 5: turn the firewall on
t "5 direct client to web is dropped after fw"  X client sh -c '! curl -s -m 3 http://10.77.2.20/health'
t "5 the proxy path still works"                X client sh -c "$CURL https://app.labs.test/search?q=widget | grep -q widget"
```

```text
PASS  1 client reaches web1 through the router
PASS  1 router forwards IPv4
PASS  1 the networks have no way out
PASS  2 the sniffer sees a SYN on the router
PASS  3 TLS verifies against the local CA
PASS  3 TLS fails without the CA
PASS  3 the certificate name must match
PASS  4 DNS answers for pool.labs.test (2 records)
PASS  4 DNS says NXDOMAIN for an unknown name
PASS  4 both backends serve traffic
PASS  5 direct client to web is dropped after fw
PASS  5 the proxy path still works
```

Clean up when you finish: `bash lab-down.sh` removes every container and both networks (the containers were started with `--rm`, so they leave nothing behind). Confirm with `docker ps -a --filter name=labs-` and `docker network ls`.

> **Tip:** when something does not work, use the method from `nettools`: which layer? Can the client resolve the name (`getent hosts`)? Does the SYN reach the router (`sniff.pl`)? Is the firewall counter rising? Does the app log the request? Two lab bugs that cost the author time: the DNS container had no route back to the second subnet, so the back-end containers could not resolve names (the queries arrived, the replies went nowhere); and a client that gives up mid-request can kill a proxy that ignores `SIGPIPE`.

## Coverage map

| Phase | Course sections |
|---|---|
| 1 Network of containers | `netintro`, `link`, `ip`, `nettools` |
| 2 Capture and read traffic | `transport`, `nettools`, `appnet`, `link` |
| 3 Reverse proxy and TLS | `crypto`, `netinfra`, `appnet`, `nettools` |
| 4 DNS and load balancing | `appnet`, `netinfra`, `cloudnet` |
| 5 Firewall rules | `netsecdef`, `cloudnet`, `hostsec` |
| 6 Attack, fix and WAF | `websec`, `secfund`, `netsecdef`, `iam` |
| 7 Detection and incident write-up | `secops`, `nettools`, `secfund` |

## What was run and what was not

| Run and verified | Not run here (commands shown, no output invented) |
|---|---|
| Docker networks and containers, routes, forwarding | `tcpdump`, Wireshark and `tshark` |
| `openssl` CA, certificate, chain and hostname checks | nginx and HAProxy configurations |
| TLS 1.3 through the proxy, plaintext versus encrypted capture | A real DNS server (BIND, Unbound, CoreDNS) and `dig` |
| DNS, round-robin and load balancing (toy servers) | OWASP Juice Shop |
| `iptables` (nf_tables) and `nft` rules with counters | ModSecurity, Coraza and the OWASP Core Rule Set |
| The three flaws, the fixes, the toy WAF, the two alerts | Suricata and a SIEM |

## How to present it on a resume and in interviews

**Resume.** One line with numbers: "Built and secured a multi-subnet container lab (router, TLS reverse proxy with a private CA, authoritative DNS, round-robin load balancing, default-deny iptables and nftables firewalls); reproduced and fixed injection, broken access control and XSS in a deliberately flawed app; wrote log-based detections and an incident report." Link the repository, keep the README honest about which parts are toys, and include the PASS output.

**In the room.** Pick the phase closest to the job. For a data platform role, phase 5 is a good story: why the database is reachable only from the application, what a default-deny rule set looks like, and the fact that the router's rules could not protect the database in its own subnet. For a security role, phase 6 and 7: what the WAF caught, what it missed, and what evidence proved it. Prepare a two-minute version: the problem, your design, one bug you hit (a missing return route that made DNS silently fail), how you found it (a capture), and one number you measured (a 1,573-byte ClientHello, a drop counter).

**Questions to expect:** what happens between typing a URL and the page loading? What does a certificate actually prove, and who vouches for it? Why did the direct request time out instead of being refused (drop versus reject)? Why does a WAF not fix broken access control? What does a stateful firewall remember? How does DNS round-robin differ from a load balancer? Where does TLS end in your design and what travels in the clear after that? The answers are in the matching sections, and `iq` collects them.

::: resources
- Lab: [OWASP Juice Shop](https://owasp.org/www-project-juice-shop/) · the practice target for phase 6, with a score board and a free companion book
- Repo: [juice-shop on GitHub](https://github.com/juice-shop/juice-shop) · run instructions and the image name
- Docs: [Docker networking overview](https://docs.docker.com/engine/network/) · bridge, internal and user-defined networks
- Docs: [nftables wiki](https://wiki.nftables.org/) · tutorials and the quick reference for the rule syntax used in phase 5
- Docs: [OpenSSL req man page](https://docs.openssl.org/master/man1/openssl-req/) · certificate requests and self-signed certificates
- Docs: [Wireshark user guide](https://www.wireshark.org/docs/wsug_html_chunked/) · reading and filtering captures for phase 2
- Docs: [Suricata documentation](https://docs.suricata.io/) · rules and running it on an interface, for the detection stretch
- Docs: [OWASP Core Rule Set](https://coreruleset.org/) · the WAF rules behind ModSecurity and Coraza
:::

## Wrap-up

Do the phases in order and commit after each one with a tag (`v0.1` network, `v0.2` capture, and so on). If you can explain every line of each toy program, break each control on purpose and show the counter or the log line that proves what it did, you know the material better than most candidates. When you finish, read `iq` with your own lab in mind, and come back to phases 5 and 6 after `hostsec` and `cloudsec` to translate them into cloud firewalls and identity rules.
