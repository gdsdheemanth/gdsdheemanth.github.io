/* kops section diagrams */
Object.assign(FIGS, {
kops_sizing: { t: "From requirements to a broker count", cap: "Sizing starts from the compressed ingress rate. Storage, replication and egress traffic, and partition count are separate calculations that all feed the broker count; the largest result wins.",
  svg: S("kos1", 270, "Sizing flow from requirements to number of brokers",
    B(20, 100, 150, 60, "ka", ["Requirements", "200k ev/s, 1 KB, 7 d", "RF 3, 3 groups"]) +
    B(220, 100, 130, 60, "fill", ["Ingress on wire", "200 MB/s raw", "50 MB/s at 4x"]) +
    B(410, 10, 170, 50, "st", ["Disk", "50 MB/s x 7 d x 3", "= 91 TB, 125 TB"]) +
    B(410, 80, 170, 50, "st", ["Network", "in 50 + repl 100", "+ out 150 MB/s"]) +
    B(410, 150, 170, 50, "st", ["Partitions", "50 / 10 MB/s = 5", "x headroom = 48"]) +
    B(410, 214, 170, 46, "sp", ["Consumer parallelism", "at least 48 readers"]) +
    B(630, 100, 110, 60, "pr", ["Brokers", "about 12", "3 racks"]) +
    A("kos1", "M172 130 L218 130") +
    A("kos1", "M352 120 L408 38") +
    A("kos1", "M352 128 L408 105") +
    A("kos1", "M352 140 L408 172") +
    A("kos1", "M582 35 L628 112") +
    A("kos1", "M582 105 L628 126") +
    A("kos1", "M582 175 L628 144") +
    A("kos1", "M495 200 L495 212", "dash")
  ) },

kops_latency: { t: "Where a request spends its time", cap: "RequestMetrics splits TotalTimeMs into five parts. Each part points to a different bottleneck: thread pools, the leader's disk, followers, or the network.",
  svg: S("kol1", 250, "Request time phases on the broker",
    B(20, 50, 120, 56, "box", ["Client", "sends Produce"]) +
    B(170, 50, 110, 56, "st", ["RequestQueue", "wait for a", "handler thread"]) +
    B(300, 50, 110, 56, "sp", ["Local", "append to log", "on the leader"]) +
    B(430, 50, 110, 56, "ka", ["Remote", "wait for ISR", "(acks=all)"]) +
    B(560, 50, 90, 56, "st", ["ResponseQ", "wait for", "network thread"]) +
    B(670, 50, 80, 56, "sp", ["Send", "bytes to", "client"]) +
    A("kol1", "M142 78 L168 78") + A("kol1", "M282 78 L298 78") + A("kol1", "M412 78 L428 78") +
    A("kol1", "M542 78 L558 78") + A("kol1", "M652 78 L668 78") +
    T(225, 135, "high: handlers busy", "sm", "middle") +
    T(355, 135, "high: slow disk", "sm", "middle") +
    T(485, 135, "high: slow follower", "sm", "middle") +
    T(605, 135, "high: net threads", "sm", "middle") +
    T(710, 135, "high: slow link", "sm", "middle") +
    A("kol1", "M170 170 L750 170", "dash") +
    T(460, 192, "TotalTimeMs = sum of the five phases; watch the 99th percentile", "b", "middle") +
    T(460, 214, "RequestHandlerAvgIdlePercent and NetworkProcessorAvgIdlePercent should stay above 0.3", "sm", "middle")
  ) },

kops_security: { t: "Security layers on one connection", cap: "A client passes three gates in order: the TLS listener encrypts the channel, SASL proves who the client is, and the authorizer checks ACLs for each request against the resulting principal.",
  svg: S("kos2", 240, "Listener TLS, SASL authentication, ACL authorization",
    B(20, 80, 110, 60, "box", ["Client", "keystore or", "SASL login"]) +
    B(180, 80, 140, 60, "st", ["1. TLS listener", "SASL_SSL :9093", "encrypt, verify cert"]) +
    B(370, 80, 150, 60, "sp", ["2. SASL", "SCRAM or OAUTHBEARER", "principal User:alice"]) +
    B(570, 80, 170, 60, "ka", ["3. Authorizer", "StandardAuthorizer", "ACL per request"]) +
    A("kos2", "M132 110 L178 110") + A("kos2", "M322 110 L368 110") + A("kos2", "M522 110 L568 110") +
    T(255, 70, "who can listen", "sm", "middle") +
    T(445, 70, "who is this", "sm", "middle") +
    T(655, 70, "what may they do", "sm", "middle") +
    B(570, 170, 170, 50, "fill", ["Topic, Group, Cluster,", "TransactionalId, Token"]) +
    A("kos2", "M655 142 L655 168", "dash") +
    B(180, 170, 340, 50, "okf", ["Inter-broker and controller listeners use the", "same layers with their own mechanism"])
  ) }
});
