/* security section diagrams */
Object.assign(FIGS, {
security_layers: { t: "Where each control sits on a Spark deployment", cap: "Every arrow is a trust boundary. Each one needs authentication (who is calling), encryption (can anyone read it on the wire) and, for the data paths, authorization (are they allowed). Local disks and checkpoint storage are the at-rest surfaces.",
  svg: S("sec1", 330, "Trust boundaries between client, Spark Connect server, driver, executors, storage and catalog",
    B(20, 40, 120, 56, "box", ["Client / BI", "notebook, app"]) +
    B(210, 40, 140, 56, "fill", ["Gateway / proxy", "TLS + token"]) +
    B(420, 40, 140, 56, "sp", ["Driver", "Connect server"]) +
    B(620, 40, 120, 56, "sp", ["Executors", "tasks, shuffle"]) +
    A("sec1", "M140 68 L208 68", "acc") + A("sec1", "M350 68 L418 68", "acc") + A("sec1", "M560 68 L618 68", "acc") +
    T(174, 30, "1", "b", "middle") + T(384, 30, "2", "b", "middle") + T(590, 30, "3", "b", "middle") +
    B(420, 150, 140, 52, "box", ["Catalog / policy", "Ranger, REST, UC"]) +
    B(620, 150, 120, 52, "box", ["Object store", "HDFS, MinIO"]) +
    B(280, 150, 120, 52, "box", ["Vault / secrets", "short-lived"]) +
    A("sec1", "M490 98 L490 148", "acc") + A("sec1", "M680 98 L680 148", "acc") + A("sec1", "M420 176 L402 176", "dash") +
    T(496, 130, "4", "b") + T(686, 130, "5", "b") + T(411, 168, "6", "b", "middle") +
    B(620, 240, 120, 44, "okf", ["Local disk", "shuffle, spill"]) +
    A("sec1", "M680 98 L750 98 L750 262 L742 262", "dash") +
    T(20, 140, "1  user auth: OIDC, bearer token, Kerberos", "sm") +
    T(20, 160, "2  Connect gRPC: TLS + token", "sm") +
    T(20, 180, "3  RPC: spark.authenticate + crypto or TLS", "sm") +
    T(20, 200, "4  authorization on table, column, row", "sm") +
    T(20, 220, "5  storage ACLs, TLS, server-side encryption", "sm") +
    T(20, 240, "6  secrets fetched at start, not baked in", "sm") +
    T(20, 260, "7  at rest: spark.io.encryption.enabled", "sm") +
    T(20, 300, "Audit logs are written at 1, 4 and 5.", "sm")) },
security_kerberos: { t: "Kerberos and delegation tokens for a long job on YARN", cap: "The keytab is used once, at submit time, to obtain delegation tokens. Executors carry only tokens. A renewal thread in the application master logs in again from the keytab and fetches fresh tokens before the old ones expire.",
  svg: S("sec2", 300, "Spark on YARN obtains HDFS and Hive delegation tokens from a keytab and renews them",
    B(20, 40, 150, 56, "box", ["spark-submit", "--keytab, --principal"]) +
    B(250, 40, 120, 56, "fill", ["KDC", "TGT / service ticket"]) +
    B(450, 40, 140, 56, "sp", ["HDFS NameNode", "Hive Metastore"]) +
    A("sec2", "M170 60 L248 60", "acc") + A("sec2", "M370 60 L448 60", "acc") +
    T(210, 52, "a", "b", "middle") + T(410, 52, "b", "b", "middle") +
    A("sec2", "M470 98 L150 148", "acc") + T(330, 112, "c  tokens", "sm") +
    B(20, 150, 170, 56, "sp", ["YARN ApplicationMaster", "driver + token holder"]) +
    B(420, 150, 150, 56, "sp", ["Executors", "tokens only, no keytab"]) +
    A("sec2", "M190 178 L418 178", "acc") + T(304, 170, "d  ship tokens", "sm", "middle") +
    A("sec2", "M105 206 L105 246 L495 246 L495 208", "dash") +
    T(300, 262, "e  at 75 percent of token lifetime: re-login from keytab, new tokens, push to executors", "sm", "middle") +
    B(620, 150, 120, 56, "okf", ["Data access", "HDFS, Hive, Kafka"]) +
    A("sec2", "M570 178 L618 178", "acc")) },
security_authz: { t: "Authorization and audit with an external policy service", cap: "Engines ask a central policy decision point instead of each keeping its own grants. The same decision applies to Spark, Trino or Flink, and every allow or deny lands in one audit store.",
  svg: S("sec3", 300, "Spark, Trino and Flink consult a policy service and catalog, then read storage with scoped credentials",
    B(20, 30, 120, 44, "box", ["Spark SQL"]) + B(20, 90, 120, 44, "box", ["Trino"]) + B(20, 150, 120, 44, "box", ["Flink / jobs"]) +
    A("sec3", "M140 52 L238 90", "acc") + A("sec3", "M140 112 L238 112", "acc") + A("sec3", "M140 172 L238 134", "acc") +
    B(240, 80, 150, 64, "fill", ["Catalog", "Iceberg REST / UC / HMS"]) +
    A("sec3", "M390 112 L458 112", "acc") +
    B(460, 40, 150, 56, "sp", ["Policy service", "Ranger: row, column"]) +
    A("sec3", "M535 98 L535 140", "acc") +
    B(460, 142, 150, 48, "okf", ["Audit store", "who, what, decision"]) +
    A("sec3", "M390 130 L458 220 L470 220", "dash") +
    B(460, 214, 150, 56, "box", ["Object store", "MinIO / HDFS"]) +
    A("sec3", "M610 242 L668 242", "dash") +
    T(700, 232, "scoped", "sm", "middle") + T(700, 250, "creds", "sm", "middle") +
    T(250, 60, "1 resolve table", "sm") + T(395, 104, "2 check", "sm") +
    T(395, 200, "3 vend creds", "sm") + T(20, 230, "Engine-side filters (Kyuubi AuthZ plugin)", "sm") +
    T(20, 248, "or catalog-side filters (REST) enforce row", "sm") + T(20, 266, "and column rules before data is returned.", "sm")) }
});
