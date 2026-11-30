This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### What the modeling round looks like

::: plain
You get a product description ("a ride-sharing app") and must design the analytical tables: what facts and dimensions exist, at what grain, with which keys, and then write queries against your own model. Meta and Amazon loops in particular often include a dedicated round like this.
:::



### Start with the grain

The **grain** states exactly what one row of a fact table represents: "one row per completed trip", "one row per order line", "one row per user per day". Declare it first; most modeling mistakes come from mixing grains in one table (for example order-level shipping cost repeated on every order line, which then sums incorrectly).

### Facts and dimensions

[[fig:starSchema]]

- **Facts** record measurable events or states: trips, payments, impressions. They hold foreign keys to dimensions and numeric **measures**.
- **Dimensions** describe the context: rider, driver, city, date, product. They hold descriptive attributes used for filtering and grouping.
- A **star schema** joins each fact directly to denormalized dimensions; a **snowflake** normalizes dimensions into sub-tables (city → region → country). In columnar lakehouses, star schemas (or wider denormalized tables) are usually preferred for simpler, faster queries.

**Fact table types:**

| Type | Grain | Example |
|---|---|---|
| Transaction | One row per event | Each trip, each payment |
| Periodic snapshot | One row per entity per period | Daily account balance, daily active subscriptions |
| Accumulating snapshot | One row per process instance, updated as milestones happen | Order: placed, paid, shipped, delivered timestamps |
| Factless | Records that something happened, no measures | Student attended class, product shown in search |

**Measures:** additive (revenue: sum across everything), semi-additive (balance: sum across accounts but not across days, take the latest per period), non-additive (ratios: recompute from components, never sum).

### Keys and history

- **Natural keys** come from source systems (customer number). **Surrogate keys** are generated and stable, and are needed when a dimension keeps history.
- **Slowly changing dimensions**:
  - **Type 1**: overwrite; history is lost. Fine for corrections.
  - **Type 2**: new row per change with `valid_from`, `valid_to`, `is_current`. Facts join to the version valid at event time.
  - **Type 3**: a "previous value" column; limited history.
- **Late-arriving dimensions**: a fact references a customer not yet loaded. Insert a placeholder dimension row (an "inferred member") and update it when the real data arrives.
- **Conformed dimensions**: one shared `dim_date`, `dim_customer` used by all facts, so metrics from different facts can be combined.

### Worked example: ride-sharing

- `fact_trip` (grain: one completed or cancelled trip): `trip_id`, `rider_key`, `driver_key`, `pickup_city_key`, `request_ts`, `pickup_ts`, `dropoff_ts`, `distance_km`, `fare`, `surge_multiplier`, `status`. Partitioned by request date.
- `fact_payment` (grain: one payment attempt): `payment_id`, `trip_id`, `method`, `amount`, `status`, `ts`.
- `fact_driver_daily` (periodic snapshot: one row per driver per day): online minutes, trips, earnings.
- `dim_rider`, `dim_driver` (Type 2 for vehicle and rating tier), `dim_city`, `dim_date`.

Then expect queries such as "weekly active riders per city", "drivers whose acceptance rate dropped week over week", "average wait time by hour of day", and follow-ups about where cancelled trips live and how to handle refunds (a negative payment row, not an update).

### Modern lakehouse considerations

- **Medallion layers**: model facts and dimensions in silver and gold; keep raw events in bronze.
- **One big table (OBT)**: a wide denormalized table pre-joined with dimension attributes. Fast and simple for dashboards in columnar engines, but attributes are frozen at write time and updates are expensive.
- **Nested types**: arrays and structs (for example items inside an order) avoid a separate table and join, at the cost of more complex queries.
- **Event schemas**: every event has a unique id, event time, producer, schema version and a typed payload; this is what makes dedup, late-data handling and evolution possible.
- **Cumulative tables**: carry state forward day by day (for example an array of active dates per user) to compute retention and streaks cheaply.
- **Partitioning and clustering** follow query patterns: partition by date, cluster by the most common filter keys.
- **Data contracts** between producers and the data team prevent silent breaking changes.

### Check yourself

::: check
?? Why declare the grain before choosing columns?
It defines what a row means, prevents mixing levels of detail, and decides which measures can be summed correctly.

?? Is account balance additive? How do you aggregate it over a month?
Semi-additive: sum across accounts, but over time take the balance at period end (or an average), not the sum.

?? How do facts join to a Type 2 dimension?
On the business key with the event time between valid_from and valid_to (or via the surrogate key captured at load time).

?? What is an accumulating snapshot fact table?
One row per process instance (such as an order) updated as milestones occur, with a timestamp column per milestone.

?? When would you choose a one-big-table design?
For dashboard-heavy workloads on columnar engines where query simplicity and speed matter more than storage and update cost.
:::

## Dimensional modeling

The essentials of this area, one topic at a time.

### Facts and dimensions; star vs snowflake schema

Facts record measurable events; dimensions describe who, what, where. A star schema keeps dimensions denormalized; a snowflake normalizes them into sub-tables.

### Declaring the grain first

State exactly what one fact row represents, for example one order line, before choosing columns.

### Fact table types: transaction, periodic snapshot, accumulating snapshot, factless

Transaction facts per event; periodic snapshots per period; accumulating snapshots track a process through milestones; factless facts record that something happened.

### Additive, semi-additive and non-additive measures

Revenue adds across all dimensions; balances add across accounts but not across time; ratios do not add at all.

### Surrogate vs natural keys

Surrogate keys are system-generated and stable, which slowly changing dimensions require; natural keys come from the source.

### Slowly changing dimensions: types 0, 1, 2, 3 and hybrids

Type 1 overwrites; type 2 adds a new row with validity dates; type 3 keeps a previous-value column; type 0 never changes.

### Late-arriving facts and dimensions

Facts that arrive after their dimension changed must join to the version valid at event time; missing dimensions get placeholder rows.

### Conformed dimensions and the bus matrix

Shared dimensions used consistently across fact tables so metrics can be combined.

## Modern lakehouse modeling

The essentials of this area, one topic at a time.

### Medallion layers and what belongs in each

Bronze raw, silver cleaned and conformed, gold business-level aggregates and marts.

### One big table (OBT) vs star schema trade-offs in columnar engines

Wide denormalized tables avoid joins and suit columnar scans but duplicate data and complicate updates.

### Event schema design: envelopes, IDs, timestamps, versions

Every event carries a unique id, event time, producer, schema version and a typed payload.

### Nested types vs normalized tables

Arrays and structs keep related data together and avoid joins, at the cost of more complex queries.

### Partitioning and clustering choices driven by query patterns

Partition by the most common coarse filter (usually date) and cluster by frequent fine filters.

### Cumulative tables and snapshot tables for history

Cumulative tables carry state forward day by day (for example lifetime activity arrays); snapshots store full state per day.

### Data contracts between producers and consumers

Agreed schemas and semantics, checked in CI, so upstream changes do not silently break pipelines.

## Practice prompts

The essentials of this area, one topic at a time.

### Model a ride-sharing app (trips, drivers, riders, payments)

Trip fact at trip grain with driver, rider, time and location dimensions; payment facts separate; driver SCD2 for vehicle and rating.

### Model an e-commerce order lifecycle with returns

Order line facts, an accumulating snapshot for order status milestones, return facts linked to order lines.

### Model a social feed (posts, likes, comments, impressions)

Separate event facts per interaction type, a post dimension, and daily aggregates per post and user.

### Model a streaming video service (sessions, plays, subscriptions)

Play event facts, session aggregates, subscription periods as SCD2 or a periodic snapshot.

### Model ad impressions, clicks and conversions for attribution

Impression, click and conversion facts linked by ids, with an attribution table at conversion grain.
