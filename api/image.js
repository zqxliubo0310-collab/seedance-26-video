// POST /api/image — one Seedream image through APIMart, owner test only.
//
// This is deliberately not the public free-images endpoint. Accounts don't
// exist yet, so the only caller it accepts is the owner holding
// OWNER_TEST_TOKEN in a header; everyone else gets 401 and costs nothing.
// When accounts land, the public path goes through claimFreeImages in
// generate.js (verified email + device/IP, claim recorded before
// submitting, dollar ceiling) rather than loosening this gate.
//
// Cost is tiny — 0.144 APIMart Credits, about $0.0144 — but the same
// ceilings apply anyway. A cheap endpoint with no budget check is exactly
// how small sites wake up to a drained balance.
"use strict";
const crypto = require("crypto");
const PRICING = require("../pricing.js");
const apimart = require("./_lib/apimart.js");
const jobs = require("./_lib/jobs.js");
const { isOwner } = require("./_lib/owner.js");

const DAILY_LIMIT = Number(process.env.DAILY_SPEND_LIMIT_USD || 50);
const MAX_REQUEST = Number(process.env.MAX_REQUEST_USD || 32);
const RATIOS = ["1:1", "4:3", "3:4", "16:9", "9:16", "3:2", "2:3", "21:9"];
const RESOLUTIONS = ["1K", "1.5K", "2K"];

function bad(res, status, message) { return res.status(status).json({ error: true, message }); }

module.exports = async (req, res) => {
  if (req.method !== "POST") return bad(res, 405, "POST only.");
  const key = process.env.APIMART_API_KEY;
  if (!key || process.env.GENERATION_ENABLED !== "1")
    return bad(res, 503, "Generation isn't enabled on this site yet.");
  if (!isOwner(req)) return bad(res, 401, "Owner test only. Accounts aren't open yet.");

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { return bad(res, 400, "Invalid JSON."); } }
  body = body || {};
  const prompt = String(body.prompt || "").trim();
  const ratio = String(body.ratio || "16:9");
  const resolution = String(body.resolution || "1.5K");
  if (!prompt) return bad(res, 400, "A prompt is required.");
  if (prompt.length > 5000) return bad(res, 400, "That prompt is longer than the provider accepts.");
  if (!RATIOS.includes(ratio)) return bad(res, 400, "Unsupported aspect ratio.");
  if (!RESOLUTIONS.includes(resolution)) return bad(res, 400, "Unsupported resolution.");

  const estimatedUSD = PRICING.images.costUSDEach;
  if (estimatedUSD > MAX_REQUEST) return bad(res, 400, "Over the per-request ceiling.");
  const spent = await apimart.spendTodayUSD(key);
  if (spent == null) return bad(res, 503, "Couldn't read today's provider spend, so we won't submit blind. Try again in a minute.");
  if (spent + estimatedUSD > DAILY_LIMIT)
    return bad(res, 429, "This site has hit its daily generation budget. It resets at midnight Asia/Shanghai.");

  const ref = crypto.randomUUID();
  let out;
  try { out = await apimart.submitImage(key, { prompt, ratio, resolution }); }
  catch (e) {
    console.log("SD26_JOB " + JSON.stringify({ event: "submit_unknown", kind: "image", ref, estimatedUSD, owner: true }));
    return bad(res, 502, "The connection dropped during submission, so we don't know whether the job was created. We won't resubmit it for you — check before trying again, or you may pay twice.");
  }
  if (!out.ok) {
    console.log("SD26_JOB " + JSON.stringify({ event: "submit_refused", kind: "image", ref, providerStatus: out.status }));
    return res.status(502).json({ error: true, charged: false, providerStatus: out.status,
      message: "The provider refused the job, so nothing was charged. " + out.message, raw: out.raw });
  }
  const job = jobs.sign({ taskId: out.taskId, ref, model: "seedream", kind: "image",
    resolution, duration: null, ratio, estimatedUSD, credits: PRICING.images.creditsEach,
    owner: true, accountId: null, ts: Date.now() });
  console.log("SD26_JOB " + JSON.stringify({ event: "submitted", kind: "image", ref, taskId: out.taskId, estimatedUSD, owner: true, spentTodayUSD: spent }));
  return res.status(202).json({ job, taskId: out.taskId, status: "processing", estimatedUSD, raw: out.raw,
    message: "Poll /api/status?job=<job> every few seconds." });
};
