// POST /api/generate — submit one Seedance 2.6 job through Runware.
//
// Verified against Runware's own docs on 2026-12-21
// (runware.ai/docs/models/bytedance-seedance-2-6 and .../task-polling):
//   POST https://api.runware.ai/v1   Authorization: Bearer $RUNWARE_API_KEY
//   body is an ARRAY of tasks:
//     { taskType:"videoInference", taskUUID, model:"bytedance:seedance@2.6",
//       positivePrompt, width, height, duration, deliveryMethod:"async",
//       settings:{ audio }, inputs:{ referenceImages:[url|dataURI|base64] } }
//   Reference assets are addressed in the prompt as @Image1/@Video1/@Audio1,
//   numbered from one in array order. Poll with a getResponse task.
//   Every task that runs is billed, even if we never receive the result —
//   a new taskUUID is always a new generation, so never blind-retry a
//   submission whose outcome is unknown. Poll the UUID we already have.
//
// TODO before enabling (see README "Before you take money"):
//   1. Confirm the width/height allowlist in the Runware playground.
//      The docs list width/height as parameters without printing the fixed
//      combinations, so pricing.js dimensions may be rejected or snapped.
//   2. Confirm data-URI size limits for referenceImages, and move uploads
//      to object storage if Vercel's ~4.5MB request body limit bites
//      (it will, for 30 images — see README).
//   3. Flash model id does not exist yet. Do not guess one.
"use strict";
const crypto = require("crypto");
const PRICING = require("../pricing.js");

const MODELS = { flagship: "bytedance:seedance@2.6" }; // flash: no API yet

// ── The seam: accounts and money ───────────────────────────────────────────
// Auth and payments are deliberately NOT faked here. Until a real session
// check and credit ledger exist, requireAccount() returns null and the
// endpoint refuses to spend the owner's provider balance on a stranger.
// Wire these two functions to whatever gets chosen (README lists options);
// nothing else in this file needs to change.
//
//   requireAccount(req) -> { id, credits } | null
//   debit(accountId, credits, taskUUID) -> must be atomic and must fail if
//     the balance is short. Debit BEFORE submitting, refund on provider
//     error — the other order lets one balance fund unlimited parallel jobs.
//   refund(taskUUID) -> idempotent; /api/status calls it on error.
async function requireAccount(_req) { return null; }
async function debit(_accountId, _credits, _taskUUID) { throw new Error("credit ledger not wired"); }

// Trial guardrails, for when the Flash API opens. One 4s Flash 720p clip per
// verified account, and never trust a single signal: account id, device
// fingerprint and IP all get checked, plus a hard daily spend ceiling so a
// farming ring costs a known amount rather than the whole balance.
// TODO: back these with real storage (Vercel KV / Postgres). In-memory sets
// don't survive across serverless instances and are only a placeholder shape.
const TRIAL_DAILY_SPEND_USD = Number(process.env.TRIAL_DAILY_SPEND_USD || 20);
async function claimTrial(_account, _req) {
  return { ok: false, reason: "The free trial starts when the Flash API opens." };
}
void TRIAL_DAILY_SPEND_USD; void claimTrial;

function bad(res, status, message) { return res.status(status).json({ error: true, message }); }

module.exports = async (req, res) => {
  if (req.method !== "POST") return bad(res, 405, "POST only.");

  const key = process.env.RUNWARE_API_KEY;
  if (!key || process.env.GENERATION_ENABLED !== "1") {
    return bad(res, 503,
      "The provider account and payments aren't connected yet, so this site can't render video today.");
  }

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { return bad(res, 400, "Invalid JSON."); } }
  body = body || {};

  // Allowlists, not pass-through. Anything the client sends about price,
  // model id or pixel size is ignored on purpose.
  const model = body.model === "flash" ? "flash" : "flagship";
  if (!MODELS[model]) return bad(res, 503, "Seedance 2.6 Flash has no API yet — BytePlus lists it as coming soon.");
  const resolution = String(body.resolution || "");
  const ratio = String(body.ratio || "");
  const duration = Number(body.duration);
  const prompt = String(body.prompt || "").trim();
  const images = Array.isArray(body.referenceImages) ? body.referenceImages : [];

  if (!(resolution in PRICING.creditsPerSecond[model])) return bad(res, 400, "Unsupported resolution for this model.");
  if (!PRICING.ratios.includes(ratio)) return bad(res, 400, "Unsupported aspect ratio.");
  if (!Number.isInteger(duration) || duration < PRICING.duration.min || duration > PRICING.duration.max)
    return bad(res, 400, `Duration must be a whole number from ${PRICING.duration.min} to ${PRICING.duration.max} seconds.`);
  if (!prompt) return bad(res, 400, "A prompt is required.");
  if (prompt.length > 20000) return bad(res, 400, "That prompt is longer than the provider accepts.");
  if (images.length > 30) return bad(res, 400, "The flagship takes at most 30 reference images.");
  if (body.referenceVideos || body.referenceAudios || body.video)
    return bad(res, 400, "Reference video, editing and extending aren't sold here yet — they're billed on input plus output duration, and we won't price that by guesswork.");
  for (const im of images) {
    if (typeof im !== "string" || !/^(data:image\/|https:\/\/)/.test(im))
      return bad(res, 400, "Reference images must be image data URIs or https URLs.");
  }

  // The price. Computed here, from the same file the page reads.
  const credits = PRICING.quote(model, resolution, duration);
  if (!credits) return bad(res, 400, "That combination isn't for sale.");

  const account = await requireAccount(req);
  if (!account) return bad(res, 401, "You need an account with credits before generating. Accounts aren't open yet.");
  if (account.credits < credits)
    return bad(res, 402, `This clip costs ${credits} credits and your balance is ${account.credits}.`);

  const taskUUID = crypto.randomUUID();
  await debit(account.id, credits, taskUUID);

  const [width, height] = PRICING.dimensions[resolution][ratio];
  const task = {
    taskType: "videoInference",
    taskUUID,
    model: MODELS[model],
    positivePrompt: prompt,
    width, height, duration,
    deliveryMethod: "async",
    settings: { audio: body.audio !== false }
  };
  if (images.length) task.inputs = { referenceImages: images };

  let r;
  try {
    r = await fetch("https://api.runware.ai/v1", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify([task])
    });
  } catch (e) {
    // Unknown outcome. The task may be running and billed, so we do NOT
    // refund-and-retry blindly: hand back the UUID and let status settle it.
    return res.status(202).json({ taskUUID, credits, status: "unknown",
      message: "The connection dropped during submission. Poll this job id rather than submitting again — a second submission would be a second charge." });
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    // TODO: refund(taskUUID) once the ledger exists.
    return bad(res, 502, "The provider refused the job, so nothing was charged. " +
      (data && data.errors ? JSON.stringify(data.errors).slice(0, 300) : `Provider said ${r.status}.`));
  }
  return res.status(202).json({ taskUUID, credits, status: "processing", provider: data.data || data });
};
