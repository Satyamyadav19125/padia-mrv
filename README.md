# Padia MRV

One tool with three sides: what was measured in the field, what the records cannot support,
and the season in aggregate.

The Field Atlas is a **separate tool** and is not touched by anything here. Its design
language is followed so the two sit together as one product; its code and its data are not
used.

## Opening it

`index.html` is self-contained — the records are inside the page. Open the file directly, or
serve the folder:

```
python -m http.server 8795 --directory "E:/Music/Dan's Claude Code/MRV tool"
```

The page is **125 KB**.

## The three stages

**Measurement** — two menus. *Holdings* is each farm, its pipes and what has been read.
*Readings* is the whole field record in one place, narrowed by three selectors — village,
then holding, then pipe. Choosing a pipe puts its latest level and its run through the season
at the top of the list.

A reading opens as three cards, in this order:

1. **The pipe** — its id, and the level drawn against the 30 cm pipe. The measurement side
   reports what was recorded; it gives no irrigation advice.
2. **The record** — date, holding, village, geolocation, whether the point falls inside the
   boundary, who collected it, the form's own record id, and the change since the previous
   reading on that same pipe.
3. **The photograph** — behind a button. Nothing is fetched until it is asked for, so opening
   a reading stays quick.

**Verification** — grouped by the reason a record needs attention rather than by check:
*Location*, *Water level*, *Visits*. Each topic lists the checks it covers and then every
record they caught. Each record can be **accepted or rejected**, and the decision is kept on
that device; the count on the Verification tab is what is still undecided. Each check states
what it looked for, so a count of none reads as a check that ran and found nothing.

**Report** — keeps the shape of the Field Atlas: *Overview*, *Water*, *Meter*, *Methane*,
*Farm info*. Meter and methane have no records in the sample and say what they need instead
of showing a zero.

## The checks

| Check | What it looks for |
|---|---|
| Reading off the pipe | Below 0 cm, or longer than the 30 cm pipe it is read from |
| Falling faster than drainage | Water leaving quicker than 5 cm a day |
| Level unchanged | Four readings or more of one pipe at exactly the same level |
| Long gap | More than 21 days on a holding with no reading |
| No point recorded | A pipe with no location, so its readings cannot be placed |
| Point outside boundary | A pipe point more than 30 m beyond its holding |

**A rise is never flagged.** The pipe refilling is irrigation — that is the method working,
not an anomaly. Flagging it produced 124 findings on 1,105 readings and buried everything
that mattered; the check measures the fall only, and finds 2.

Unchanged levels are measured as whole runs, so the count reported is how many readings
actually repeated rather than the point at which the check first noticed.

## The sample records

The tool ships with generated sample records so it can be read before a field form is
connected. **No holding, plot code, pipe or reading corresponds to a real farm or a real
measurement.** Every view says so, and the Verification stage lists the anomalies written
into the sample on purpose.

Holdings carry a plot code and a village. There are no personal names anywhere in the data.

14 holdings · 25 pipes · 1,105 readings · 10 Jun to 20 Oct 2025 · 6 seeded anomalies, each
found by the check it was written for. Each reading also carries an enumerator and a form
record id, so the record card shows what a connected form would supply.

Rebuild it with:

```
python -I work/build.py
```

which regenerates the sample and splices it into `index.html`. The generator is deterministic,
so a rebuild with no change produces an identical file.

## Reading the field form

`api/visits.js` reads the field form and returns the same shape the page expects.
`api/photo.js` proxies an attachment, restricted to attachment paths and image responses.
Both are Vercel serverless functions; `vercel.json` gives them a 30 second ceiling.

| Variable | Meaning |
|---|---|
| `KOBO_TOKEN` | API token |
| `KOBO_FORM` | form id |
| `KOBO_HOST` | server, if not the default |
| `KOBO_MAP` | field overrides, `level=water_cm,pipe=pipe_id` |
| `KOBO_SEASON` | season label |

**Neither endpoint has been run against a live form yet** — the token was not available here.
The first step after deploying is to set the variables and load the page; with none set the
endpoint answers plainly that no form is connected and the page falls back to the sample.

## Layout

```
index.html           the tool, built - do not edit by hand
api/                 the field-form endpoints
build/sample.json    generated sample records
work/template.html   the source the build splices into
work/gen_sample.py   builds the sample, deterministic
work/build.py        regenerates the sample, then writes index.html
BUILD-SPEC.md        what was asked for and what was decided
```

Edit `work/template.html`, never `index.html` — the build overwrites it.

## Still open

- Whether this gets its own repository and deploy, or stays a folder for now.
- A live field form, so the endpoints can be exercised.
- Photographs: the sample records mark which readings carry one, but no image is included.
