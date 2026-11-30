"""Build pyspark-streaming-kafka-topic-map.html (PySpark, Streaming and Kafka course) from skeleton.json, course/*.md and figs/*.js."""
import glob, os, html, json
V = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.normpath(os.path.join(V, "..", "..", "pyspark-streaming-kafka-topic-map.html"))
shell = open(os.path.join(V, "shell.html")).read()
sk = json.load(open(os.path.join(V, "skeleton.json")))
PK, parts = {}, []
for s in sk:
    pn, pk, pi = s["part"]
    if pn not in PK:
        PK[pn] = len(parts); parts.append({"n": pn, "k": pk, "i": pi, "s": []})
    parts[PK[pn]]["s"].append({"id": s["id"], "t": s["t"], "lv": s["lv"], "d": s["d"], "f": s["f"], "g": s["g"], "r": s["r"]})
js = open(os.path.join(V, "figs_helpers.js")).read()
for f in sorted(glob.glob(os.path.join(V, "figs", "*.js"))):
    js += "\n" + open(f).read()
js += "\nvar PARTS = " + json.dumps(parts, ensure_ascii=False) + ";\n" + open(os.path.join(V, "app.js")).read()
assert "</script" not in js.lower(), "script terminator inside JS"
blobs, n = "", 0
for s in sk:
    text = open(os.path.join(V, "course", s["id"] + ".md")).read()
    assert "</script" not in text.lower(), "script terminator in course " + s["id"]
    blobs += '<script type="text/plain" data-course="%s">\n%s\n</script>\n' % (html.escape(s["id"]), text); n += 1
out = shell + blobs + "<script>\n" + js + "\n</script>\n</body>\n</html>\n"
open(OUT, "w").write(out)
print("wrote", OUT, len(out), "bytes,", n, "sections")
