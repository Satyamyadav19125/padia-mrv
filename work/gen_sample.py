# Builds the sample dataset the MRV tool ships with.
#
# Everything here is generated. No farm, plot code, pipe or reading corresponds to a real
# holding or a real measurement. Farms carry plot codes and a village only - no personal
# names - so the sample can never be mistaken for farmer records.
#
# Anomalies are seeded deliberately, so the Verification stage demonstrates checks that
# actually fire rather than a wall of zeroes. Each one is listed in SEEDED below.

import json, io, os

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "build", "sample.json")

# deterministic pseudo-random: a plain LCG, so every build is byte-identical
class R:
    def __init__(s, seed): s.x = seed
    def next(s):
        s.x = (1103515245 * s.x + 12345) % (2**31)
        return s.x / (2**31)
    def rng(s, a, b): return a + (b - a) * s.next()
    def pick(s, xs): return xs[int(s.next() * len(xs)) % len(xs)]

r = R(20251221)

VILLAGES = ["Dakala", "Sanour", "Rajpura", "Dadhera"]
# Who collected the reading. Placeholders - a connected form carries the real name.
SURVEYORS = ["Enumerator 01", "Enumerator 02", "Enumerator 03",
             "Enumerator 04", "Enumerator 05", "Enumerator 06"]
# centre of each village cluster, Patiala district
CENTRE = {"Dakala": (30.418, 76.312), "Sanour": (30.288, 76.470),
          "Rajpura": (30.484, 76.594), "Dadhera": (30.355, 76.238)}

SEEDED = []   # recorded in the file so the tool can explain what it is showing

def polygon(lat, lon, acres):
    """A four-sided holding of roughly the given area, slightly irregular."""
    side = (acres * 4046.86) ** 0.5          # metres
    dlat = side / 111320.0
    dlon = side / (111320.0 * 0.86)          # cos(30.4 deg)
    j = lambda: r.rng(-0.12, 0.12)
    return [[round(lat + dlat * (0 + j()), 6), round(lon + dlon * (0 + j()), 6)],
            [round(lat + dlat * (0 + j()), 6), round(lon + dlon * (1 + j()), 6)],
            [round(lat + dlat * (1 + j()), 6), round(lon + dlon * (1 + j()), 6)],
            [round(lat + dlat * (1 + j()), 6), round(lon + dlon * (0 + j()), 6)]]

def centroid(poly):
    return (sum(p[0] for p in poly) / len(poly), sum(p[1] for p in poly) / len(poly))

# ---------------------------------------------------------------- farms
farms = []
for i in range(14):
    code = str(2001 + i)
    v = VILLAGES[i % len(VILLAGES)]
    clat, clon = CENTRE[v]
    lat = clat + r.rng(-0.014, 0.014)
    lon = clon + r.rng(-0.014, 0.014)
    acres = round(r.rng(0.8, 3.4), 2)
    poly = polygon(lat, lon, acres)
    cy, cx = centroid(poly)
    npipes = 1 if acres < 1.4 else (2 if acres < 2.6 else 3)
    pipes = []
    for k in range(npipes):
        pid = code + "_" + "ABC"[k]
        # pipe sits inside the holding
        py = cy + r.rng(-0.00035, 0.00035)
        px = cx + r.rng(-0.00045, 0.00045)
        pipes.append({"id": pid, "lat": round(py, 6), "lon": round(px, 6)})
    farms.append({"key": code, "village": v, "acres": acres, "poly": poly, "pipes": pipes})

# -- seeded: one holding has no pipe point mapped at all
farms[11]["pipes"] = [{"id": farms[11]["key"] + "_A", "lat": None, "lon": None}]
SEEDED.append({"check": "nogps", "farm": farms[11]["key"],
               "what": "The pipe on this holding has no point recorded."})

# -- seeded: one pipe point sits well outside its own boundary
far = farms[4]["pipes"][0]
far["lat"] = round(far["lat"] + 0.0042, 6)      # ~470 m north
SEEDED.append({"check": "outside", "farm": farms[4]["key"], "pipe": far["id"],
               "what": "The pipe point is roughly 470 m outside the boundary drawn for it."})

# ------------------------------------------------------- readings
# An AWD cycle: the pipe is filled at irrigation, then drains a few cm a day.
# At 0 cm the pipe is dry and it is time to irrigate again.
DATES = []
d0 = (2025, 6, 10)
import datetime
start = datetime.date(2025, 6, 10)
for n in range(0, 134, 3):                      # a reading every third day to 21 Oct
    DATES.append((start + datetime.timedelta(days=n)).isoformat())

rows = []
rid = 0
for f in farms:
    for p in f["pipes"]:
        level = r.rng(16, 24)
        for di, d in enumerate(DATES):
            drop = r.rng(1.8, 3.6)
            level -= drop
            if level <= 0:
                level = r.rng(17, 26)           # irrigated back up
            cm = round(min(30.0, max(0.0, level)), 1)
            # the reading is taken at the pipe, with a little GPS scatter
            if p["lat"] is None:
                la = ln = None
            else:
                la = round(p["lat"] + r.rng(-0.00006, 0.00006), 6)
                ln = round(p["lon"] + r.rng(-0.00006, 0.00006), 6)
            rid += 1
            # one enumerator tends to cover a village, so the pick follows the village
            by = (VILLAGES.index(f["village"]) + (di // 9)) % len(SURVEYORS)
            sub = "KB25-%05d" % (41000 + rid)
            rows.append([rid, d, f["key"], p["id"], cm, ln, la,
                         1 if r.next() > 0.18 else 0, by, sub])

def find(farm, pipe, idx):
    hits = [x for x in rows if x[2] == farm and x[3] == pipe]
    return hits[idx]

# -- seeded: a reading above the 30 cm length of the pipe
t = find(farms[0]["key"], farms[0]["pipes"][0]["id"], 12); t[4] = 34.0
SEEDED.append({"check": "range", "farm": t[2], "pipe": t[3], "date": t[1],
               "what": "A reading of 34 cm, longer than the 30 cm pipe it is read from."})

# -- seeded: the same level repeated for five readings running
pz = farms[2]["pipes"][0]["id"]
hits = [x for x in rows if x[2] == farms[2]["key"] and x[3] == pz][20:25]
for x in hits: x[4] = 12.0
SEEDED.append({"check": "frozen", "farm": farms[2]["key"], "pipe": pz,
               "what": "Five readings running at exactly 12.0 cm."})

# -- seeded: water leaving far quicker than the soil drains.
# A *rise* is irrigation and is normal, so the anomaly has to be a fall: 24 cm gone in
# three days is 8 cm a day, where drainage here runs under 1.5 cm a day.
j = find(farms[6]["key"], farms[6]["pipes"][0]["id"], 30); j[4] = 26.0
k = find(farms[6]["key"], farms[6]["pipes"][0]["id"], 31); k[4] = 2.0
SEEDED.append({"check": "fastfall", "farm": j[2], "pipe": j[3], "date": k[1],
               "what": "26.0 cm down to 2.0 cm across three days, a fall of 8 cm a day."})

# -- seeded: a month with no reading at all
gapf = farms[8]["key"]
rows = [x for x in rows if not (x[2] == gapf and "2025-08-0" <= x[1][:9] <= "2025-08-3")]
SEEDED.append({"check": "gap", "farm": gapf,
               "what": "No reading recorded on this holding through August."})

rows.sort(key=lambda x: (x[1], x[2], x[3]))
for i, x in enumerate(rows):
    x[0] = i + 1
    # the form's own record id follows submission order, so it is stamped after sorting
    x[9] = "KB25-%05d" % (41000 + i + 1)

out = {
    "kind": "sample",
    "label": "Sample data",
    "season": "Kharif 2025",
    "note": "Generated sample records, shown so the tool can be read before a field form is "
            "connected. No holding, plot code, pipe or reading here corresponds to a real "
            "farm or a real measurement.",
    "pipeLength": 30,
    "villages": VILLAGES,
    "surveyors": SURVEYORS,
    "farms": farms,
    "seeded": SEEDED,
    "cols": ["id", "date", "farm", "pipe", "cm", "lon", "lat", "photo", "by", "sub"],
    "rows": rows,
}

os.makedirs(os.path.dirname(OUT), exist_ok=True)
txt = json.dumps(out, separators=(",", ":"))
io.open(OUT, "w", encoding="utf-8").write(txt)

npipes = sum(len(f["pipes"]) for f in farms)
print("farms       ", len(farms))
print("pipes       ", npipes, "(%d with a point)" % sum(1 for f in farms for p in f["pipes"] if p["lat"] is not None))
print("readings    ", len(rows))
print("with photo  ", sum(1 for x in rows if x[7]))
print("dates       ", rows[0][1], "->", rows[-1][1])
print("cm range    ", min(x[4] for x in rows), "-", max(x[4] for x in rows))
print("seeded      ", len(SEEDED), "anomalies:", ", ".join(s["check"] for s in SEEDED))
print("bytes       ", len(txt))
