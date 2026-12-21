// POST /api/waffo — Waffo Pancake webhook, the only way credits arrive.
//
// Verified against docs.waffo.ai/api-reference/webhooks on 2026-12-21:
//   X-Waffo-Signature: t=<millisecond timestamp>,v1=<base64 signature>
//   RSA-SHA256 over `${t}.${rawBody}`, checked with the platform public key
//   for that environment (Dashboard → Settings → Webhooks). The body has to
//   be the original bytes; parsing and re-stringifying breaks the check,
//   which is why bodyParser is off below.
//   Retries carry the original timestamp, so signatures up to 45 minutes old
//   are legitimate. Dedupe on the order, not on freshness.
//   Answer 2xx once the change has committed, non-2xx to get a retry.
//
// There's no product id in the payload — productName and productMetadata
// are what's there. We read productMetadata.pack first and fall back to the
// exact product name, then check the currency and that the amount isn't
// below the pack price (tax can push it above). Credits come from
// pricing.js, never from the payload, so a forged or misconfigured event
// can't invent a bigger pack.
//
// The account doesn't have to exist yet. Credits land on the checkout
// email, and somebody who pays first and signs up afterwards finds them
// waiting. Checkout links pre-fill the signed-in email, which keeps the
// ordinary path pointed at the right account.
"use strict";
const crypto = require("crypto");
const PRICING = require("../pricing.js");
const store = require("./_lib/store.js");
const auth = require("./_lib/auth.js");

// Product names as they exist in the Waffo dashboard. Rename one there and
// this has to change with it, unless productMetadata.pack is set.
const BY_NAME = {
  "500 Credits Pack": "starter",
  "1,650 Credits Pack": "creator",
  "1650 Credits Pack": "creator",
  "4,600 Credits Pack": "studio",
  "4600 Credits Pack": "studio"
};

function publicKey() {
  const raw = process.env.WAFFO_WEBHOOK_PUBLIC_KEY || "";
  return raw.includes("\\n") ? raw.replace(/\\n/g, "\n") : raw;
}

function verify(rawBody, header, key, now) {
  const parts = {};
  for (const piece of String(header || "").split(",")) {
    const i = piece.indexOf("=");
    if (i > 0) parts[piece.slice(0, i).trim()] = piece.slice(i + 1).trim();
  }
  const t = Number(parts.t);
  if (!parts.v1 || !Number.isFinite(t)) return { ok: false, reason: "malformed signature header" };
  const age = (now || Date.now()) - t;
  if (age > 45 * 60 * 1000 || age < -5 * 60 * 1000) return { ok: false, reason: "timestamp outside the retry window" };
  try {
    const v = crypto.createVerify("SHA256");
    v.update(`${parts.t}.${rawBody}`);
    v.end();
    return v.verify(key, parts.v1, "base64") ? { ok: true } : { ok: false, reason: "signature didn't verify" };
  } catch (e) { return { ok: false, reason: "verification error: " + e.message }; }
}

async function rawBodyOf(req) {
  if (typeof req.rawBody === "string") return req.rawBody;         // tests
  if (Buffer.isBuffer(req.body)) return req.body.toString("utf8");
  if (typeof req.body === "string") return req.body;
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

function packFor(data) {
  const meta = data.productMetadata || {};
  const id = PRICING.packs.some(p => p.id === meta.pack) ? meta.pack : BY_NAME[String(data.productName || "").trim()];
  return PRICING.packs.find(p => p.id === id) || null;
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ ok: false });
  const key = publicKey();
  if (!key || !store.available()) {
    // Non-2xx on purpose: Waffo retries, and an unconfigured site shouldn't
    // acknowledge money it hasn't recorded.
    return res.status(503).json({ ok: false, message: "Webhook isn't configured yet." });
  }
  const raw = await rawBodyOf(req);
  const check = verify(raw, req.headers && req.headers["x-waffo-signature"], key);
  if (!check.ok) {
    console.log("SD26_WAFFO " + JSON.stringify({ event: "rejected", reason: check.reason }));
    return res.status(401).json({ ok: false });
  }
  let event;
  try { event = JSON.parse(raw); } catch { return res.status(400).json({ ok: false }); }

  const expectedStore = process.env.WAFFO_STORE_ID || "";
  const expectedMode = process.env.WAFFO_ENVIRONMENT || "prod";
  if (expectedStore && event.storeId !== expectedStore) return res.status(200).json({ ok: true, ignored: "another store" });
  if (event.mode && event.mode !== expectedMode) return res.status(200).json({ ok: true, ignored: "another environment" });

  const data = event.data || {};
  const type = event.eventType || (req.headers && req.headers["x-waffo-event"]) || "";
  if (type !== "order.completed" && type !== "refund.succeeded")
    return res.status(200).json({ ok: true, ignored: type });

  const email = auth.normalizeEmail(data.buyerEmail);
  const orderId = String(data.orderId || event.eventId || "");
  const pack = packFor(data);
  if (!email || !orderId || !pack) {
    // Signed, real, and not something we can honour automatically. Say so in
    // the log with enough to fix it by hand, and don't ask for retries that
    // will fail the same way.
    console.log("SD26_WAFFO " + JSON.stringify({ event: "unmatched", type, orderId,
      productName: data.productName, hasEmail: Boolean(email) }));
    return res.status(200).json({ ok: true, unmatched: true });
  }

  if (type === "order.completed") {
    if (data.currency && data.currency !== "USD") {
      console.log("SD26_WAFFO " + JSON.stringify({ event: "currency", orderId, currency: data.currency }));
      return res.status(200).json({ ok: true, unmatched: "currency" });
    }
    const paid = Number(String(data.chargedAmount || data.amount || "").replace(/[^0-9.]/g, ""));
    if (Number.isFinite(paid) && paid > 0 && paid < pack.usd * 0.99) {
      console.log("SD26_WAFFO " + JSON.stringify({ event: "underpaid", orderId, pack: pack.id, paid }));
      return res.status(200).json({ ok: true, unmatched: "amount" });
    }
    const order = { orderId, email, pack: pack.id, credits: pack.credits, usd: pack.usd,
      paid: Number.isFinite(paid) ? paid : null, mode: event.mode, ts: new Date().toISOString() };
    const out = await store.creditOrder({ email, credits: pack.credits, orderId, order,
      entry: { ts: order.ts, kind: "purchase", ref: orderId, credits: pack.credits, pack: pack.id, usd: pack.usd } });
    console.log("SD26_WAFFO " + JSON.stringify({ event: "credited", orderId, pack: pack.id,
      credits: pack.credits, status: out.status, balance: out.balance }));
    return res.status(200).json({ ok: true, status: out.status });
  }

  // refund.succeeded — take back what's left of the pack, never below zero.
  const original = await store.getJSON(`order:${orderId}`);
  const credits = original ? original.credits : pack.credits;
  const owner = original ? original.email : email;
  const out = await store.clawbackOrder({ email: owner, credits, orderId,
    entry: { ts: new Date().toISOString(), kind: "cash-refund", ref: orderId, credits: -credits, pack: pack.id } });
  console.log("SD26_WAFFO " + JSON.stringify({ event: "clawback", orderId, pack: pack.id, credits,
    taken: out.taken, shortfall: credits - (out.taken || 0), status: out.status, balance: out.balance }));
  return res.status(200).json({ ok: true, status: out.status });
};

module.exports.config = { api: { bodyParser: false } };
module.exports.verify = verify;
module.exports.packFor = packFor;
