# Fact-check of the PySpark, Streaming and Kafka course (2026-12-29)

Each file `N.md` lists, for one batch of sections, what was wrong, the evidence (source file and line, official doc, JIRA or KIP page) and what was changed, then what could not be verified and was left as it is.

Checked mechanically for the whole course: all 990 links respond (22 are blocked for bots, not dead); all 120 Spark and Kafka source paths exist; 580 of 602 `spark.*` tokens exist in the Spark source or docs (the rest are Python calls, legacy keys described as legacy, and Delta or OpenLineage keys); every cited SPARK, KAFKA and KIP id was looked up and compared with its real title.

Not verified: sample outputs labelled "measured on Spark 4.3.0" (no Java runtime on the reviewing machine, so they could not be re-run), figure labels in `figs/*.js`, and a few blocked third-party pages (Netflix, Uber, ACM).
