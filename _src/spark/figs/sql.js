/* sql section diagrams */
Object.assign(FIGS, {
sql_order: { t: "Logical order of evaluation of a SELECT", cap: "The clauses run in this order, not the order you write them. That is why WHERE cannot see a window function or a SELECT alias, HAVING can see aggregates, and QUALIFY (the filter on window results) sits between the window step and SELECT.",
  svg: S("sqo1", 250, "Logical evaluation order of SQL clauses",
    B(10, 30, 118, 54, "box", ["1 FROM", "JOIN"]) +
    A("sqo1", "M128 57 L142 57") +
    B(144, 30, 118, 54, "sp", ["2 WHERE", "filters rows"]) +
    A("sqo1", "M262 57 L276 57") +
    B(278, 30, 118, 54, "sp", ["3 GROUP BY", "aggregates"]) +
    A("sqo1", "M396 57 L410 57") +
    B(412, 30, 118, 54, "sp", ["4 HAVING", "filters groups"]) +
    A("sqo1", "M530 57 L544 57") +
    B(546, 30, 204, 54, "pr", ["5 Window functions", "OVER (...) computed"]) +
    A("sqo1", "M648 84 L648 114 L60 114 L60 136") +
    B(10, 138, 118, 54, "ka", ["6 QUALIFY", "filters windows"]) +
    A("sqo1", "M128 165 L142 165") +
    B(144, 138, 118, 54, "box", ["7 SELECT", "expressions, aliases"]) +
    A("sqo1", "M262 165 L276 165") +
    B(278, 138, 118, 54, "box", ["8 DISTINCT", "drops duplicates"]) +
    A("sqo1", "M396 165 L410 165") +
    B(412, 138, 118, 54, "box", ["9 ORDER BY", "may use aliases"]) +
    A("sqo1", "M530 165 L544 165") +
    B(546, 138, 204, 54, "okf", ["10 LIMIT / OFFSET", "trims the result"]) +
    T(10, 222, "A SELECT alias is visible in ORDER BY and, with lateral column aliases, later in the same SELECT list; not in WHERE.", "sm")
  ) },

sql_catalog: { t: "How a table name is resolved", cap: "A three-part name picks a catalog plugin first. The built-in spark_catalog reads the Hive metastore (or an in-memory catalog); other catalogs such as an Iceberg REST catalog are loaded from spark.sql.catalog.NAME. The catalog returns a table object; managed tables own their files, external tables only point at them.",
  svg: S("sqc1", 350, "Catalog name resolution",
    B(10, 14, 200, 56, "pr", ["SELECT * FROM", "lake.sales.orders"]) +
    A("sqc1", "M210 42 L248 42") +
    B(250, 14, 230, 56, "sp", ["CatalogManager", "catalog = first name part"]) +
    A("sqc1", "M300 70 L300 94 L120 94 L120 116") +
    A("sqc1", "M430 70 L430 94 L625 94 L625 116") +
    B(10, 118, 220, 50, "box", ["spark_catalog", "built-in session catalog"]) +
    B(515, 118, 235, 50, "ka", ["lake", "spark.sql.catalog.lake"]) +
    A("sqc1", "M120 168 L120 196") +
    A("sqc1", "M625 168 L625 196") +
    B(10, 198, 220, 50, "fill", ["Hive metastore", "or in-memory catalog"]) +
    B(515, 198, 235, 50, "fill", ["Iceberg REST, Unity, Glue", "plugin implementation"]) +
    A("sqc1", "M230 223 L268 223") +
    A("sqc1", "M515 223 L492 223") +
    B(270, 198, 220, 50, "box", ["Table object", "schema, provider, location"]) +
    A("sqc1", "M330 248 L330 270 L190 270 L190 292") +
    A("sqc1", "M430 248 L430 270 L565 270 L565 292") +
    B(10, 294, 360, 50, "okf", ["Managed: warehouse dir owns the files", "DROP TABLE deletes the data"]) +
    B(390, 294, 360, 50, "okf", ["External: LOCATION points at files", "DROP TABLE drops metadata only"])
  ) },

sql_serve: { t: "Serving SQL to other tools", cap: "Three ways in. The Thrift JDBC/ODBC server is a long-running Spark application that speaks the HiveServer2 protocol. The spark-sql CLI is a driver of its own. A Spark Connect JDBC driver talks gRPC to a Connect server. In every case metadata comes from the same catalog and the work runs on executors.",
  svg: S("sqs1", 270, "Ways to submit SQL to Spark",
    B(10, 20, 170, 50, "box", ["BI tool, beeline", "JDBC / ODBC"]) +
    B(10, 90, 170, 50, "box", ["spark-sql CLI", "interactive shell"]) +
    B(10, 160, 170, 50, "box", ["JDBC client", "Spark Connect driver"]) +
    A("sqs1", "M180 45 L250 45") +
    A("sqs1", "M180 115 L250 115") +
    A("sqs1", "M180 185 L250 185") +
    B(252, 20, 190, 50, "sp", ["Thrift server", "HiveServer2 protocol"]) +
    B(252, 90, 190, 50, "sp", ["CLI driver", "SparkSession in-process"]) +
    B(252, 160, 190, 50, "ka", ["Connect server", "gRPC, thin client"]) +
    A("sqs1", "M442 45 L500 45 L500 100") +
    A("sqs1", "M442 115 L500 115") +
    A("sqs1", "M442 185 L500 185 L500 130") +
    B(502, 80, 120, 70, "pr", ["Driver", "parse, optimize, plan"]) +
    B(652, 40, 98, 50, "fill", ["Executors", "tasks"]) +
    B(652, 140, 98, 50, "fill", ["Catalog", "metastore"]) +
    A("sqs1", "M622 100 L650 70", "dash") +
    A("sqs1", "M622 130 L650 160", "dash")
  ) }
});
