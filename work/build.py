# Splices the sample records into the template and writes ../index.html.
#
# The sample is baked into the page rather than fetched, so the tool opens from the folder
# with no server. "</" inside the JSON is escaped, or the browser would end the <script>
# block early.

import io, os, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, "..")
TPL = os.path.join(HERE, "template.html")
SAMPLE = os.path.join(ROOT, "build", "sample.json")
OUT = os.path.join(ROOT, "index.html")

# always regenerate the sample first, so index.html can never carry a stale copy
subprocess.check_call([sys.executable, "-I", os.path.join(HERE, "gen_sample.py")])

tpl = io.open(TPL, encoding="utf-8").read()
sample = io.open(SAMPLE, encoding="utf-8").read()

if "__SAMPLE__" not in tpl:
    raise SystemExit("template has no __SAMPLE__ placeholder")

html = tpl.replace("__SAMPLE__", sample.replace("</", "<\\/"))
io.open(OUT, "w", encoding="utf-8").write(html)

print()
print("template   ", len(tpl), "bytes")
print("sample     ", len(sample), "bytes")
print("index.html ", len(html), "bytes")
assert "__SAMPLE__" not in html, "placeholder left in output"
assert html.count("<script id=\"sample\"") == 1
print("ok")
