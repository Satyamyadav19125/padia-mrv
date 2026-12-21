// Serves a photo that lives behind the field form's login, so the page can show
// it without the token ever reaching the browser.
//
// The address is checked three ways before the token is ever attached: it must be
// https, it must be on the configured form host, and its path must be an
// attachment path. Only an image is passed back. Without the path test this would
// be an open, unauthenticated read proxy for every address on that host.

const BASE = () => (process.env.KOBO_BASE || "https://kf.kobotoolbox.org").replace(/\/+$/, "");

module.exports = async (req, res) => {
  const token = process.env.KOBO_TOKEN || "";
  const raw = (req.query && req.query.u) || "";
  if (!token) return res.status(404).send("No field form is connected.");
  if (!raw) return res.status(400).send("Nothing asked for.");

  let target;
  try { target = new URL(String(raw)); } catch (e) { return res.status(400).send("Bad address."); }

  const allowed = new Set([new URL(BASE()).host]);
  try { allowed.add(new URL(BASE().replace("//kf.", "//kc.")).host); } catch (e) {}
  if (target.protocol !== "https:" || !allowed.has(target.host)) {
    return res.status(403).send("That address is not part of the field form.");
  }
  if (!/(^|\/)(media|attachment|attachments)(\/|$)/.test(target.pathname)) {
    return res.status(403).send("That address is not a photo.");
  }

  try {
    const r = await fetch(target.toString(), { headers: { Authorization: `Token ${token}` } });
    if (!r.ok) return res.status(r.status).send("The form did not return that photo.");
    const ct = r.headers.get("content-type") || "image/jpeg";
    if (!/^image\//i.test(ct)) return res.status(415).send("That address is not a photo.");
    const buf = Buffer.from(await r.arrayBuffer());
    res.setHeader("Content-Type", ct);
    res.setHeader("Cache-Control", "public, max-age=86400, s-maxage=604800, immutable");
    return res.status(200).send(buf);
  } catch (e) {
    return res.status(502).send("Could not reach the field form.");
  }
};
