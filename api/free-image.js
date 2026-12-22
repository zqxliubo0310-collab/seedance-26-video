// POST /api/free-image — one free image for a guest. No account, no
// database, no card. GET reports whether this browser still has one.
//
// The homepage has to work the moment somebody lands on it, and accounts
// don't exist until the store is connected. An image costs us 0.144
// provider Credits, so one per person is cheap enough to give away
// properly instead of explaining our infrastructure to a stranger. After
// that one, the interface shows credit packs.
//
// Farming guards, in order of how much they actually do:
//   1. The owner's ceiling: at most 5 provider Credits of guest images a
//      day. At 0.144 Credits an image that's 34 images, and the ledger
//      here counts Credits, not images, so a price change upstream can't
//      push a day past 5. His balance is only 40 Credits, which is exactly
//      why this number is his and not a round guess.
//   2. A server-signed httpOnly cookie marking the free image as used.
//      The signature means a visitor can't edit it back to unused, only
//      delete it — which is where the IP check comes in.
//   3. One per IP address, kept in memory, plus a short attempt limit so
//      a script can't hammer the endpoint.
//
// Memory isn't shared between serverless instances, so the IP list and the
// daily count are per instance and both reset when an instance is
// recycled. That's a real limit and we won't pretend otherwise: with
// Vercel running a handful of warm instances, a determined day could take
// somewhat more than 5 Credits before the instances agree by accident. When the store is connected this belongs in Redis, and
// the account flow in api/image.js already does it properly there.
"use strict";
const crypto = require("crypto");
const PRICING = require("../pricing.js");
const apimart = require("./_lib/apimart.js");
const jobs = require("./_lib/jobs.js");
const { scanPrompt } = require("./_lib/moderation.js");
const { bad, jsonBody, today, providerOutOfMoney } = require("./_lib/http.js");

const RATIOS = ["1:1", "4:3", "3:4", "16:9", "9:16", "3:2", "2:3", "21:9"];
const RESOLUTIONS = ["1K", "1.5K", "2K"];
const EACH = PRICING.images.providerCreditsEach;              // 0.144 Credits
const DAILY_CREDITS = Number(process.env.FREE_IMAGE_DAILY_CREDITS || PRICING.images.freeDailyProviderCredits);
const COOKIE = "sd26_free_image";

// Per-instance state. See the header: honest MVP limits, not a wall.
const usedIPs = new Set();
const attempts = new Map();          // ip hash -> [timestamps]
let day = { date: today(), credits: 0 };

function secret() {
  return crypto.createHmac("sha256", process.env.APIMART_API_KEY || "")
    .update("seedance-26-video/guest-free-image/v1").digest();
}
function hmac(value) {
  return crypto.createHmac("sha256", secret()).update(String(value)).digest("base64url");
}
function clientIP(req) {
  const h = req.headers || {};
  const fwd = String(h["x-forwarded-for"] || "").split(",")[0].trim();
  return fwd || String(h["x-real-ip"] || "").trim() || "unknown";
}
function ipKey(req) { return hmac("ip:" + clientIP(req)).slice(0, 24); }

function cookieValue(req) {
  const raw = String((req.headers || {}).cookie || "");
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim();
  }
  return "";
}
function cookieUsed(req) {
  const [body, sig] = cookieValue(req).split(".");
  if (!body || !sig) return false;
  const expected = hmac(body);
  const a = Buffer.from(sig), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try {
    const d = JSON.parse(Buffer.from(body, "base64url").toString());
    return d && d.used === true;
  } catch { return false; }
}
function usedCookie() {
  const body = Buffer.from(JSON.stringify({ used: true, ts: Date.now() })).toString("base64url");
  return `${COOKIE}=${body}.${hmac(body)}; Path=/; Max-Age=${365 * 24 * 3600}; HttpOnly; Secure; SameSite=Lax`;
}

function rollDay() {
  const d = today();
  if (day.date !== d) day = { date: d, credits: 0 };
}
function state(req) {
  rollDay();
  if (cookieUsed(req) || usedIPs.has(ipKey(req))) return "used";
  if (day.credits + EACH > DAILY_CREDITS + 1e-9) return "daily";   // never cross 5 Credits
  return "available";
}
function tooFast(req) {
  const key = ipKey(req), now = Date.now();
  const list = (attempts.get(key) || []).filter(t => now - t < 60000);
  list.push(now);
  attempts.set(key, list);
  if (attempts.size > 5000) attempts.clear();   // don't grow without bound
  return list.length > 6;
}

module.exports = async (req, res) => {
  const key = process.env.APIMART_API_KEY;
  if (req.method === "GET") {
    return res.json({ freeAvailable: Boolean(key) && process.env.GENERATION_ENABLED === "1" && state(req) === "available" });
  }
  if (req.method !== "POST") return bad(res, 405, "POST only.");
  if (!key || process.env.GENERATION_ENABLED !== "1")
    return bad(res, 503, "Generation is off right now. Try again in a bit.");

  const body = jsonBody(req);
  if (!body) return bad(res, 400, "Invalid JSON.");
  const prompt = String(body.prompt || "").trim();
  const ratio = String(body.ratio || "16:9");
  const resolution = String(body.resolution || "1.5K");
  if (!prompt) return bad(res, 400, "Describe the image first.");
  if (prompt.length > 5000) return bad(res, 400, "That prompt is too long.");
  if (!RATIOS.includes(ratio)) return bad(res, 400, "Unsupported aspect ratio.");
  if (!RESOLUTIONS.includes(resolution)) return bad(res, 400, "Unsupported resolution.");
  const mod = await scanPrompt(prompt);
  if (!mod.allowed) return bad(res, mod.status, mod.message, {
    screened: mod.id, charged: false,
    moderationRequestId: mod.requestId || undefined,
    reasonCode: mod.reasonCode || undefined
  });
  if (tooFast(req)) return bad(res, 429, "Slow down a moment, then try again.");

  const s = state(req);
  if (s === "used")
    return bad(res, 402, "That was your free image.", { freeUsed: true, credits: PRICING.images.creditsEach, balance: 0 });
  if (s === "daily")
    return bad(res, 402, "Add credits to generate.", { freeUsed: true, daily: true, credits: PRICING.images.creditsEach, balance: 0 });

  // Reserve before submitting, so parallel requests from one browser can't
  // all read "available". An explicit provider refusal gives the free
  // image back; a dropped connection keeps the reservation, because the
  // job may well have been created and billed.
  const keyIP = ipKey(req);
  usedIPs.add(keyIP);
  day.credits = Number((day.credits + EACH).toFixed(6));
  if (usedIPs.size > 20000) usedIPs.clear();

  let out;
  try { out = await apimart.submitImage(key, { prompt, ratio, resolution }); }
  catch {
    res.setHeader("Set-Cookie", usedCookie());
    return bad(res, 502, "The connection dropped while submitting, so we don't know whether the image was made.", { freeUsed: true });
  }
  if (!out.ok) {
    usedIPs.delete(keyIP);
    day.credits = Math.max(0, Number((day.credits - EACH).toFixed(6)));
    const broke = providerOutOfMoney(out.status, out.message);
    return bad(res, 502, broke
      ? "Our generation balance is empty — our problem, not yours. Your free image is still yours."
      : "That image was refused, so your free one is still yours. " + out.message);
  }

  res.setHeader("Set-Cookie", usedCookie());
  const ref = crypto.randomUUID();
  const signed = jobs.sign({ taskId: out.taskId, ref, model: "seedream", kind: "image", resolution,
    duration: null, ratio, estimatedUSD: PRICING.images.costUSDEach, credits: 0,
    owner: false, accountId: null, guest: true, ts: Date.now(),
    moderationRequestId: mod.requestId });
  console.log("SD26_JOB " + JSON.stringify({ event: "guest_image_submitted", ref, taskId: out.taskId,
    moderationRequestId: mod.requestId, moderationAction: mod.action, reasonCode: mod.reasonCode }));
  return res.status(202).json({ job: signed, ref, status: "processing", free: true, credits: 0 });
};

// Exposed for tests only; the handler above is the endpoint.
module.exports._reset = () => { usedIPs.clear(); attempts.clear(); day = { date: today(), credits: 0 }; };
module.exports._state = () => ({ dailyCredits: day.credits, ips: usedIPs.size, dailyMaxCredits: DAILY_CREDITS, each: EACH });
