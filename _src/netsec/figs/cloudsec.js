Object.assign(FIGS, {
cloudsec_shared:{ t:"Who secures which layer", cap:"The provider secures the layers at the bottom; you secure everything you put on top. The more managed the service, the higher the line moves up, but data and identities always stay with you.",
  svg:S("cloudsec1", 330, "Stacked layers from physical data centre up to data and identities, with the responsibility line moving by service type",
    B(20, 20, 200, 44, "box", ["Data and classification"]) + B(20, 70, 200, 44, "box", ["Identities and access (IAM)"]) +
    B(20, 120, 200, 44, "box", ["Application and configuration"]) + B(20, 170, 200, 44, "box", ["Guest OS, runtime, patches"]) +
    B(20, 220, 200, 44, "fill", ["Hypervisor, network, storage"]) + B(20, 270, 200, 44, "fill", ["Hardware and data centre"]) +
    T(250, 45, "You, on every service", "sm", "start") + T(250, 95, "You, on every service", "sm", "start") +
    B(470, 20, 270, 44, "ka", ["BigQuery, Pub/Sub (managed)"]) + T(605, 90, "you own data, IAM, policy and sharing", "sm", "middle") +
    B(470, 120, 270, 44, "sp", ["GKE, Dataproc (managed platform)"]) + T(605, 190, "you add workload config and images", "sm", "middle") +
    B(470, 220, 270, 44, "pr", ["Compute Engine VMs (IaaS)"]) + T(605, 290, "you also patch the guest OS", "sm", "middle")) },
cloudsec_perimeter:{ t:"Organisation policy, IAM and a service perimeter", cap:"Organisation policy sets what is allowed at all, IAM says who may act inside it, and a VPC Service Controls perimeter stops data leaving even when IAM says yes.",
  svg:S("cloudsec2", 300, "Organisation containing folders and projects, with a service perimeter around data projects and an outside attacker blocked",
    B(20, 20, 720, 44, "fill", ["Organisation: organisation policies, audit log sink, IAM at the top"]) +
    B(40, 90, 160, 44, "box", ["Folder: prod"]) + B(230, 90, 160, 44, "box", ["Folder: dev"]) +
    A("cloudsec2", "M380 64 L120 90") + A("cloudsec2", "M380 64 L310 90") +
    B(60, 170, 150, 50, "sp", ["Project: lake", "GCS, BigQuery"]) + B(230, 170, 150, 50, "sp", ["Project: etl", "Dataflow, Composer"]) +
    A("cloudsec2", "M120 134 L135 170") + A("cloudsec2", "M120 134 L305 170") +
    B(520, 170, 200, 50, "pr", ["Outside project or laptop", "valid credentials"]) +
    A("cloudsec2", "M520 195 L420 195", "kac") + T(470, 180, "denied", "tR", "middle") +
    T(50, 250, "Dashed line = service perimeter around the data projects", "sm", "start") +
    T(50, 275, "Calls across the line need an ingress or egress rule or an access level", "sm", "start") +
    '<rect x="40" y="155" width="360" height="80" rx="8" fill="none" stroke="#c0392b" stroke-dasharray="6 4"/>') },
cloudsec_envelope:{ t:"Envelope encryption", cap:"Data is encrypted with a data key; only the small data key is wrapped by the key in the KMS. Rotating or destroying the master key never means rewriting the big data.",
  svg:S("cloudsec3", 260, "Plaintext encrypted by a data encryption key, which is wrapped by a key encryption key held in KMS, stored next to ciphertext",
    B(20, 30, 140, 50, "box", ["Plaintext", "table, file"]) + B(210, 30, 160, 50, "sp", ["Encrypt locally", "DEK, AES-256-GCM"]) +
    B(420, 30, 150, 50, "okf", ["Ciphertext", "in bucket or disk"]) +
    A("cloudsec3", "M160 55 L208 55") + A("cloudsec3", "M370 55 L418 55") +
    B(210, 150, 160, 50, "fill", ["Data key (DEK)", "random, per object"]) + A("cloudsec3", "M290 150 L290 82") +
    B(420, 150, 150, 50, "ka", ["Wrapped DEK", "stored with data"]) + A("cloudsec3", "M370 175 L418 175") +
    B(600, 90, 140, 60, "st", ["KEK in Cloud KMS", "never leaves"]) + A("cloudsec3", "M600 130 L572 170") +
    T(600, 175, "wrap / unwrap call", "sm", "start") +
    T(380, 235, "Decrypt: ask KMS to unwrap the DEK (IAM checked, audit logged), then decrypt locally", "sm", "middle")) },
cloudsec_bq:{ t:"Layers of protection for a warehouse table", cap:"Each layer answers a different question: which rows, which columns, what is shown, and what leaves the perimeter.",
  svg:S("cloudsec4", 250, "Query passes through IAM, row policy, column policy tag and masking before reaching the result",
    B(20, 40, 120, 60, "box", ["Analyst", "runs a query"]) + B(170, 40, 130, 60, "sp", ["IAM", "dataset and table"]) +
    B(330, 40, 130, 60, "sp", ["Row policy", "which rows"]) + B(490, 40, 120, 60, "ka", ["Policy tag", "which columns"]) +
    B(640, 40, 100, 60, "okf", ["Result", "masked"]) +
    A("cloudsec4", "M140 70 L168 70") + A("cloudsec4", "M300 70 L328 70") + A("cloudsec4", "M460 70 L488 70") + A("cloudsec4", "M610 70 L638 70") +
    T(380, 140, "Authorised view: analysts get the view, the base table stays closed", "sm", "middle") +
    T(380, 165, "Masking rules (hash, null, last four) apply to users without the fine-grained reader role", "sm", "middle") +
    T(380, 190, "Audit logs record every read; a perimeter stops export to projects outside it", "sm", "middle")) },
});
