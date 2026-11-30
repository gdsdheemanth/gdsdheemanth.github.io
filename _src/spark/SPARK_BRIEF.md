# Brief: rewrite one section of the PySpark, Streaming and Kafka course in full depth

The course is a static single page, "PySpark, Streaming and Kafka, explained end to end". The reader is an experienced data engineer preparing for senior Data Engineer interviews at product companies. The current section text is a short lesson plus a one-line-per-topic checklist. Your job is to turn your section into an **advanced, in-depth** course section in the same format as the companion courses: read `model_setup.md` (a finished section of another course) in full before writing and match its structure, tone and depth.

Working directory: `/Users/dheemanth/Desktop/projects/gdsdheemanth.github.io/_src/spark`. Everything below is relative to it.

## Inputs

- `course/<sid>.md`: the current content of your section. **Keep everything true and useful in it**: every fact, config, number, code example, figure reference and test question must survive somewhere in your rewrite (rephrased and expanded is fine). Fix anything that is wrong.
- `python3 skel.py <sid>`: title, part, previous and next section, and the original topic checklist. Cover every checklist item somewhere.
- **Original links (the user's curated internals documentation, must not be lost):** `python3 skel.py <sid>` prints every link the old section had (group references and links inside the old lesson). Every one of these URLs must appear in your rewrite, normally in the `::: resources` block of the topic it fits best (you may exceed 7 resources for that), keeping its note. `decheck.py` fails if any is missing.
- `figs/old.js`: existing figures. Keep every `[[fig:key]]` your section already uses (each key once in the section).

## What to produce

Overwrite `course/<sid>.md`. Add `figs/<sid>.js` with **2 to 4 new diagrams** (the user wants pictures): aim for at least one per topic where it explains a mechanism, sequence, layout or comparison (architecture, data flow, timelines, memory layouts, before/after). Keys start with `<sid>_`; place each with `[[fig:key]]` next to the text it explains. Do not edit any other file, do not run `build.py`, do not commit.

## Structure (same dialect as model_setup.md)

1. **Section intro** (before the first `##`): who it is for and what it assumes (name earlier sections), "What you will be able to do afterwards" (bullets), the big-picture mental model. Then: "Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more."
2. **Groups**: 1 to 3 `## <group title>` groups, each with a 1 to 3 paragraph bridge. You choose the group and topic titles (short, descriptive, no numbering).
3. **Topics**: 4 to 6 topics in the whole section (3 to 4 for small sections), each `### <title>` and, in order:
   - `::: plain` ... `:::` everyday words with an analogy, 2 to 5 sentences.
   - **Explanation**: what it is, why it exists, how it works inside Spark or Kafka, step by step. **The user wants depth of explanation, not lots of code**: most of the words go to prose, mechanisms, sequences, tables comparing options and worked reasoning. Code is optional and, when used, short and crisp (a few lines showing one idea, or a trimmed `explain()` / UI reading). Use `> **Pitfall:**` and `> **Tip:**` callouts, real configs with their defaults, numbers for sizing.
   - `::: deeper` ... `:::` advanced material: internals (classes and code paths in the Spark or Kafka source, for example `DAGScheduler`, `SortShuffleWriter`, `ReplicaManager`), edge cases, failure modes and how they show up in the UI or logs, performance trade-offs, version notes (Spark 3.5 → 4.0 → 4.1, Kafka 3.x → 4.x with KRaft), papers and design docs (SPIPs, KIPs), and at least one `> **Interview:**` callout with a model answer a senior candidate would give.
   - `::: check` ... `:::` 2 or 3 `?? question` lines, each followed directly by its answer (no blank line between; blank line between questions).
   - `::: resources` ... `:::` 4 to 7 lines `- Type: [Title](https://url) · note` (Type in `Docs`, `Paper`, `Blog`, `Book`, `Video`, `Repo`, `Spec`, `Article`, `Course`). Prefer spark.apache.org docs, kafka.apache.org docs, KIPs on cwiki.apache.org, SPIPs and JIRA issues, the Spark and Kafka source on GitHub, Jacek Laskowski's books.japila.pl, Databricks and Confluent engineering blogs, the original papers (RDD, Spark SQL, Structured Streaming, Kafka). Reuse the section references printed by `skel.py`.
   - Length: about 900 to 1,200 words per topic before resources. Section total about 6,000 to 7,000 words, hard cap 8,000. Depth comes from precise explanation, not padding.
4. **`## Wrap-up`** with `### Cheat sheet` (two-column table, 10 to 20 rows), `### Practice` (3 to 5 `::: try` exercises, each followed by `?? Answer to N` or `?? A solution to N`; a solution may be code after a blank line; at least one realistic interview or production task), and `### What comes next` (one paragraph naming the next section by its exact title, linked as `[Title](#nextid)`).

Interview-preparation sections (part "Interview preparation" and "Study plan") follow the same structure, but their topics are question types, answer frameworks and worked examples rather than engine internals; code only where it helps.

Markdown supported: `##`/`###`/`####`, paragraphs, `- ` and `1. ` lists, fenced code (```python, ```sql, ```text, ```bash, ```properties, ```java, ```scala), `|` tables (escape a literal pipe as `\|`), callouts, `?? question` + answer, `::: plain|deeper|check|try|resources` blocks closed by `:::`, `[[fig:key]]` alone on a line, inline `code`, **bold**, *italic*, [links](https://...). No HTML. Never write the literal text `</script`. A line starting with `## ` or `### ` inside a code block is fine, but avoid it.

Cross-links: other sections of this course as `[title](#sid)` (ids in `skeleton.json`). The Data Engineering course on the same site covers lakehouse formats (`index.html#lakehouse`), databases, orchestration and system design (`index.html#design`); link there instead of repeating.

## Code: short, and checked

- Keep examples few and short (typically 3 to 12 lines). No long programs.

- A Python 3.12 environment with PySpark is at `.venv` (`.venv/bin/python`; `pip show pyspark` gives the version). Run every PySpark example with `JAVA_HOME=/opt/homebrew/opt/openjdk@21 .venv/bin/python file.py` in local mode (`SparkSession.builder.master("local[4]")`), in a scratch folder such as `/tmp/sparkcheck/<sid>/`. Output comments and shown `explain()` / `show()` output must match what you actually got (you may trim plan output with `...`).
- Examples need no external services. Use small in-memory DataFrames or `spark.range`. Streaming examples can use the `rate` source, `memory` sink or files in a temp folder, with `trigger(availableNow=True)` or a short `processAllAvailable()`.
- Kafka: there is no broker. `confluent-kafka` is installed: construct `Producer`/`Consumer` objects and import-check, but do not run network code. Spark's Kafka source (`spark-sql-kafka-0-10`) is not available offline: syntax-check those snippets with `.venv/bin/python -m py_compile` and say they need the package.
- Never invent configs, defaults, class names, APIs or release versions. Do not attribute a feature to a specific Spark or Kafka release unless the official release notes or migration guide confirm it. Before writing that something does not exist, check with `SHOW FUNCTIONS`, `SET -v` or `help()`.
- Never invent configs, defaults, class names or APIs. Verify against the installed PySpark (`help()`, `spark.conf.get`, `SET -v` in Spark SQL) or the official docs. Web search and fetch are allowed, sparingly.

## Diagrams

`figs/<sid>.js` with `Object.assign(FIGS, { <sid>_name:{ t:"Title", cap:"Caption", svg:S("<sid>1", 260, "aria", body) } });` using `figs_helpers.js`: `S(markerId, height, aria, body)` 760-wide SVG, `B(x, y, w, h, cls, [lines], bold)` box, `A(markerId, "M.. L..", cls)` arrow (`ln`, `acc`, `kac`, `stc`, plus `dash`), `T(x, y, text, cls, anchor)` text (`sm`, `b`, `mono`, `tA`, `tK`, `tS`). Box classes `box`, `fill`, `sp`, `st`, `ka`, `pr`, `okf`. Unique marker id per figure. Keep box text short (about 7 px per character). Load test: `node -e "eval(require('fs').readFileSync('figs_helpers.js','utf8')+require('fs').readFileSync('figs/<sid>.js','utf8')); console.log(Object.keys(FIGS))"`. Render every new figure (scratch HTML loading `figs_helpers.js`, your file and the `.dg` CSS rules from `shell.html`, headless Chrome screenshot) and fix clipped, overlapping or out-of-box text.

## Facts and style

- Correct as of November 2026 (Spark 4.x, Kafka 4.x). Never invent APIs, defaults, benchmark numbers or version facts; leave a detail out if you cannot confirm it.
- On-prem and open source first: YARN and Kubernetes, HDFS, MinIO or S3-compatible storage, Iceberg and Delta, Kafka with KRaft. At most a one-line "On Google Cloud" note naming the managed equivalent where it adds value; no AWS or Azure services as examples.
- Write as the course, never in the first person: no "I ran", "I checked", "I tested", "your notes", "the checklist" or "the old text". State results directly ("On Spark 4.3.0 the plan shows ...").
- Plain, direct English; short sentences; define jargon on first use; no em dashes; no hype.
- Write the file in parts (intro, then group by group, then wrap-up) so nothing is lost if interrupted.

## Token budget

The user is on a limited plan. Read each input file once. Write the section in 3 or 4 appends, not many small edits. Run all code in one batch script. Render figures once, fix, render once more at most. Run linkcheck once at the end (once more only if something was bad). Do not paste long outputs back into your context.

## Checks before finishing

1. `python3 decheck.py <sid>`: 0 problems.
2. `python3 linkcheck.py course/<sid>.md`: no `bad` links.
3. Every figure key resolves; new figures load and were looked at.
4. Every PySpark example run; Kafka and spark-sql-kafka snippets import- or compile-checked.

## Report back (short)

Topics and words, figures (kept and new), checks (programs run, PySpark version), blocked links kept, anything unresolved.
