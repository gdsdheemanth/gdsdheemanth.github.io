This section is about the machines and paths that sit between a client and your application: the load balancers that spread requests, the proxies and gateways that front your services, the CDNs that keep copies near users, the VPNs and tunnels that join networks, and the design habits that keep all of it running when something breaks. It assumes the earlier sections: you know what an IP address, a subnet, a TCP connection, DNS and HTTP are (sections `ip`, `transport` and `appnet`). You do not need any operations background. If you run Spark, Kafka or Airflow, the ideas here explain why your UI sits behind a proxy, why a Kafka client must reach every broker directly, and why "it works from my laptop but not from the cluster" is so often a network design question.

**What you will be able to do afterwards**

- Explain layer 4 versus layer 7 load balancing, pick an algorithm (round robin, least connections, consistent hashing) for a workload, and design health checks that remove a bad server without causing an outage of their own.
- Read a working reverse-proxy configuration (nginx, HAProxy, Envoy), say where TLS ends, and explain what an API gateway adds.
- Explain how a CDN decides to serve from cache (cache keys, `Cache-Control`, `Vary`), how to purge, and what an origin shield is.
- Compare VRRP, anycast and DNS-based failover, and say which one fits which failure.
- Describe service discovery and a service mesh, including how mutual TLS (mTLS) gives every workload an identity.
- Compare VPN types, IPsec and WireGuard, and work out the MTU cost of a tunnel. Explain how GRE, VXLAN and SSH tunnels work and where container and cloud networks use them.
- Choose between leased lines, MPLS, SD-WAN and cloud interconnects, set up egress control and a bastion, and turn an availability target into a redundancy design with numbers.

**The big picture.** A request rarely goes straight from a client to one server. It passes through a chain of **intermediaries**, each one a program or device that accepts a connection and opens another one on your behalf. A DNS answer steers the client to a site, an anycast address or a CDN edge; a **load balancer** picks one healthy server among many; a **reverse proxy** or **gateway** terminates TLS and routes by host name and path; a **service mesh** does the same between your own services. Between sites and clouds, **tunnels** wrap packets inside other packets so private networks can cross public ones. Every intermediary adds three things: a new place where traffic can be inspected or controlled, a new place where it can fail, and a few extra bytes and milliseconds. Good design keeps the first, removes single points of failure from the second, and measures the third.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** Most examples in this section run on your Mac with Python, `curl`, `dig` and OpenSSL, or in throwaway Linux containers (`docker run --rm ...`). nginx, HAProxy, Envoy, keepalived and WireGuard are not installed on the author's machine, so their configurations are shown as documented and are marked as not run. Every block that shows output was really run, and the output is pasted as it appeared.

## Traffic management

A client sees one name. Behind it there may be ten servers, three data centres and a cache in fifty cities. The topics in this group cover the layers that make that possible: the load balancer that picks a server, the reverse proxy and API gateway that receive and route requests, the CDN that answers without touching your servers at all, the high-availability tricks that keep the front door open when one part dies, and the service discovery that lets services find each other when addresses change every few minutes.

Read the group as a journey inwards. The first three topics sit at the edge of your system and face users. The last two also apply inside, between your own services, where the same ideas come back with names like "sidecar" and "service mesh".

[[fig:netinfra_l4l7]]

### Load balancing: layer 4 vs layer 7, algorithms and health checks

::: plain
A load balancer is the person at the front of a supermarket who points each shopper to a till with the shortest queue. Shoppers do not need to know how many tills there are, and if a till closes, the person simply stops pointing at it. A **layer 4** balancer only looks at which door you came through (addresses and ports). A **layer 7** balancer reads your shopping list (the HTTP request) and can send fresh-food shoppers to one row of tills and bulk shoppers to another.
:::

**What it is and why it exists.** A **load balancer** (LB) is a device or program with one address (a virtual IP or a DNS name) that forwards each incoming connection or request to one of several **backends**, also called upstreams or targets. It exists for three reasons: **capacity** (one server cannot take all the traffic), **availability** (if one backend dies, the others carry on) and **operability** (you can deploy by taking backends out one at a time).

**Layer 4 versus layer 7.** The numbers refer to the layers of the OSI model you met in the `netintro` section.

| | Layer 4 (transport) | Layer 7 (application) |
|---|---|---|
| Sees | IP addresses, TCP or UDP ports | The full HTTP request: host, path, headers, cookies |
| Decides by | Connection tuple (source and destination IP and port) | Anything in the request |
| TLS | Usually passes it through untouched | Usually terminates it and re-encrypts, or sends plain HTTP to backends |
| Cost | Very cheap, millions of connections per second | More CPU and memory: it parses every request |
| Can do | Spread any TCP or UDP protocol (databases, MQTT, game traffic) | Route by path, rewrite headers, retry, cache, rate-limit, authenticate |
| Examples | AWS NLB, Google passthrough network LB, IPVS, Maglev | nginx, HAProxy, Envoy, AWS ALB, Google global external Application LB |

There are two L4 styles. A **passthrough** (or direct server return) balancer forwards packets without ending the connection, so the backend sees the client's real address. A **proxy** balancer accepts the client connection itself and opens a second one to the backend, so it can also work at layer 7. An L7 balancer is always a proxy, because it has to read the request before deciding.

**Algorithms.** The balancer needs a rule for picking a backend.

- **Round robin**: take backends in turn. Simple and fair when requests cost about the same and backends are equal.
- **Weighted round robin**: a backend with weight 3 gets three turns for every one of a backend with weight 1. Use it for unequal machines or for a canary release (send 5 percent to the new version).
- **Least connections** (or **least request**): pick the backend with the fewest requests in flight. It adapts when requests have very different costs, and it is the usual default for long-lived connections such as WebSockets.
- **Hashing** (source IP, URL, a header or a cookie): the same key always lands on the same backend. Use it for **session affinity** (stickiness) or to keep a cache warm.
- **Consistent hashing**: hashing that barely changes when a backend joins or leaves (explained below).
- **Power of two choices**: pick two random backends and send the request to the less loaded one. It is nearly as good as least connections and needs no global counter. Envoy's least-request policy works this way by default.

This small Python script runs all of these on your Mac:

```python
import hashlib, bisect, itertools, collections

backends = ["app-1", "app-2", "app-3"]

rr = itertools.cycle(backends)
print("round robin:", [next(rr) for _ in range(7)])

weights = {"app-1": 3, "app-2": 1, "app-3": 1}
wr = itertools.cycle([b for b, w in weights.items() for _ in range(w)])
print("weighted   :", [next(wr) for _ in range(10)])

active = {"app-1": 5, "app-2": 2, "app-3": 4}      # requests in flight right now
def least_conn():
    b = min(active, key=active.get)
    active[b] += 1
    return b
print("least conn :", [least_conn() for _ in range(5)], active)

def h(s):
    return int(hashlib.md5(s.encode()).hexdigest(), 16)

def modulo_pick(key, nodes):
    return nodes[h(key) % len(nodes)]

class Ring:
    def __init__(self, nodes, vnodes=100):
        self.ring = sorted((h(f"{n}#{i}"), n) for n in nodes for i in range(vnodes))
        self.points = [p for p, _ in self.ring]
    def pick(self, key):
        i = bisect.bisect(self.points, h(key)) % len(self.ring)
        return self.ring[i][1]

keys = [f"user-{i}" for i in range(10000)]
old, new = ["a", "b", "c", "d"], ["a", "b", "c", "d", "e"]
moved_mod = sum(modulo_pick(k, old) != modulo_pick(k, new) for k in keys)
r_old, r_new = Ring(old), Ring(new)
moved_ring = sum(r_old.pick(k) != r_new.pick(k) for k in keys)
print(f"modulo: {moved_mod/len(keys):.1%} of keys moved when a 5th node joined")
print(f"ring  : {moved_ring/len(keys):.1%} of keys moved (ideal is {1/5:.1%})")
spread = collections.Counter(r_new.pick(k) for k in keys)
print("ring spread:", dict(sorted(spread.items())))
# Output:
# round robin: ['app-1', 'app-2', 'app-3', 'app-1', 'app-2', 'app-3', 'app-1']
# weighted   : ['app-1', 'app-1', 'app-1', 'app-2', 'app-3', 'app-1', 'app-1', 'app-1', 'app-2', 'app-3']
# least conn : ['app-2', 'app-2', 'app-2', 'app-3', 'app-1'] {'app-1': 6, 'app-2': 5, 'app-3': 5}
# modulo: 79.8% of keys moved when a 5th node joined
# ring  : 20.3% of keys moved (ideal is 20.0%)
# ring spread: {'a': 1559, 'b': 2379, 'c': 2113, 'd': 1920, 'e': 2029}
```

The last three lines are the important ones. Choosing `hash(key) % number_of_nodes` means that adding a fifth node changes the answer for about four keys in five, so a cache behind it would lose nearly everything. **Consistent hashing** places each node at many points (virtual nodes) on a ring of hash values; a key belongs to the next node clockwise. A new node only takes over the keys between its points and their predecessors, about one in five here, which is the theoretical minimum. The spread is not perfectly even with 100 virtual nodes per server (1,559 to 2,379 keys), which is why real systems use more points or a variant such as Maglev hashing or bounded-load consistent hashing.

**Health checks.** A balancer is only as good as its idea of which backends are alive.

- **Passive** (also called outlier detection): watch real traffic. If a backend returns errors or refuses connections several times in a row, stop using it for a while. It costs nothing but it needs real requests to fail first.
- **Active**: the balancer sends its own probe (a TCP connect, or `GET /health`) every few seconds. It finds problems before users do.

Good settings have three knobs: the **interval** (how often), the **fall** threshold (how many failures before removal) and the **rise** threshold (how many successes before return). Here is a tiny layer 7 balancer in Python that combines round robin with an active check. Three backends listen on ports 9101 to 9103. The excerpt shows the balancing logic; the backends are three `http.server` handlers that answer `/health` with `ok`:

```python
healthy = {p: True for p in ports}

def check():                                   # active health check
    for p in ports:
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{p}/health", timeout=0.5).read()
            healthy[p] = True
        except Exception:
            healthy[p] = False

rr = itertools.cycle(ports)
def pick():                                    # round robin over healthy backends only
    for _ in ports:
        p = next(rr)
        if healthy[p]:
            return p
    return None                                # nothing healthy: answer 503
# Output (curl -i against the balancer on port 9100, headers trimmed):
# all healthy:
#    HTTP/1.0 200 OK | X-Backend: 9101 | hello from backend on port 9101
#    HTTP/1.0 200 OK | X-Backend: 9102 | hello from backend on port 9102
#    HTTP/1.0 200 OK | X-Backend: 9103 | hello from backend on port 9103
#    HTTP/1.0 200 OK | X-Backend: 9101 | hello from backend on port 9101
# backend 9102 stopped, before health check runs:
#    (empty reply: curl got no response)
#    HTTP/1.0 200 OK | X-Backend: 9103 | hello from backend on port 9103
# after health check: {9101: True, 9102: False, 9103: True}
#    HTTP/1.0 200 OK | X-Backend: 9101 | hello from backend on port 9101
#    HTTP/1.0 200 OK | X-Backend: 9103 | hello from backend on port 9103
#    HTTP/1.0 200 OK | X-Backend: 9101 | hello from backend on port 9101
#    HTTP/1.0 200 OK | X-Backend: 9103 | hello from backend on port 9103
```

Look at the middle of that output. After backend 9102 died, the very next request that was routed to it failed, because the balancer had not noticed yet. Only after the check ran did traffic avoid it. That window is the price of checking every N seconds. Production balancers soften it by **retrying** an idempotent request on another backend when the connection is refused (nginx does this with `proxy_next_upstream`, HAProxy with `retries` and `option redispatch`).

> **Pitfall:** A health check that is too clever can take the whole site down. If `/health` also queries the database and the database has a hiccup, every backend fails its check at once, the balancer has nothing left to send to and returns 503 to everyone. Keep the check shallow (process is up and can accept work), or use a separate "ready" check that ignores shared dependencies.

> **Tip:** Remove a backend gracefully with **connection draining**: mark it as draining so it gets no new requests, wait for in-flight ones to finish (often 30 to 300 seconds), then stop it. Every cloud balancer has a setting for this, and rolling deployments depend on it.

::: deeper
**L4 balancing at scale.** Large providers balance at layer 4 with software that runs on ordinary servers. Routers spread packets over many balancer machines with **ECMP** (equal-cost multipath routing: a hash of the 5-tuple picks one of several equal routes, so all packets of one connection take the same route). Each balancer machine then maps the connection to a backend, often with consistent hashing so that a balancer failure or restart does not break existing connections. Google's Maglev (published at NSDI 2016) is the best-known design. On Linux you meet the same idea as **IPVS** (the kernel's L4 balancer, used by `kube-proxy` in IPVS mode) and, in newer stacks, eBPF-based balancers such as Cilium.

**Client IP preservation.** A proxy balancer opens its own connection to the backend, so the backend sees the balancer's address. Three fixes exist: the `X-Forwarded-For` HTTP header (layer 7 only, easy to forge if you trust it blindly), the standard `Forwarded` header (RFC 7239), or the **PROXY protocol** (HAProxy's one-line header at the start of a TCP connection, which also works for non-HTTP traffic). Passthrough balancers keep the client address naturally.

**Stickiness and its costs.** Affinity by cookie or source IP keeps one user on one server, which helps when the server holds session state. But it makes load uneven (a few heavy users pin one server) and a backend failure loses the sessions on it. The better design keeps session state in a shared store (Redis, a database) or in a signed token, and avoids stickiness.

**Retries can amplify an outage.** If every client retries failed requests three times, a server that is slow rather than dead sees four times the load and stays down. Use retry budgets (for example at most 10 percent extra requests), exponential backoff with jitter and timeouts shorter than the caller's own timeout.

**Slow start.** A freshly started backend has cold caches and a cold JIT. Give it a ramp-up period where its weight grows slowly (HAProxy `slowstart`, Envoy slow-start mode, nginx Plus `slow_start`) instead of sending it a full share at once.

> **Interview:** "What is the difference between an L4 and an L7 load balancer, and when would you choose each?" An L4 balancer decides from addresses and ports, does not parse the payload, and is fast and protocol-agnostic, so it suits databases, streaming and very high connection rates. An L7 balancer parses HTTP, so it can route by host or path, terminate TLS, retry, and add headers, at the cost of more CPU and a single parsed request path. Many designs use both: an L4 layer for scale in front of an L7 layer for smart routing.

> **Interview:** "Why is `hash(key) % N` a bad way to shard a cache, and what do you do instead?" When N changes, almost every key maps to a different node, so the cache is effectively flushed and the database behind it is overwhelmed. Consistent hashing, with each node placed at many points on a ring, moves only about 1/N of the keys when a node is added or removed.
:::

::: check
?? A client connects to a layer 4 balancer over TLS. Can the balancer route by URL path?
No. In passthrough mode the TLS bytes are opaque, so it sees only addresses and ports (and at best the server name in the TLS handshake). To route by path it must terminate TLS, which makes it a layer 7 proxy.

?? Your backends serve requests whose cost varies from 5 ms to 5 seconds. Round robin or least connections?
Least connections (or least request). Round robin gives each backend the same number of requests, so a backend that happens to get several slow ones falls behind, while least connections sends new work to the backend with the fewest requests still in flight.

?? Why can a database-checking health endpoint cause a full outage?
If the shared database slows down, every backend fails its check at the same moment, and the balancer removes them all. Health checks should reflect whether this instance can serve, not whether every dependency is perfect.
:::

::: resources
- Docs: [nginx: HTTP load balancing](https://nginx.org/en/docs/http/load_balancing.html) · round robin, least_conn, ip_hash and passive health checks in the open-source server
- Docs: [HAProxy documentation](https://docs.haproxy.org/) · the configuration manual: `balance`, `check`, `option httpchk`, stick tables
- Article: [What is load balancing? (Cloudflare Learning Center)](https://www.cloudflare.com/learning/performance/what-is-load-balancing/) · plain overview of types and algorithms
- Article: [Maglev: a fast and reliable software network load balancer (Google Research)](https://research.google/pubs/maglev-a-fast-and-reliable-software-network-load-balancer/) · the paper behind consistent-hashing L4 balancing at Google
- Video: [Load balancing in Layer 4 vs Layer 7 with HAProxy examples (Hussein Nasser)](https://www.youtube.com/watch?v=aKMLgFVxZYk) · the difference shown with real configurations
- Video: [Top 6 load balancing algorithms every developer should know (ByteByteGo)](https://www.youtube.com/watch?v=dBmxNsS3BGE) · short animated tour of the algorithms
- Docs: [Google Cloud: load balancer overview](https://cloud.google.com/load-balancing/docs/load-balancing-overview) · how the managed L4 and L7 options are organised
:::

### Reverse proxies and API gateways: nginx, HAProxy and Envoy

::: plain
A reverse proxy is the reception desk of an office building. Visitors talk only to reception; reception decides which department to call, checks who you are, and hands you the reply. The departments never deal with the public directly. An **API gateway** is a reception desk with extra duties: it checks your pass (authentication), limits how often you can visit (rate limiting) and keeps a visitor log.
:::

**Forward versus reverse.** A **forward proxy** acts for clients: a company proxy that all employees use to reach the internet. A **reverse proxy** acts for servers: clients talk to it as if it were the real site, and it forwards requests to the servers behind it. Every L7 load balancer is a reverse proxy, but a reverse proxy does more than balance:

- **TLS termination**: it holds the certificate and private key, does the handshake, and speaks plain HTTP (or re-encrypted HTTP) to the backends. Certificates live in one place instead of on fifty servers.
- **Routing**: `shop.example.com/api/` goes to one service, `/` to another.
- **Connection handling**: it keeps thousands of slow client connections open cheaply and talks to backends over a few reused connections (keep-alive).
- **Compression, caching, rate limiting, header rewriting, and access logs** in one place.
- **Protection**: backends are not reachable from the internet, and the proxy can drop malformed requests.

**The three you will meet.**

| | nginx | HAProxy | Envoy |
|---|---|---|---|
| Origin | Web server (2004) that grew into a proxy | Load balancer (2000) | Built at Lyft (2016), now a CNCF project |
| Strength | Web server, static files, simple proxying, very common | Very fast L4 and L7 balancing, rich health checks, stick tables, great statistics | Dynamic configuration (xDS APIs), HTTP/2 and gRPC, observability; the data plane of Istio and many gateways |
| Configuration | Text file, reload to apply | Text file, reload to apply | YAML or JSON, or streamed from a control plane with no reload |
| Typical use | Front door for web apps, Kubernetes ingress | High-traffic TCP and HTTP balancing | Service mesh sidecar, edge or API gateway |

**A working nginx configuration.** The next configuration terminates TLS, redirects plain HTTP, routes two path prefixes to two upstream groups and passes the information the backends need. nginx is not installed on the author's machine, so this block is **documented but not run here**: it follows the official nginx directives, and you can test it with `nginx -t` before loading it.

```nginx
# /etc/nginx/conf.d/shop.conf   (not run on the author's machine)
upstream web_pool {
    least_conn;
    server 10.0.1.11:8000 max_fails=3 fail_timeout=10s;   # passive health check
    server 10.0.1.12:8000 max_fails=3 fail_timeout=10s;
    keepalive 32;                                         # reuse upstream connections
}
upstream api_pool {
    hash $request_uri consistent;                         # same URL, same backend: warm caches
    server 10.0.2.21:9000;
    server 10.0.2.22:9000;
}

server {
    listen 80;
    server_name shop.example.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl;
    http2 on;
    server_name shop.example.com;

    ssl_certificate     /etc/ssl/shop.example.com.fullchain.pem;
    ssl_certificate_key /etc/ssl/shop.example.com.key;
    ssl_protocols       TLSv1.2 TLSv1.3;

    location /api/ {
        proxy_pass http://api_pool;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 30s;
    }
    location / {
        proxy_pass http://web_pool;
        proxy_http_version 1.1;                           # needed for upstream keepalive
        proxy_set_header Connection "";
        proxy_set_header Host              $host;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Things worth noticing: `max_fails` and `fail_timeout` are nginx's passive health check (the open-source build has no active `health_check` directive; that is part of the commercial NGINX Plus); `hash ... consistent` is the consistent hashing from the previous topic; `http2 on;` is the syntax since nginx 1.25.1; and `proxy_http_version 1.1` plus an empty `Connection` header are required for upstream keep-alive.

Because I could not run nginx, here is the same behaviour in a Python toy that you can run: it terminates TLS with a self-made certificate, routes by path prefix, and adds the forwarding headers. Two plain-HTTP backends (ports 9201 and 9202) echo back the headers they received.

```python
ROUTES = [("/api/", 9202), ("/", 9201)]           # longest prefix first

class Proxy(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        port = next(p for prefix, p in ROUTES if self.path.startswith(prefix))
        req = urllib.request.Request(f"http://127.0.0.1:{port}{self.path}")
        req.add_header("Host", self.headers.get("Host", ""))
        req.add_header("X-Forwarded-For", self.client_address[0])
        req.add_header("X-Forwarded-Proto", "https")
        data = urllib.request.urlopen(req, timeout=2).read()
        self.send_response(200); self.send_header("Content-Length", str(len(data))); self.end_headers()
        self.wfile.write(data)

ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
ctx.minimum_version = ssl.TLSVersion.TLSv1_2
ctx.load_cert_chain("cert.pem", "key.pem")        # created with: openssl req -x509 -newkey ec ... -addext "subjectAltName=DNS:localhost,IP:127.0.0.1"
proxy_server.socket = ctx.wrap_socket(proxy_server.socket, server_side=True)   # TLS ends here
```

```bash
curl -s --cacert cert.pem https://localhost:9443/
curl -s --cacert cert.pem https://localhost:9443/api/orders
# Output:
# {"service": "web", "path": "/", "saw": {"Host": "localhost:9443", "X-Forwarded-For": "127.0.0.1", "X-Forwarded-Proto": "https"}}
# {"service": "api", "path": "/api/orders", "saw": {"Host": "localhost:9443", "X-Forwarded-For": "127.0.0.1", "X-Forwarded-Proto": "https"}}
```

Two requests over HTTPS, two different backends, and both backends only ever saw plain HTTP. `X-Forwarded-For` and `X-Forwarded-Proto` are how a backend learns the real client address and that the original request was HTTPS. Without them an app behind a TLS-terminating proxy thinks every user comes from the proxy's address, and it may build `http://` redirect links.

**HAProxy and Envoy in short.** HAProxy is organised as `frontend` (what it listens on), `backend` (a group of servers) and rules that connect them. A minimal layer 7 setup (not run here) looks like this:

```haproxy
# /etc/haproxy/haproxy.cfg   (not run on the author's machine)
frontend fe_https
    bind :443 ssl crt /etc/haproxy/certs/shop.pem
    mode http
    acl is_api path_beg /api/
    use_backend be_api if is_api
    default_backend be_web

backend be_web
    balance leastconn
    option httpchk GET /health
    server web1 10.0.1.11:8000 check inter 2s fall 3 rise 2
    server web2 10.0.1.12:8000 check inter 2s fall 3 rise 2
backend be_api
    balance uri
    server api1 10.0.2.21:9000 check
    server api2 10.0.2.22:9000 check
```

Here `check inter 2s fall 3 rise 2` is the active health check from the last topic: probe every 2 seconds, remove after 3 failures, restore after 2 successes. Envoy describes the same thing with four objects: a **listener** (address and port), a **route** (match rules), a **cluster** (a named group of upstream endpoints with a balancing policy) and **endpoints**. The real strength of Envoy is that a control plane can change all four at run time through the **xDS** APIs (LDS, RDS, CDS, EDS), which is why meshes and Kubernetes gateways build on it.

**API gateways.** An **API gateway** is a reverse proxy that is aware of APIs. On top of routing it usually handles authentication (API keys, OAuth 2.0 and JWT validation), rate limiting and quotas per client, request and response transformation, versioning, usage metering and a developer portal. Examples: Kong, Apigee, AWS API Gateway, Google Cloud API Gateway, and Envoy-based gateways. The rule of thumb: keep the gateway for **cross-cutting concerns** (who are you, how much may you call, where do you go) and keep business logic in services.

> **Pitfall:** Trusting `X-Forwarded-For` blindly. Any client can send its own `X-Forwarded-For: 1.2.3.4`. nginx's `$proxy_add_x_forwarded_for` appends to whatever arrived. Only trust the entries added by proxies you run (nginx `set_real_ip_from`, HAProxy and Envoy equivalents), or your IP-based rate limits and allow lists can be bypassed with one header.

> **Tip:** Run `nginx -t` (or `haproxy -c -f haproxy.cfg`) before every reload, and reload rather than restart, so that in-flight requests finish on the old workers.

::: deeper
**Where TLS should end.** Three common patterns: **terminate at the edge** and use plain HTTP inside (simple, but anyone on the internal network can read traffic); **re-encrypt** to the backends (the proxy opens a new TLS connection, which costs CPU but keeps traffic encrypted inside); or **passthrough** at L4 and let the backend terminate (no inspection at the proxy). In a zero-trust design you re-encrypt everywhere, often with mTLS (see the service mesh topic). A proxy that terminates TLS also holds a high-value private key, so protect it (a hardware security module or a cloud key service where possible) and automate renewal.

**Timeouts are the settings that matter most.** A proxy has at least four: connect to the backend, send the request, wait for the first byte of the response (`proxy_read_timeout`), and idle keep-alive. If the proxy timeout is longer than the client's, the client gives up and the work continues on the backend for nobody. If an upstream keep-alive timeout is shorter than the proxy's idea of it, the proxy will occasionally reuse a connection the backend just closed and return a 502. Align them: the proxy's idle timeout should be shorter than the backend's.

**Request smuggling.** When a front proxy and a backend disagree about where one HTTP request ends (for example over `Content-Length` versus `Transfer-Encoding`), an attacker can hide a second request inside the first. Defence: keep proxies and backends patched, prefer HTTP/2 end to end or between proxy tiers, and reject ambiguous requests. The attack class is explained in the PortSwigger Web Security Academy, with safe labs.

**Ingress in Kubernetes.** An Ingress or Gateway API resource is a standard way to describe routes, and an **ingress controller** turns it into proxy configuration. The community `ingress-nginx` controller announced its retirement, with best-effort maintenance until March 2026, and the Kubernetes project points users to the Gateway API and other controllers. If you inherit a cluster that still uses it, plan a migration.

> **Interview:** "What is the difference between a reverse proxy, a load balancer and an API gateway?" A reverse proxy stands in for the servers and forwards client requests to them. A load balancer is a reverse proxy (or an L4 forwarder) whose main job is spreading load over several backends. An API gateway is a reverse proxy with API-specific policy: authentication, rate limiting, transformation and metering. In practice one product, such as nginx or Envoy, can play all three roles.

> **Interview:** "A user's real IP shows up as the proxy's address in the application logs. How do you fix it?" Have the proxy pass the client address, with `X-Forwarded-For` or the `Forwarded` header at layer 7, or the PROXY protocol for TCP, and configure the application or web server to take the client address from that header only when the request came from a trusted proxy.
:::

::: check
?? Name three things a reverse proxy does besides load balancing.
Terminate TLS, route by host name and path, cache or compress responses, rate-limit, rewrite headers, and hide the backends from the internet. Any three of these is a correct answer.

?? Why do backends need `X-Forwarded-Proto` when TLS ends at the proxy?
The backend receives plain HTTP, so on its own it cannot tell that the user's original request was HTTPS. Without the header, it may generate `http://` links and redirects, or refuse to set "secure" cookies.

?? What is the difference between nginx's passive health checks and HAProxy's `check`?
nginx open source marks a server as failed after real requests fail (`max_fails` within `fail_timeout`). HAProxy's `check` sends its own probes at an interval, so it finds a dead server without needing user traffic to hit it first.
:::

::: resources
- Docs: [nginx: reverse proxy admin guide](https://docs.nginx.com/nginx/admin-guide/web-server/reverse-proxy/) · `proxy_pass`, headers, buffers and timeouts explained
- Docs: [What is Envoy?](https://www.envoyproxy.io/docs/envoy/latest/intro/what_is_envoy) · listeners, clusters and the xDS idea, from the project
- Docs: [HAProxy starter guide](https://docs.haproxy.org/) · frontends, backends, ACLs and health checks (open the documentation index and pick your version)
- Article: [What is a reverse proxy? (Cloudflare Learning Center)](https://www.cloudflare.com/learning/cdn/glossary/reverse-proxy/) · short explanation with diagrams
- Lab: [HTTP request smuggling (PortSwigger Web Security Academy)](https://portswigger.net/web-security/request-smuggling) · how proxy and backend disagreement is exploited, with free labs
- Video: [Envoy proxy crash course: architecture, L7 and L4 proxying (Hussein Nasser)](https://www.youtube.com/watch?v=40gKzHQWgP0) · hands-on tour of the config objects
- Video: [NGINX tutorial for beginners (freeCodeCamp)](https://www.youtube.com/watch?v=9t9Mp0BGnyI) · install, serve, proxy and balance
:::

### CDNs and caching at the edge

::: plain
A CDN (content delivery network) is a chain of local shops stocking copies of a famous book. Instead of every reader travelling to the one publisher's warehouse, they walk to the nearest shop. If the shop does not have the book, it orders a copy from the warehouse once and then lends it to everyone nearby. The publisher can also phone the shops and say "that edition is withdrawn, throw it away" (a purge).
:::

**What it is and why it exists.** A **CDN** is a set of proxy servers, called **edge** servers or points of presence (PoPs), placed in many cities and close to users' ISPs. A client is steered to a nearby edge (by DNS or by anycast, next topic). The edge answers from its cache if it holds a fresh copy (a **hit**), and otherwise fetches from your **origin**, stores the answer and returns it (a **miss**). It helps in three ways: **latency** (the round trip is to a city nearby, not across an ocean), **load** (the origin serves each object once per edge or less, not once per user) and **resilience** (traffic spikes and many denial-of-service attacks are absorbed at the edge).

**See it on a real site.** `example.com` is served through a CDN. `curl -I` fetches only the headers. The Cloudflare headers shown here are specific to that provider; other CDNs use different names (`x-cache`, `x-served-by`, `via`).

```bash
curl -sI https://example.com | grep -iE '^(age|cf-cache-status|server|cf-ray):'
# Output (run from Bengaluru on the author's machine; your numbers will differ):
# server: cloudflare
# age: 3624
# cf-cache-status: HIT
# cf-ray: a7333e951b13165e-BLR
```

`cf-cache-status: HIT` says the edge answered from cache. `age: 3624` means that copy had been in the cache for 3,624 seconds, about an hour, and the origin was not contacted for this request. The `BLR` at the end of `cf-ray` is the airport-style code of the edge city that answered (Bengaluru), which shows the "nearby edge" idea in action. A second request two seconds later returned `age: 3626`: the same stored object, two seconds older.

**The cache key and the rules.** The **cache key** is what the edge uses to decide that two requests want the same object. By default it is the method, host, path and query string. Adding more to the key (a cookie, a header, the device type) makes more variants and fewer hits. The origin controls freshness with HTTP caching headers (RFC 9111):

| Header | Meaning |
|---|---|
| `Cache-Control: max-age=60` | Any cache may reuse the response for 60 seconds |
| `Cache-Control: s-maxage=600` | Shared caches (CDNs) may reuse it for 600 seconds, overriding `max-age` for them |
| `Cache-Control: private` | Only the user's browser may store it (personalised pages) |
| `Cache-Control: no-store` | Do not store it anywhere |
| `Cache-Control: stale-while-revalidate=30` | Serve a stale copy for up to 30 s while fetching a new one in the background |
| `Vary: Accept-Language` | The response depends on this request header, so it becomes part of the key |
| `ETag`, `Last-Modified` | Validators: the edge asks "has it changed?" and gets a cheap `304 Not Modified` |
| `Age` | Seconds the object has been in a cache (set by the cache) |

This toy edge cache shows the mechanics. The origin's answer says how long to keep the page and which request header it varies on. The clock is a number we pass in, so the run is deterministic.

```python
class Edge:
    def __init__(self, origin):
        self.origin, self.store, self.vary = origin, {}, {}      # vary: what the origin said last time, per path
    def key(self, host, path, headers):
        names = self.vary.get((host, path), [])
        return (host, path, tuple(headers.get(h, "") for h in names))
    def get(self, host, path, headers, now):
        k = self.key(host, path, headers)
        hit = self.store.get(k)
        if hit and hit[1] > now:
            return "HIT ", hit[0]
        body, ttl, vary = self.origin(host, path, headers)        # go to the origin
        self.vary[(host, path)] = vary
        if ttl > 0:
            self.store[self.key(host, path, headers)] = (body, now + ttl)
        return "MISS", body
    def purge(self, prefix):
        gone = [k for k in self.store if k[1].startswith(prefix)]
        for k in gone: del self.store[k]
        return len(gone)

def origin(host, path, headers):
    lang = headers.get("Accept-Language", "en")
    if path.startswith("/img/"): return f"<image {path}>", 3600, []
    if path == "/account":       return "private page", 0, []         # like Cache-Control: no-store
    return f"page {path} in {lang}", 60, ["Accept-Language"]          # like max-age=60 plus Vary
# Requests (time in seconds, path, request header), then the output:
# 0 MISS <image /img/a.png> /img/a.png {}
# 10 HIT  <image /img/a.png> /img/a.png {}
# 0 MISS page /home in en /home {'Accept-Language': 'en'}
# 1 MISS page /home in de /home {'Accept-Language': 'de'}
# 2 HIT  page /home in en /home {'Accept-Language': 'en'}
# 3 MISS private page /account {}
# 4 MISS private page /account {}
# 100 MISS page /home in en /home {'Accept-Language': 'en'}
# purged 1 object(s); origin called 6 times for 8 requests
```

Read the run line by line. The image is fetched once and then served for an hour. `/home` is stored once **per language** because of `Vary`, so the German request at second 1 is a miss but the second English one is a hit. `/account` is never stored. At second 100 the 60-second copy of `/home` has expired, so the edge goes back to the origin (a real CDN would usually send a cheap conditional request with the `ETag`). At the end, 8 requests cost the origin only 6 calls in this tiny example; with real traffic of millions of requests for the same popular objects the ratio is far better.

> **Pitfall:** Caching a personalised page. If an origin forgets `Cache-Control: private` or `no-store` on a response that contains one user's data and the CDN caches it under a shared key, the next visitor receives that user's page. This is a classic data leak (and the basis of web cache deception attacks). Never rely on the CDN to guess: mark personalised responses explicitly, and be careful with rules that cache "everything under /static/" if user files can land there.

> **Tip:** Version your assets in the file name (`app.3f9a1c.js`) and give them `Cache-Control: max-age=31536000, immutable`. You never need to purge them, because a new build has a new name, and the HTML that references them is cached for a short time or not at all.

**Purging and invalidation.** Waiting for a TTL is the safe way to refresh. When content must change now, you **purge**: by URL, by prefix, by **tag** (surrogate key) so that "all pages mentioning product 42" go together, or everything. Purges are global API calls and take from less than a second to a few seconds to reach all edges, depending on the provider. Purge-everything also sends the full load back to your origin at once, so use it carefully.

**Origin shield.** With 300 edges, a popular object that expires is requested from the origin by up to 300 edges separately. An **origin shield** (also called tiered caching or a regional cache) puts one more cache layer between the edges and the origin: edges ask the shield, and only the shield asks the origin. The origin sees one request per object instead of hundreds, at the price of an extra hop on a miss.

[[fig:netinfra_cdn]]

::: deeper
**Not just static files.** CDNs also terminate TLS near the user (shorter handshakes), keep warm connections to the origin, compress (gzip, Brotli), convert images, run small programs at the edge (Workers, Lambda@Edge, Compute), and provide WAF and DDoS filtering, because they already sit in front of the origin. Even uncacheable dynamic traffic often gets faster through a CDN, because the long-distance leg uses a persistent, tuned connection.

**Request collapsing.** When a hot object is missing, a thousand users can request it in the same second. Good CDNs **collapse** those into one origin request and make the rest wait for it (also called request coalescing). Without it, a cache miss on a hot page is a mini denial of service on your origin.

**Cache key pitfalls.** Query strings that differ only by tracking parameters (`?utm_source=...`) create endless separate entries and near-zero hit rates: normalise or ignore them in the key. A cookie in the key fragments the cache per user. `Vary: User-Agent` makes hundreds of variants. `Vary: *` means "never cache". Watch the **hit ratio** and the **origin offload** metrics, not only latency.

**Stale content as a feature.** `stale-while-revalidate` and `stale-if-error` (RFC 5861) let the edge keep serving an old copy during a refresh or while the origin is down, which turns an origin outage into "slightly old pages" for the duration.

**Cloud CDNs.** Cloud CDN (Google Cloud) attaches to an external Application Load Balancer and uses the same cache-key and `Cache-Control` concepts. Amazon CloudFront and Azure Front Door are the equivalents. For data engineers, the common use is serving dashboards, documentation sites and public datasets, and putting signed URLs in front of objects in a storage bucket.

> **Interview:** "A user updates their profile photo but still sees the old one. Walk me through the caches." There may be three: the browser cache, the CDN edge (and shield), and the application cache. Check the response headers (`Cache-Control`, `Age`, the CDN's hit/miss header). Fix it by changing the file name or a version in the URL (best), or purging that URL at the CDN and setting a shorter TTL, and make sure the browser copy also expires or is revalidated.

> **Interview:** "What is an origin shield and why would you use one?" It is a designated mid-tier cache. All edge misses go to it first, so the origin gets one request per object rather than one per edge. It lifts the hit ratio at the origin and protects the origin from thundering herds after a purge or expiry.
:::

::: check
?? What is in a typical cache key, and why does adding a cookie to it hurt?
Method, host, path and query string. A cookie takes a different value for every user, so each user gets a separate cache entry, the hit ratio collapses and the CDN behaves like a slow pass-through.

?? What does `Cache-Control: private` tell a CDN?
That the response is for one user only, so shared caches must not store it. Only the user's browser may keep a copy.

?? Why is versioned file naming better than purging?
A new name is a new cache key, so users get the new file immediately everywhere, with no purge call, no propagation delay and no load spike from emptying the cache.
:::

::: resources
- Article: [What is a CDN? (Cloudflare Learning Center)](https://www.cloudflare.com/learning/cdn/what-is-a-cdn/) · concepts, benefits and how requests are routed
- Docs: [HTTP caching (MDN)](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Caching) · `Cache-Control`, validation, `Vary` and freshness with examples
- Spec: [RFC 9111: HTTP Caching](https://www.rfc-editor.org/rfc/rfc9111) · the normative rules for shared and private caches
- Docs: [Cloudflare: purge cache](https://developers.cloudflare.com/cache/how-to/purge-cache/) · purge by URL, tag, prefix or everything
- Docs: [Cloud CDN overview (Google Cloud)](https://cloud.google.com/cdn/docs/overview) · caching with Google Cloud load balancers
- Lab: [Web cache deception (PortSwigger Web Security Academy)](https://portswigger.net/web-security/web-cache-deception) · how caching the wrong page leaks data, with free labs
- Video: [What is a CDN? How does it work? (ByteByteGo)](https://www.youtube.com/watch?v=RI9np1LWzqw) · short animated explanation
:::

### High availability: VRRP, anycast, failover and DNS-based traffic steering

::: plain
Think of a hospital with two duty doctors. Normally one is on call and the other is asleep, but the moment the first stops answering the phone, the second picks it up and the switchboard keeps using the same number. That is **active-passive** failover with a shared address. An **active-active** hospital has both doctors treating patients all the time, so losing one halves capacity but nobody waits for a hand-over. And if a whole building floods, a city-wide switchboard (DNS) sends callers to the hospital across town.
:::

**The problem.** A load balancer solves "a backend died", but the balancer itself is now a **single point of failure** (SPOF): one component whose loss takes everything down. High availability (HA) means removing every SPOF by having a spare that takes over automatically, quickly and without the clients doing anything clever. There are four common tools, and each answers a different failure.

**Active-passive versus active-active.**

| | Active-passive | Active-active |
|---|---|---|
| How it works | One node serves, a standby waits and takes over | All nodes serve at once |
| Capacity when healthy | 50 percent used (standby idle) | 100 percent used |
| When one fails | Short gap while the standby takes over | Remaining nodes take extra load; may overload |
| State | Only the active node needs it (but the standby needs a copy) | Every node needs shared or replicated state |
| Risk | The standby may be untested or misconfigured | Each node must be sized to absorb the loss of another (N+1) |

An active-active pair that runs at 70 percent each is not highly available: if one dies the other needs 140 percent. Capacity has to be planned for the failure case.

**VRRP: one address, moving between machines.** The **Virtual Router Redundancy Protocol** (RFC 5798) lets two or more machines on the **same subnet** share a virtual IP address (VIP). The one with the highest priority is the **master** and answers for the VIP; it sends small advertisements to the multicast address `224.0.0.18` (IP protocol number 112) every second by default. If the backups stop hearing them for about three intervals, the best backup becomes master, takes over the VIP and announces it with a **gratuitous ARP** (an ARP message that tells the switches and neighbours "this IP is now at my MAC address"). Clients keep using the same IP and notice a gap of a few seconds at most. On Linux, **keepalived** is the common implementation and is often paired with HAProxy or nginx; routers and firewalls run VRRP or the vendor equivalents (HSRP on Cisco). The configuration below is not run here because keepalived is not installed on the author's machine:

```text
# /etc/keepalived/keepalived.conf on the primary   (not run on the author's machine)
vrrp_script chk_proxy {
    script "/usr/bin/pidof haproxy"      # healthy while HAProxy is running
    interval 2
    fall 2
    rise 2
}
vrrp_instance VI_1 {
    state BACKUP                         # let priority decide who is master
    interface eth0
    virtual_router_id 51                 # same on both machines
    priority 150                         # 100 on the peer
    advert_int 1
    virtual_ipaddress {
        10.0.0.100/24
    }
    track_script {
        chk_proxy
    }
}
```

**Limits of VRRP.** It needs both machines in the same layer 2 network and multicast (or unicast peers), so it suits a data centre rack or a home lab. Most public cloud virtual networks do not carry VRRP multicast or allow an instance to claim another's IP by ARP. In the cloud you use the managed load balancer instead, or an API call that moves a floating IP.

**Anycast: one address, many places.** With **anycast**, the same IP prefix is announced by routers in several locations using BGP (the routing protocol between networks, covered in the `ip` section). Each client's traffic follows the normal routing rules to the **nearest** announcing site, and if a site stops announcing (it fails or is drained), routers converge and traffic flows to the next nearest. Public DNS resolvers, root DNS servers and CDNs rely on it. You can see it: Cloudflare's resolver `1.1.1.1` is one address, and asking it for its `id.server` name reveals which site answered.

```bash
dig +short CH TXT id.server @1.1.1.1
dig +short CH TXT id.server @1.0.0.1
# Output (from the author's machine in Bengaluru; yours will show a different site):
# "blr02"
# "blr02"
```

Both addresses are answered by the Bengaluru site here. Someone in Frankfurt querying the same address would reach a machine in Frankfurt. Anycast is excellent for short, stateless exchanges such as DNS over UDP. For long TCP connections it works because routes are normally stable for the length of a connection, but a routing change in the middle can send later packets to a different site that knows nothing about the connection. That is why anycast CDNs design their edges to cope (for example by reconnecting, or by keeping connection state at a shared layer).

**DNS-based traffic steering.** DNS can answer the same question with different addresses depending on who asks and what is healthy. Options offered by Route 53, Cloud DNS, Cloudflare and others include **weighted** records (90 percent to A, 10 percent to B), **latency-based** or **geolocation** answers, and **failover** records that switch to a backup address when a health check fails. Its limits are caching and clients:

```bash
dig +noall +answer example.com A
# Output:
# example.com.		109	IN	A	172.66.147.243
# example.com.		109	IN	A	104.20.23.154
```

The second column is the **TTL**, the number of seconds a resolver may keep the answer, and the two rows are two addresses for one name. A resolver that already holds this answer will keep handing it out for up to that many seconds, so a failover that changes the DNS answer reaches users only as their caches expire, and some software ignores TTLs and holds a result for minutes or until restart (older Java versions cache lookups for a long time unless configured, and many libraries resolve once at start-up). So low TTLs (30 to 60 seconds) help, but DNS failover is measured in minutes rather than seconds.

**Choosing between them.**

| Failure to survive | Tool | Typical recovery |
|---|---|---|
| A load balancer or router box in one rack | VRRP (or a managed LB pair) | Seconds |
| A whole site or region, for stateless or short requests | Anycast | Seconds to a minute (BGP convergence) |
| A whole region, for a normal web app | DNS failover or global load balancer | Minutes (TTL and client caching) |
| One backend behind a balancer | Health checks plus retries | Seconds |

Global cloud load balancers (Google Cloud's global external Application Load Balancer, for example) combine the ideas: a single anycast IP at Google's edge, health checks, and traffic steering across regions, so the client never depends on DNS TTLs for failover.

> **Pitfall:** Split brain. If the link between two VRRP peers breaks while both are still healthy, both believe the other is dead and both claim the VIP. Duplicate IP address conflicts follow. Mitigate with redundant heartbeat paths, health checks that test the real service, and (for databases) a quorum or fencing mechanism so that only one node can ever write.

> **Tip:** Test failover on purpose. Stop the master, pull its network cable, fill its disk. A failover path you have never exercised usually turns out not to work. The same applies to backups, a theme the `secops` section returns to.

::: deeper
**Convergence time.** VRRP timers: advertisement interval 1 second by default and master-down time of roughly three intervals plus skew, so failover commonly takes 3 to 4 seconds unless you tune the interval down (sub-second intervals exist in VRRPv3). BGP anycast withdrawal depends on routers, timers and route-propagation rules; it is often tens of seconds unless BFD (Bidirectional Forwarding Detection) is used to detect failure in under a second.

**ECMP and anycast inside a data centre.** Instead of VRRP pairs, large sites run several balancers that all announce the same VIP over BGP to the top-of-rack switches, which spread flows with ECMP. This is active-active at layer 3 with no single master, and a failed balancer is removed by a BGP withdrawal. It is how many software L4 balancers are deployed (for example Cloudflare's and GitHub's published designs, and Google Maglev).

**Health-checked DNS is not the same as a load balancer.** DNS hands out an address and is then out of the path. It cannot retry a failed request, drain connections or see load. Use DNS to pick a region and a balancer to pick a server.

**Stateful failover.** A stateless web tier fails over by just sending traffic elsewhere. Databases and caches need replication and a promotion step (primary and replica, or a consensus group with an elected leader). Failing over the network path before the data layer is ready moves users to a site that cannot serve them. Plan the order: data first, then traffic.

> **Interview:** "What is the difference between active-active and active-passive, and which is more available?" Active-passive keeps a standby that is idle until the active node fails, so capacity is wasted but the design is simple and the standby has full headroom. Active-active uses all nodes, which is more efficient and has no cold standby, but every node must be sized so that the survivors can carry the load of any failed one, and state must be shared. Availability depends on the implementation, not the label: an untested standby or an overloaded survivor both cause outages.

> **Interview:** "How does VRRP fail over, and how do clients learn about it?" The master sends advertisements; the backups take over when they miss several. The new master answers ARP for the virtual IP and sends a gratuitous ARP so switches and neighbours update their tables. Clients keep the same IP and only see a brief pause.

> **Interview:** "Why is DNS failover slow?" Because answers are cached by resolvers, operating systems, browsers and applications for the record's TTL or longer, so a change reaches clients only as their caches expire. Lower TTLs reduce the delay but raise DNS query load, and some clients ignore TTLs altogether.
:::

::: check
?? What does a gratuitous ARP do during a VRRP failover?
It tells everyone on the local network that the virtual IP is now at the new master's MAC address, so switches and neighbours update their tables and traffic flows to the new master immediately.

?? Why does anycast suit DNS better than a long database connection?
DNS queries are one packet each way, so it does not matter if a routing change sends the next query to another site. A long TCP connection carries state on one server, and a mid-connection reroute would send packets to a server that knows nothing about it.

?? Two active-active servers each run at 60 percent CPU. Are they highly available?
No, not for a single failure. If one server fails, the other has to carry 120 percent of its present load. Each server should stay under about 50 percent in normal operation for a pair, or you need more nodes (N+1 sizing).
:::

::: resources
- Spec: [RFC 5798: Virtual Router Redundancy Protocol version 3](https://www.rfc-editor.org/rfc/rfc5798) · the protocol, timers and the virtual MAC
- Docs: [keepalived documentation](https://keepalived.readthedocs.io/en/latest/) · configuration reference with VRRP and health scripts
- Article: [What is anycast? (Cloudflare Learning Center)](https://www.cloudflare.com/learning/cdn/glossary/anycast-network/) · how one address is announced from many places
- Docs: [Cloud DNS routing policies overview (Google Cloud)](https://cloud.google.com/dns/docs/routing-policies-overview) · weighted, geolocation and failover answers
- Blog: [Unimog: Cloudflare's edge load balancer](https://blog.cloudflare.com/unimog-cloudflares-edge-load-balancer/) · an engineering write-up of L4 balancing on anycast edges
- Video: [Meet keepalived: high availability and load balancing in one (Techno Tim)](https://www.youtube.com/watch?v=hPfk0qd4xEY) · a practical VRRP setup
- Video: [What is BGP anycast? (NetActuate)](https://www.youtube.com/watch?v=u9S5e71hoWg) · short explainer of how anycast routing works
:::

### Service discovery and service meshes

::: plain
In a big office people move desks every day, so you cannot memorise where anyone sits. **Service discovery** is the staff directory at reception: you ask for "accounts" and are told which desk the team is at right now. A **service mesh** goes further. It gives every employee a bodyguard-secretary (a small proxy) who makes their calls, checks the ID badge of whoever calls back, retries busy lines and keeps a call log, so the employees only have to do their own work.
:::

**The problem.** In a fixed data centre a database lived at `10.0.0.5` for years. In containers and autoscaling groups, instances appear and disappear in minutes with new addresses each time. A service that wants to call `payments` needs to learn, continuously, the current list of healthy addresses. That is **service discovery**. There are two styles:

- **Client-side discovery**: the client asks a **registry** (Consul, etcd, ZooKeeper, Eureka) for the list and balances itself. Fast and flexible, but every client needs the logic.
- **Server-side discovery**: the client calls a stable name or virtual IP, and a balancer or proxy handles the rest. Simpler for clients. Kubernetes Services and cloud load balancers work this way.

**DNS as the registry.** The most common interface is plain DNS, because every program already speaks it. Three real examples:

- **Docker** runs an embedded DNS server at `127.0.0.11` for containers on a user-defined network. You can see it work with two throwaway Linux containers (the image is the local `kindest/node` one, which has `getent`):

```bash
docker network create netinfra_net
docker run -d --rm --name netinfra_a --network netinfra_net --entrypoint sleep <image> 60
docker run --rm --network netinfra_net --entrypoint sh <image> -c 'cat /etc/resolv.conf | grep nameserver; getent hosts netinfra_a'
# Output:
# nameserver 127.0.0.11
# 172.22.0.2      netinfra_a
```

A container looked up another container by name and got its current address. If you restart `netinfra_a` and it gets a new address, the same name still works, and several containers started with the same `--network-alias` are returned together: two containers that both carried the alias `web` made `getent ahosts web` list both addresses (`172.22.0.2` and `172.22.0.3`), so the name behaves like a tiny round-robin group. (Clean up afterwards with `docker rm -f netinfra_a` and `docker network rm netinfra_net`.)

- **Kubernetes** gives every Service a DNS name of the form `<service>.<namespace>.svc.cluster.local`, answered by CoreDNS. A normal Service has a stable virtual IP (ClusterIP) that `kube-proxy` or the CNI plugin spreads across the healthy pods. A **headless** Service (no ClusterIP) returns the pod addresses directly, which is what StatefulSets such as Kafka brokers use so clients can reach each broker by its own name.
- **Consul** offers DNS (`web.service.consul`, by default on port 8600) and an HTTP API, and runs health checks so unhealthy instances drop out of the answers.

> **Pitfall:** DNS caching hides changes. A client that resolves once at start-up, or a JVM with a long DNS cache, keeps calling a pod that no longer exists. Set sensible TTLs and check your client library's caching. In Kubernetes, pods also get `ndots:5` in `/etc/resolv.conf` by default, so a lookup of `api.example.com` (two dots) is tried with each search suffix first, producing several wasted queries. Use a trailing dot (`api.example.com.`) or lower `ndots` for chatty services.

**Service mesh: a proxy next to every service.** A **service mesh** moves the networking work that every microservice needs (retries, timeouts, load balancing, encryption, authentication, metrics, tracing) out of application code into proxies. The classic design puts a **sidecar** proxy, usually Envoy, in every pod. All traffic in and out of the application goes through it. A **control plane** (Istio's `istiod`, Linkerd's control plane, Consul) pushes configuration, routes and certificates to the sidecars over APIs such as xDS. The application just calls `http://payments` and the mesh does the rest.

[[fig:netinfra_mesh]]

What a mesh gives you:

| Feature | Meaning |
|---|---|
| **mTLS** | Every service-to-service connection is encrypted and both sides prove identity |
| **Identity** | Each workload gets a certificate with a name (for example a SPIFFE ID such as `spiffe://cluster/ns/shop/sa/payments`) |
| **Authorisation** | "Only `checkout` may call `POST /charge` on `payments`" |
| **Traffic control** | Retries, timeouts, circuit breaking, canary splits (5 percent to v2), fault injection |
| **Observability** | Uniform request rates, latencies and traces without changing the apps |

**Mutual TLS in practice.** In ordinary TLS only the server proves its identity with a certificate. In **mutual TLS** the client also presents a certificate, and the server accepts it only if it is signed by a certificate authority (CA) it trusts. Below, a private CA signs a certificate for an `orders` server and one for a `payments` client, and OpenSSL's `s_server` requires a client certificate. Python's `ssl` module plays three clients: one with no certificate, one with a good certificate and one with a self-signed certificate of its own. The certificates were made with `openssl req` and `openssl x509 -req` (the CA as a private CA, the leaf certificates with `subjectAltName`, `authorityKeyIdentifier` and the right `extendedKeyUsage`); the server was started with:

```bash
openssl s_server -accept 9444 -cert orders.pem -key orders.key \
    -CAfile ca.pem -Verify 1 -verify_return_error -www
```

```python
def call(cert=None, key=None):
    ctx = ssl.create_default_context(cafile="ca.pem")         # trust only our private CA
    if cert: ctx.load_cert_chain(cert, key)                   # present a client certificate
    try:
        with socket.create_connection(("127.0.0.1", 9444)) as raw, \
             ctx.wrap_socket(raw, server_hostname="localhost") as tls:
            tls.sendall(b"GET / HTTP/1.0\r\n\r\n")
            return "connected (" + tls.version() + "), server replied: " + tls.recv(20).decode(errors="replace").splitlines()[0]
    except (ssl.SSLError, ConnectionError) as e:
        return "refused: " + type(e).__name__ + ": " + str(e)
print("no client certificate :", call())
print("certificate from our CA:", call("client.pem", "client.key"))
print("self-signed rogue cert :", call("rogue.pem", "rogue.key"))
# Output:
# no client certificate : refused: SSLError: [SSL: TLSV13_ALERT_CERTIFICATE_REQUIRED] tlsv13 alert certificate required (_ssl.c:3043)
# certificate from our CA: connected (TLSv1.3), server replied: HTTP/1.0 200 ok
# self-signed rogue cert : refused: SSLError: [SSL: TLSV1_ALERT_UNKNOWN_CA] tlsv1 alert unknown ca (_ssl.c:3043)
```

Only the holder of a certificate signed by the mesh's CA gets through, and the server learns which service it is talking to from the certificate, not from an IP address that could be spoofed or reused. A real mesh automates exactly this: it issues short-lived certificates to each workload and rotates them, often every day or faster. Note one detail from my run: without `-verify_return_error`, OpenSSL's `s_server` accepted the self-signed rogue certificate and still answered, because by default it only logs a verification failure. The same care applies to your own servers: check that "request a client certificate" really means "reject bad ones".

> **Tip:** Start with discovery and good timeouts. A mesh adds a proxy hop, a control plane and many new failure modes. It pays off when you have many services and want uniform mTLS, policy and telemetry; for a handful of services, an ordinary load balancer and libraries are simpler.

::: deeper
**Sidecar versus sidecar-less.** Sidecars cost CPU and memory per pod, add latency to every call (a few milliseconds at worst), and make upgrades awkward because each pod must restart to pick up a new proxy version. Istio's **ambient mode** splits the work: a per-node L4 agent called `ztunnel` provides mTLS and simple authorisation, and optional **waypoint** proxies add layer 7 features per namespace or service. Istio announced ambient mode as generally available in version 1.24 (November 2024). Cilium takes another route with eBPF in the kernel and per-node Envoy. Linkerd keeps a lightweight sidecar written in Rust. Sidecars remain supported; the choice is about overhead versus isolation and maturity.

**How discovery data reaches a proxy.** Envoy's **xDS** APIs are a streaming protocol: the control plane watches the Kubernetes API (or Consul), computes listeners, routes, clusters and endpoints, and pushes updates so the proxy never reloads. This is the mechanism behind "the mesh knows the moment a pod is ready".

**Discovery versus configuration versus health.** Keep the three ideas apart. Discovery lists instances. Health says which of them should receive traffic (Kubernetes readiness probes, Consul checks). Configuration says what to do with traffic (routes, policies). Bugs such as "traffic goes to a pod that is still starting" come from mixing up liveness ("restart me if I am stuck") and readiness ("send me traffic now").

**Zero trust inside the cluster.** The old model trusted anything inside the network perimeter. mTLS with per-workload identity and authorisation policies replaces "it came from a private IP" with "it proved it is `checkout`", which limits what an attacker can do after compromising one pod. The `netsecdef` section picks this up as zero-trust design.

> **Interview:** "What is a service mesh and when would you not use one?" A mesh is a set of proxies (sidecars or per-node agents) plus a control plane that handles service-to-service traffic: mTLS, retries, timeouts, routing, policy and telemetry, without changing application code. Avoid it when you have few services, a small team or strict latency and resource budgets, because it adds operational complexity and a new failure domain.

> **Interview:** "How does a pod find another service in Kubernetes?" Through DNS. The Service name `payments.shop.svc.cluster.local` (or just `payments` from the same namespace) resolves through CoreDNS to the Service's ClusterIP. The node's proxy rules (kube-proxy or the CNI) then spread connections over the ready pods behind it. A headless Service returns the pod IPs directly.

> **Interview:** "What does mTLS add over TLS?" In TLS the client checks the server's certificate. In mTLS the server also requires and verifies a client certificate, so both sides authenticate cryptographically. It lets a service identify the calling service reliably, which is the basis for service-to-service authorisation.
:::

::: check
?? Why does a Kubernetes headless Service exist?
It returns the individual pod addresses instead of one virtual IP, so clients can reach a specific instance. StatefulSets like database or Kafka clusters use it because each member has its own identity.

?? In one sentence, what is the difference between the mesh data plane and control plane?
The data plane is the proxies that carry the traffic; the control plane is the component that tells them where services are, what the routes and policies are, and which certificates to use.

?? A pod keeps calling an address that no longer exists. Name two possible causes.
A DNS answer cached for too long, in the client library or the runtime (for example a long JVM DNS cache), or a client that resolved the name once at start-up and kept the connection or address; a missing readiness probe can also keep a dead or not-yet-ready pod in the endpoints.
:::

::: resources
- Docs: [Kubernetes: DNS for Services and Pods](https://kubernetes.io/docs/concepts/services-networking/dns-pod-service/) · the name formats, search domains and headless services
- Docs: [Consul: service discovery](https://developer.hashicorp.com/consul/docs/concepts/service-discovery) · registry, health checks and the DNS interface
- Docs: [Istio ambient mode overview](https://istio.io/latest/docs/ambient/overview/) · ztunnel and waypoint proxies
- Article: [Istio ambient mode reaches general availability in 1.24](https://istio.io/latest/blog/2024/ambient-reaches-ga/) · why sidecars were split up, from the project
- Spec: [SPIFFE: secure production identity framework](https://spiffe.io/docs/latest/spiffe-about/overview/) · the identity standard behind mesh workload certificates
- Video: [Istio and service mesh, simply explained in 15 minutes (TechWorld with Nana)](https://www.youtube.com/watch?v=16fgzklcF7Y) · sidecars, control plane and traffic rules
- Video: [Kubernetes service discovery and load balancing (That DevOps Guy)](https://www.youtube.com/watch?v=hiiiGLnPdq4) · Services, endpoints and DNS in a cluster
:::

## Connecting networks

The first group was about getting requests into a system. This one is about joining networks: your laptop to the office, the office to a cloud account, one container host to another, one data centre to a branch. The techniques look different but share one trick. Take a packet that is meant for a private network, wrap it inside an ordinary packet that the public network knows how to deliver, and unwrap it at the far end. VPNs add encryption to that wrapping; overlay networks add it so that containers can think they share one flat network; SSH tunnels do it for a single TCP port.

Every wrapper costs bytes, and packets have a fixed maximum size. You will meet that cost in every topic of this group, so keep the number 1500 (the usual Ethernet MTU) in mind.

### VPNs: site-to-site, remote access, IPsec and WireGuard

::: plain
A VPN (virtual private network) is a private tunnel dug under a public road. Cars on the road can see that a tunnel entrance exists, but they cannot see what drives through it, and the tunnel only opens for people with the right key. A **site-to-site** VPN links two buildings with a permanent tunnel between their gatehouses. A **remote-access** VPN lets one traveller dig a tunnel from a hotel room back to the office.
:::

**What it is and why it exists.** A **VPN** creates an encrypted, authenticated link across an untrusted network (normally the internet) so that remote machines can behave as if they were on one private network. It provides **confidentiality** (nobody on the path reads the traffic), **integrity** (nobody alters it undetected) and **authentication** (you know who is at the other end). Organisations use it to reach private servers, to join a branch office to headquarters, and to connect an on-premises network to a cloud virtual private cloud (VPC).

| | Site-to-site | Remote access |
|---|---|---|
| Joins | Two networks (gateway to gateway) | One device to one network |
| Who sets it up | Network team, once | Each user's device, on demand |
| Typical tunnel | IPsec between two firewalls, or a cloud VPN gateway | WireGuard, OpenVPN, IPsec/IKEv2 or a vendor client |
| Traffic | All traffic between the two address ranges | Whatever the client sends through it |
| Example | Office `10.10.0.0/16` to a cloud VPC `10.20.0.0/16` | A laptop reaching the internal wiki |

**IPsec.** **IPsec** is the long-standing standard suite, built into routers, firewalls and operating systems, and the protocol behind most cloud VPN gateways. It has two parts:

1. **IKE** (Internet Key Exchange, version 2 in RFC 7296) runs over UDP port 500 (or 4500 when it has to cross NAT). The two ends authenticate each other with a pre-shared key or certificates, agree on algorithms, and derive session keys. The result is a **security association** (SA).
2. **ESP** (Encapsulating Security Payload, IP protocol number 50, RFC 4303) carries the data: it encrypts and authenticates each packet. When NAT is in the path, ESP is wrapped in UDP port 4500 (NAT traversal).

In **tunnel mode** the whole original IP packet is encrypted and given a new outer IP header, so it suits gateway-to-gateway links. In **transport mode** only the payload is protected and the original header stays, which is used between two hosts. IPsec tunnels come in two configuration styles: **policy-based** (a rule says "traffic from A to B goes into the tunnel") and **route-based** (the tunnel is a virtual interface and normal routing decides, which works better with dynamic routing such as BGP over the tunnel). Cloud VPNs such as Google Cloud HA VPN use route-based IPsec with two tunnels for redundancy; check the provider's documentation for the current availability commitment.

**WireGuard.** **WireGuard** is a newer, much smaller design, and it is part of the Linux kernel (merged in version 5.6). There is no negotiation of algorithms and no long list of options. Each machine has a key pair, and configuration says "this public key may send from these addresses". It uses Curve25519 for key exchange, ChaCha20-Poly1305 for encryption and BLAKE2s for hashing, over UDP (51820 is the conventional port). It stays silent until there is traffic, handles roaming (your laptop can change networks and the tunnel carries on), and the core is only a few thousand lines of code, which makes it far easier to audit than IPsec. A two-machine set-up looks like this (documented, not run here: `wg` is not installed on the author's machine, and keys come from `wg genkey`):

```ini
# Server: /etc/wireguard/wg0.conf                 (not run on the author's machine)
[Interface]
Address    = 10.8.0.1/24
ListenPort = 51820
PrivateKey = <server private key>                 # wg genkey

[Peer]                                            # the laptop
PublicKey  = <laptop public key>                  # wg pubkey < laptop.key
AllowedIPs = 10.8.0.2/32                          # it may only use this address

# Laptop: /etc/wireguard/wg0.conf
[Interface]
Address    = 10.8.0.2/24
PrivateKey = <laptop private key>

[Peer]                                            # the server
PublicKey  = <server public key>
Endpoint   = vpn.example.com:51820
AllowedIPs = 10.8.0.0/24, 10.20.0.0/16            # split tunnel: only these ranges use the VPN
PersistentKeepalive = 25                          # keeps a NAT mapping open
```

`AllowedIPs` does two jobs at once. On the sending side it is a routing table ("packets for these ranges go to this peer"). On the receiving side it is an access list ("a packet from this peer is accepted only if its source address is in this list"). You bring the tunnel up with `wg-quick up wg0` and inspect it with `wg show`.

| | IPsec (IKEv2 + ESP) | WireGuard |
|---|---|---|
| Transport | IP protocol 50, UDP 500 and 4500 | One UDP port |
| Setup | Many options; interoperable across vendors | A few lines; same tool on both ends |
| Crypto agility | Negotiates among many algorithms | One fixed modern suite (new versions replace it) |
| Where | Firewalls, routers, cloud VPN gateways | Linux, macOS, Windows, mobile, many cloud and mesh-VPN products |
| Strength | Universal support, hardware offload, mature policy | Simplicity, speed, easy roaming |

**Split versus full tunnelling.** With a **full tunnel** the client sends all its traffic through the VPN (`AllowedIPs = 0.0.0.0/0`). The company can inspect and filter everything, but the user's video calls and downloads also use the company link. With **split tunnelling** only traffic for the company's address ranges goes through the VPN and the rest goes straight out. It saves bandwidth and is quicker, but the device is on the internet and on the corporate network at once, so a compromised laptop becomes a bridge, and the DNS settings need care (a "split DNS" sends only company names to the internal resolver).

**MTU: the VPN tax.** A tunnel adds headers. A normal path carries 1500 bytes of IP packet, so the original packet plus the tunnel headers must still fit in 1500 bytes, or the inner packet has to shrink. `wg-quick` picks a default tunnel MTU of 1420 for a 1500-byte path (WireGuard adds 60 bytes over IPv4 or 80 over IPv6), and IPsec's overhead depends on the cipher and mode, commonly 50 to 80 bytes. If a full-size packet does not fit, the sender needs an ICMP "fragmentation needed" message to learn the smaller size (**path MTU discovery**). When firewalls block that ICMP, the symptom is famous: small requests work, the TCP handshake works, and big downloads or TLS handshakes hang. The usual cure is to lower the MTU on the tunnel interface, or to clamp the TCP **MSS** (maximum segment size, the largest TCP payload a host will send) on the gateway. Here is the clamp rule on Linux, which I loaded in a throwaway container that had the `NET_ADMIN` capability:

```bash
iptables -t mangle -A FORWARD -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu
iptables -t mangle -S FORWARD
# Output:
# -P FORWARD ACCEPT
# -A FORWARD -p tcp -m tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu
```

The rule rewrites the MSS option in the SYN packets that cross the gateway, so both ends agree on segments that will fit through the tunnel.

> **Pitfall:** "The VPN connects but some sites hang." First suspect MTU. Test with a ping of a known size and the "do not fragment" flag (`ping -D -s 1372 host` on macOS, `ping -M do -s 1372 host` on Linux), lower the size until it passes, and set the MTU or MSS accordingly.

> **Tip:** Treat a VPN as network access, not as a security boundary. A user on VPN is still a user on a possibly infected device. Give VPN users the minimum routes and access they need, require multi-factor authentication, and log connections. The `netsecdef` section covers zero-trust access, which replaces "on the VPN means trusted".

::: deeper
**IPsec details interviewers ask about.** IKE has two phases in spirit: the first authenticates peers and sets up a protected channel (the IKE SA); the second creates the child SAs that protect data. In IKEv1 these were "Phase 1 and Phase 2" (main or aggressive mode, then quick mode), and many vendor screens still use those words. **Perfect forward secrecy** (PFS) means each rekey runs a new Diffie-Hellman exchange, so that stealing a long-term key later does not reveal past traffic. **Dead peer detection** notices a silent peer and tears the SA down. IKEv2 is the modern choice; IKEv1 is obsolete.

**WireGuard's handshake.** It is based on the Noise protocol framework (pattern IK): the initiator already knows the responder's public key, a single round trip establishes session keys, and keys are replaced every few minutes. It does not reply to packets that fail authentication, so a port scan finds nothing. It ships the identity of peers as public keys and leaves key distribution to you or to a tool on top.

**Mesh VPNs and the managed layer.** Tools such as Tailscale and NetBird build on WireGuard and add identity, coordination and NAT traversal, so that devices connect directly to each other instead of through one hub. They are a practical way to reach a home lab or a private cloud from anywhere.

**TCP over TCP.** A VPN that carries TCP traffic inside a TCP connection (some older SSL VPN modes) can suffer from the two layers' retransmission timers fighting each other, making throughput collapse under loss. UDP-based tunnels such as WireGuard and IKE with ESP avoid it.

**Site-to-site design choices.** Use two tunnels to two different gateways. Run BGP over them so that routes appear and disappear with tunnel health, rather than static routes. Avoid overlapping address ranges on the two sides (`10.0.0.0/16` on both is a classic problem; it is why planning CIDR blocks early matters in the `ip` section). Decide who initiates, and what happens when a tunnel flaps.

> **Interview:** "IPsec or WireGuard?" IPsec is the standard for site-to-site links with firewalls and cloud gateways, because it is supported everywhere and interoperates across vendors. WireGuard is simpler, faster and easier to audit, and is a good fit for remote access and for linking Linux hosts. Pick by what both ends support and who has to operate it; the security level of either is good when configured properly.

> **Interview:** "A VPN is up, ping works, but HTTPS pages hang. What is wrong?" Probably a path MTU problem: large packets do not fit through the tunnel and the ICMP messages that should tell the sender are blocked. Lower the tunnel MTU or clamp the TCP MSS, and check that ICMP fragmentation-needed messages are allowed.

> **Interview:** "What is split tunnelling and what is its risk?" Only traffic for corporate ranges goes through the VPN while everything else uses the local internet connection. It saves bandwidth, but the device sits on two networks at once, so malware on the laptop could reach the corporate network, and the company cannot filter the non-VPN traffic.
:::

::: check
?? What are the two main protocols inside an IPsec VPN, and what does each do?
IKE authenticates the peers and negotiates keys and algorithms over UDP 500 or 4500. ESP (IP protocol 50) then encrypts and authenticates the data packets using the keys IKE produced.

?? What does `AllowedIPs` do in a WireGuard peer section?
It is both a routing table (packets for these addresses are sent to this peer) and an access list (packets from this peer are accepted only if their source address matches).

?? Why does a VPN lower the usable MTU?
The tunnel adds its own headers (and for ESP also padding and an integrity tag) to every packet. The result must still fit in the physical link's 1500 bytes, so the inner packets have to be smaller.
:::

::: resources
- Docs: [WireGuard quick start](https://www.wireguard.com/quickstart/) · keys, configuration and `wg-quick` from the project
- Docs: [WireGuard protocol and cryptography](https://www.wireguard.com/protocol/) · the handshake and crypto choices explained briefly
- Spec: [RFC 7296: Internet Key Exchange Protocol version 2](https://www.rfc-editor.org/rfc/rfc7296) · the IKEv2 standard
- Docs: [Cloud VPN overview (Google Cloud)](https://cloud.google.com/network-connectivity/docs/vpn/concepts/overview) · HA VPN and classic VPN, tunnels and routing
- Article: [What is a VPN? (Cloudflare Learning Center)](https://www.cloudflare.com/learning/access-management/what-is-a-vpn/) · plain explanation of the purpose and the limits
- Video: [IPsec explained (PowerCert Animated Videos)](https://www.youtube.com/watch?v=xTH1ZA_qUvA) · tunnel and transport mode, IKE and ESP in animation
- Video: [WireGuard: next generation secure network tunnel (Black Hat)](https://www.youtube.com/watch?v=88GyLoZbDNw) · the design talk on why WireGuard is built the way it is
:::

### Tunnelling and overlays: GRE, VXLAN and SSH tunnels

::: plain
A tunnel is like posting a letter inside another envelope. The inner envelope has the real addresses (a private office), but the post office only understands the outer envelope, which is addressed to the sorting depot at the far end. The depot opens the outer envelope and delivers the inner one. An **overlay network** is a whole postal system built this way on top of another: the containers think they share one big office, while the real post is being carried between hosts in outer envelopes.
:::

**The idea.** **Encapsulation** puts one packet inside another. The network between the two ends (the **underlay**) only sees the outer headers, and the **overlay** is the virtual network made of the inner packets. Three kinds of tunnel are worth knowing, because each appears in everyday tools.

**GRE** (Generic Routing Encapsulation, RFC 2784, IP protocol 47) is the simplest: it puts any packet inside an IP packet with a 4-byte GRE header. It has no encryption, which is why it is often combined with IPsec when confidentiality is needed. Used for router-to-router links and some cloud connectivity.

**VXLAN** (Virtual eXtensible LAN, RFC 7348) carries whole **Ethernet frames** inside UDP packets (destination port 4789). A 24-bit **VNI** (VXLAN network identifier) names the virtual network, so there can be about 16 million separate overlays instead of the 4,094 of VLANs. Cloud platforms and container networks use it to make hosts in different places look as if they share one layer 2 segment. Kubernetes network plugins such as Flannel (VXLAN mode), Calico (VXLAN or IP-in-IP mode) and Cilium use tunnels like it, and Docker's overlay network driver uses VXLAN. **Geneve** (RFC 8926) is a more flexible relative used by OVN and several cloud stacks.

[[fig:netinfra_vxlan]]

**Build a real VXLAN.** Two throwaway Linux containers on a Docker network play two hosts. Each gets a VXLAN device with VNI 42 pointing at the other's address, and an overlay address in `10.99.0.0/24`. Then the first container makes an HTTPS request across the overlay to a tiny `openssl s_server` running in the second. The containers had the `NET_ADMIN` capability. The underlay addresses here were `172.22.0.3` and `172.22.0.2`.

```bash
# in container A (underlay 172.22.0.3); container B is the mirror image
ip link add vxlan42 type vxlan id 42 dstport 4789 remote 172.22.0.2 dev eth0
ip addr add 10.99.0.1/24 dev vxlan42
ip link set vxlan42 up

ip -d link show vxlan42 | head -3
# Output:
# 3: vxlan42: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1450 qdisc noqueue state UNKNOWN mode DEFAULT group default qlen 1000
#     link/ether 66:2f:2b:cb:bd:51 brd ff:ff:ff:ff:ff:ff promiscuity 0 allmulti 0 minmtu 68 maxmtu 65535
#     vxlan id 42 remote 172.22.0.2 dev eth0 srcport 0 0 dstport 4789 ttl auto ageing 300 addrgenmode eui64 (line shortened)

curl -sk -m 5 -o /dev/null -w 'overlay curl: %{http_code} via %{remote_ip}\n' https://10.99.0.2:8443/
ip route get 10.99.0.2
# Output:
# overlay curl: 200 via 10.99.0.2
# 10.99.0.2 dev vxlan42 src 10.99.0.1 uid 0
#     cache
```

Three things to read here. The kernel set the VXLAN device's MTU to **1450** by itself, because the underlay `eth0` has MTU 1500 and VXLAN adds 50 bytes (outer IPv4 header 20, UDP 8, VXLAN 8 and the inner Ethernet header 14). The request to `10.99.0.2` reached the server in the other container and got `200`, and `ip route get` confirms that the route used the tunnel device. The packets that really crossed the Docker network were UDP datagrams from `172.22.0.3` to `172.22.0.2` on port 4789.

GRE is just as quick to create. On the same pair (underlay `172.22.0.3` to `172.22.0.2`):

```bash
ip link add gre1 type gre local 172.22.0.3 remote 172.22.0.2
ip link set gre1 up
ip link show gre1 | head -1
# Output:
# 7: gre1@NONE: <POINTOPOINT,NOARP,UP,LOWER_UP> mtu 1476 qdisc noqueue state UNKNOWN mode DEFAULT group default qlen 1000
```

The GRE MTU is **1476**: 1500 minus a 20-byte outer IP header and the 4-byte GRE header. One more observation from the same session: when I then lowered `eth0`'s MTU to 1400, the existing `vxlan42` device still showed 1450. The overlay MTU is chosen when the device is created and does not follow later underlay changes, so an overlay MTU bigger than the underlay allows is a real way to get the same "small packets work, big ones hang" fault as in the VPN topic.

> **Pitfall:** Overlay MTU mismatch in container platforms. A Kubernetes cluster whose pod MTU is 1500 on top of a VXLAN overlay over a 1500 underlay will drop or fragment full-size packets. The CNI plugin must be told the underlay MTU (or it must detect it), and cloud networks with a lower MTU (some use 1460 or 8896 jumbo settings) need matching values. Symptoms are stalled large transfers between pods on different nodes while pods on the same node work.

**SSH tunnels.** SSH can carry other TCP connections over its encrypted channel. Three forms cover most needs. I ran all of them on my own machine against a throwaway `sshd` on port 2222 listening on `127.0.0.1` and authenticated with a key made for the test, with a "private" Python web page on `127.0.0.1:9301` standing in for a service that is only reachable from the server side:

```bash
# Local forward: a port on MY side leads to a host:port as seen from the SERVER
ssh -p 2222 -f -N -L 9302:127.0.0.1:9301 127.0.0.1
curl -s http://127.0.0.1:9302/
# Output:
# private admin page

# Dynamic forward: a local SOCKS proxy; each connection goes out from the server's side
ssh -p 2222 -f -N -D 1081 127.0.0.1
curl -s --socks5-hostname 127.0.0.1:1081 http://127.0.0.1:9301/
# Output:
# private admin page

# Remote forward: a port on the SERVER's side leads back to something on MY side
ssh -p 2222 -f -N -R 9303:127.0.0.1:9301 127.0.0.1
curl -s http://127.0.0.1:9303/
# Output:
# private admin page
```

(`-f` sends ssh to the background after authentication and `-N` means "run no remote command, just forward".) After the first command, `netstat -an -p tcp | grep '\.9302 '` showed a listener on `127.0.0.1.9302` (and on `::1`), so by default the forwarded port is reachable only from your own machine. In real use the host after `-L` is something the server can reach, such as `db.internal:5432`, while your laptop cannot. The same three flags reach a private database through a bastion, expose a dashboard to a colleague, or send a browser's traffic out through a remote network.

A **jump host** is another SSH feature: `ssh -J bastion target` (or `ProxyJump bastion` in `~/.ssh/config`) opens a connection to `target` through `bastion`, with the end-to-end encryption still between you and `target`. It needs two machines, so I could not demonstrate it on one: when I tried to use my single test server as both hops, ssh refused with "jumphost loop via 127.0.0.1", which is the loop detection doing its job.

::: deeper
**Where overlays live in container platforms.** Docker's default bridge and Kubernetes pod networks are built from the same parts: a **veth pair** (a virtual cable) from each container to a Linux **bridge** or to the kernel's routing table on the host, plus either plain routing (Calico in BGP mode, cloud VPC routes) or an encapsulating overlay (VXLAN, IP-in-IP, Geneve) between hosts when the underlay does not know the pod addresses. Routed designs avoid the tunnel overhead; overlays work anywhere. The `cloudnet` section goes deeper on these.

**How VXLAN finds the other end.** My demo named the remote address by hand. Real systems either use a **multicast group** (old style), or a **control plane** that distributes the table of "this MAC address lives behind that host" (Kubernetes CNI plugins, EVPN with BGP in data-centre fabrics). Without a control plane, flooding unknown destinations to all hosts does not scale.

**Encapsulation and hashing.** Switches spread flows by hashing the outer headers. VXLAN therefore derives the outer UDP **source port** from a hash of the inner flow, so that different inner connections take different paths and one link is not overloaded. The fixed destination port 4789 identifies the protocol. (My `ip -d link show` output has `srcport 0 0`, the Linux default meaning "pick the source port range automatically".)

**Checksums and offload.** Tunnelled traffic can defeat the network card's offloads unless the card understands the encapsulation, which is one reason overlays can have lower throughput than routed networks on older hardware.

**SSH tunnel security.** `GatewayPorts` on the server controls whether a remote-forwarded port is reachable by other machines or only by the server itself (the default is local only). `AllowTcpForwarding no` on a server switches tunnelling off. A user who may forward ports can turn a bastion into a door to anything the bastion can reach, so limit forwarding to the bastion role and log it. Also avoid running long tunnels with no monitoring: use `autossh` or a systemd unit, or better a proper VPN or identity-aware proxy.

> **Interview:** "What is VXLAN and why does it exist?" VXLAN tunnels Ethernet frames over UDP (port 4789) with a 24-bit VNI identifying the virtual network. It lets virtual machines and containers on different hosts share a layer 2 segment over a routed IP network, and gives about 16 million segments, far beyond VLAN's 4,094. It adds 50 bytes of overhead, so the inner MTU drops to 1450 on a 1500 underlay.

> **Interview:** "What is the difference between `ssh -L` and `ssh -R`?" `-L` listens locally and forwards connections to a destination reachable from the server (local to remote). `-R` listens on the server and forwards connections back to a destination reachable from your side (remote to local). `-D` creates a local SOCKS proxy that sends traffic out through the server.

> **Interview:** "Pods on the same node talk fine but cross-node transfers of large files stall. Why?" Suspect an MTU mismatch on the overlay. Full-size pod packets plus the encapsulation header exceed the node's link MTU, and fragments or ICMP messages are dropped. Set the CNI MTU to the underlay MTU minus the overlay overhead.
:::

::: check
?? How many bytes does VXLAN add, and what MTU does the inner network get on a 1500-byte underlay?
50 bytes (outer IP 20, UDP 8, VXLAN 8, inner Ethernet header 14), so the inner MTU is 1450. That was the value the kernel chose in the demonstration above.

?? You run `ssh -L 5433:db.internal:5432 bastion`. Where do you connect and what does the database see?
You connect your client to `localhost:5433`. The traffic travels through the encrypted SSH connection to the bastion, which opens the connection to `db.internal:5432`, so the database sees the bastion as the client.

?? Why does GRE alone not protect your data?
GRE only encapsulates; it has no encryption or authentication. To protect the contents you wrap it in IPsec or use a different encrypted tunnel.
:::

::: resources
- Spec: [RFC 7348: VXLAN](https://www.rfc-editor.org/rfc/rfc7348) · the frame format, VNI and the UDP port
- Docs: [ip-link(8): virtual link types (man7.org)](https://man7.org/linux/man-pages/man8/ip-link.8.html) · `vxlan`, `gre`, `veth`, `bridge` options on Linux
- Docs: [ssh(1) manual (OpenBSD)](https://man.openbsd.org/ssh) · `-L`, `-R`, `-D` and `-J` from the source
- Article: [SSH tunnelling: examples and use cases (SSH Academy)](https://www.ssh.com/academy/ssh/tunneling-example) · local, remote and dynamic forwarding with diagrams
- Blog: [Linux network namespaces and virtual interfaces (Julia Evans)](https://jvns.ca/blog/2016/12/22/container-networking/) · container networking from the ground up
- Video: [SSH tunnelling, local and remote port forwarding by example (Hussein Nasser)](https://www.youtube.com/watch?v=N8f5zv9UUMI) · the three forwarding forms demonstrated
- Video: [VXLAN basics explained (GuiNet)](https://www.youtube.com/watch?v=bFgmwWEv3qI) · the encapsulation and VNI in diagrams
:::

### WAN technologies: MPLS, SD-WAN, leased lines and the move to the cloud

::: plain
A wide area network (WAN) is the road system between your buildings. A **leased line** is a private road that only you use: reliable, expensive, and built to order. **MPLS** is a private lane on the carrier's motorway: the carrier guarantees the lane for you and labels your lorries so they never take a wrong turn. **SD-WAN** is a smart dispatcher that uses whatever roads exist (cheap broadband, 5G, the leased lane) and moves each delivery to the best one minute by minute. And more and more, the destination is not your own building but a cloud, so the road you want goes straight to the cloud's door.
:::

**What a WAN is for.** A **LAN** is the network inside a building. A **WAN** connects sites that are far apart: branch offices, stores, factories, data centres and now clouds. The design question has always been the same: how do you connect sites with a given level of reliability, speed and security at a cost the business accepts?

**The main options.**

| Option | What it is | Strengths | Weaknesses | Typical use |
|---|---|---|---|---|
| **Leased line** (dedicated circuit) | A private point-to-point link from a carrier, fixed bandwidth | Predictable latency, no sharing, high availability commitments | Slow to order (weeks to months), costly, one path only | Data centre to data centre, large sites |
| **MPLS** | A carrier's private IP network where packets carry short **labels** and follow pre-set paths (LSPs); each customer gets an isolated virtual network (an L3VPN) | Quality of service classes, SLAs, private (not on the internet) | Expensive per megabit, carrier-dependent, slow to provision, poor for cloud access (traffic is often hauled to a hub first) | Enterprises with many sites and voice or critical apps |
| **Internet VPN** | IPsec or WireGuard tunnels over ordinary broadband | Cheap, quick to set up | No guarantees, variable latency | Small branches, backup paths |
| **SD-WAN** | Overlay tunnels over any mix of links, managed from one central controller that measures each link and steers each application to the best path | Use cheap broadband plus one good link, central policy and visibility, fast rollout | Another vendor and controller; the internet part still has no SLA | Many branches, retail, cloud-first firms |
| **Cloud interconnect** | A private physical or partner link into a cloud provider (AWS Direct Connect, Azure ExpressRoute, Google Cloud Interconnect) | Stable latency, higher throughput, cheaper data egress in some cases | Setup and a monthly port cost; still needs redundancy | Moving big data sets, hybrid data platforms |

**How MPLS works in one paragraph.** At the edge of the carrier's network, a router looks at the destination IP address once and attaches a small **label** that identifies a pre-built path. Routers inside then forward by label only, swapping it at each hop, and the last router removes it. This lets carriers engineer paths, offer separate classes of traffic and keep many customers' networks separate on the same routers. MPLS is a carrier technology: you buy the service, you rarely run it.

**SD-WAN in one paragraph.** An SD-WAN device at each site builds encrypted tunnels (usually IPsec) over every available link, measures loss, delay and jitter on each, and applies policies such as "voice goes on the link with the lowest jitter, backups can use the cheap link, and Microsoft 365 goes straight to the internet, not back through head office". A central controller pushes the policy. The result is that branch networks can be built on broadband and 4G or 5G links, with the leased or MPLS circuit kept only where it is really needed.

**The move to the cloud changed the shape.** In the old hub-and-spoke design every branch sent everything to head office, which then sent the internet-bound part onwards. That made sense when applications lived in the data centre. When the applications are SaaS products or sit in cloud regions, it wastes bandwidth and adds delay. The shift is therefore to **local internet breakout** at each branch (with a security stack in the cloud, often called SASE, secure access service edge) and to private cloud interconnects for heavy flows such as data platform traffic. For a data engineer the practical result is that large data movements between on-premises and a cloud warehouse often use a dedicated interconnect or a VPN with BGP, and their speed and reliability depend on the link choice more than on the application.

**Choosing.** Ask five questions: how much bandwidth is needed; how much downtime can the business tolerate (which decides how many independent links and carriers); what latency and jitter do the applications require; where are the destinations (another site, SaaS or a cloud region); and what is the budget and timeline. A common answer for a mid-size firm: two internet links per site from different providers, SD-WAN across them, plus cloud interconnects at the two data centres that talk to the cloud.

> **Pitfall:** "Two links" that share a failure point. Two circuits from the same carrier often run in the same duct into the building and through the same exchange, so one digger cuts both. For real redundancy ask for **diverse paths**: different carriers, different entry points, different exchanges.

> **Tip:** Measure before you buy. Run `mtr`-style path tests and TCP throughput tests between the actual sites over the candidate links. Published bandwidth says little about latency, loss at peak hours, or how the path to your cloud region behaves. (You may not have `mtr` on a Mac; `traceroute` gives the path, and `curl -w` shows time to connect and time to first byte for an HTTP target.)

::: deeper
**Bandwidth-delay product.** A TCP connection can only have one **window** of unacknowledged data in flight, so the throughput of one flow is at most window divided by round-trip time. A 1 Gbit/s link with 100 ms round-trip time holds 1 Gbit/s x 0.1 s = 100 Mbit, about 12.5 MB, in flight, far more than a default window allows, so a single untuned transfer across continents is much slower than the link. Remedies: window scaling and autotuning (modern operating systems do this), many parallel streams (why bulk transfer tools open several), or a better-tuned protocol such as QUIC or a UDP-based accelerator. It explains "we bought a 10G link and the copy still runs at 200 Mbit/s".

**BGP over the WAN.** Carriers, clouds and larger enterprises exchange routes with BGP. For a cloud interconnect you usually run an eBGP session with the provider's router and advertise your prefixes; it decides which path is preferred (local preference, AS path length, MED) and lets the link fail over to a VPN backup when the primary disappears. Keep a standard pattern: primary interconnect preferred, VPN as backup with a worse preference, and monitored.

**SLAs and what they mean.** A carrier SLA such as "99.95 percent availability" usually measures the circuit, not your application, excludes scheduled maintenance, and pays a small credit when missed. Convert the percentage into minutes per month (see the capacity topic) and compare it with what the business needs.

**Security on WAN links.** Private links such as MPLS or a leased line are private in the sense of separated from other customers, not encrypted; the carrier can see the traffic. Regulated data therefore often runs encrypted (IPsec, MACsec between routers) even over private circuits. Cloud interconnects are not encrypted by default either.

**Where the market is going.** Many organisations now buy SD-WAN combined with cloud-delivered security as one SASE service, and are replacing MPLS with internet links plus SD-WAN for most sites. MPLS remains where guaranteed quality is a contract requirement. Treat "MPLS is dead" as a slogan: it is shrinking, not gone.

> **Interview:** "MPLS versus SD-WAN?" MPLS is a carrier-run private network that forwards by labels and comes with quality-of-service and SLAs, at a high price and slow provisioning. SD-WAN is an overlay the customer controls: it builds encrypted tunnels across any links (broadband, 5G, MPLS) and steers traffic per application using measured link quality, which is cheaper and faster to deploy and better for cloud access. Many companies use SD-WAN across a mix that still includes one MPLS or leased link.

> **Interview:** "Why is a single file copy slower than the link speed over a long distance?" The TCP window limits data in flight to window divided by round-trip time, so high latency reduces one stream's throughput even on a fast link. Window scaling, parallel streams or a transfer tool tuned for long fat networks fix it.

> **Interview:** "How would you connect an on-premises data centre to a cloud for heavy data transfers?" Use a private interconnect (Direct Connect, ExpressRoute or Cloud Interconnect) for bandwidth and stable latency, with BGP for routes, plus a second link in a different location and a VPN as backup. Check the encryption needs, because interconnects are private but not encrypted by default.
:::

::: check
?? What is a label in MPLS and why is it useful?
A short fixed-size tag attached at the carrier's edge that identifies the pre-set path a packet should follow. Routers in the core forward on the label instead of looking up the IP address, which enables engineered paths, traffic classes and isolated customer networks.

?? Why does SD-WAN help a branch that mostly uses SaaS applications?
It lets the branch send SaaS traffic straight to the internet over the best available link instead of hauling it to head office first, while still tunnelling private traffic and applying central policies.

?? Why are "two redundant circuits" sometimes not redundant?
They may share a carrier, a duct, a building entry or an exchange, so a single event takes both out. True redundancy needs diverse carriers and physical paths.
:::

::: resources
- Article: [What is MPLS? (Cloudflare Learning Center)](https://www.cloudflare.com/learning/network-layer/what-is-mpls/) · labels, paths and why carriers use it
- Article: [What is SD-WAN? (Cloudflare Learning Center)](https://www.cloudflare.com/learning/network-layer/what-is-sd-wan/) · overlay, controller and how it differs from traditional WAN
- Docs: [Cloud Interconnect overview (Google Cloud)](https://cloud.google.com/network-connectivity/docs/interconnect/concepts/overview) · dedicated and partner interconnect options
- Docs: [What is AWS Direct Connect?](https://docs.aws.amazon.com/directconnect/latest/UserGuide/Welcome.html) · private links into AWS, virtual interfaces and BGP
- Book: *Computer Networking: A Top-Down Approach* by Kurose and Ross · chapter on the link layer and the network layer; see [the companion site](https://gaia.cs.umass.edu/kurose_ross/)
- Video: [What is SD-WAN? Say goodbye to MPLS (NetworkChuck)](https://www.youtube.com/watch?v=isMnWZqAh0k) · the move from MPLS to SD-WAN in plain words
- Video: [What is MPLS and how does it work? (CBT Nuggets)](https://www.youtube.com/watch?v=E5Ud1m9h0yc) · label switching explained step by step
:::

### Proxies for outbound traffic, egress control and bastion hosts

::: plain
So far the doors we discussed let visitors in. Outbound traffic needs a door too. An **egress proxy** is a mailroom that all of a company's outgoing post must pass through: the clerk checks the address against an approved list, logs every item, and refuses anything going somewhere odd. A **bastion host** (or jump host) is the single, heavily guarded gate into the private part of the building: administrators show their pass there, every visit is recorded, and nobody walks in through the back.
:::

**Why control outbound traffic.** Security teams often watch inbound traffic closely and ignore outbound traffic, yet most attacks need to send something out: malware calling its controller, data being copied to an attacker's server, a compromised build job downloading a tool. A server that can reach any address on the internet gives an attacker all of these for free. **Egress control** means that each workload can reach only the destinations it needs. It also helps with compliance (data must not leave a region or network), cost (data leaving a cloud is billed) and stability (a deployment that silently downloads packages from the internet at start-up can fail when that site is down).

**Forward (egress) proxies.** A **forward proxy** is a server that clients deliberately use to reach other servers. For plain HTTP the client sends the full URL to the proxy (`GET http://host/path`), and the proxy fetches it. For HTTPS the client sends `CONNECT host:443` and, if allowed, the proxy opens a raw TCP connection to that host and relays bytes. TLS is then end to end between client and server, so the proxy sees only the **host name and port**, not the path or content. Proxies can allow or deny by destination, authenticate users, cache downloads and keep an audit log. Squid is the classic open-source choice; cloud firewalls and secure web gateways provide the same function as a service.

This is a toy egress proxy in Python with an allowlist, run against a local origin on port 9301. The client is `curl -x`, which sends its requests through the proxy:

```python
ALLOW = {"127.0.0.1"}

class Egress(http.server.BaseHTTPRequestHandler):
    def do_GET(self):                       # a client using a proxy sends the absolute URL
        host = urllib.parse.urlsplit(self.path).hostname
        ok = host in ALLOW
        print(f"  proxy log: {self.command} {self.path} -> {'ALLOW' if ok else 'DENY'}")
        if not ok:
            self.send_error(403, "destination not on the allowlist"); return
        data = urllib.request.urlopen(self.path, timeout=2).read()
        self.send_response(200); self.send_header("Content-Length", str(len(data))); self.end_headers(); self.wfile.write(data)
    def do_CONNECT(self):                   # HTTPS: the client asks for a raw tunnel to host:port
        host = self.path.split(":")[0]
        print(f"  proxy log: CONNECT {self.path} -> {'ALLOW' if host in ALLOW else 'DENY'} (only the host name is visible, not the URL)")
        self.send_error(403, "destination not on the allowlist")

# client side: curl -s -m 5 -x http://127.0.0.1:9500 -o /dev/null -w "%{http_code}" URL
# Output:
#   proxy log: GET http://127.0.0.1:9301/ -> ALLOW
# curl http://127.0.0.1:9301/ => HTTP 200 (curl exit 0)
#   proxy log: GET http://example.com/ -> DENY
# curl http://example.com/ => HTTP 403 (curl exit 0)
#   proxy log: CONNECT example.com:443 -> DENY (only the host name is visible, not the URL)
# curl https://example.com/ => HTTP 000 (curl exit 56)
```

The denied requests never left the machine: the proxy answered 403 itself, and for HTTPS `curl` gave up (exit 56, a failed proxy CONNECT) because the tunnel was refused. In a real Squid the same policy looks like this (not run here, Squid is not installed on the author's machine):

```text
# /etc/squid/squid.conf fragment                 (not run on the author's machine)
http_port 3128
acl allowed_sites dstdomain .pypi.org .pythonhosted.org .github.com
acl safe_ports port 80 443
http_access deny !safe_ports
http_access allow allowed_sites
http_access deny all
```

**Explicit versus transparent.** With an **explicit** proxy, clients are configured to use it (`HTTPS_PROXY=http://proxy:3128`, or a setting in pip, apt, Docker and Maven). With a **transparent** proxy, the network silently redirects port 80 and 443 traffic to it, so clients need no settings, but HTTPS handling is then either host-name only (using the TLS server name, SNI) or needs **TLS interception**, where the proxy presents its own certificates and the company's root CA is installed on devices. Interception lets you inspect content but breaks end-to-end trust, clashes with certificate pinning, and turns the proxy into a very valuable target; use it only where policy requires it and the law allows.

**Egress control in the cloud.** The same goals are met by several layers:

- **Network firewall rules**: deny all outbound by default for a subnet, then allow specific destinations and ports (Google Cloud VPC firewall egress rules, security groups).
- **NAT gateways** (Cloud NAT, AWS NAT Gateway): let private instances start connections to the internet through a shared public address, with no inbound connections. They give a fixed source address that partners can allow-list, but they do not filter by content by themselves.
- **Private access paths** to cloud services (Private Google Access, VPC endpoints, Private Service Connect) so that traffic to storage and data services never uses the public internet.
- **Secure web gateways and firewalls with FQDN or URL filtering**, plus DNS filtering, for domain-based allowlists.

> **Pitfall:** Allowing "443 to anywhere" and thinking it is egress control. Almost everything can travel over HTTPS, including attackers' command channels and data theft to a public cloud storage bucket. Allowlist by destination name, and log what is denied. Also remember DNS: a blocked server can still leak data by encoding it in DNS queries, so force DNS through your own resolver and watch it.

**Bastion hosts and secure administrative access.** Administrators still need a way to get into private machines. The old answer is a **bastion host**: one hardened server with a public address, reachable on SSH only, and the only way in. Everything else has no public IP. The pattern gives you a **single choke point** to harden, monitor and log. An SSH client reaches a private host through it with `ProxyJump`:

```text
# ~/.ssh/config                                   (not run: needs two machines)
Host bastion
    HostName bastion.example.com
    User alice
    IdentityFile ~/.ssh/id_ed25519
Host db-admin
    HostName 10.0.3.15
    User alice
    ProxyJump bastion
```

`ssh db-admin` then connects to the bastion and, through it, to `10.0.3.15`; the session stays encrypted end to end, and the bastion cannot read it. (As the tunnelling topic noted, a jump needs two machines, so this configuration was not run.)

Modern practice moves away from a long-lived bastion VM with shared keys towards **identity-aware** access:

| Approach | What it does |
|---|---|
| **Short-lived credentials** | SSH certificates or cloud-issued keys valid for minutes, tied to a person and a reason (OS Login on Google Cloud, SSH CA) |
| **Identity-Aware Proxy (IAP) TCP forwarding** | Google Cloud checks the user's identity and IAM permission, then tunnels SSH or RDP to a VM that has no public IP (`gcloud compute ssh VM --tunnel-through-iap`) |
| **AWS Systems Manager Session Manager** | Shell access through an agent, no inbound ports, IAM-controlled, sessions logged |
| **Session recording and approval** | Privileged access tools log commands and require a second person for risky actions |

> **Tip:** Harden whatever gateway you keep. Key-only logins with multi-factor authentication, no shared accounts, no agent forwarding through the bastion unless needed (`ssh -A` exposes your keys to anyone who is root on the bastion), patching, network rules that allow the bastion to reach only the ports admins need, and centralised logging of every session. The `hostsec` and `iam` sections cover the host and identity parts.

::: deeper
**HTTP CONNECT and what a proxy can see.** On `CONNECT example.com:443` the proxy sees the destination name and port, the user (if authenticated), the time and the byte counts, but not the URL, headers or body. With TLS 1.3 and Encrypted Client Hello (ECH) becoming common, even the SNI can be hidden from a passive observer, which makes host-name-based allowlisting at the network layer less reliable for sites that use it. Proxy-based policies (where the client announces the host in CONNECT) still work; pure SNI sniffing does not.

**SSRF and egress control.** Server-side request forgery (SSRF) is a web vulnerability where an application is tricked into fetching a URL the attacker chose, for example the cloud **metadata service** at `169.254.169.254`, which hands out instance credentials. Egress filtering, blocking the metadata address for workloads that do not need it, and metadata protections such as AWS IMDSv2 and Google Cloud's required metadata header limit the damage. The `websec` section and the OWASP SSRF Prevention Cheat Sheet cover this in depth.

**Data exfiltration paths.** Even with a strict proxy, data can leave through DNS, through allowed SaaS services (a personal cloud-storage account on an allowed domain), through allowed package registries, or through logs. Defences are layered: DNS logging and filtering, tenant restrictions on SaaS, and data loss prevention (DLP) where justified. Watch volumes: a build server sending gigabytes to an unusual destination is worth an alert.

**Proxy auto-configuration and `NO_PROXY`.** Clients need to know when not to use the proxy (internal names, the metadata address, `localhost`). The `NO_PROXY` environment variable (or PAC files in browsers) holds those exceptions. Mistakes there cause the classic "works at home, fails in the office" errors, or worse, internal requests going out through an external proxy.

**Why bastions still appear in interviews.** Even where IAP and Session Manager replace them, the bastion teaches the core ideas: private subnets with no public IPs, a single audited entry path, least-privilege rules, and end-to-end encryption through a jump.

> **Interview:** "What is egress filtering and why does it matter?" It restricts which destinations a workload may connect to. Attackers need outbound connectivity for command and control, downloading tools and exfiltrating data, so blocking everything that is not on an allowlist (with logging of denies) detects and limits compromise, and supports compliance requirements.

> **Interview:** "Design secure admin access to servers that have no public IP." Put the servers in private subnets with no inbound rules from the internet. Give admins access through an identity-aware path (cloud IAP or Session Manager, or a hardened bastion), require multi-factor authentication and short-lived credentials, restrict which ports and hosts each role can reach, and record sessions and send logs to a central store.

> **Interview:** "What does an HTTP proxy see for HTTPS traffic?" With a plain CONNECT proxy: the destination host name and port, timing and volume, but not URLs or content. It sees more only if it intercepts TLS with its own certificates.
:::

::: check
?? Why does a proxy see only the host name for an HTTPS request?
The client asks the proxy for a CONNECT tunnel to `host:443`, after which it runs TLS directly with the server through the tunnel. The proxy relays encrypted bytes, so the path, headers and body stay hidden unless the proxy performs TLS interception.

?? Name two ways to reach a private VM with no public IP without keeping a bastion VM.
Google Cloud Identity-Aware Proxy TCP forwarding (`gcloud compute ssh --tunnel-through-iap`), and AWS Systems Manager Session Manager. Both authenticate with cloud identity and need no inbound port or public address.

?? What is the difference between a NAT gateway and an egress proxy?
A NAT gateway translates addresses so private hosts can reach the internet, and gives a fixed public source address, but it does not decide on names or content. An egress proxy makes per-destination decisions, can require authentication and logs requests.
:::

::: resources
- Docs: [Squid configuration reference](http://www.squid-cache.org/Doc/config/) · ACLs, `http_access` rules and CONNECT handling
- Docs: [Cloud NAT overview (Google Cloud)](https://cloud.google.com/nat/docs/overview) · outbound-only internet access for private instances
- Docs: [Using IAP for TCP forwarding (Google Cloud)](https://cloud.google.com/iap/docs/using-tcp-forwarding) · SSH and RDP to VMs with no public IP
- Docs: [AWS Systems Manager Session Manager](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager.html) · shell access with no inbound ports and session logging
- Article: [Server-Side Request Forgery Prevention Cheat Sheet (OWASP)](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html) · why outbound control and metadata protection matter
- Docs: [ssh_config(5) manual (OpenBSD)](https://man.openbsd.org/ssh_config) · `ProxyJump`, `ProxyCommand` and forwarding options for a bastion set-up
- Video: [What is a jump server (bastion host)? (PowerCert Animated Videos)](https://www.youtube.com/watch?v=mwQBqhDS7z8) · the pattern in a few minutes
:::

### Capacity planning and designing a reliable network

::: plain
A reliable network is like a city's road system. It has more than one way between any two places, it never depends on a single bridge, it has spare lanes for rush hour, and the planners know how much traffic the roads can take before they jam. Capacity planning is the counting of cars; reliability design is making sure that when a bridge closes, the city keeps moving. The maths lets you say "we promise the roads are open 99.9 percent of the time" and know what that costs.
:::

**Three questions.** A design review for any network path comes down to: *how much* can it carry (capacity), *what happens when something breaks* (redundancy and failure domains) and *how do we know it is healthy* (objectives and measurement).

**Failure domains.** A **failure domain** is a set of things that can fail together. Lists from small to large: a process, a VM, a physical host, a rack (power and top-of-rack switch), a data-centre room, a cloud **availability zone** (AZ, a separate data-centre group with independent power and networking in one region), a **region**, and a provider. Good design puts redundant copies in **different** domains, so that one event cannot take out both copies. Two servers in the same rack are one failure domain as far as power and the rack switch are concerned. A design rule: **no single point of failure at any level you care about**, plus an honest list of the levels you chose not to cover (usually "whole provider" and "whole region" for non-critical systems, because multi-region costs a lot).

[[fig:netinfra_failure]]

**Redundancy patterns.** N+1 means you need N units of capacity and keep one extra; N+2 keeps two extra for bigger risk or for maintenance while running; 2N duplicates everything. Redundancy must be on **every** layer of the path: two internet links from different carriers, two edge routers, two switches with each server connected to both, two load balancers, servers in two AZs, a replicated database. One non-redundant item (a single firewall, a single DNS provider) caps the whole design at that item's availability.

**The arithmetic of availability.** Components in a chain multiply their availability; redundant components in parallel multiply their *failure* probabilities. I ran this small model (30-day month, availabilities chosen as examples, not measurements):

```python
def series(*a):   p = 1.0; [p := p * x for x in a]; return p
def parallel(*a): q = 1.0; [q := q * (1 - x) for x in a]; return 1 - q
MIN_PER_30D = 30 * 24 * 60
def downtime(avail): return (1 - avail) * MIN_PER_30D

lb, app, db = 0.999, 0.995, 0.999
chain = series(lb, app, db)
print(f"one of each in series   : {chain:.4%}  ({downtime(chain):6.1f} min down per 30 days)")
two_app = series(lb, parallel(app, app), db)
print(f"two app servers         : {two_app:.4%}  ({downtime(two_app):6.1f} min)")
two_all = series(parallel(lb, lb), parallel(app, app), parallel(db, db))
print(f"everything duplicated   : {two_all:.4%}  ({downtime(two_all):6.1f} min)")
for slo in (0.99, 0.999, 0.9999):
    print(f"SLO {slo:.2%} -> error budget {downtime(slo):7.1f} min per 30 days")
rate, latency, slots = 2000, 0.050, 100
inflight = rate * latency
print(f"{rate} req/s x {latency*1000:.0f} ms = {inflight:.0f} requests in flight")
print(f"servers with {slots} slots each at 70% target load: {inflight/(0.7*slots):.2f}")
# Output:
# one of each in series   : 99.3011%  ( 301.9 min down per 30 days)
# two app servers         : 99.7976%  (  87.4 min)
# everything duplicated   : 99.9973%  (   1.2 min)
# SLO 99.00% -> error budget   432.0 min per 30 days
# SLO 99.90% -> error budget    43.2 min per 30 days
# SLO 99.99% -> error budget     4.3 min per 30 days
# 2000 req/s x 50 ms = 100 requests in flight
# servers with 100 slots each at 70% target load: 1.43
```

Lessons from the numbers. The chain of three components is **worse than its weakest link** (99.30 percent against 99.5 percent for the app alone). Duplicating only the weakest component helps most (about 302 minutes of downtime a month falls to 87), and duplicating everything reaches about 1.2 minutes. The model has a big limit: it assumes failures are independent. Two servers on the same power feed, running the same buggy release, or behind the same misconfigured load balancer do not fail independently, so real availability is lower than the formula. Correlated failure (bad deployments, expired certificates, a shared dependency) causes most real outages.

**Objectives: SLI, SLO, SLA.** An **SLI** (service level indicator) is a measurement, such as "the share of requests answered successfully in under 300 ms". An **SLO** (objective) is the target for it, such as "99.9 percent over 30 days". An **SLA** (agreement) is a contract with consequences if missed (credits or penalties), usually set looser than the internal SLO. The **error budget** is the allowed failure: at 99.9 percent, about 43 minutes a month. Spend it on releases and experiments; when it is gone, slow down and fix reliability. Every extra nine costs roughly ten times the effort, so choose the objective the users and the business actually need.

**Capacity planning.** The basic method has five steps:

1. **Measure demand**: requests per second, bandwidth, connections, at the daily and weekly peaks and at special events.
2. **Find the limits**: load-test a single unit to find its real maximum (a server's connections and requests per second, a link's throughput, the balancer's new-connections rate, NAT port limits, a database's connection limit).
3. **Add headroom**: plan to run at 50 to 70 percent of the limit at peak, because latency rises sharply as utilisation approaches 100 percent (queues grow fast), because traffic spikes, and because after losing one unit the rest must carry its share (N+1).
4. **Forecast growth** and the lead time to add capacity, including procurement for physical links, which takes weeks.
5. **Repeat** after each release, because software changes cost per request.

**Little's law** helps with sizing: the average number of requests in the system equals the arrival rate times the average time each spends in it. At 2,000 requests per second and 50 ms per request, about 100 requests are in flight. A server that can hold 100 concurrent requests would be at 100 percent; at a 70 percent target you need 100 / 70 = 1.43 servers of that size, so you run two, and with N+1 you run three.

**Design habits that keep networks reliable.**

- **Timeouts, retries with backoff and jitter, and circuit breakers** on every network call, so that a slow dependency cannot exhaust your threads and turn a partial failure into a total one.
- **Load shedding and backpressure**: reject some requests cleanly (HTTP 429 or 503) when overloaded instead of failing everyone slowly.
- **Graceful degradation**: serve cached or reduced content when a dependency is down.
- **Automation and simple changes**: most outages follow a change. Use staged rollouts, canaries, and the ability to roll back quickly.
- **Monitoring and alerting on symptoms** (error rate, latency, saturation) as well as causes, and a tested runbook.
- **Practise failure**: game days and chaos experiments show the flaws before customers do.

> **Pitfall:** Confusing redundancy with reliability. A second component adds complexity (failover logic, synchronisation, more configuration), and the failover mechanism itself can fail. Many major outages began when a redundancy or failover system misbehaved. Keep designs as simple as the objective allows, and test the failover.

> **Tip:** Write down the failure of each component and the effect on users, for every box in your diagram: "if this dies, what happens, how long, who notices?" The exercise finds single points of failure faster than any amount of staring at the diagram.

::: deeper
**Queueing and the knee of the curve.** For a simple queue, the average waiting time grows roughly like 1 / (1 - utilisation). At 50 percent utilisation the wait is about 2 units of service time, at 90 percent about 10, and at 99 percent about 100. That is why "the server is only at 90 percent CPU" can already mean users see slow responses, and why headroom targets of 60 to 70 percent are not waste.

**Cellular architecture and blast radius.** Instead of one huge shared pool, split users into independent **cells**, each a full copy of the stack serving a fraction of customers. A bug or overload in one cell affects only its share. Cloud providers use this internally (AWS describes it in its Builders' Library), and it turns "everything is down" into "2 percent of customers are affected".

**Static stability and control planes.** A system is statically stable if it keeps working when a dependency it relies on for *changes* is gone. For example, a service that already has its instances and routes continues serving even if the control plane that would add instances is down. Prefer designs where the **data plane** (carrying requests) does not depend on the **control plane** (changing configuration) at request time, and keep failover decisions off the path that is failing.

**Network-specific capacity limits.** Watch connection tracking table sizes on Linux (`nf_conntrack`), NAT source-port exhaustion (a NAT gateway has a finite number of ports per destination address and protocol; high-fan-out jobs can run out), ephemeral port ranges on clients, file-descriptor limits on proxies, load balancer request-per-second and new-connection limits, and per-instance network bandwidth caps in the cloud. A data pipeline with thousands of workers connecting to one endpoint through one NAT address is a textbook way to hit port exhaustion.

**Redundant paths and ECMP.** Adding a second link only helps if routing uses it. Equal-cost multipath spreads flows over both, and BFD plus dynamic routing removes a failed path within a second or so. Without dynamic routing, static routes keep pointing at the dead link.

**Disaster recovery versus high availability.** HA handles the failure of a component inside a site with automatic failover and little or no data loss. DR handles the loss of a whole site or region and is measured with two numbers: **RTO** (recovery time objective: how long you can be down) and **RPO** (recovery point objective: how much data you can lose). Multi-AZ gives HA; a second region with replicated data gives DR. The two are different budgets, and the network design must support both (for example, routing and DNS that can be shifted to the second region).

> **Interview:** "How would you design a highly available web service?" Put at least two instances in each of two or three availability zones behind a managed load balancer that health-checks them; keep the app stateless with state in a replicated data store; use redundant network paths and a CDN or anycast edge at the front; size each zone so that the survivors carry full load if one zone is lost (N+1 across zones); set timeouts, retries with backoff and circuit breakers; monitor SLIs against an SLO and keep an error budget; and test failover regularly.

> **Interview:** "What is the availability of two 99 percent components in series? In parallel?" In series: 0.99 x 0.99 = 98.01 percent. In parallel (either one is enough, failures independent): 1 - 0.01 x 0.01 = 99.99 percent. Then add that real failures are correlated, so parallel is better than series but worse than the formula says.

> **Interview:** "What is an error budget?" The amount of unreliability the SLO allows, for example 0.1 percent of requests (about 43 minutes per 30 days at 99.9 percent). While budget remains, teams can ship changes; when it is exhausted, they focus on reliability. It turns the argument between speed and stability into a shared, measurable number.
:::

::: check
?? A system has a load balancer (99.9 percent), two app servers in parallel (99.5 percent each) and a database (99.9 percent). Roughly what is its availability?
About 99.8 percent: the app pair is 1 - 0.005 x 0.005 = 99.9975 percent, so the chain is 0.999 x 0.999975 x 0.999, roughly 99.80 percent. The load balancer and database are now the weak points, which shows why every layer needs redundancy. (The run above with a 99.5 percent app pair gave 99.7976 percent, the same figure.)

?? Why plan to run servers at 60 to 70 percent of capacity at peak?
Waiting time rises steeply near full utilisation, traffic is bursty, and after a failure the remaining servers must absorb the lost server's share.

?? What is the difference between RTO and RPO?
RTO is how long the service may be down before it must be back. RPO is how much recent data you can afford to lose, measured as time (for example "the last 5 minutes").
:::

::: resources
- Book: [Site Reliability Engineering: service level objectives (Google SRE book)](https://sre.google/sre-book/service-level-objectives/) · SLIs, SLOs and SLAs from the source
- Book: [The SRE Workbook: implementing SLOs](https://sre.google/workbook/implementing-slos/) · practical choices of SLIs and error-budget policy
- Article: [Workload isolation using shuffle-sharding (AWS Builders' Library)](https://aws.amazon.com/builders-library/workload-isolation-using-shuffle-sharding/) · blast radius and isolation in a real cloud
- Docs: [AWS Well-Architected: Reliability pillar](https://docs.aws.amazon.com/wellarchitected/latest/reliability-pillar/welcome.html) · design principles for availability and recovery, useful beyond AWS
- Docs: [Google Cloud: designing resilient systems](https://cloud.google.com/architecture/framework/reliability) · reliability guidance with zones, regions and recovery
- Blog: [Timeouts, retries and backoff with jitter (AWS Builders' Library)](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/) · why naive retries amplify outages
- Video: [SLO vs SLI vs SLA vs error budget (Tech Tutorials with Piyush)](https://www.youtube.com/watch?v=Akri1BlGp10) · the vocabulary in plain English
:::

## Wrap-up

### Cheat sheet

| Topic | Remember |
|---|---|
| L4 vs L7 balancer | L4 sees addresses and ports, fast and protocol-agnostic. L7 parses HTTP and can route by host, path and header |
| Picking an algorithm | Equal, short requests: round robin. Uneven or long-lived: least connections. Cache affinity: consistent hashing |
| Consistent hashing | Nodes at many points on a ring; adding a node moves about 1/N of keys, modulo hashing moves most |
| Health check | Interval, fall and rise thresholds. Keep it shallow; never make every backend depend on one database check |
| Reverse proxy | Terminates TLS, routes by host and path, adds `X-Forwarded-For` and `X-Forwarded-Proto`, reuses upstream connections |
| Proxy timeouts | Connect, send, read and idle. Proxy idle timeout shorter than the backend's |
| API gateway | Reverse proxy plus auth, rate limits, quotas, transformation and metering |
| CDN cache key | Method, host, path and query; add only what changes the response. Mark personal pages `private` or `no-store` |
| Fresh assets | File name with a hash and `max-age=31536000, immutable`; purge only HTML or by tag |
| Origin shield | A mid-tier cache so the origin sees one request per object instead of one per edge |
| VRRP | Shared virtual IP on one subnet, master advertises to `224.0.0.18` (protocol 112), gratuitous ARP on takeover |
| Anycast vs DNS failover | Anycast reroutes in seconds to a minute; DNS failover waits for TTLs and client caches |
| Active-active sizing | Each node must be able to carry the load of the failed one (N+1) |
| Service discovery | Registry or DNS. Kubernetes: `svc.ns.svc.cluster.local`; headless Service returns pod IPs |
| mTLS | Both sides present certificates from a trusted CA; gives workload identity. Check that bad client certificates really are rejected |
| IPsec vs WireGuard | IPsec: IKE (UDP 500 and 4500) plus ESP (protocol 50), universal in gateways. WireGuard: one UDP port, key pairs, `AllowedIPs` |
| Tunnel overhead | GRE 24 bytes (MTU 1476), VXLAN 50 bytes (MTU 1450), WireGuard 60 or 80 bytes (MTU 1420). Fix with MTU or MSS clamping |
| SSH tunnels | `-L` local to remote, `-R` remote to local, `-D` SOCKS proxy, `-J` or `ProxyJump` for a jump host |
| WAN choice | Leased line: private and steady. MPLS: carrier labels and SLAs. SD-WAN: overlay on any links. Interconnect: private path to the cloud |
| Egress control | Default deny outbound, allowlist by name, log denies, force DNS through your resolver |
| Bastion | One audited entry point; prefer IAP or Session Manager with short-lived credentials |
| Availability maths | Series: multiply. Parallel: `1 - (1 - a)(1 - b)`. Failures are correlated, so real numbers are worse |
| Error budget | 99.9 percent over 30 days is about 43 minutes; 99.99 percent is about 4.3 minutes |
| Capacity | Headroom 30 to 50 percent, N+1, Little's law: in flight = rate x latency |

### Practice

::: try
**1. Shard a cache (typical interview task).** You have four cache servers and 20,000 session keys. Implement a consistent-hash ring with `add`, `remove` and `get`. Show that removing one server moves only the keys that lived on it, and say how many that is.
:::

?? A solution to 1

```python
import bisect, hashlib

class Ring:
    def __init__(self, vnodes=100):
        self.vnodes, self.points, self.owner = vnodes, [], {}
    def _h(self, s):
        return int(hashlib.sha256(s.encode()).hexdigest()[:16], 16)
    def add(self, node):
        for i in range(self.vnodes):
            p = self._h(f"{node}#{i}")
            bisect.insort(self.points, p); self.owner[p] = node
    def remove(self, node):
        for i in range(self.vnodes):
            p = self._h(f"{node}#{i}")
            self.points.remove(p); del self.owner[p]
    def get(self, key):
        i = bisect.bisect(self.points, self._h(key)) % len(self.points)
        return self.owner[self.points[i]]

ring = Ring()
for n in ["cache-1", "cache-2", "cache-3", "cache-4"]:
    ring.add(n)
keys = [f"session-{i}" for i in range(20000)]
before = {k: ring.get(k) for k in keys}
ring.remove("cache-3")
after = {k: ring.get(k) for k in keys}
moved = [k for k in keys if before[k] != after[k]]
print("keys that moved:", len(moved), "of", len(keys))
print("all moved keys were on cache-3:", all(before[k] == "cache-3" for k in moved))
print("keys cache-3 owned:", sum(v == "cache-3" for v in before.values()))
# Output:
# keys that moved: 5497 of 20000
# all moved keys were on cache-3: True
# keys cache-3 owned: 5497
```

Exactly the keys that cache-3 owned (5,497, a little over a quarter, because 100 virtual nodes do not give a perfectly even split) move, and none of the others do. They spread over the three survivors. With `hash % N` nearly all keys would move. In the interview, mention virtual nodes for balance, replication (store each key on the next two nodes too) and that the hit rate drops only for the lost node's share.

::: try
**2. Availability of a design.** A service has a load balancer pair (each 99.9 percent, one is enough), two app servers (each 99.5 percent, one is enough) and a single database (99.9 percent). Work out the availability and monthly downtime, name the weakest point and say what you would change first.
:::

?? Answer to 2
The load balancer pair gives 1 - 0.001 x 0.001 = 99.9999 percent, the app pair 99.9975 percent, and the database is 99.9 percent alone. In series that is about 99.897 percent, roughly 44 minutes of downtime per 30 days. (Rounded by hand: 0.999999 x 0.999975 x 0.999 is about 0.998974.) The single database dominates, so add a replica with automatic failover (and check its failover time), and only after that look at the rest. Mention that correlated failures, bad releases and human error will dominate the real figure.

::: try
**3. Design a cache key.** A product page at `/product/42` is the same for everyone except that it shows prices in the visitor's currency (from the `Accept-Currency` request header), and a signed-in visitor sees a "Hello, name" banner from a session cookie. Describe which parts of the page to cache at a CDN, what goes in the cache key, and which headers the origin should send.
:::

?? A solution to 3
Split the page. Serve the product HTML as a shared, cacheable response that does not contain anything personal, and add the "Hello, name" banner with a small separate request (or edge logic) that is marked `Cache-Control: private` or `no-store`. Put the currency in the key with `Vary: Accept-Currency` (or a normalised header set by the edge, because raw header values vary and fragment the cache), and ignore tracking query parameters. Send `Cache-Control: public, s-maxage=300, stale-while-revalidate=60` for the page and purge by a product tag when the price changes. Never put the session cookie in the key of the shared page: that gives one entry per user and risks leaking personalised content.

::: try
**4. MTU arithmetic.** A site-to-site WireGuard tunnel with MTU 1420 runs between two data centres. Someone then sets up a VXLAN overlay for containers that uses the WireGuard interface as its underlay. What MTU should the VXLAN device and the container interfaces get, and what symptom do you expect if they are left at 1500?
:::

?? Answer to 4
VXLAN adds 50 bytes (this is what the kernel subtracted in the demonstration, 1500 to 1450), so the overlay device should be 1420 - 50 = 1370, and the container interfaces inside it no higher. With 1500 left in place, small packets and the TCP handshake work, but large transfers and TLS handshakes between containers on different sites stall or crawl, because full-size packets do not fit and the path-MTU messages may be lost. Confirm with `ping -M do -s 1342 host` from a Linux host (1342 plus 28 bytes of ICMP and IP header is 1370), and fix by configuring the CNI MTU or clamping the MSS.

::: try
**5. Reach a private database.** You are in an interview. The company database `db.internal:5432` has no public address and the only reachable machine is `bastion.example.com`. Show how a developer would run `psql` from a laptop, then explain what you would propose to replace the shared-key bastion.
:::

?? A solution to 5

```bash
# forward a local port through the bastion, then connect to the local end
ssh -N -L 5433:db.internal:5432 alice@bastion.example.com &
psql -h 127.0.0.1 -p 5433 -U app_reader mydb
```

The local forward is the same mechanism shown in the tunnelling topic: the traffic goes through the bastion's SSH connection, and the database sees the bastion as the client. (Bind the forward to `127.0.0.1` only, which is the default.) To replace a long-lived shared-key bastion: identity-aware access (Google Cloud IAP TCP forwarding or Session Manager) with no public IPs, multi-factor authentication, short-lived credentials, per-person access through IAM, session logging and least-privilege network rules. For applications, avoid human tunnels entirely and use a private connection such as a private IP, a service connector and the database's own authentication.

### What comes next

You now know how traffic is steered, balanced, cached, proxied, tunnelled and kept alive across failures: layer 4 and layer 7 balancing, proxies and gateways, CDNs, VRRP and anycast, service meshes, VPNs and overlays, WANs, egress control and reliability arithmetic. The next section, **Cloud, container and data-platform networking**, applies all of it to the places where you will meet it at work. It covers virtual private clouds, subnets, security groups and routes in the cloud, the way Docker and Kubernetes give every container and pod an address (the overlays and Services from this section, in practice), and the networking behind data platforms such as Kafka, Spark and cloud warehouses, including why a client must reach every broker and how private connectivity to managed services works.
