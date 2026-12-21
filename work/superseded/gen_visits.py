# Build the "field visits" stream that the Measurement and Verification menus read
# when no live field form is connected.
#
# Every row is one real Kharif-2025 pipe reading already held in the Atlas bundle.
# It reads water.series (the individual readings) and NOT water.daily (the per-farm
# daily mean), because a mean hides exactly the outlier the verification stage exists
# to catch.
#
# One thing is reconstructed, and the file declares it as pipeKind="inferred": the
# records do not say which pipe each reading came from, so the readings a farm has on
# one date are listed against that farm's registered pipes in order. The page says so
# in the source bar, and the duplicate-reading check is held back for inferred ids.
import json, os, re
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = r"E:\Music\Dan's Claude Code\Field Atlass Clone\field-atlas-repo"

bundle = json.load(open(os.path.join(HERE, "build", "bundle.json"), encoding="utf-8"))

photo_dir = os.path.join(REPO, "photos", "pipe")
have_photo = set()
if os.path.isdir(photo_dir):
    for fn in os.listdir(photo_dir):
        m = re.match(r"(.+)\.jpg$", fn, re.I)
        if m:
            have_photo.add(m.group(1))

rows, vid, inferred = [], 0, 0
for f in bundle["farms"]:
    key = f["key"]
    w = f.get("water")
    if not w:
        continue
    series = w.get("series") or []
    if not series:
        continue
    pipes = f.get("pipes") or []
    meter_by_date = {}
    if f.get("meter") and f["meter"].get("series"):
        for d, v in f["meter"]["series"]:
            meter_by_date[d] = v
    ph = key if key in have_photo else ""

    by_date = defaultdict(list)
    for d, v in series:
        if v is not None:
            by_date[d].append(v)

    for d in sorted(by_date):
        for k, v in enumerate(by_date[d]):
            pipe = pipes[k % len(pipes)] if pipes else None
            if pipe:
                inferred += 1
            lon, lat = (pipe["ll"] if pipe else (None, None))
            m3 = meter_by_date.get(d)
            vid += 1
            rows.append([
                vid,
                d,
                key,
                (pipe["id"] if pipe else ""),
                round(float(v) / 10.0, 1),      # the bundle holds millimetres; the field form asks centimetres
                (round(lon, 6) if lon is not None else None),
                (round(lat, 6) if lat is not None else None),
                (round(m3, 1) if m3 is not None else None),
                ph,
            ])

rows.sort(key=lambda r: (r[1], r[2], r[0]))
out = {
    "source": "atlas",
    "photoKind": "farm",      # the photo belongs to the farm's pipe, not to that day's visit
    "gpsKind": "pipe",        # the point is the registered pipe, not where a surveyor stood
    "pipeKind": "inferred",   # which pipe a reading came from is not in the records
    "season": bundle["meta"].get("season", "Kharif 2025"),
    "note": "Readings already held in the Atlas, shown one visit at a time. Connecting the field form streams this season as it is collected.",
    "cols": ["id", "date", "farm", "pipe", "cm", "lon", "lat", "m3", "photo"],
    "rows": rows,
}
dest = os.path.join(HERE, "build", "visits.json")
json.dump(out, open(dest, "w", encoding="utf-8"), separators=(",", ":"))
print("visits", len(rows), "bytes", os.path.getsize(dest))
print("farms covered", len({r[2] for r in rows}), "| pipe id inferred for", inferred)
print("with gps", sum(1 for r in rows if r[5] is not None), "| with photo", sum(1 for r in rows if r[8]))
print("date range", rows[0][1], "->", rows[-1][1])
cm = [r[4] for r in rows]
print("cm min/max", min(cm), max(cm), "| over 25:", sum(1 for x in cm if x > 25), "| over 30:", sum(1 for x in cm if x > 30))
