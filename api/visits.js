// Field visits — reads the form the surveyors submit and hands the Atlas one
// tidy row per visit.
//
// Set these on the hosting project (Settings -> Environment Variables), then redeploy:
//   KOBO_TOKEN   the API token of the account that owns the form   (required)
//   KOBO_FORM    the form id, e.g. aBcDeF123...                    (required)
//   KOBO_BASE    only if the form is not on kf.kobotoolbox.org
//   KOBO_MAP     optional JSON to point at differently named questions, e.g.
//                {"cm":"awd_side_one","meter":"water_meter","photo":"pipe_photo_inside"}
//   KOBO_SEASON  the season name to show in the panel
//
// With nothing set the endpoint answers {configured:false} and the Atlas shows
// the readings baked into the page, so the tool never breaks.

const BASE = () => (process.env.KOBO_BASE || "https://kf.kobotoolbox.org").replace(/\/+$/, "");
const TOKEN = () => process.env.KOBO_TOKEN || "";
const FORM = () => process.env.KOBO_FORM || "";

// Question names we look for, MOST SPECIFIC FIRST: the first name in a list that
// the form actually carries wins, so a generic fallback can never beat a precise
// one. A submission key counts as a match when its last path segment equals the
// name, so group nesting never matters.
const FIELDS = {
  gps: ["pipe_location", "gps", "location", "geopoint"],
  when: ["reading_datetime", "reading_date", "visit_datetime", "date"],
  village: ["village"],
  farmer: ["farm_id", "plot", "farm", "farmer"],
  surveyor: ["surveyor", "enumerator", "surveyor_name", "collected_by"],
  cm: ["awd_side_one", "awd_reading", "water_level_cm", "water_measurement", "awd"],
  meter: ["water_meter", "meter_reading"],
  pipe: ["pipe_id", "pipe_no", "pipe_code", "pipe"],
  serial: ["assigned_wm", "meter_serial_calc", "meter_serial"],
  photo: ["pipe_photo_inside", "pipe_photo", "photo"],
  video: ["pipe_video", "video"],
  sample: ["sample_collected", "sample"],
  note: ["notes", "note", "remarks"],
};

function leaf(k) {
  const p = String(k).split("/");
  return p[p.length - 1];
}
// Walk the candidates in priority order and scan the submission for each, so a
// KOBO_MAP override always wins and the form's own key order never decides.
function pick(sub, names, extra) {
  const cands = (extra || []).concat(names);
  const keys = Object.keys(sub).filter((k) => !k.startsWith("_") && k !== "meta");
  for (const want of cands) {
    for (const k of keys) {
      if (leaf(k) === want) {
        const v = sub[k];
        if (v !== "" && v != null) return { name: want, value: v };
      }
    }
  }
  return { name: "", value: null };
}
const val = (p) => (p && p.value != null ? p.value : null);
const str = (p) => (val(p) == null ? "" : String(val(p)));

// A purely textual answer is not a reading of zero.
function num(v) {
  if (v == null || v === "") return null;
  const s = String(v).replace(/[^0-9.\-]/g, "");
  if (!/\d/.test(s)) return null;
  const n = Number(s);
  return isFinite(n) ? n : null;
}

async function koboGet(url, ms) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), Math.max(1200, ms || 12000));
  try {
    const r = await fetch(url, {
      headers: { Authorization: `Token ${TOKEN()}`, Accept: "application/json" },
      signal: ctrl.signal,
    });
    if (!r.ok) throw new Error(`The form server answered ${r.status} ${r.statusText}`);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

// Choice labels, kept per choice list: two lists may both hold a choice called
// "other" with different wording, so a flat name->label map would mix them up.
let CHOICES = null, CHOICES_AT = 0;
const CHOICES_TTL = 5 * 60 * 1000;
async function choices(ms) {
  if (CHOICES && Date.now() - CHOICES_AT < CHOICES_TTL) return CHOICES;
  const a = await koboGet(`${BASE()}/api/v2/assets/${FORM()}.json`, ms);
  const first = (v) => (Array.isArray(v) ? v.find((x) => x != null) : v) || "";
  const byList = {};
  for (const c of ((a.content || {}).choices || [])) {
    if (!c.list_name || !c.name) continue;
    (byList[c.list_name] = byList[c.list_name] || {})[c.name] = String(first(c.label) || c.name);
  }
  const listOf = {};
  for (const q of ((a.content || {}).survey || [])) {
    const ln = q.select_from_list_name;
    if (ln && q.name) listOf[q.name] = ln;
  }
  CHOICES = { byList, listOf };
  CHOICES_AT = Date.now();
  return CHOICES;
}
function label(ch, p) {
  const v = val(p);
  if (v == null || v === "") return "";
  const ln = ch && ch.listOf ? ch.listOf[p.name] : null;
  const m = ln && ch.byList ? ch.byList[ln] : null;
  return String((m && m[v]) || v);
}

function attachmentUrl(sub, filename) {
  if (!filename) return "";
  const want = String(filename).split("/").pop().replace(/\s/g, "_");
  for (const a of (sub._attachments || [])) {
    const got = String(a.filename || "").split("/").pop();
    if (got === want || String(a.media_file_basename || "") === want) {
      const u = a.download_medium_url || a.download_small_url || a.download_url;
      if (u) return "api/photo?u=" + encodeURIComponent(u);
    }
  }
  return "";
}

module.exports = async (req, res) => {
  if (!TOKEN() || !FORM()) {
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json({
      configured: false,
      reason: "No field form is connected yet — set KOBO_TOKEN and KOBO_FORM on this project.",
    });
  }
  let override = {};
  try { override = JSON.parse(process.env.KOBO_MAP || "{}"); } catch (e) {}
  const one = (k) => (override[k] ? [override[k]] : []);

  try {
    // One wall-clock budget for the whole request, shared by every call it makes,
    // so a slow form server cannot push the function past its own time limit.
    const started = Date.now();
    const BUDGET = 8000;
    const left = () => BUDGET - (Date.now() - started);

    const ch = await choices(left()).catch(() => ({ byList: {}, listOf: {} }));
    let url = `${BASE()}/api/v2/assets/${FORM()}/data.json?limit=3000`;
    const subs = [];
    let partial = false;
    for (let page = 0; url && page < 20; page++) {
      if (left() <= 1200) { partial = true; break; }
      const j = await koboGet(url, left());
      if (Array.isArray(j.results)) subs.push(...j.results);
      url = j.next || null;
    }
    if (url) partial = true;                     // more pages than the page guard allows

    const rows = subs.map((s) => {
      const g = String(val(pick(s, FIELDS.gps, one("gps"))) || "").trim().split(/\s+/);
      const lat = num(g[0]), lon = num(g[1]);
      const whenP = pick(s, FIELDS.when, one("when"));
      // _submission_time is UTC with no offset; say so, or the browser reads it as local time
      const when = val(whenP) || (s._submission_time ? String(s._submission_time).replace(" ", "T").replace(/Z?$/, "Z") : "");
      const vil = pick(s, FIELDS.village, one("village"));
      const frm = pick(s, FIELDS.farmer, one("farmer"));
      const sur = pick(s, FIELDS.surveyor, one("surveyor"));
      const pho = pick(s, FIELDS.photo, one("photo"));
      const pip = pick(s, FIELDS.pipe, one("pipe"));
      return [
        s._id,
        String(when || ""),
        val(frm) == null ? null : String(val(frm)),
        str(pip),
        num(val(pick(s, FIELDS.cm, one("cm")))),
        lon, lat,
        null,
        num(val(pick(s, FIELDS.meter, one("meter")))),
        attachmentUrl(s, val(pho)),
        label(ch, sur),
        str(pick(s, FIELDS.note, one("note"))),
        label(ch, frm),
        label(ch, vil),
        s._submission_time || null,
      ];
    }).filter((r) => r[1]);

    res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=600");
    return res.status(200).json({
      configured: true,
      source: "form",
      season: process.env.KOBO_SEASON || "This season",
      note: "Live from the field form.",
      photoKind: "visit",
      gpsKind: "visit",
      pipeKind: "recorded",
      partial,
      count: rows.length,
      cols: ["id", "date", "farm", "pipe", "cm", "lon", "lat", "m3", "meter",
             "photo", "surveyor", "note", "farmLabel", "villageLabel", "sub"],
      rows,
    });
  } catch (e) {
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json({ configured: false, reason: String(e.message || e) });
  }
};
