This section is for a data engineer who runs Spark and Kafka on infrastructure they operate (YARN or Kubernetes, HDFS or MinIO, an Iceberg or Hive catalog) and is asked, in a platform review or a senior interview, "how is this secured, and who can see the personal data?". It assumes the architecture from [Spark architecture](#arch), the idea of a catalog and table formats from the lakehouse material, and the Kafka basics from the Kafka sections. Kafka's own broker-side security (TLS listeners, SASL, ACLs, quotas) is covered in [Kafka operations, security and sizing](#kops); this section only touches Kafka where Spark or data governance meets it.

**What you will be able to do afterwards**

- Name the trust boundaries of a Spark deployment and say, for each one, how it is authenticated, encrypted and authorized.
- Turn on `spark.authenticate`, wire encryption, local-disk encryption and TLS for the UI with the right keys, and explain what each one does not protect.
- Explain how a Kerberos keytab becomes delegation tokens, why executors never see the keytab, and why a long-running job on YARN fails after a week without a keytab.
- Run Spark on Kubernetes with a least-privilege service account, secrets that never appear in the pod spec, and credentials fetched from HashiCorp Vault.
- Put an authenticating gateway in front of Spark Connect and use restricted SQL mode to shrink what a session can do.
- Choose where authorization lives (storage ACLs, Ranger, an Iceberg REST or Unity Catalog service) and where row filters and column masks are enforced.
- Pseudonymize, mask and encrypt PII correctly, honour a deletion request across Kafka, a lakehouse table and derived data, and show an audit trail.

**The big picture**

Security for a data platform is two separate problems that are often confused. The first is *platform security*: can anyone who is not supposed to talk to the driver, an executor, the UI or the broker do so, can anyone on the network read the bytes, and can anyone who gets a disk read the files. The second is *data governance*: given a legitimate user, which tables, rows and columns may they see, how is personal data protected inside those tables, how is it deleted when a person asks, and can you prove afterwards who read what.

Spark ships with almost everything off. Out of the box a standalone or local cluster trusts anyone who can open a socket, runs any code a client submits, and writes shuffle files in plain text. That is a deliberate default for a framework that is normally deployed inside a trusted network, and it is why a good answer always starts with the deployment: the cluster manager (YARN with Kerberos, Kubernetes with RBAC) provides identity, and Spark's own settings add authentication between its processes and encryption on the wire and on disk.

Two ideas run through everything below. First, **identity is established once, at the edge, and then propagated as short-lived credentials**: a Kerberos ticket becomes delegation tokens, a service account becomes a Vault token, a Vault token becomes a database password that lives for an hour. Nothing long-lived is copied into code, images or configs. Second, **enforce a rule in the place where it cannot be bypassed**. A row filter implemented in a BI dashboard is bypassed by anyone with a notebook; the same filter in the catalog or in a query plugin is not.

[[fig:security_layers]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Securing the Spark platform

The first group is about the processes themselves: how they identify one another and the people who start them, how their traffic and temporary files are protected, and which doors (the web UI, the history server, Spark Connect, SQL features that run external code) must be closed or guarded. The three topics are identity (Kerberos on YARN and service accounts on Kubernetes), encryption (in transit and at rest) and the exposed surfaces.

The order matters. Without authentication, encryption only hides the conversation from onlookers while still letting a stranger join it. Without encryption, authentication proves who is speaking but leaves the content readable. Both are needed, and neither replaces authorization on the data.

### Authentication: shared secrets, Kerberos on YARN and service accounts on Kubernetes

::: plain
Picture an office building. The front desk checks your badge once, and gives you a visitor sticker that works for the day. Inside, doors open for the sticker, not for your badge. Spark works the same way: a strong identity is checked at submit time, and after that the job carries short-lived stickers (tokens, a shared secret) that the other processes accept. If the sticker runs out in the middle of a long job, someone with the original badge must go back to the desk and get a new one.
:::

There are three separate authentication problems in a Spark application, and they use three different mechanisms.

**1. Spark process to Spark process.** The driver and its executors talk over Netty-based RPC, and executors also fetch shuffle blocks from one another. With `spark.authenticate=false` (the default) any process that can reach the port can register as an executor or fetch blocks. With `spark.authenticate=true` every connection starts with a challenge-response using a **shared secret**, so only processes of the same application can talk. The secret is length-controlled by `spark.authenticate.secretBitLength` (default 256). Where it comes from depends on the cluster manager:

| Cluster manager | Where the secret comes from |
|---|---|
| YARN | Generated by Spark per application and distributed through the credentials that YARN already protects. Nothing to configure beyond `spark.authenticate=true`. |
| Kubernetes | Generated by Spark per application and handed to the executor pods through environment variables, so anyone who can list pods in the namespace can read it (Spark security docs). To avoid that, mount your own Kubernetes Secret and reference it with `spark.authenticate.secret.file` (or the `...secret.driver.file` and `...secret.executor.file` variants), or have Vault inject it. Spark does not mount the file for you. |
| Standalone | Set the same `spark.authenticate.secret` on every node. The same value for every application on the cluster means any one job can impersonate another, so standalone is a poor fit for shared clusters. |

**2. A person (or a workflow) to the cluster.** On a Hadoop cluster this is **Kerberos**. A user holds a ticket-granting ticket (TGT) from the KDC (the Key Distribution Center); a service such as the HDFS NameNode accepts a service ticket derived from it. A batch job cannot sit at a terminal typing a password, so it uses a **keytab**: a file holding the principal's keys, which `kinit -kt` or Spark itself uses to log in non-interactively. The keytab is the most sensitive file in the job, because anyone who holds it can act as that principal indefinitely.

Spark's design keeps the keytab away from executors. At submit time, the Spark client logs in (from `--principal` and `--keytab`, which map to `spark.kerberos.principal` and `spark.kerberos.keytab`) and calls a set of pluggable **credential providers** (HDFS, Hive Metastore, HBase and Kafka among them). Each obtains a **delegation token**: a token issued by the service itself that proves "this principal authenticated to me", usable by any process holding it, for a bounded time. Spark packages the tokens into the application's credentials and ships them with the YARN application. Executors receive only tokens. If an executor host is compromised the attacker gets tokens that expire, not the keytab.

[[fig:security_kerberos]]

**3. The job to external systems and data.** HDFS and Hive use the delegation tokens above. For other stores the job needs its own credentials: S3-compatible keys for MinIO, a JDBC password, an OAuth token for a REST catalog, Kafka credentials. Section "Secrets with HashiCorp Vault" below covers how to supply those without baking them into images.

**On Kubernetes** there is no KDC by default; the identity primitive is the **service account**. The driver pod runs as a service account, and that account needs permission, through a `Role` and `RoleBinding`, to create, list, watch and delete executor pods (and, depending on features, services and config maps) in its namespace. Spark names it with `spark.kubernetes.authenticate.driver.serviceAccountName`. The same service account's projected token is what Vault's Kubernetes auth method (below) exchanges for a Vault token, so one Kubernetes identity can carry both cluster permissions and secret access. Least privilege here means one namespace per team, one service account per application class, a `Role` limited to the namespace's pods and no cluster-wide rights, pods running as a non-root user through the pod template, and a `NetworkPolicy` that lets only the driver, executors and the proxy reach the Spark ports. If the data lives on a Kerberized HDFS, Spark on Kubernetes can still use Kerberos: the tokens are obtained at submit time and handed to the pods through a Kubernetes Secret (the `spark.kubernetes.kerberos.*` settings), with the `krb5.conf` supplied as a config map.

> **Pitfall:** Passing the shared secret on the command line with `--conf spark.authenticate.secret=...` writes it into the process list, the event log and the UI's Environment tab. Spark redacts configuration values whose names match `spark.redaction.regex` (which includes names containing `secret`, `password` and `token`), but redaction is a safety net, not a design. Use the secret-file settings or a mounted Secret.

::: deeper
**The token lifetime problem.** HDFS delegation tokens are renewable for a limited time, and have a hard maximum lifetime (7 days by default on HDFS, set by the NameNode). A streaming query or a long-running service started with only a ticket cache stops working when the maximum lifetime is reached, however many times Spark renews. The fix is to give Spark the keytab. With `spark.kerberos.keytab` and `spark.kerberos.principal` set, a periodic task in the application master (cluster mode) or the driver (client mode) logs in again from the keytab and asks every provider for new tokens, then pushes the new credentials to the executors. Timing is controlled by `spark.security.credentials.renewalRatio` (default 0.75, so renewal happens at 75 percent of the token's lifetime) and `spark.security.credentials.retryWait` (default 1h, the wait before retrying after a failure). `spark.kerberos.relogin.period` (default 1m) controls how often the driver checks whether its own ticket needs a re-login. Individual providers can be switched off with `spark.security.credentials.<service>.enabled=false`, which matters when an optional service such as HBase is not reachable and would otherwise fail submission. Without a keytab, symptoms are classic: after a day or a week, tasks that read HDFS fail with `token ... can't be found in cache` or `HDFS_DELEGATION_TOKEN ... is expired`.

**Kafka delegation tokens.** The Structured Streaming Kafka source and sink can use a Kafka delegation token instead of per-executor Kerberos logins. The cluster is declared in `spark.kafka.clusters.<id>.*` (bootstrap servers, security protocol, SASL mechanism) and the provider is on by default when configured, so the driver fetches a token once and the executors authenticate with it over SCRAM. This avoids shipping a keytab to every executor. Broker-side details, including how tokens are created and which ACLs they inherit, are in [Kafka operations, security and sizing](#kops).

**Trust inside the application.** `spark.authenticate` protects against outsiders, not against a user's own code. Everything in one application, including every UDF, runs with the application's credentials. Two users who share a long-running Spark application (a shared Thrift server, a shared Spark Connect session pool) share the identity that application holds toward HDFS, the catalog and MinIO. Per-user identity therefore needs either one application per user, or impersonation (`hadoop.proxyuser.*` rules on HDFS, `doAs` impersonation in the Thrift server), or an authorization layer that sees the end user's name, as in the authorization topic below.

> **Interview:** "A Spark Structured Streaming job on Kerberized YARN dies every seven days. Why, and how do you fix it?" The job was submitted from a ticket cache, so its HDFS delegation tokens can be renewed only until the NameNode's maximum token lifetime, seven days by default. After that no renewal is possible and the next read fails with an expired token. The fix is to submit with `--principal` and `--keytab` so the application master re-logs in from the keytab at 75 percent of the token lifetime and obtains new tokens for HDFS, Hive and Kafka, then distributes them. Protect the keytab with file permissions, and on Kubernetes, with a Secret mounted only into the driver.
:::

::: check
?? Why do executors on YARN not need the keytab?
Spark logs in once at the client or application master and obtains delegation tokens from each service. Executors receive only those tokens, which expire and can be renewed, so a compromised executor never holds the principal's long-lived keys.

?? On Kubernetes, where does the `spark.authenticate` secret come from, compared with YARN?
Both generate a unique secret per application. YARN distributes it through its protected credentials and relies on YARN RPC encryption for that to be safe. On Kubernetes it reaches the executors as environment variables, which any user who can list pods in the namespace can read, so a mounted Secret referenced by the secret-file settings (or one injected from Vault) is the tighter choice.

?? What does the Kubernetes service account give the driver, and what should it not have?
It gives the driver the right to manage executor pods (and related objects) in its namespace. It should have no cluster-wide rights and no access to other namespaces.
:::

::: resources
- Docs: [Spark security](https://spark.apache.org/docs/latest/security.html) · authentication, encryption, Kerberos, ACLs and every setting used here
- Docs: [Running Spark on Kubernetes: security](https://spark.apache.org/docs/latest/running-on-kubernetes.html#security) · service account, RBAC, secrets and Kerberos on Kubernetes
- Docs: [Running Spark on YARN: Kerberos](https://spark.apache.org/docs/latest/running-on-yarn.html#kerberos) · keytab, token renewal and extra filesystems
- Docs: [Hadoop in secure mode](https://hadoop.apache.org/docs/stable/hadoop-project-dist/hadoop-common/SecureMode.html) · Kerberos principals, delegation tokens and proxy users
- Docs: [Kerberos tokens in Structured Streaming + Kafka](https://spark.apache.org/docs/latest/streaming/structured-streaming-kafka-integration.html#security) · delegation tokens for the Kafka source and sink
:::

### Encryption in transit and at rest

::: plain
Authentication is the guard checking who walks into the warehouse. Encryption is the sealed box the goods travel and sleep in. Without a sealed box, anyone who stands beside the road (the network) or finds a box left on a loading dock (a temp directory on a shared disk) can read what is inside, however carefully the guard checked IDs.
:::

Data in a Spark application crosses the network and rests on disk in several places, and each has its own switch.

| Path | Default | How to protect it |
|---|---|---|
| Driver to executor RPC, and block transfer service (shuffle fetch) | Plain text | `spark.network.crypto.enabled=true` (needs `spark.authenticate=true`), or TLS with the `spark.ssl.rpc.*` settings |
| Web UI and History Server | HTTP | TLS with `spark.ssl.*` and the `ui` namespace, or terminate TLS at a reverse proxy |
| Spark Connect (gRPC) | Plain text, no auth | TLS at a proxy in front, or client `use_ssl` against a TLS-terminating endpoint |
| Shuffle, spill and disk-cached blocks on executor local disks | Plain text | `spark.io.encryption.enabled=true` |
| Tables and checkpoints on HDFS or MinIO | Whatever the store does | HDFS encryption zones, MinIO server-side encryption with a KMS, Parquet modular encryption |
| Kafka client to broker | Plain text unless listener is TLS | TLS listeners; see [Kafka operations, security and sizing](#kops) |

**Encryption on the wire.** Spark's built-in option is AES-based RPC encryption: `spark.network.crypto.enabled=true` on top of `spark.authenticate=true`. The two sides do a key exchange authenticated by the shared secret and then encrypt every message with AES (the cipher is set with `spark.network.crypto.cipher`, and `spark.network.crypto.authEngineVersion` selects the handshake: version 1 is the default for backward compatibility, version 2 adds a key derivation function and is the documented recommendation). This replaced the older SASL-based encryption (`spark.authenticate.enableSaslEncryption`); `spark.network.crypto.saslFallback` lets a new client still talk to an older server. The Spark security docs call **TLS for RPC** the preferred method and the AES mode legacy; if both are enabled TLS wins and a warning is logged. TLS is configured under the `spark.ssl.rpc.*` namespace (`enabled`, `keyStore`, `trustStore`, `protocol`, `enabledAlgorithms` and so on). TLS brings what AES-with-shared-secret cannot: certificates that name each peer, rotation through a certificate authority, standard tooling and, with `spark.ssl.rpc.trustStoreReloadingEnabled`, reloading a changed trust store without a restart. Pick TLS where you already run a PKI; the shared-secret mode is simpler where you do not.

**Encryption on local disks.** `spark.io.encryption.enabled=true` encrypts what Spark itself writes to local directories: shuffle files, spilled sort and aggregation data, and disk-stored cached and broadcast blocks. It generates a fresh key per application (`spark.io.encryption.keySizeBits`, default 128; the cipher is AES in CTR mode, `AES/CTR/NoPadding`), keeps the key in the driver's memory and distributes it to executors through the credentials. Nothing needs to be managed afterwards, and on a shared node a leftover `blockmgr-*` directory is unreadable without the key. It is recommended together with RPC encryption, because otherwise the key travels in the clear on a link the attacker may be watching.

**Encryption of the data itself.** Everything above protects Spark's temporary and in-flight bytes. Tables on storage need their own protection, chosen at three levels:

- **Disk or volume**: LUKS or the cloud block-store equivalent. Protects against a stolen drive; invisible to every process on the machine.
- **Storage service**: HDFS **transparent encryption zones** (files in a zone are encrypted by the client with per-file keys wrapped by a key in a KMS such as Ranger KMS, so the NameNode and DataNodes never see plain data), or MinIO **server-side encryption** with SSE-S3 or SSE-KMS. Protects against someone with raw access to storage nodes, and lets you rotate or revoke the master key centrally.
- **File format**: **Parquet modular encryption**, which Spark exposes through Parquet settings (a crypto factory class, a KMS client class, a footer key and a mapping of columns to keys through `parquet.encryption.column.keys`). Different columns can have different keys, so the `ssn` column can be unreadable to a job that was only given the key for `amount`. This is the only one of the three that enforces *column-level* access at the storage layer, at the cost of key management in every reader.

> **Pitfall:** `spark.io.encryption.enabled` does not encrypt the data you write. Output to HDFS or MinIO with `saveAsTable`, `write.parquet`, checkpoints and the event log are not covered. It also may not cover temp files that user code creates itself (a Python UDF writing to `/tmp`, say). It protects Spark's own scratch data, nothing more.

::: deeper
**Where the code lives.** `spark.network.crypto.enabled` is read by `TransportConf` and sets up an `AuthClientBootstrap` and `AuthServerBootstrap` on the Netty channels; the handshake is implemented in `AuthEngine` (a challenge-response producing a session key, then AES transport encryption through `TransportCipher`). Local-disk encryption is applied in `CryptoStreamUtils` and `SerializerManager`: `SerializerManager.wrapForEncryption` wraps the streams used by spill writers, shuffle writers and the disk block store, and the key is created by `CryptoStreamUtils.createKey`. Because encryption is applied at the stream level, it is transparent to the shuffle and spill code above it.

**TLS settings follow the namespace pattern.** `spark.ssl.*` sets defaults; `spark.ssl.<namespace>.*` overrides them for one component (`ui`, `standalone`, `historyServer`, `rpc`). `spark.ssl.useNodeLocalConf` makes each node use its own local copy of the key store settings instead of the driver's values, which matters because a key-store path or password sent from the client is both a leak and likely wrong on another host. For the UI, `spark.ui.strictTransportSecurity` adds an HSTS header, and `spark.ui.reverseProxy` with a TLS proxy keeps the key store off the Spark nodes altogether.

> **Interview:** "How do you secure the data Spark moves between executors and writes to local disk?" Turn on `spark.authenticate` so only the application's own processes can connect, then encrypt the wire with `spark.network.crypto.enabled` or TLS for RPC. Turn on `spark.io.encryption.enabled` for shuffle, spill and cached blocks on local disk. Be explicit about the limits: it does not encrypt output tables or checkpoints, so those need HDFS encryption zones, MinIO SSE-KMS or Parquet encryption, and it costs CPU on shuffle-heavy jobs, which I would measure first.
:::

::: check
?? Name three things `spark.io.encryption.enabled` protects and two it does not.
It protects shuffle files, spill files and disk-cached or broadcast blocks. It does not protect table output (for example `saveAsTable`) or checkpoints, and may not cover temp files created by user code.

?? Why must `spark.authenticate=true` accompany `spark.network.crypto.enabled`?
The AES key exchange is authenticated by the shared secret. Without authentication there is nothing to bind the encrypted channel to the right peer.

?? Which storage-level option enforces different access for different columns of the same file?
Parquet modular encryption with per-column keys. Disk, HDFS-zone and MinIO encryption protect whole files or volumes.
:::

::: resources
- Docs: [Spark security: encryption](https://spark.apache.org/docs/latest/security.html#network-encryption) · AES RPC encryption, TLS, local storage encryption
- Docs: [Spark SQL: Parquet columnar encryption](https://spark.apache.org/docs/latest/sql-data-sources-parquet.html#columnar-encryption) · per-column keys and KMS client
- Docs: [HDFS transparent encryption](https://hadoop.apache.org/docs/stable/hadoop-project-dist/hadoop-hdfs/TransparentEncryption.html) · encryption zones and the KMS
- Docs: [MinIO server-side encryption](https://min.io/docs/minio/linux/operations/server-side-encryption.html) · SSE-S3, SSE-KMS and key rotation
- Book: [The Internals of Apache Spark: security](https://books.japila.pl/apache-spark-internals/) · where the authentication and crypto classes sit
:::

### Doors to close: the UI, the history server, Spark Connect and restricted SQL

::: plain
A secured building still has a lobby display with the schedule, a loading-bay door and a mail slot. Spark has equivalents: a web UI that shows queries and configuration, a history server that keeps them after the job ends, a Connect endpoint that accepts programs from outside, and SQL functions that can call into arbitrary code. Each is a door that needs a lock chosen for what it exposes.
:::

**The web UI and history server.** The UI shows every SQL text, every configuration value that survived redaction, stack traces and sometimes sample data in error messages. It also exposes a "kill" action. Control comes in layers.

1. **Authenticate at the door.** Spark has no login of its own. The standard approach is a servlet filter set with `spark.ui.filters` (Hadoop's `AuthenticationFilter` for SPNEGO/Kerberos, or a filter from your SSO stack) or, simpler, a **reverse proxy** (`spark.ui.reverseProxy=true` plus `spark.ui.reverseProxyUrl`) behind an OIDC-aware gateway. On YARN the ResourceManager proxy already links UIs with its own authentication.
2. **Authorize with ACLs.** Set `spark.acls.enable=true`. Then `spark.ui.view.acls` and `spark.ui.view.acls.groups` list who may view the application, `spark.modify.acls` (and `.groups`) who may kill it, and `spark.admin.acls` (and `.groups`) who may do both for every application. The History Server has its own pair, `spark.history.ui.acls.enable` and `spark.history.ui.admin.acls`; it reads the view ACLs from each application's event log, so a user can only open the applications the owner allowed.
3. **Encrypt.** TLS as above, plus `spark.ui.strictTransportSecurity` and the `X-` header settings for browsers.
4. **Redact.** `spark.redaction.regex` hides configuration values whose key matches (it includes `secret`, `password` and `token`). `spark.redaction.string.regex` hides matching substrings in text such as the SQL plan and the command line. `spark.sql.redaction.options.regex` (default `(?i)url`) redacts data source options such as JDBC URLs in plans. Extend the regexes for your own credential names.

**Spark Connect.** Spark Connect decouples the client from the driver: a thin client sends protobuf plans over gRPC to a server inside the driver. That is convenient for notebooks and applications, and it moves a trust boundary. Whoever can reach the gRPC port can run SQL, create Python UDFs that execute on executors, read any table the server's identity can read, and consume resources. Authentication is therefore mandatory, and it is not on by default. There are two layers:

- Set `spark.connect.authenticate.token` (a static setting added in 4.0.0 and marked internal; or the environment variable `SPARK_CONNECT_AUTHENTICATE_TOKEN`) to a pre-shared token that clients must send as a bearer token. This is a single shared secret, good for a single-tenant server or a private network.
- For real multi-user setups put an **authenticating gateway** in front: Envoy, nginx or an API gateway that terminates TLS, validates an OIDC or JWT token, and forwards to the Connect port, which listens on `spark.connect.grpc.binding.address` and `spark.connect.grpc.binding.port` (bind to localhost or a private interface). Custom gRPC interceptors can be added with `spark.connect.grpc.interceptor.classes` (they run after the built-in token check). Clients then use a connection string such as `sc://host:443/;use_ssl=true;token=...`.

**Restricted SQL mode.** `spark.sql.restrictedMode.enabled` is an opt-in profile for deployments that want a smaller SQL surface. When true, SQL features that load or run externally supplied code are rejected during analysis: the `reflect`, `java_method` and `try_reflect` functions and the `TRANSFORM ... USING` clause (which spawns an external script). It is a **static** configuration (added in 4.3.0 and marked internal there, so it is not in the public configuration docs): it can be set only when the driver starts, not from a session, so a session cannot switch it off for itself. A related setting, `spark.sql.reflect.allowList`, takes a list of regular expressions of allowed method names for the reflect family; when it is empty (the default) all are allowed. `spark.sql.avro.schemaUrlAllowedSchemes` plays the same role for the `avroSchemaUrl` option, listing URI schemes that may be opened.

```text
# conf given at driver start (static), not via spark.conf.set
spark.sql.restrictedMode.enabled=true
# an analysis error is raised for:  SELECT reflect('java.lang.Runtime', 'getRuntime') ...
```

> **Pitfall:** Restricted mode narrows SQL. It is not a sandbox. A user who can submit PySpark, Scala or a Python UDF can still run arbitrary code on the executors. Treat anyone who can submit code as fully trusted on that application and give untrusted users only SQL through a restricted, separate endpoint.

::: deeper
> **Interview:** "We want analysts to run SQL from notebooks against the lake. How do you expose Spark safely?" Do not give notebooks the cluster. Run a Spark Connect or Thrift endpoint as an application of its own, with restricted SQL mode on, an authenticating gateway that terminates TLS and validates the user's OIDC token in front of it, and an authorization layer (catalog or Ranger-style policies) that sees the end user's identity and applies row and column rules. The server's own service account gets only read access to curated schemas. Add audit logs at the gateway and the policy layer, and quotas per namespace so one analyst cannot starve the rest.
:::

::: check
?? Which setting makes Spark enforce who can view or kill an application, and which three lists does it use?
`spark.acls.enable=true`, with `spark.ui.view.acls`, `spark.modify.acls` and `spark.admin.acls`, each with a `.groups` variant.

?? Why is `spark.sql.restrictedMode.enabled` a static configuration?
So a session cannot turn it off for itself. It can be set only at driver start.

?? Is a pre-shared Spark Connect token enough for a multi-user analytics platform?
No. It identifies "a client who knows the token", not a person, and gives no audit trail per user. Use a gateway with OIDC or JWT validation and per-user authorization.
:::

::: resources
- Docs: [Spark security](https://spark.apache.org/docs/latest/security.html#web-ui) · UI ACLs, filters and the History Server settings
- Docs: [Spark Connect overview](https://spark.apache.org/docs/latest/spark-connect-overview.html) · architecture, connection string and security notes
- Docs: [Spark configuration: security and UI](https://spark.apache.org/docs/latest/configuration.html#security) · every `spark.acls.*`, `spark.ssl.*` and redaction key
- Book: [The Internals of Spark Connect](https://books.japila.pl/spark-connect-internals/) · server, sessions and interceptors
- Repo: [Apache Spark source: `SQLConf` restricted mode](https://github.com/apache/spark/blob/master/sql/catalyst/src/main/scala/org/apache/spark/sql/internal/StaticSQLConf.scala) · where the static setting is defined
:::

## Governing the data

The second group moves from the platform to the data itself. Three questions drive it. Who is allowed to read which table, row and column, and where is that rule enforced? How does a job get the credentials it needs without a human pasting them into a config? And once personal data is in the lake, how is it protected while it is used, removed when a person asks, and accounted for afterwards?

Everything here is independent of Spark's own switches. A perfectly configured Spark application can still read a table it should not, if the storage and catalog grant it access. Conversely a good catalog policy protects the data from every engine at once, which is why governance is designed around the catalog and storage, with Spark as one client among several.

### Authorization: storage ACLs, Ranger, catalog services and Iceberg REST

::: plain
Authentication is showing your badge. Authorization is the list at the door saying which rooms the badge opens. The important design question is who keeps the list. If every engine keeps its own, the lists drift apart. If one policy service keeps it and every engine asks, a change takes effect everywhere at once, and the audit trail is in one place.
:::

Spark itself does not enforce SQL `GRANT` and `REVOKE` on its built-in catalogs. A user who can start a Spark application can read whatever the application's identity can read. So the question is always: *what does the identity behind the read have, and who decides?* There are four common answers, increasing in power and in moving parts.

| Approach | Decides | Granularity | Notes |
|---|---|---|---|
| Storage permissions: POSIX and ACLs on HDFS, bucket policies on MinIO | The storage layer | Directory or prefix | Every engine is bound by it, and nothing can bypass it. One level too coarse for columns and rows. Hive-style layouts map a table to a directory, so table-level control works. |
| Apache Ranger policies | A central policy service, enforced by plugins in each engine or service | Database, table, column, row filter, column mask, plus tags | Has plugins for HDFS, Hive, Kafka, Trino and others. Spark SQL enforcement comes from the Apache Kyuubi Spark AuthZ extension, which loads Ranger policies into the Spark analyzer. |
| Catalog-native grants: Hive Metastore with SQL standard authorization, Unity Catalog OSS | The catalog | Catalog, schema, table; more as the project evolves | Check the current release of the project for which privilege types and filters are actually enforced rather than assuming parity with the commercial offering. |
| REST catalog (Apache Iceberg REST spec: Apache Polaris, Apache Gravitino, Lakekeeper and others) | The catalog server, per request | Table and namespace, plus credential scoping | The engine never holds a long-lived storage key; the catalog hands out a short-lived, scoped one. |

**Ranger in practice.** Ranger Admin stores policies ("group `analysts` may `select` on `sales.orders` columns `order_id, total` and sees `email` masked, with the row filter `region = 'EU'`"), plugins in each service download them periodically, and every decision is written to the audit store. The Kyuubi extension installs an optimizer rule that rewrites the Spark logical plan: it checks the privileges needed by the plan, then injects row-filter predicates and masking expressions into the plan so they run before any user expression. Because the check runs inside the engine, anyone running through that Spark session is covered, but anyone who bypasses the extension (for example by reading files directly with a different engine or from a path) is covered only by storage permissions. The practical rule is **both**: Ranger-style policy for rich rules, plus HDFS or object-store permissions so that the raw files are readable only by the service identity.

**Iceberg REST catalogs.** In the REST model, the Spark session never lists a directory or resolves a metastore: it asks the catalog server for a table, and the server answers with the metadata location and, optionally, **vended credentials**. The server authenticates the caller (OAuth2 client credentials or a bearer token), checks whether the caller may load that table, and returns short-lived storage credentials limited to that table's path. Requests that vend credentials carry the header `X-Iceberg-Access-Delegation: vended-credentials`.

```properties
spark.sql.catalog.lake=org.apache.iceberg.spark.SparkCatalog
spark.sql.catalog.lake.type=rest
spark.sql.catalog.lake.uri=https://catalog.internal:8181/api/catalog
spark.sql.catalog.lake.credential=<client-id>:<client-secret>
spark.sql.catalog.lake.header.X-Iceberg-Access-Delegation=vended-credentials
```

This design has three advantages for a platform: one place to revoke, no storage keys in job configs, and the same catalog serving Spark, Trino, Flink and Python clients. The catalog and table formats are covered in the Data Engineering course ([lakehouse](index.html#lakehouse)).

[[fig:security_authz]]

**Where a row filter or mask is enforced matters more than its syntax.** There are three positions: in the BI tool (bypassed by any other client), in the engine through a plugin or a secure view (covers that engine only), and in the catalog or storage (covers every client). Pick the strongest one the platform can support, and use the others only as additions.

> **Pitfall:** A view defined with `CASE WHEN current_user() = ... THEN email ELSE mask(email) END` looks like governance but is not, if users can also read the base table, or can create their own views, or if `current_user()` is the shared service account because the application does not impersonate the end user. Test with a real low-privilege user and with a direct path read.

::: deeper
**How the plugin rewrites a plan.** Spark's `SparkSessionExtensions` allow an extension to inject analyzer, optimizer and planner rules. A Ranger-style extension injects an optimizer rule near the start of optimization: it walks the plan, collects the tables and columns referenced, asks the policy engine for each one, fails with an authorization error if any is denied, and wraps each protected relation with a `Filter` (row policy) and a `Project` (masking) before pushdown rules run. Because the injected predicate is part of the logical plan, it is pushed to the scan just like a user predicate, which keeps its cost low, and because it is added to the relation rather than to the query, a join, subquery or CTE cannot reach the unfiltered table.

**The "confused deputy" problem.** A shared Spark Connect or Thrift server has one identity toward the catalog. If the server acts as itself, the catalog sees the server, not the analyst, and cannot apply per-user rules. The solutions are impersonation (the server calls the catalog as the end user, with the catalog trusting the server to do so, as Hadoop's proxy-user mechanism does), passing the end user's token through to the REST catalog, or letting the policy plugin read the session user. Whichever is chosen, test it with two users with different rights.

> **Interview:** "Where would you enforce column masking for a lakehouse used by Spark and Trino?" As close to the data as the architecture permits, and once. A central policy service such as Ranger, or a REST catalog with its own policy model, so the same rule applies to both engines. Row filters and masks are injected into the logical plan by an engine plugin, so they run before user expressions. Storage permissions restrict the raw files to the service identity, so a user cannot go around the engine. I would test with a low-privilege user, and check that the audit store records the decision for each query.
:::

::: check
?? Why are storage ACLs alone not enough for a table with a sensitive column?
They control files or directories, not columns or rows. A user allowed to read the file can read every column in it.

?? What does an Iceberg REST catalog give you that a Hive Metastore with direct storage access does not?
Per-request authorization at the catalog, and short-lived scoped storage credentials, so engines never hold long-lived storage keys.

?? A view masks email unless `current_user()` is in a group. When is it still bypassed?
When users can read the base table directly or by path, when they can define their own views, or when `current_user()` is a shared service identity.
:::

::: resources
- Docs: [Apache Ranger](https://ranger.apache.org/) · policies, plugins, tag-based access and audit
- Docs: [Apache Kyuubi Spark AuthZ plugin](https://kyuubi.readthedocs.io/en/master/security/authorization/spark/overview.html) · Ranger enforcement inside Spark SQL, including row filters and masks
- Spec: [Iceberg REST catalog specification](https://iceberg.apache.org/rest-catalog-spec/) · endpoints, OAuth2 and credential vending
- Repo: [Unity Catalog (open source)](https://github.com/unitycatalog/unitycatalog) · the Linux Foundation catalog, Spark connector and API
- Docs: [Iceberg Spark configuration](https://iceberg.apache.org/docs/latest/spark-configuration/) · catalog types and REST properties
:::

### Secrets with HashiCorp Vault

::: plain
A password written in a config file is a key hidden under the doormat: everyone who has ever seen the file knows where it is, and it works forever. Vault is a locker with an attendant. A job proves who it is, the attendant hands over a key that works for one hour, writes down who asked, and takes the key back afterwards. Nothing has to be hidden because nothing lasts.
:::

A data platform has a long list of secrets: object-store keys for MinIO, JDBC passwords, REST catalog client secrets, Kafka credentials, the `spark.authenticate` secret, encryption keys for PII. The goal is **no long-lived secret in code, in an image, in an environment dump or in a Git repository**, plus rotation without redeploys and a record of every read.

HashiCorp Vault (and its open-source fork OpenBao) provides this through four pieces:

1. **Auth methods** turn an identity the platform already has into a Vault token. The **Kubernetes** method accepts the pod's projected service-account JWT, asks the Kubernetes API (TokenReview) to validate it, and issues a token bound to a role: "service account `spark-etl` in namespace `data-prod` gets policy `etl-read`". **AppRole** (a role id and a one-time secret id delivered by the scheduler) suits YARN and orchestrated batch. **JWT/OIDC** suits human users.
2. **Policies** are path-based allow lists (`read` on `kv/data/etl/*`, `read` on `database/creds/etl-ro`) attached to the token.
3. **Secrets engines** produce the secret. The **KV** engine stores static values with versions. The **database** engine creates a database account on demand, with a TTL, and revokes it when the lease ends. The **AWS-compatible, PKI and SSH** engines mint object-store credentials, certificates (for the TLS settings in the encryption topic) and signed SSH identities. The **Transit** engine does not return keys at all: it encrypts, decrypts, signs and computes HMACs on request, which is ideal for tokenization and for the key-per-person scheme in the next topic.
4. **Leases and audit devices.** Every dynamic secret has a lease Vault can revoke early, and every request, successful or not, is written to an audit device.

```bash
vault write auth/kubernetes/role/spark-etl \
  bound_service_account_names=spark-etl \
  bound_service_account_namespaces=data-prod \
  policies=etl-read ttl=1h
```

**How a Spark job receives secrets.** There are three patterns, in the order to prefer them.

- **Sidecar or init container writes files.** The Vault Agent injector, the Vault Secrets Operator or the Secrets Store CSI driver authenticates as the pod, renders the secret into a file in a shared in-memory volume, and Spark reads the file. Spark's own `spark.authenticate.secret.file` and the Hadoop S3A credential-provider settings work this way. The application contains no Vault code, and the file is refreshed by the agent. Put the pod annotations or volume in the pod template rather than in the Spark command line.
- **Kubernetes Secrets populated by Vault.** An operator syncs Vault values into native Secrets, and Spark mounts them with `spark.kubernetes.driver.secrets.<name>=<mountpath>`, `spark.kubernetes.executor.secrets.<name>=<mountpath>`, or injects an environment variable with `spark.kubernetes.driver.secretKeyRef.<ENV_NAME>=<secret>:<key>`. Simple, but a native Secret is only base64 in etcd, so enable etcd encryption and restrict who can read Secrets.
- **The job calls Vault itself** (for example with `hvac` in Python) at start-up, using its own service account token. This allows dynamic database credentials and Transit calls from code. Do it on the **driver for driver-side resources and on each executor for its own connections**; do not read a secret on the driver and put it in a broadcast variable or a configuration, where it can leak into plans, the UI or logs.

> **Pitfall:** Setting a secret through `spark.conf.set` or `--conf` and relying on redaction. Redaction matches key names with a regex, not values; a secret under an unlucky name appears in the Environment tab and in the event log. The same applies to secrets interpolated into a JDBC URL, which appears in plans unless `spark.sql.redaction.options.regex` matches it.

::: deeper
**What the Kubernetes login flow does.** The pod's token is a signed JWT whose subject names the service account. The application (or sidecar) sends it to `auth/kubernetes/login` with a role name; Vault calls the cluster's TokenReview API to confirm the token is valid and unexpired, matches the service account and namespace against the role's bounds, and returns a client token with the role's policies and TTL. Using *bound* service account tokens (audience-scoped, time-limited projected tokens) rather than the old long-lived token Secrets shrinks the window if a pod is compromised.

**Vault does not remove the need for least privilege on the Kubernetes side.** If every Spark pod in a namespace shares one service account, then every pod gets every secret that account is allowed, including the executor pods that run user-supplied Python. Separate accounts for driver and executors, and policies that grant only what each needs, keep a malicious UDF from reading the driver's secrets.

> **Interview:** "How do your Spark jobs get the MinIO and database credentials?" From Vault, never from the image or Git. The driver pod authenticates through Vault's Kubernetes auth method with its service account, a Vault Agent sidecar renders short-lived credentials into a file, and Spark reads them through the S3A credential provider and a file-based JDBC password. Database credentials are dynamic with a one-hour lease, policies grant only the paths the job needs, and the audit device logs every read. For streaming I rely on file refresh by the agent or on restarting from checkpoints, because a Spark connection pool does not re-read credentials by itself.
:::

::: check
?? Why is Vault's Transit engine useful for PII?
It performs encryption, decryption and HMAC on request without ever returning the key, so application code cannot leak the key, and per-subject keys can be created and destroyed centrally.

?? What does the Kubernetes auth method actually verify?
The pod's service-account JWT, through the Kubernetes TokenReview API, plus that the service account and namespace match the Vault role.

?? Why avoid broadcasting a secret fetched on the driver?
Values in broadcast variables, configurations and plans can show up in the UI, logs and event log. Executors should fetch or read their own credentials.
:::

::: resources
- Docs: [Vault Kubernetes auth method](https://developer.hashicorp.com/vault/docs/auth/kubernetes) · service-account login and role bindings
- Docs: [Vault Transit secrets engine](https://developer.hashicorp.com/vault/docs/secrets/transit) · encryption, HMAC and key rotation as a service
- Docs: [Vault database secrets engine](https://developer.hashicorp.com/vault/docs/secrets/databases) · dynamic credentials with leases
- Docs: [Vault Agent injector on Kubernetes](https://developer.hashicorp.com/vault/docs/platform/k8s/injector) · render secrets into pod files
- Docs: [Spark on Kubernetes: secret management](https://spark.apache.org/docs/latest/running-on-kubernetes.html#secret-management) · mounting Secrets and `secretKeyRef`
:::

### PII, deletion and auditing

::: plain
Personal data is like a borrowed library book: you may use it for the stated purpose, you must be able to say where every copy is, and you must return it on request. In a lake, copies multiply (raw topic, bronze, silver, feature store, backups), so the work is less about hiding one column and more about knowing where the copies are and being able to remove them all.
:::

**Classify first.** Mark which columns are direct identifiers (email, phone, national id), quasi-identifiers (birth date plus postcode can single out a person) and sensitive attributes (health, religion). Put the classification in the catalog as column tags, so policies, masks and deletion jobs are driven by tags, not by someone remembering column names. **Minimize**: do not land fields you have no use for.

**Techniques**, from weakest to strongest protection, and what each costs:

| Technique | Reversible | Joinable | Use it for |
|---|---|---|---|
| Masking (`mask(email)`, partial display) | No | No | Showing data to people who need the shape, not the value |
| Plain hash (`sha2(email, 256)`) | No, but guessable | Yes | Nothing sensitive: low-entropy inputs such as emails and phone numbers are recovered by hashing candidates |
| Keyed hash / HMAC with a secret key | No, without the key | Yes | Pseudonymous join keys across tables |
| Tokenization (random token, mapping in a vault) | Only through the token service | Yes, on the token | Identifiers that must be recoverable by a few systems |
| Encryption (AES-GCM, key in KMS or Vault Transit) | Yes, with the key | No (random IV) | Values that must be read back by authorized code |

Spark SQL has the building blocks as built-in functions: `mask`, `sha2`, `hmac(key, message[, algorithm])` (new in Spark 4.3.0; on older versions do the HMAC outside Spark or in a UDF) and `aes_encrypt` / `aes_decrypt` (the default mode is GCM and each call without an explicit IV produces a different ciphertext).

```python
df.selectExpr("substr(hex(hmac('pepper-v1', email)), 1, 16) AS token",
              "mask(email) AS masked").show()
# +----------------+-------+
# |           token| masked|
# +----------------+-------+
# |EEFA210271A6A838|x@x.xxx|     <- the same email always gives the same token
# |EEFA210271A6A838|x@x.xxx|
# |3BE0EBACE4A815B5|x@x.xxx|
```

The literal `'pepper-v1'` stands in for a key fetched from Vault; never commit it. **Pseudonymized data is still personal data** in law (GDPR treats it as such, because the key can reverse it). Only true anonymization (aggregation, generalization with enough group size) takes data out of scope.

**Deleting a person.** A request must reach every copy within the regulator's window (GDPR: one month, extendable). Three places behave differently:

- **Lakehouse tables.** `DELETE FROM silver.customers WHERE customer_id = ...` marks rows deleted, but the old data files, and old snapshots reachable by time travel, still contain them. Iceberg needs `expire_snapshots` (and, for merge-on-read tables, compaction that applies delete files, plus `remove_orphan_files`). Delta needs `VACUUM` once the retention period (7 days by default) has passed; with deletion vectors enabled, rewrite files with `REORG TABLE ... APPLY (PURGE)` so purged rows leave the files. Batch deletions: one `DELETE ... WHERE id IN (...)` per day, not one commit per person. See [lakehouse](index.html#lakehouse).
- **Kafka.** A topic with the delete cleanup policy cannot remove one record; data goes only when its segment ages out. Choices: short retention for raw PII topics; a **compacted** topic keyed by the person, where a **tombstone** (key with a null value) lets compaction drop earlier values (after `delete.retention.ms`, and only in closed segments); or **crypto-shredding**: encrypt each person's fields with a per-person data key held in Vault or a KMS, and destroy that key, which makes every copy, including backups and downstream topics, unreadable at once. Kafka's broker-side security and retention settings are in [Kafka operations, security and sizing](#kops); for the official reference see the [Kafka security documentation](https://kafka.apache.org/43/security/).
- **Derived data.** Aggregates are usually fine; caches, feature stores, search indexes, exports to partners and backups are not. Keep a register of every sink of every PII column, and run the deletion job against each.

**Auditing and lineage.** Auditors ask "who read this person's data, and where did it flow?". Collect: Ranger audit events (user, resource, access type, decision), Kafka's authorizer log (logger `kafka.authorizer.logger`), HDFS audit logs, MinIO audit logging, Vault audit devices and the REST catalog's request logs. Ship them to one append-only store with its own access controls. For lineage, the OpenLineage Spark integration is registered as a Spark listener (`spark.extraListeners`) and emits the input and output datasets of each job to a backend such as Marquez or Apache Atlas, giving the answer to "which downstream tables contain this column".

> **Pitfall:** Salting with a constant in the code and calling it anonymous. A guessable input plus a known salt can be brute-forced offline in minutes. Use a secret key (HMAC) kept outside the data platform, rotate it with a version tag (`pepper-v1`), and treat a leaked key as a breach.

::: deeper
**Why hashes of phone numbers fail.** There are only about 10^10 possible ten-digit numbers, so a table of all their hashes is a few hundred gigabytes at most, and cheap to build. Emails are guessable from public dictionaries and breach lists. An HMAC makes the attacker need the key as well, which is why the key lives in Vault and is not part of the job code.

**Crypto-shredding trade-offs.** It works when data is encrypted on write with a key looked up by subject id. It costs a key lookup per record (cache data keys in the executor with a short TTL), makes the data unusable for analytics unless decrypted by an authorized job, and turns key management into the critical system: losing the key store loses the data. Keep a key backup policy separate from data backups, and be clear that backups containing the key undo the shredding.

**Compaction caveats.** A tombstone removes only older records *with the same key*; if the person's data is spread across other keys it stays. Compaction runs on closed segments, so the deletion takes effect after the active segment rolls and the cleaner runs, and consumers that read the topic earlier have already seen the data and must be told to purge their own copies.

> **Interview:** "A user invokes the right to be forgotten. Walk me through it." Look the person up in the identity register to get their ids. Delete across the layers, in order: delete rows in the Iceberg or Delta tables and then run snapshot expiry or VACUUM (and PURGE for deletion vectors) once the retention window allows, so files leave storage. For Kafka, raw topics expire by short retention, compacted topics get a tombstone, and any field encrypted with a per-person key is shredded by deleting the key. Run the same delete against caches, feature stores, exports and backups from the register, and record the request id, systems and completion time in an audit log. I would keep deletion batched and automated, because a manual process misses a copy.
:::

::: check
?? Why is `sha2(email, 256)` not anonymization, and what replaces it for a join key?
Emails are guessable, so candidates can be hashed and matched. Use HMAC with a secret key kept in Vault or a KMS, or tokenization.

?? After `DELETE` on a Delta table, why is the data still recoverable?
Old Parquet files and earlier table versions still contain the rows; time travel can read them until `VACUUM` removes them after the retention window.

?? How does crypto-shredding delete data from a Kafka topic that you cannot rewrite?
Each person's fields are encrypted with their own key. Destroying the key makes every stored copy unreadable.
:::

::: resources
- Docs: [Kafka security](https://kafka.apache.org/43/security/) · TLS, SASL, authorization and audit logging on the broker
- Docs: [Delta Lake VACUUM and deletion vectors](https://docs.delta.io/latest/delta-utility.html#remove-files-no-longer-referenced-by-a-delta-table) · retention and physical removal
- Docs: [Iceberg maintenance](https://iceberg.apache.org/docs/latest/maintenance/) · expire snapshots and remove orphan files
- Docs: [Spark SQL built-in functions](https://spark.apache.org/docs/latest/api/sql/index.html) · `mask`, `hmac`, `aes_encrypt`, `sha2`
- Docs: [OpenLineage Spark integration](https://openlineage.io/docs/integrations/spark/) · lineage events from jobs
:::

## Wrap-up

### Cheat sheet

| Topic | Key point |
|---|---|
| `spark.authenticate` | Shared-secret auth between Spark processes; off by default. YARN and Kubernetes generate a per-application secret; on Kubernetes prefer a mounted Secret file because the generated one sits in pod env vars |
| `spark.network.crypto.enabled` | AES RPC encryption; requires `spark.authenticate`. TLS alternative: `spark.ssl.rpc.*` |
| `spark.io.encryption.enabled` | Encrypts shuffle, spill and disk-cached blocks; not output tables or checkpoints |
| Kerberos on YARN | Keytab used at the edge; executors get delegation tokens only |
| Long jobs | Give `spark.kerberos.keytab` and `principal`; tokens renewed at `renewalRatio` 0.75 |
| Kubernetes identity | Service account with a namespace-scoped Role; mounted Secrets, not `--conf` |
| UI and history server | `spark.acls.enable`, view, modify and admin ACLs; filters or a proxy for login; TLS |
| Redaction | `spark.redaction.regex` and string and SQL variants; a net, not a design |
| Spark Connect | Token or gateway in front; bind privately; anyone connected can run code |
| Restricted SQL | `spark.sql.restrictedMode.enabled`: static, blocks reflect and `TRANSFORM ... USING` |
| Storage encryption | HDFS zones, MinIO SSE-KMS, Parquet modular encryption for per-column keys |
| Authorization | Storage ACLs plus a central policy: Ranger (Kyuubi AuthZ for Spark) or a REST catalog |
| Iceberg REST | Per-request authz and vended, short-lived storage credentials |
| Vault | Kubernetes or AppRole auth, dynamic secrets, Transit for HMAC and encryption |
| PII functions | `mask`, `hmac`, `aes_encrypt`; plain hashes are guessable |
| Lakehouse delete | DELETE, then expire snapshots or VACUUM (PURGE with deletion vectors) |
| Kafka delete | Short retention, tombstones on compacted topics, crypto-shredding |
| Audit and lineage | Ranger and broker audit logs, Vault audit device, OpenLineage listener |

### Practice

::: try
1. A Spark job on Kerberized YARN fails after seven days with an expired HDFS token. List the settings and steps to fix it, and say what changes if the job moves to Kubernetes.
:::
?? Answer to 1
Submit with `--principal` and `--keytab` (`spark.kerberos.principal`, `spark.kerberos.keytab`) so the application re-logs in and renews tokens at `spark.security.credentials.renewalRatio` (0.75) of their lifetime; list any extra filesystems in `spark.kerberos.access.hadoopFileSystems`. On Kubernetes the keytab is mounted from a Secret into the driver only, tokens are handed to executors, and `krb5.conf` comes from a config map.

::: try
2. Design the protections for a Spark cluster on Kubernetes shared by three teams: name the settings and objects for authentication, encryption and local disks.
:::
?? Answer to 2
One namespace and service account per team with a Role limited to pods; `spark.authenticate=true` with a mounted secret file; `spark.network.crypto.enabled=true` or `spark.ssl.rpc.*`; `spark.io.encryption.enabled=true`; UI behind an OIDC proxy with `spark.acls.enable=true`; a `NetworkPolicy` per namespace; secrets from Vault by agent sidecar; executors with `automountServiceAccountToken: false`.

::: try
3. Pseudonymize `email` so tables can be joined on it, without exposing the address, and show that the same input gives the same token.
:::
?? A solution to 3

```python
df.selectExpr("hex(hmac('<key-from-vault>', lower(trim(email)))) AS email_token")
```

Normalize the input (trim, lowercase) before the keyed hash; the same email gives the same token; rotate the key by versioning it.

::: try
4. A compliance officer asks you to prove that a deleted customer is gone from the lake, the Kafka topics and the feature store. Plan the deletion and the evidence.
:::
?? Answer to 4
Resolve ids from the register. Lakehouse: `DELETE`, then `expire_snapshots` or `VACUUM` (PURGE for deletion vectors) once retention allows. Kafka: tombstone on compacted topics, short retention on raw topics, destroy the per-person key if crypto-shredded. Feature store and exports: run the same delete. Evidence: a request id with timestamps per system, a count query returning zero, and the audit entries for the deletes.

### What comes next

The next section, [Spark conceptual question bank](#qspark), turns this material into interview practice: short, precise answers to the conceptual questions that senior rounds ask about Spark, including the security and governance topics above.
