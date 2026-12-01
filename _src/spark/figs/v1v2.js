/* v1v2 section diagrams */
Object.assign(FIGS, {
v1v2_timeline: { t: "Spark 1.x and 2.x release timeline", cap: "One headline per release, as listed in the official release notes. The first row of releases (1.0 to 1.6) built the structured-data stack; 2.0 merged it into one API and added Structured Streaming; 2.1 to 2.4 matured streaming, Python and Kubernetes support.",
  svg: S("v12t1", 320, "Timeline of Spark releases 1.0 to 2.4 with one headline each",
    (function(){
      var rel = [
        ["1.0", "Spark SQL (alpha)", "stable core API"],
        ["1.2", "Sort shuffle", "default, Netty"],
        ["1.3", "DataFrame API", "direct Kafka API"],
        ["1.4", "Window functions", "SparkR"],
        ["1.5", "Tungsten on", "wider codegen"],
        ["1.6", "Dataset API", "unified memory"],
        ["2.0", "SparkSession", "whole-stage codegen"],
        ["2.1", "Watermarks", "Kafka 0.10 source"],
        ["2.2", "Streaming GA", "cost-based optimizer"],
        ["2.3", "Continuous mode", "Kubernetes, joins"],
        ["2.4", "Barrier mode", "foreachBatch, Avro"]
      ];
      var s = '<path class="ln" d="M20 160 L740 160"/>';
      rel.forEach(function(r, i){
        var x = 82 + i * 60, up = (i % 2 === 0), cls = i < 6 ? "pr" : (i === 6 ? "st" : "sp");
        s += B(x - 20, 148, 40, 24, "box", [r[0]]);
        if (up) { s += A("v12t1", "M" + x + " 148 L" + x + " 112", "ln") + B(x - 58, 52, 116, 60, cls, [r[1], r[2]]); }
        else { s += A("v12t1", "M" + x + " 172 L" + x + " 208", "ln") + B(x - 58, 208, 116, 60, cls, [r[1], r[2]]); }
      });
      s += T(20, 24, "Spark 1.x: RDDs, then structured data", "b");
      s += T(740, 24, "Spark 2.x: one API, streaming matures", "b", "end");
      s += T(380, 306, "Blue: 1.x releases. Purple: 2.0, the unification release. Orange: 2.1 to 2.4", "sm", "middle");
      return s;
    })()
  ) },

v1v2_apilayers: { t: "From RDD to DataFrame to Dataset", cap: "Each step gave the engine more knowledge about the data. With only lambdas and opaque objects (RDD) it can do little; with a schema (DataFrame) it can optimize and use binary rows; Dataset adds static types on top. Spark 2.0 merged the last two into one class in Scala and Java.",
  svg: S("v12a1", 330, "Three API generations and what the engine can see",
    B(20, 40, 210, 120, "fill", ["RDD (1.0)", "objects plus lambdas", "engine sees opaque code", "Java objects on the heap", "no optimizer"]) +
    B(275, 40, 210, 120, "sp", ["DataFrame (1.3)", "named, typed columns", "Catalyst plans and rewrites", "Tungsten binary rows", "(1.4 and 1.5)"]) +
    B(530, 40, 210, 120, "st", ["Dataset[T] (1.6)", "typed objects, encoders", "same Catalyst and Tungsten", "compile-time type checks", "lambdas deserialize rows"]) +
    A("v12a1", "M232 100 L273 100") + A("v12a1", "M487 100 L528 100") +
    T(20, 28, "1.0 to 1.2", "sm") + T(275, 28, "1.3 and 1.4", "sm") + T(530, 28, "1.6", "sm") +
    A("v12a1", "M380 164 L380 200", "acc") + A("v12a1", "M635 164 L635 200 L560 200", "ln") +
    B(120, 204, 520, 52, "okf", ["Spark 2.0: DataFrame = Dataset[Row] in Scala and Java", "one entry point, SparkSession, replaces SQLContext and HiveContext"]) +
    T(380, 286, "Python and R have no static types, so DataFrame stays the main API there", "sm", "middle") +
    T(380, 310, "RDDs remain the low-level layer under every one of them", "sm", "middle")
  ) },

v1v2_streaming: { t: "DStreams versus Structured Streaming", cap: "A DStream program is a recurring batch job written with RDD code; time means arrival time. Structured Streaming runs the same DataFrame query the batch API would, incrementalized by Catalyst, with event time, watermarks and exactly-once file and Kafka sinks as first-class features.",
  svg: S("v12s1", 330, "Spark Streaming DStreams compared with Structured Streaming",
    T(20, 22, "Spark Streaming (DStreams, 1.x era)", "b") +
    B(20, 36, 120, 56, "box", ["Input stream", "socket, Kafka"]) +
    B(190, 36, 150, 56, "fill", ["Batch interval", "one RDD per slice"]) +
    B(390, 36, 160, 56, "sp", ["RDD transformations", "map, reduceByKey"]) +
    B(600, 36, 140, 56, "box", ["Output ops", "foreachRDD"]) +
    A("v12s1", "M142 64 L188 64") + A("v12s1", "M342 64 L388 64") + A("v12s1", "M552 64 L598 64") +
    T(20, 116, "arrival time only; you manage state with updateStateByKey or mapWithState (1.6)", "sm") +
    T(20, 176, "Structured Streaming (2.0 alpha, GA in 2.2)", "b") +
    B(20, 190, 120, 56, "box", ["Source", "files, Kafka"]) +
    B(190, 190, 150, 56, "st", ["Unbounded table", "rows keep arriving"]) +
    B(390, 190, 160, 56, "sp", ["DataFrame query", "Catalyst, incremental"]) +
    B(600, 190, 140, 56, "box", ["Sink", "foreachBatch (2.4)"]) +
    A("v12s1", "M142 218 L188 218") + A("v12s1", "M342 218 L388 218") + A("v12s1", "M552 218 L598 218") +
    T(20, 270, "event time and watermarks (2.1), stream-stream joins and continuous mode (2.3)", "sm") +
    T(20, 292, "the same planner, code generation and Tungsten as batch queries", "sm") +
    A("v12s1", "M470 96 L470 186", "dash") + T(480, 148, "migration: rewrite RDD logic as a DataFrame query", "sm")
  ) }
});
