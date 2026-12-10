"""Build ../../spark-config-calculator.html from page.html, engine.js and ui.js."""
import os
V = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.normpath(os.path.join(V, "..", "..", "spark-config-calculator.html"))
read = lambda n: open(os.path.join(V, n), encoding="utf-8").read()
page, engine, ui = read("page.html"), read("engine.js"), read("ui.js")
for name, js in (("engine.js", engine), ("ui.js", ui)):
    assert "</script" not in js.lower(), "script terminator in " + name
assert page.count("/*ENGINE*/") == 1 and page.count("/*UI*/") == 1
out = page.replace("/*ENGINE*/", engine.strip()).replace("/*UI*/", ui.strip())
open(OUT, "w", encoding="utf-8").write(out)
print("wrote", OUT, len(out), "bytes")
