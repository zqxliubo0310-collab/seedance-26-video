// POST /api/event — one demand-validation beacon, written to the function log.
//
// Deliberately no database. At this scale the Vercel log IS the database,
// and adding storage would mean an account, a bill and a privacy surface
// for the sake of counting button presses. Each event is one JSON line
// prefixed SD26_EVENT so it can be grepped out of `vercel logs`.
//
// Caveat worth knowing: Vercel log retention on the free plan is short
// (hours to a day, and it changes). Pull the logs daily, or wire a log
// drain / swap this console.log for a KV increment once traffic justifies
// it. README says the same thing in the checklist.
"use strict";

const EVENTS = new Set(["page_view", "calculator_use", "prompt_copy", "generate_intent", "email_signup"]);
const RES = new Set(["480p", "720p", "1080p", "4k", "1K", "1.5K", "2K", ""]);
const PACKS = new Set(["starter", "creator", "studio", ""]);
const MODELS = new Set(["flagship", "draft", "image", ""]);

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ ok: false });
  let b = req.body;
  if (typeof b === "string") { try { b = JSON.parse(b); } catch { b = {}; } }
  b = b || {};
  if (!EVENTS.has(b.event)) return res.status(400).json({ ok: false });

  // Allowlist every field. A beacon endpoint that logs whatever it's sent
  // becomes somebody else's log injection toy within a week.
  const clean = {
    event: b.event,
    page: String(b.page || "").slice(0, 80),
    resolution: RES.has(b.resolution) ? b.resolution : "",
    duration: Number.isFinite(Number(b.duration)) ? Math.min(30, Math.max(0, Number(b.duration))) : null,
    ratio: /^(\d{1,2}:\d{1,2})?$/.test(String(b.ratio || "")) ? String(b.ratio || "") : "",
    refs: Number.isFinite(Number(b.refs)) ? Math.min(50, Math.max(0, Number(b.refs))) : null,
    source: String(b.source || "").replace(/[^\w-]/g, "").slice(0, 40),
    // Which pack they reached for is the sharpest demand signal we have
    // while checkout is closed, so it gets its own allowlisted field.
    pack: PACKS.has(b.pack) ? b.pack : "",
    model: MODELS.has(b.model) ? b.model : "",
    ref: String(b.ref || "").replace(/[^\w.-]/g, "").slice(0, 60),
    ts: new Date().toISOString()
  };
  // The one personal field, only on the event where the visitor typed it.
  if (b.event === "email_signup") {
    const email = String(b.email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 120) {
      return res.status(400).json({ ok: false, message: "That doesn't look like an email address." });
    }
    clean.email = email;
  }
  console.log("SD26_EVENT " + JSON.stringify(clean));
  return res.status(200).json({ ok: true });
};
