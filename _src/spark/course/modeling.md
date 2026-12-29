This section is for engineers who can build pipelines and now face a round where the only input is a product description: "a ride-sharing app", "an e-commerce site with returns", "ad impressions, clicks and conversions". You design the analytical tables on a whiteboard, then write queries against your own model while the interviewer changes the requirements. Some loops include a full round like this, and many others fold it into the system design round. It assumes [Data system design](#design) for the surrounding pipeline and [Table formats and storage optimization](#storageopt) for how tables are laid out on disk. The Data Engineering course holds the deep theory in [data modeling](index.html#modeling) and [warehousing](index.html#warehousing); this section is the interview version: a method, the patterns that come up again and again, and worked problems.

**What you will be able to do afterwards**

- Run the round in a fixed order (business process, grain, dimensions, facts, history, queries, scale) and say what to put on the board at each step.
- State the grain of any fact table in one sentence and spot a grain mix-up in someone else's schema.
- Choose between a transaction, periodic snapshot, accumulating snapshot and factless fact table, and between additive, semi-additive and non-additive measures.
- Pick the right slowly changing dimension type for a requirement, write the point-in-time join, and handle late-arriving data.
- Defend one big table against a star schema (and the reverse) in a columnar lakehouse, and choose partitioning and clustering from the query list.
- Design event tables, snapshots and cumulative tables, define metrics so two dashboards cannot disagree, and work three complete problems end to end.

**The mental model.** A model is a promise about what one row means. A good fact table says "one row per completed trip" and never breaks that sentence. A good dimension says "one row per version of a driver" and says which version a fact sees. Everything else (keys, partitions, nested columns, snapshots) is a way to keep that promise true as data arrives late, changes and grows. Interviewers do not grade the diagram's beauty. They grade whether every table has a stated grain, whether the queries they ask can be answered without double counting, and whether you notice what breaks when the data is messy.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## The round and the method

The first two topics apply to every prompt. The first is the shape of the round and the order of steps that keeps you on time. The second is the vocabulary of facts, dimensions and measures. Practise them until the vocabulary is automatic, because the interviewer's follow-ups come fast.

### What the round looks like and the grain-first method

::: plain
Designing tables from a product description is like designing a ledger for a shop you have never seen. Before you rule any columns you ask what a single line in the ledger stands for: one sale, one day of takings, one customer? Once that sentence is fixed, the columns write themselves, and anyone who adds up the ledger gets the same total. Skip the sentence and every column becomes an argument.
:::

**The shape of the round.** The prompt is one or two sentences. You have 45 to 60 minutes. A typical flow is 5 minutes of questions, 15 to 20 minutes drawing the model, 15 to 20 minutes writing queries against it (usually SQL, sometimes Spark), and the rest on changes: "now riders can share rides", "now we need history of driver ratings", "now it must handle 10 times the data". The model is scored on four things.

| Scored line | Strong answer | Weak answer |
|---|---|---|
| Framing | Asks who reads the tables and which questions they ask; lists the business processes | Starts drawing tables in the first minute |
| Grain and keys | Every fact has a one-sentence grain, a primary key and foreign keys to named dimensions | Columns listed with no statement of what a row is |
| Correctness | Measures are additive where claimed, joins cannot fan out, history is handled | Totals that double count after a join |
| Practicality | Partitioning, late data, backfills, data quality and cost are mentioned and tied to the queries | A textbook star schema that ignores how it will be loaded |

**The grain-first method.** The four-step design process from the Kimball books is the backbone, extended with the steps interviewers actually watch.

1. **Clarify the consumers and the questions.** Who uses the tables (analysts, dashboards, a machine learning team) and what are the five questions they ask? These questions become your test queries later. Also ask about volume, freshness and how long history matters.
2. **Pick the business process.** A business process is an event the company runs: requesting a trip, placing an order, showing an ad. Each process gets its own fact table. Names such as "revenue" or "engagement" are not processes; they are metrics computed from processes.
3. **Declare the grain.** Write the sentence "one row per ...". Be exact: "one row per order line", not "per order". If you cannot state the grain you cannot design the table.
4. **Choose the dimensions.** Everything that describes the event and is true at the grain: who, what, where, when, how. Each becomes a dimension key on the fact.
5. **Choose the facts (measures).** Numeric values true at the grain: fare, quantity, duration. Decide for each whether it is additive.
6. **Decide history and keys.** Which dimension attributes change and must the fact see the old or the new value? That decides the slowly changing dimension type and the key design.
7. **Write the test queries.** Run the clarified questions against the model on the whiteboard. A model that cannot answer one of them cleanly is wrong.
8. **Add scale and operations.** Partitioning, clustering, late data, backfill, retention, quality checks, data contracts with producers.

[[fig:modeling_method]]

> **Tip:** Say the grain aloud every time you name a table: "`fact_trip`, one row per requested trip". It makes the interviewer's job easy and exposes your own mistakes while they are still cheap to fix.

**Why the grain comes first.** The grain decides three things at once: which dimensions are legal, which measures can live in the table, and what a `COUNT(*)` means. Take shipping cost. If the grain is "one row per order line", an order-level shipping cost of 5.00 can only sit on the table by repeating it on every line, and `SUM(shipping_cost)` then overcounts for any order with two lines. The fix is not a clever query; it is to allocate the cost across lines (2.50 each) or to move it to an order-grain fact. This pattern, a measure true at a coarser grain pasted onto a finer one, is the most common modeling error in interviews.

**Mixing grains, the usual symptoms.** A table where some rows are daily totals and others are individual events. A column that is null for half the rows because it only applies to one event type. A `COUNT(DISTINCT order_id)` everywhere because the table has several rows per order and nobody trusts `COUNT(*)`. Each symptom has the same cure: split into one table per grain, and join at query time or build a derived table for a stated purpose.

**Using the interviewer's follow-ups.** Follow-ups fall into a few families and you can prepare for each.

| Follow-up | What they test | Where the answer lives |
|---|---|---|
| "How do I get X per Y?" | Does the model answer it without a fan-out join? | Test queries (step 7) |
| "What if the driver changes city?" | History handling | Slowly changing dimensions, next group |
| "What if events arrive a day late?" | Load design and late data | Late-arriving data, and the events topic |
| "What if the table has 10 TB?" | Partitioning, clustering, pre-aggregation | The lakehouse layout topic |
| "How do you know the numbers are right?" | Quality checks, reconciliation, metric definitions | The metrics paragraph in the layout topic |

::: deeper
**Business process, not report.** Kimball's insight is that a warehouse should be organised around processes that produce data, not around today's reports. Reports change; the process "an order is placed" does not. If you model one table per dashboard, you end up with twenty overlapping tables whose numbers disagree. If you model one fact per process and build the dashboard tables on top as derived marts, the base stays stable and the marts can be rebuilt.

**Where the dimensional approach is not the answer.** Some prompts, such as a social feed, are dominated by event volume and by "who did what when" questions. A strict star schema with a customer dimension is not the point; an event table plus daily aggregates is. Good candidates say so explicitly: "this is an event-heavy domain, so the core is an immutable event fact with an id and event time, and I will derive per-day aggregates from it". Dimensional modeling is a tool for describing context around facts, not a ritual.

**Inmon, Kimball and Data Vault in one paragraph.** Inmon builds a normalised enterprise warehouse first and derives marts from it. Kimball builds the marts directly as conformed stars. Data Vault separates keys (hubs), relationships (links) and descriptive history (satellites) to make loading and auditing simple at the cost of more joins. Interviews almost always want Kimball vocabulary; mention the others only when asked. The Data Engineering course compares them in [data modeling](index.html#modeling).

**Reading a bad schema.** A common variation: the interviewer shows a schema and asks what is wrong. Check, in order: is the grain stated; do any measures sit at the wrong grain; do any joins fan out (many-to-many without a bridge); are there columns that are null by event type; does a dimension attribute change without history; are natural keys used where they can be reused or change (an email address, a phone number).

> **Interview:** "You have 45 minutes. How do you start?" A model answer: "I ask who uses the data and for the five questions they most need answered, and I list the business processes the product runs. For the first process I state the grain in one sentence, then choose dimensions and measures, and I check each question against the model before I add the next table. I raise history, late data and scale after the first process is complete, because they change the design of the keys and the load, not the grain."
:::

::: check
?? Why does the grain come before the columns?
The grain defines what one row means, and that decides which dimensions are legal, which measures belong on the table and what `COUNT(*)` counts. Columns chosen before it usually mix levels of detail.

?? An order has three lines and a shipping cost of 6.00. The fact grain is one row per order line. What is wrong with a `shipping_cost` column of 6.00 on each line?
The measure is true at order grain but stored at line grain, so summing it gives 18.00. Allocate it (2.00 per line) or hold it in an order-grain fact.

?? What are step 1 and step 7 of the method, and how do they connect?
Step 1 collects the questions the consumers ask; step 7 runs those same questions as test queries against the model. A model that cannot answer one cleanly needs a new table or a different grain.
:::

::: resources
- Docs: [Kimball dimensional modeling techniques](https://www.kimballgroup.com/data-warehouse-business-intelligence-resources/kimball-techniques/dimensional-modeling-techniques/) · the reference list of grain, fact, dimension and slowly changing dimension techniques
- Book: The Data Warehouse Toolkit, 3rd ed. · Kimball and Ross; chapter 1 covers the four-step design process and the grain rule
- Book: Fundamentals of Data Engineering · Reis and Housley; the data modeling and architecture chapters give the modern framing
- Repo: [DataExpert.io handbook](https://github.com/DataExpert-io/data-engineer-handbook) · interview material including modeling prompts
- Docs: [Data Engineering course: data modeling](index.html#modeling) · the full theory behind this round
:::

### Facts, dimensions and measures

::: plain
A receipt has two kinds of information. The numbers you add up (price, quantity) are facts. The words that explain them (which shop, which cashier, which product, which day) are dimensions. A star schema puts the receipt line in the middle and hangs each explanation card on a spoke, so any question is "sum the numbers, grouped by words from some cards".
:::

**Facts record events or states; dimensions describe them.** A fact row holds foreign keys to dimensions and numeric **measures**. A dimension row holds descriptive attributes used to filter and group: rider name, city, product category, day of week. Fact tables are tall (millions to billions of rows) and narrow; dimension tables are short (thousands to millions) and wide. Queries sum measures from the fact and group by attributes from the dimensions.

[[fig:starSchema]]

**Star against snowflake.** A star joins each fact directly to denormalised dimensions: `dim_city` carries city, region and country on one row. A snowflake normalises the dimension into sub-tables (city to region to country). Snowflakes save a little storage and avoid repeated text, but cost extra joins and make queries harder to write. Dimensions are small, so the storage saving is negligible next to the fact table. In a columnar lakehouse the star is the default; say you would only snowflake to share a sub-dimension that several dimensions need and that changes often.

**The four fact table types.** The choice follows the question: events, regular state, process progress, or "did it happen at all".

| Type | Grain | Example | Typical question |
|---|---|---|---|
| Transaction | One row per event | A trip, a payment, a click | Total fare by city by week |
| Periodic snapshot | One row per entity per period | Account balance at day end, active subscriptions per day | Balance trend, subscribers at month end |
| Accumulating snapshot | One row per process instance, updated as milestones happen | An order with placed, paid, shipped and delivered timestamps | Average hours from paid to shipped |
| Factless | One row per occurrence, no numeric measure | A student attended a class; a product was shown in a search | How many students attended; which products were never shown |

A transaction fact is insert-only and the easiest to load. A periodic snapshot is the right tool when the entity has state but no event for every change (a balance with no transaction today still has a balance). An accumulating snapshot is the one fact type that is updated in place, so it needs a key and an upsert. A factless table answers "what did not happen" by anti-joining a coverage table against the occurrences.

**Additive, semi-additive and non-additive measures.** This distinction decides whether a number can be summed in a dashboard.

| Kind | Rule | Example | How to aggregate |
|---|---|---|---|
| Additive | Sums across every dimension | Fare, quantity, discount | `SUM` |
| Semi-additive | Sums across some dimensions, not across time | Account balance, inventory on hand | `SUM` across accounts, but take the last (or average) value over time |
| Non-additive | Never sums | Ratios, percentages, unit price | Store numerator and denominator, divide after summing |

Store the components of a ratio, not the ratio. An acceptance rate stored per driver per day cannot be rolled up to a city per week, because averaging averages weights every driver-day equally. Store `offers` and `accepts` and compute `SUM(accepts) / SUM(offers)` at the level you need.

```sql
-- Month-end balance per account from a daily periodic snapshot (semi-additive over time)
SELECT account_id, date_format(snap_date,'yyyy-MM') AS month,
       max_by(balance, snap_date) AS month_end_balance
FROM bal GROUP BY account_id, date_format(snap_date,'yyyy-MM');
```

On Spark 4.3.0 with two accounts and daily snapshots, this returns one row per account per month (account a1 January 120, February 90), whereas `SUM(balance)` over the month would add each day's balance and give a meaningless figure.

**Conformed dimensions and the bus matrix.** A **conformed dimension** is one shared version of a dimension (`dim_date`, `dim_rider`, `dim_city`) used by every fact that mentions it, with the same keys and attribute meanings. It is what lets you put "trips per city" next to "payments per city" without a mismatch. The **bus matrix** is a grid with business processes as rows and conformed dimensions as columns; a mark means the process uses the dimension. Drawing it for the first minutes of an interview is a strong signal: it shows the whole warehouse on one page and makes the shared dimensions obvious.

| Process | date | rider | driver | city | payment method |
|---|---|---|---|---|---|
| Trip | yes | yes | yes | yes | |
| Payment | yes | yes | | yes | yes |
| Driver daily snapshot | yes | | yes | yes | |

**Degenerate and junk dimensions, role-playing dates.** A **degenerate dimension** is an identifier with no attributes of its own, such as `order_id` or `trip_id`, kept on the fact as a grouping key. A **junk dimension** collects a handful of low-cardinality flags (is_promo, is_guest, channel) into one small table so the fact does not carry many narrow columns. A **role-playing dimension** is one physical dimension used several times with different meanings: `dim_date` joined as order date, ship date and delivery date.

> **Pitfall:** Facts that join to a dimension on a non-unique key silently multiply rows. If `dim_city` has two current rows for the same city key because a load ran twice, every trip in that city is counted twice. Test dimension keys for uniqueness in every load.

::: deeper
**Why stars win on columnar engines.** Columnar engines read only the columns a query touches, compress low-cardinality text well and broadcast small dimensions to every executor, so a join between a large fact and a small dimension is cheap (a broadcast hash join in Spark). That is why denormalised stars cost little; the cost shows up only when dimensions are large and change often. The Spark side of that join is in [Join internals and strategy](#joinphys) and the storage side in [Table formats and storage optimization](#storageopt).

**Many-to-many relationships.** A trip can have several riders (shared rides), an order can have several promotions. A fact row cannot hold a list of keys without breaking the grain. Options: (a) change the grain to one row per trip per rider, (b) add a **bridge table** between the fact and the dimension with a weight column so measures can be allocated, or (c) store the list as an array on the fact and explode when needed. Choose by the questions: if analysts group by rider, use (a) or (b); if the list is only displayed, (c).

**Measures that are not numbers.** Durations, counts and amounts are measures; timestamps are not (put them in a date or time dimension plus a raw timestamp column). A boolean is better modeled as a dimension attribute or a junk dimension than as a measure. A count of one per row (`trip_count = 1`) is a legitimate trick: it makes `SUM` work for counts and lets snapshots and transactions share one query shape.

**Fact table keys.** The primary key of a fact is usually a combination of its grain keys (`trip_id`) or the grain itself (rider, day). Declare it even when the engine does not enforce it; tests and deduplication depend on it. In a lakehouse the key is enforced by the load (MERGE on the key, or a dedup step), not by the table.

> **Interview:** "Is account balance additive?" A model answer: "No, it is semi-additive. You can sum balances across accounts at one point in time, but over time you take the value at period end, or an average, or the last value. I would model it as a periodic snapshot with one row per account per day, so the month-end balance is the latest snapshot in the month, and I would not store a monthly sum."
:::

::: check
?? Name the four fact table types and give a grain for each.
Transaction (one row per event), periodic snapshot (one row per entity per period), accumulating snapshot (one row per process instance, updated at milestones), factless (one row per occurrence with no measure).

?? Why store `offers` and `accepts` instead of an `acceptance_rate`?
A ratio is non-additive. Rolling a daily rate up to a week needs the weights; storing the components lets `SUM(accepts) / SUM(offers)` give the correct rate at any level.

?? What is a conformed dimension, and what does the bus matrix show?
A conformed dimension is one shared definition and key set used by every fact that references it. The bus matrix lists business processes against conformed dimensions, showing which processes can be combined.
:::

::: resources
- Docs: [Kimball dimensional modeling techniques](https://www.kimballgroup.com/data-warehouse-business-intelligence-resources/kimball-techniques/dimensional-modeling-techniques/) · fact table types, conformed dimensions, bridge tables and junk dimensions
- Book: The Data Warehouse Toolkit, 3rd ed. · Kimball and Ross; the bus matrix in chapter 4 and the fact table techniques
- Docs: [Spark SQL guide: join hints](https://spark.apache.org/docs/latest/sql-performance-tuning.html#join-strategy-hints) · how a small dimension is broadcast to a large fact
- Docs: [Data Engineering course: warehousing](index.html#warehousing) · star schemas, marts and the warehouse layers in depth
- Book: Fundamentals of Data Engineering · Reis and Housley; the section on dimensional modeling and the Inmon and Kimball approaches
:::

## History, events and the lakehouse

Dimensions change and events arrive late. This group covers how to keep history correct, then how the classic model is laid out in a lakehouse: layers, wide tables, event tables, snapshots, partitioning and metric definitions.

### Keys and slowly changing dimensions

::: plain
A school keeps a class list. When a pupil moves house you can cross out the old address (the list is tidy, the past is gone), or you can add a new line with the date and keep the old one (the past is kept, the list is longer). Which one is right depends on whether anyone will ever ask "where did this pupil live when the report was written?".
:::

**Natural and surrogate keys.** A **natural key** comes from the source system: a customer number, an email address. A **surrogate key** is a meaningless integer or hash the warehouse generates. Use surrogate keys when a dimension keeps history (one customer has several rows, so the natural key is not unique), when sources can reuse or change natural keys, and when several sources feed one dimension. Keep the natural key as an attribute (the **business key**) so you can find the row again. In a lakehouse, surrogate keys are usually a hash of the business key plus the version start (stable and rebuildable) rather than a sequence, because sequences do not survive parallel loads and replays.

**Slowly changing dimension (SCD) types.** The type is a requirement, not a taste: it says what a fact should see when an attribute changes.

| Type | What happens on change | History | Use when |
|---|---|---|---|
| 0 | Never changes | None needed | Birth date, original signup channel |
| 1 | Overwrite the value | Lost | Corrections, attributes nobody reports by over time |
| 2 | Close the old row, insert a new row with validity dates | Full | Anything analysts will group by "as of then": driver tier, customer segment, price band |
| 3 | Keep a `previous_value` column beside the current one | One step back | A single before and after comparison, such as old and new region during a re-org |
| 6 (hybrid) | Type 2 rows plus a "current value" column updated on every row of that entity | Full, and current is easy | Report by the version at event time and by today's value in one query |

[[fig:modeling_scd2]]

**Type 2 mechanics.** Each version of a dimension row carries `valid_from`, `valid_to` and `is_current`, and a new surrogate key. The current row has `valid_to` set to a far-future date such as 9999-12-31 (a value, not null, so range joins work). A change closes the current row (`valid_to` = change time) and inserts a new one. Facts then join in one of two ways: at load time the pipeline looks up the surrogate key valid at the event time and stores it on the fact, or at query time the fact joins on the business key with an event time range.

```sql
SELECT t.trip_id, d.tier, t.fare
FROM fact_trip t JOIN dim_driver d
  ON t.driver_id = d.driver_id
 AND t.request_ts >= d.valid_from AND t.request_ts < d.valid_to;
```

On Spark 4.3.0, with driver `d7` at tier bronze until 1 March and gold afterwards, a February trip returns `bronze` and a 5 March trip returns `gold`. Use a half-open interval (`>= valid_from`, `< valid_to`) so an event exactly on a boundary matches one row, never two.

**Choosing between the two join styles.**

| Style | Pro | Con |
|---|---|---|
| Surrogate key stored on the fact at load time | Cheap equality join; the answer is frozen at event time | Needs the dimension version to exist at load time; a correction to history means reloading facts |
| Business key plus time range at query time | No frozen state; history corrections apply immediately | A range join is slower and easy to write wrongly |

Most warehouses store the surrogate key, and keep the range join for backfills.

**Late-arriving facts and dimensions.** A **late-arriving fact** is an event that reaches the warehouse after the dimension changed (a trip from Tuesday arrives Thursday, after the driver's tier changed Wednesday). Use the event time to pick the version, not the load time. A **late-arriving dimension** is the reverse: the fact arrives before its dimension row exists (a rider id with no profile yet). Insert a placeholder row (an **inferred member**) with the business key, unknown attributes and a flag, keep the fact, and overwrite the placeholder when the real data comes. Never drop the fact and never point it at a shared "unknown" row without recording the business key, or you cannot repair it later.

> **Pitfall:** An SCD2 dimension that closes and inserts using the load time instead of the source change time. A replay then rewrites history with today's date, and every point-in-time join afterwards is wrong. Take `valid_from` from the source change timestamp, and make the merge idempotent on `(business_key, valid_from)`.

::: deeper
**Loading SCD2 with MERGE.** The standard load is a single `MERGE` from a staging table of changes into the dimension. It must both close the old row and insert the new one, which a plain `WHEN MATCHED` cannot do because one source row produces two target actions. The usual trick is to union the changes twice: once with a null merge key (so it falls into `WHEN NOT MATCHED` and inserts the new version) and once with the business key (so it matches and closes the current row). Delta, Iceberg and Hudi all support this; the details of row-level MERGE are in [Table formats and storage optimization](#storageopt). Always compare a hash of the tracked columns so unchanged rows do not generate new versions.

**Choose which columns are tracked.** Not every attribute deserves a new row. A rider's last-seen timestamp changes daily and would explode the dimension; keep volatile attributes out of the dimension (put them in a fact or a snapshot) or track them as Type 1. State the rule: "Type 2 for tier and vehicle, Type 1 for display name and email".

**Mini-dimensions.** A dimension with a fast-changing, low-cardinality attribute (a rating band, a credit score range) can split that attribute into a small separate dimension referenced directly from the fact. The big dimension stays stable, and the fact records the band valid at event time.

**Snapshot instead of SCD.** A different way to keep history is to snapshot the whole dimension daily (one row per entity per day). It is simple, needs no merge logic and makes "as of date" joins an equality on date, at the price of storing unchanged rows every day. It is a good answer for small dimensions or when the platform already snapshots sources; Type 2 wins when dimensions are large and changes are rare.

**Deletes.** Sources delete rows. Keep a `is_deleted` flag and a `deleted_at`, or close the validity range without opening a new row, so facts that referenced the entity still join.

> **Interview:** "Drivers change tier. How do you model it so last month's revenue is attributed to the tier at the time?" A model answer: "`dim_driver` is Type 2 with `valid_from`, `valid_to` and a surrogate key. The trip fact stores the driver surrogate key looked up at event time, so a join on the key gives the tier the driver had then. If a tier change arrives late, I rebuild the affected facts or use the range join for the backfill. For today's tier I add an `is_current` filter or a Type 6 current column."
:::

::: check
?? When do you need a surrogate key rather than the natural key?
When a dimension keeps history (several rows per business key), when source keys can change or be reused, or when several sources feed one dimension.

?? Why use a half-open interval in the Type 2 join?
With `>= valid_from AND < valid_to`, an event exactly at a boundary matches only the new row. A closed interval matches two rows and doubles the fact.

?? A fact arrives before its dimension row exists. What do you do?
Insert an inferred member with the business key and a placeholder flag, load the fact against it, and update the row when the real dimension data arrives.
:::

::: resources
- Docs: [Kimball dimensional modeling techniques](https://www.kimballgroup.com/data-warehouse-business-intelligence-resources/kimball-techniques/dimensional-modeling-techniques/) · SCD types 0 to 7, surrogate keys and late-arriving data
- Docs: [Delta Lake: MERGE](https://docs.delta.io/latest/delta-update.html) · upsert syntax used for SCD2 loads
- Docs: [Iceberg: Spark writes (MERGE INTO)](https://iceberg.apache.org/docs/latest/spark-writes/) · row-level changes on Iceberg
- Book: The Data Warehouse Toolkit, 3rd ed. · Kimball and Ross; chapters on slowly changing dimensions and inferred members
- Docs: [Data Engineering course: data modeling](index.html#modeling) · SCD patterns and Data Vault in depth
:::

### Lakehouse layout: layers, wide tables, events and partitions

::: plain
A kitchen has a delivery area where boxes arrive untouched, a prep area where food is washed and cut, and a serving counter where plates are ready. The layers of a lakehouse follow the same logic. Modeling questions are mostly about which counter a table lives on, how wide a plate may be, and how the shelves are arranged so the cook finds ingredients fast.
:::

**Medallion layers and what belongs where.** Bronze keeps raw events exactly as received, append-only, with ingestion metadata, so anything can be replayed. Silver holds cleaned, typed, deduplicated tables: facts at their grain and conformed dimensions with history. Gold holds business-level tables: aggregates, marts and the one big tables that dashboards read. The dimensional model you draw in an interview lives mostly in silver and gold. Say where each table lives and which layer is the source of truth for rebuilds (bronze).

**One big table (OBT) against a star schema.** An OBT is a wide table in which each fact row already carries the dimension attributes it needs.

| Question | Star schema | One big table |
|---|---|---|
| Query simplicity | Joins needed | One table, no joins |
| Scan speed in a columnar engine | Fast, small dimensions broadcast | Fastest; only needed columns are read, but wide rows cost more to write |
| Attribute history | Kept by SCD in the dimension | Frozen at write time; a change means rewriting history |
| Storage | Smaller | Larger, though compression of repeated values keeps it manageable |
| Updating an attribute | One row in a dimension | Rewrite every fact row that holds it |
| Governance | One definition per attribute | Several definitions can drift into different OBTs |

The practical answer is "both": a star in silver as the source of truth, and an OBT in gold built from it for dashboards that need speed and simplicity. The OBT is derived, so it can be rebuilt when a definition changes. State that rule: wide tables are products, not sources. See [Table formats and storage optimization](#storageopt) for why wide, sorted tables skip files well.

**Nested types against normalised tables.** An order with its items can be stored as one row with an `items ARRAY<STRUCT<...>>` column or as two tables (order and order line). Nested types avoid a join and keep related data together, and they are natural for event payloads. They hurt when you need to filter or aggregate on the inner fields in every query (explode is expensive and hides the line-level grain), and when you must update one inner element. A good rule: keep the line-level fact normalised for analytics, and keep nested forms in bronze or in a serving table where the whole object is always read together.

**Event schema design.** Events are the raw material of facts, so their design decides what you can do later.

| Field | Purpose |
|---|---|
| `event_id` | Globally unique id; the deduplication key |
| `event_type` and `schema_version` | Route and evolve the payload |
| `event_time` | When it happened on the device or service; drives event-time windows and late data |
| `ingest_time` | When the platform received it; used for freshness and lateness metrics |
| `entity ids` (user, session, trip) | Join keys to dimensions |
| `producer` | Which service emitted it; for debugging and ownership |
| `payload` | The typed, versioned body |

Make events immutable and carry the full state needed for the fact, rather than a diff the consumer must combine. Use one envelope for all events and a typed payload per event type.

**Snapshots and cumulative tables for history.** Two patterns keep state over time without scanning all events. A **periodic snapshot** stores the full state each day (one row per entity per day). A **cumulative table** carries the state forward: today's row is built from yesterday's row plus today's events, for example a user row with an array of dates active in the last 30 days, or a running lifetime count. Cumulative tables make retention, streaks and "days since last active" cheap, because no query rescans history. Their cost is that they are sequentially dependent: a bad day corrupts every later day until rebuilt, so keep the last good snapshot and the ability to recompute from events.

**Partitioning and clustering follow the query list.** Partition by the coarse filter that almost every query uses, usually event date, so a query scans only the days it needs. Do not partition by a high-cardinality column (user id) because it creates millions of tiny files. Inside a partition, sort or cluster by the next most common filter or join key (city, driver id) so files can be skipped by min and max statistics. Rules of thumb: a partition holds at least a few hundred MB; if a day holds 50 MB, partition by month. State the reason aloud: "queries filter by day and city, so partition by `request_date` and sort by `city_id`". The mechanics (file sizes, Z-order, liquid clustering, compaction) are in [Table formats and storage optimization](#storageopt).

**Metric definitions.** A common interview probe is "two dashboards show different weekly active users". The cure is to define each metric once: name, grain, filter, time window, source table and owner. A metric is a function of a table at a grain, for example "Weekly active riders = distinct `rider_id` with at least one completed trip in the ISO week, from `fact_trip` where `status = 'completed'`". Keep that definition in code (a semantic layer or a view), not in each dashboard, and test it against a reconciliation total.

::: deeper
**Data contracts.** A data contract is an agreement between the team that produces events or tables and the team that consumes them: schema, field meanings, units, nullability, delivery time and who to call. It is enforced in CI (a schema registry compatibility check for Kafka events, a test on the producer's schema change) and at runtime (quality checks that quarantine bad rows instead of failing the load). The value is that a renamed column becomes a failed pull request, not a silent null in a gold table three weeks later. Mention what happens on breach: the producer owns the fix, the consumer's job reads from the last valid schema, and bad rows go to a dead-letter table with a reason.

**Late and duplicate events.** Because events carry `event_id` and `event_time`, silver can deduplicate with a `MERGE` on `event_id` or a window of "keep the latest per id", and can assign events to the event-time partition they belong to. Late events then land in old partitions, which means downstream aggregates for those days must be recomputed. Choose and state a lateness horizon (for example 3 days) and rebuild only partitions inside it.

**Cost of wide tables.** A wide gold table with 400 columns compresses well, but each update touches many files, and one large nested struct in every row inflates read cost for queries that never need it. Split rarely used blocks into side tables joined on the key, and keep the hot 30 columns in the main table.

**Z-order and clustering are not partitioning.** Partitions are directories, so too many create small files. Clustering (sort order, Z-order, Iceberg sort orders, Delta liquid clustering) is a file layout inside partitions that improves skipping without changing the directory structure. Prefer clustering for high-cardinality filters such as `driver_id`.

**Backfills.** Because gold is derived from silver and silver from bronze, a backfill is a rebuild of a range of date partitions with idempotent writes (overwrite the partition, or MERGE on keys). Say how you would run it: parameterised by date, in a separate queue, to a staging table, diffed against current numbers, then swapped in.

> **Interview:** "One big table or star schema?" A model answer: "A star schema is my source of truth in silver, because it keeps history in the dimensions and has one definition per attribute. For dashboards I build a one big table in gold from the star, because in a columnar engine it avoids joins and reads only the needed columns. The wide table is derived and rebuildable, so frozen attributes are acceptable and a definition change is a rebuild."
:::

::: check
?? Which layers hold which model objects?
Bronze holds raw events; silver holds typed, deduplicated facts and dimensions with history; gold holds aggregates and wide tables for consumption.

?? Why is partitioning by `user_id` a mistake?
It creates millions of tiny partitions and files. Partition by a coarse, low-cardinality column such as date and cluster by user or city inside the partition.

?? What does a good event envelope contain and why?
A unique `event_id` (dedup), `event_time` and `ingest_time` (late data and freshness), a type and schema version (evolution), entity ids (joins), and a typed payload.
:::

::: resources
- Docs: [Delta Lake: liquid clustering](https://docs.delta.io/latest/delta-clustering.html) · clustering inside tables instead of partitions
- Docs: [Iceberg: partitioning and sort orders](https://iceberg.apache.org/docs/latest/partitioning/) · hidden partitioning and partition transforms (sort orders are covered in the Spark DDL and writes pages)
- Docs: [Spark Structured Streaming: handling late data and deduplication](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#handling-late-data-and-watermarking) · watermarks for event-time tables
- Book: Fundamentals of Data Engineering · Reis and Housley; the storage and data modeling chapters
- Docs: [Data Engineering course: data modeling](index.html#modeling) · layers, denormalization and data contracts
- Docs: [Table formats and storage optimization](#storageopt) · file sizes, clustering and compaction
:::

## Worked problems

Three problems cover most prompts. Each follows the same order: grain, dimensions, facts, history, test queries, scale. Use them as templates: the social feed and streaming video prompts reduce to an event fact plus daily aggregates (as in the ads problem), and subscriptions to a periodic snapshot or Type 2 periods.

### Ride-sharing, e-commerce with returns and ad attribution

::: plain
The three problems are three different shapes. Ride-sharing is a trade of one event with several actors. An order with returns is a process that moves through steps and can be reversed. Ad attribution is a chain of events that must be linked after the fact. Learn the shape and you can model any prompt that looks like it.
:::

**Problem 1: ride-sharing (trips, drivers, riders, payments).**

[[fig:modeling_ride]]

- **Questions to ask.** Is a trip shared between riders? Do cancelled and unfulfilled requests matter? Are payments one per trip or split? Which questions: weekly active riders per city, driver acceptance rate, average wait time, revenue per trip, refunds.
- **Facts.**
  - `fact_trip`: grain one row per requested trip (completed or cancelled). Keys `trip_id` (degenerate), `rider_key`, `driver_key`, `pickup_city_key`, `request_date_key`. Timestamps `request_ts`, `accept_ts`, `pickup_ts`, `dropoff_ts`; measures `distance_km`, `fare`, `surge_multiplier`; `status`. Partitioned by request date, sorted by city.
  - `fact_payment`: grain one row per payment attempt, key `payment_id`, `trip_id`, `method_key`, `amount`, `status`. A refund is a new row with a negative amount or a `refund` type, never an update to the old row, so history and reconciliation stay intact.
  - `fact_driver_daily`: periodic snapshot, one row per driver per day: online minutes, offers received, offers accepted, trips, earnings. Store `offers` and `accepts` so the acceptance rate rolls up.
  - `fact_offer` (if the question needs matching): one row per offer sent to a driver, with outcome. This is the transaction grain from which the daily snapshot is derived.
- **Dimensions.** `dim_rider`, `dim_driver` (Type 2 for vehicle and rating tier), `dim_city`, `dim_date`, `dim_payment_method`. `dim_city` and `dim_date` conform across all facts.
- **Test queries.** Weekly active riders per city is `COUNT(DISTINCT rider_key)` over completed trips by ISO week; average wait is `AVG(pickup_ts - request_ts)` per hour of day; acceptance rate drop is `SUM(accepts) / SUM(offers)` by driver by week, compared across weeks; revenue by driver tier uses the Type 2 surrogate key so a driver's trips map to the tier at the time.
- **Follow-ups to be ready for.** Shared rides: change the grain to one row per trip per rider, or add a bridge with a fare allocation weight. Cancelled trips: stay in `fact_trip` with `status` and null drop-off, so cancellation rate is a query, not a different table. Tips and tolls: separate measures on the payment, not columns on trip, because they arrive later. Driver city changes: Type 2 on the driver dimension, or the city taken from the trip itself (the trip's pickup city is a fact of the trip, not of the driver).

**Problem 2: e-commerce order lifecycle with returns.**

- **Grain decisions.** The base fact is `fact_order_line`, one row per product per order, because price, quantity, discount and the return all happen at line level. `order_id` is a degenerate dimension. Order-level amounts (shipping, tax) are allocated to lines or stored in `fact_order`, grain one row per order.
- **Process tracking.** `fact_order_fulfilment` is an accumulating snapshot with one row per order (or per line) and a timestamp column per milestone: `placed_ts`, `paid_ts`, `shipped_ts`, `delivered_ts`, `returned_ts`. The row is updated as each milestone happens. A null milestone means "not yet", so "orders paid but not shipped within 48 hours" is a filter on two columns.
- **Returns.** `fact_return`, one row per returned line, keyed by `return_id` with `order_line_key` and reason, quantity, refund amount. Do not delete or edit the original sale: net revenue is sales minus returns, computed from two facts at the same line grain. Returns outside the window or partial returns work because they are rows, not edits.
- **Dimensions.** `dim_customer` (Type 2 for segment), `dim_product` (Type 2 for category and price band), `dim_date` role-played as order, ship and delivery date, `dim_promotion` (a bridge when several promotions apply to one line), `dim_warehouse`.
- **Test queries.** Net revenue by category by month is `SUM(sale_amount) - SUM(refund_amount)` joining sales and returns on line key; average hours to ship comes from the snapshot columns.

```sql
SELECT order_id, timestampdiff(HOUR, placed_ts, shipped_ts) AS hours_to_ship,
       delivered_ts IS NULL AS in_transit
FROM fact_order_fulfilment;
```

On Spark 4.3.0 an order placed at 10:00 on 1 May and shipped at 09:00 on 2 May returns 23 hours, and a null `delivered_ts` marks it in transit.

- **Pitfalls.** Joining `fact_order_line` to `fact_return` on `order_id` fans out (several lines, several returns). Join on the line key. Revenue recognised at order time and revenue after returns are different metrics; name both.

**Problem 3: ad impressions, clicks and conversions with attribution.**

- **Facts.** Three event facts: `fact_impression` (one row per ad shown), `fact_click` (one row per click, carrying `impression_id`), `fact_conversion` (one row per purchase or signup, carrying a `user_key` and conversion time). Impression and click volume is orders of magnitude above conversions, so impressions are partitioned by hour or day and kept for a shorter retention.
- **Linking.** Click to impression is a key join (`impression_id`). Conversion to click is not: the conversion event rarely knows which ad drove it. Attribution is a modeling step that assigns each conversion to one or more touchpoints inside a window.
- **Attribution table.** `fact_attribution`, grain one row per conversion per attributed touch, with `conversion_id`, `touch_id`, `touch_type`, `model` (last click, first click, linear), `credit` (a weight between 0 and 1, summing to 1 per conversion per model) and `window_days`. Storing the weight keeps `SUM(credit * revenue)` correct and lets several attribution models live side by side.
- **Dimensions.** `dim_campaign`, `dim_ad`, `dim_user` (hashed), `dim_placement`, `dim_date`. Campaign attributes change, so use Type 2 where reports must show the name at the time.
- **Late and duplicate events.** Impressions and clicks are duplicated by retries, so each carries an `event_id` and silver deduplicates on it. Conversions can arrive days late; the attribution table must be rebuilt for conversions inside the attribution window, so run it as an idempotent per-date job over `[T - window, T]`.
- **Test queries.** Click-through rate is `SUM(clicks) / SUM(impressions)` stored as components; cost per acquisition is spend over attributed conversions by model; "which campaigns drive the most first-touch conversions" filters `fact_attribution` on model and credit.
- **Pitfalls.** Attributing a conversion to a click that occurred after it (always bound the touch time below the conversion time); counting a user-level conversion once per device; summing credits across models.

::: deeper
**What changes at 10 times the scale.** Fact tables grow linearly, dimensions barely. Partition by day, cluster by the common filter, and pre-aggregate the heaviest queries (hourly impressions by campaign) into gold. Move high-volume events (impressions) to a short retention in a cheap table with a sampled copy for long-range analysis. If a single driver or advertiser dominates, note the join skew and let adaptive execution and salting handle it (see [Skew](#skew)).

**What changes for streaming.** If fares and trips must be fresh in minutes, the same model is fed by a streaming job with event-time watermarks; the accumulating snapshot is updated by MERGE, and the periodic snapshot is closed at day end with a lateness horizon. The pipeline design belongs to [Data system design](#design).

**Quality checks to name.** Uniqueness of the fact key and of every dimension key, referential integrity (every fact key exists in its dimension or is an inferred member), row count against the source, and reconciliation totals (payments equal fares plus tips minus refunds per day).

**Slowly growing dimensions.** If `dim_product` has 50 million rows with daily price changes, Type 2 explodes. Move price to a `fact_price_history` or snapshot and keep the dimension for stable attributes.

> **Interview:** "Where do cancelled trips go, and how do you compute cancellation rate?" A model answer: "In `fact_trip`, at the same grain with a `status` column, because a cancelled request is still a requested trip. Cancellation rate is `SUM(is_cancelled) / COUNT(*)` where `is_cancelled` is 0 or 1 per row, so it rolls up by any dimension. Payments for cancelled trips (a cancellation fee) are separate rows in `fact_payment`, not columns on the trip."
:::

::: check
?? In the e-commerce model, what is the grain of the returns fact, and why not edit the original sale row?
One row per returned order line. Sales are immutable events; returns are new events, so net revenue is sales minus returns and the history of both stays auditable.

?? Why does the attribution table store a credit weight?
So several attribution models can coexist and `SUM(credit * revenue)` stays correct, with credits summing to 1 per conversion per model.

?? A driver acceptance rate is stored per driver per day. What breaks at city and week level?
Averaging daily rates weights every driver-day equally. Store offers and accepts and divide after summing.
:::

::: resources
- Repo: [DataExpert.io handbook](https://github.com/DataExpert-io/data-engineer-handbook) · modeling prompts and worked data engineering interview material
- Docs: [Kimball dimensional modeling techniques](https://www.kimballgroup.com/data-warehouse-business-intelligence-resources/kimball-techniques/dimensional-modeling-techniques/) · accumulating snapshots, bridge tables and allocation
- Book: The Data Warehouse Toolkit, 3rd ed. · Kimball and Ross; retail, order management and advertising case studies
- Book: Fundamentals of Data Engineering · Reis and Housley; modeling for analytics and serving
- Docs: [Data Engineering course: warehousing](index.html#warehousing) · marts and star schemas in practice
:::

## Wrap-up

### Cheat sheet

| Topic | Remember |
|---|---|
| Method | Questions, process, grain, dimensions, facts, history, test queries, scale |
| Grain | One sentence: "one row per ..."; decides dimensions and measures |
| Fan-out | A measure at a coarser grain than the table overcounts when summed |
| Star schema | Fact joined to denormalised dimensions; default in columnar engines |
| Snowflake | Normalised dimensions; extra joins, rarely worth it |
| Transaction fact | One row per event; insert-only |
| Periodic snapshot | One row per entity per period; for balances and counts of state |
| Accumulating snapshot | One row per process, milestone timestamps, updated in place |
| Factless fact | Records occurrence; answer absence with an anti-join |
| Additivity | Sum fare; take last balance over time; store parts of a ratio |
| Surrogate key | Stable generated key; required when history is kept |
| SCD 1 and 2 | Overwrite and lose history, or version rows with validity dates |
| Point-in-time join | `event_ts >= valid_from AND event_ts < valid_to` |
| Late data | Event time picks the dimension version; inferred members cover missing dimensions |
| Conformed dimensions | Shared across facts; shown in the bus matrix |
| OBT and star | Star in silver for truth, wide table in gold for speed |
| Partitioning | Coarse date partition, cluster by the common filter, avoid high cardinality |
| Events | Unique id, event time, ingest time, type, version, typed payload |
| Metrics | One definition per metric: grain, filter, window, source, owner |

### Practice

::: try
**1. Find the grain error.** A table `orders_fact` has one row per order line with columns `order_id`, `product_key`, `quantity`, `line_amount`, `shipping_cost`, `order_total`. A dashboard sums `order_total` and reports a revenue that is 2.3 times the finance figure. Explain why and fix the model.
:::

?? A solution to 1
`order_total` is an order-grain measure repeated on every line, so an order with three lines is counted three times. Fix by removing it from the line fact, moving order-level values to `fact_order` (one row per order), and allocating `shipping_cost` to lines if line-level analysis needs it. Add a test that `SUM(line_amount)` per order equals the order amount.

::: try
**2. SCD2 backfill.** `dim_driver` is Type 2 and a data error set driver `d9` to tier gold three weeks ago instead of silver. Describe how to correct history and the facts that depended on it.
:::

?? A solution to 2
Correct the dimension by closing the wrong version at the right time and inserting the right one (or updating the tier on the affected row if the error did not represent a real change). If facts store the surrogate key, re-run the key lookup for trips in the affected window and overwrite those date partitions; if facts join by range, no fact change is needed. Rebuild gold tables for those dates, and diff before and after.

::: try
**3. Design the round.** You are given "a food-delivery app: customers, restaurants, couriers, orders". In 15 minutes, list business processes, grains, dimensions and the first three test queries.
:::

?? A solution to 3
Processes: order placement, delivery, payment, courier shift. Grains: `fact_order` one row per order, `fact_order_item` one per item, `fact_delivery` one per delivery leg, `fact_courier_shift` one per shift. Dimensions: customer, restaurant (Type 2 for cuisine and menu tier), courier, city, date, time of day. Queries: orders per restaurant per week, average delivery time by hour and city, customer repeat rate (customers with a second order within 30 days divided by customers with a first order).

::: try
**4. Production task.** Two dashboards report different weekly active users for the same week, 4.1 million and 3.8 million. Find the cause.
:::

?? A solution to 4
Compare the metric definitions: the table and grain used, the filter (completed versus any event), the week boundary (ISO week against Sunday start), the time zone and the deduplication of users across devices. Reconcile with a query over the shared silver fact at each variation to find the one that explains the gap, then move the definition into a single view that both dashboards read.

### What comes next

The next section, [Product sense and metrics](#product), takes the tables from this section and asks what to measure on them: how to define success metrics for a product, break a drop down into causes, and design an experiment. Good tables make those answers possible, and a clear metric definition from this section is the first thing to bring to that round.
