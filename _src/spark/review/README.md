# Fact-check of the PySpark, Streaming and Kafka course (2026-12-29)

Each file `N.md` lists, for one batch of sections, what was wrong, the evidence (source file and line, official doc, JIRA or KIP page) and what was changed, then what could not be verified and was left as it is.

Checked mechanically for the whole course: all 990 links respond (22 are blocked for bots, not dead); all 120 Spark and Kafka source paths exist; 580 of 602 `spark.*` tokens exist in the Spark source or docs (the rest are Python calls, legacy keys described as legacy, and Delta or OpenLineage keys); every cited SPARK, KAFKA and KIP id was looked up and compared with its real title.

Not verified: sample outputs labelled "measured on Spark 4.3.0" (no Java runtime on the reviewing machine, so they could not be re-run), figure labels in `figs/*.js`, and a few blocked third-party pages (Netflix, Uber, ACM).

## Second pass: Kafka sections run against the real Kafka 4.4.0 release (2026-12-30)

`kafka-4.4.0/A.md` to `D.md` and `figs.md`: the 11 Kafka sections (kbasics, kstorage, krepl, kprod, kcons, ktxn, kstreams, kops, kfail, kver, sparkkafka) were checked against the Kafka 4.4.0 release (binary and source tag, checksums verified, Java 21) by running single-node and 3-node KRaft clusters, Java and Python clients, and the command-line tools; defaults were read from the 4.4.0 site docs and `*Config.java`. Each file lists what was wrong, the command or source line that proves it, what was tested and found correct, and what was not tested (JBOD disk failure, network partitions, TLS and OAuth, third-party tools, anything needing a long run). Spark-side claims in `sparkkafka` were checked against the Spark source only; Spark itself was not run.

## Third pass: Spark diagrams checked against the corrected text (2026-12-31)

`figures/1.md` to `6.md`: all 278 figure uses in the 68 Spark sections were read (labels, captions, aria text, numbers) against the corrected section text, the fact-check findings and the official docs, with no code run. 21 figures were changed (wrong caption counts, config switch names, step order, thread counts, one Kafka sink claim). Figures that are images of upstream Spark documentation (for example the Spark UI screenshots) were not inspected beyond their captions. Numbers labelled as real runs (`predict_counting`, `gotchas_recompute`, `gotchas_coalesce`) and the 38 "measured on Spark 4.3.0" sample outputs in the text were NOT re-run, by the user's decision that no code runs on this machine.
