This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Two layers of security

::: plain
Security questions in data engineering interviews have two layers: securing the **platform** (who can talk to Spark and Kafka, and is traffic and disk encrypted) and governing the **data** (who can see which tables, rows and columns, and how personal data is protected and deleted).
:::



### Securing Spark

Spark's built-in security is off by default and is usually provided by the platform, but you should know the pieces:

- **Authentication between Spark processes**: `spark.authenticate=true` with a shared secret (generated automatically on YARN and Kubernetes) so only processes of the same application can connect.
- **Encryption in transit**: RPC encryption between driver and executors, and TLS for the Web UI and History Server.
- **Encryption at rest for local files**: `spark.io.encryption.enabled=true` encrypts shuffle and spill files on executors' local disks (important on shared nodes).
- **Kerberos** on Hadoop clusters: jobs authenticate with keytabs, and long-running applications obtain renewable **delegation tokens** for HDFS, Hive and Kafka so they keep working after a ticket would expire.
- **UI access control**: ACLs for who can view or kill jobs.
- **Spark Connect**: the gRPC endpoint should sit behind authentication (a platform gateway or proxy) rather than being exposed directly.
- **Spark 4.3** adds an opt-in **restricted SQL execution mode** and restricted unpickling in the Python client.

### Securing Kafka

- **TLS** for client-broker and inter-broker traffic (it costs CPU and disables zero-copy).
- **SASL authentication**: SCRAM (passwords), GSSAPI (Kerberos), OAUTHBEARER (OAuth tokens, with jwt-bearer and client-assertion grants in Kafka 4.1 and 4.3).
- **ACLs** per principal on topics, consumer groups, transactional ids and cluster operations.
- **Quotas** to stop one client from exhausting the cluster.

### Data governance

**Catalog-level access control** centralizes permissions: Unity Catalog, Apache Ranger or AWS Lake Formation grant read and write per catalog, schema, table and column, independent of which engine reads the data.

**Fine-grained controls**:

- **Row filters**: users see only rows they are entitled to (their region, their tenant).
- **Column masks**: sensitive columns are masked or hashed for most users.

```sql
-- Unity Catalog style example
CREATE FUNCTION mask_email(e STRING) RETURN CASE WHEN is_account_group_member('pii_readers') THEN e ELSE sha2(e, 256) END;
ALTER TABLE silver.customers ALTER COLUMN email SET MASK mask_email;
```

**Protecting personal data (PII)**:

- **Tokenization**: replace identifiers with tokens; the mapping lives in a separate, tightly controlled store.
- **Hashing with a secret salt (keyed hashing)**: lets you join on a pseudonymous id without exposing the original; plain unsalted hashes of emails or phone numbers can be reversed by brute force.
- **Encryption** of sensitive columns, with keys in a key management service.
- **Minimization**: do not land fields you do not need.

### The right to be forgotten

Deleting a person's data is harder than it looks in append-only systems:

- **Lakehouse tables**: run a row-level `DELETE` (or MERGE) for the person, then **vacuum / expire snapshots** so old files that still contain the data are physically removed. Until then, time travel can still read it.
- **Kafka**: you cannot delete individual records from a delete-policy topic; data disappears only when its segment ages out of retention. Options: short retention for raw PII topics, **compacted topics** keyed by the person where a **tombstone** removes the key, or **crypto-shredding** (encrypt each person's data with their own key and delete the key).
- **Derived data**: aggregates, caches, ML features and backups must be covered by the process too, which is why lineage matters.

### Auditing

Log who accessed which data and when (catalog audit logs, Kafka authorizer logs), and keep lineage so you can answer "where did this person's data flow?"

### Check yourself

::: check
?? What does `spark.io.encryption.enabled` protect?
Shuffle and spill files written to executors' local disks.

?? Why do long-running Spark jobs on Kerberized clusters need delegation tokens?
Kerberos tickets expire; renewable delegation tokens let the job keep accessing HDFS, Hive and Kafka.

?? Why is an unsalted SHA-256 of an email not real anonymization?
Emails are guessable, so attackers can hash candidate emails and match them; use keyed hashing with a secret or tokenization.

?? After deleting a user's rows from a Delta table, is the data gone?
Not until vacuum removes old files; earlier versions still reference them.

?? How can you honour deletion requests for data in Kafka?
Short retention on raw PII topics, compacted topics with tombstones keyed by the person, or crypto-shredding by deleting per-person encryption keys.
:::

## Spark security

The essentials of this area, one topic at a time.

### `spark.authenticate` and RPC encryption

Shared-secret authentication between Spark processes (off by default), plus RPC encryption.

### Encrypting shuffle and spill files (`spark.io.encryption.enabled`)

Encrypts local disk I/O; off by default.

### TLS for the UI and REST endpoints

Protect the web UI and history server.

### Kerberos, keytabs and delegation tokens for long-running jobs on YARN

Long jobs need renewable delegation tokens to keep accessing HDFS and Hive.

### Restricted SQL execution mode (4.3)

An opt-in mode that limits which SQL operations may run.

### Spark Connect authentication in front of the gRPC endpoint

Put an authenticating proxy or the platform's auth in front of the Connect server.

## Data governance

The essentials of this area, one topic at a time.

### Catalog-level access control: Unity Catalog, Apache Ranger, Lake Formation

Grant table, column and row permissions centrally.

### Row filters and column masking

Show each user only the rows and unmasked columns they are allowed to see.

### PII handling: tokenization, hashing with salt, encryption

Protect personal data while keeping it joinable where needed.

### Right-to-be-forgotten deletes in Kafka (compaction tombstones, short retention) and in lakehouse tables

Kafka can only delete by retention or compaction; lakehouse tables need row deletes followed by vacuum.

### Auditing and lineage

Record who accessed what, and where data flows.
