# Padia MRV tool — build spec

A new, standalone tool. **The Field Atlas is a reference only** — its design language is
copied, its code and data are not. Nothing in the Atlas repos is touched by this work.

## What Dan asked for

Three tools exist in total: **MRV**, **enrolment**, **learning (AWD training)**. A fourth
internal dashboard across all tools and projects is explicitly deferred — out of scope here.

This is the MRV one, and it is one tool with three sides:

| Stage | Dan's words | What it holds |
|---|---|---|
| **Measurement** | "visiting, photos, geo location, need to show it all" | the field-visit stream — one card per pipe reading, with its photo and the point it was taken |
| **Verification** | "need to think how to present this stage" · "notification for abnormalities, geo codes validation" | the checks, and the flags they raise |
| **Report** | "all the current set up is reporting" | the aggregated season view |

Shape: **"map on the left side, then menu on the right looks different, the per pipe/sample/farm"**.
Tone: "same spirit as the tool you created for the kharif 26, but much leaner" ·
"better design, more precise and clean".

Field collection stays in Kobo. The tool reads Kobo and shows it — it is not a form.

## Decisions taken

- **Sample readings ship with it** (confirmed 2026-12-21), so the tool opens with something to
  click through before a form is connected. Sample data must be visibly labelled as sample —
  never presented as real field records.
- Reads `/api/visits` when `KOBO_TOKEN` + `KOBO_FORM` are set; falls back to the sample.
- Much leaner than the Atlas's 1.9 MB page. Target a small page: the sample is a few hundred
  readings, not tens of thousands.

## Design

Padia house style, taken from the Atlas as reference:

- Fonts: Fraunces (headings) + Nunito (body)
- Dark: `--bg:#0F1714` `--panel:#182420` `--ink:#EAF2ED` `--leaf:#7BC24C` `--water:#3FB6D6`
- Light: `--bg:#F5F1E6` `--panel:#FFFFFF` `--ink:#28352A` `--leaf:#5C9A3F`
- Shell: Leaflet map left, scrolling panel right, draggable resizer, stacking under 1024 px

## Copy rules

Formal present tense. No questions addressed to the reader. No software or vendor names in
anything a viewer sees (admin-only settings may name them). No promotional tone. State what a
record does not support rather than reporting a zero — a check that cannot run says so.

## Files already in place

```
api/visits.js        Kobo reader (paged, choice labels, shared time budget)
api/photo.js         photo proxy — attachment paths only, images only
vercel.json          30 s function ceiling
work/mrv-engine.js   measurement + verification logic, reviewed and fixed
work/mrv.css
work/gen_visits.py   builds the reading stream from source readings
```

## Still to do

1. Build the sample dataset — a few hundred readings across a handful of farms, labelled sample.
2. Write `index.html`: the shell, the three stages, the per pipe/sample/farm menu.
3. Port the engine in, leaner — drop what the Atlas needed and this does not.
4. Verify in the browser: all three stages, both themes, mobile width.
5. Decide with the user whether this gets its own repo and Vercel project.
