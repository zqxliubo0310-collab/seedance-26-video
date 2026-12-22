// POST /api/generate — one paid video job through APIMart.
//
// Two callers exist and they don't share a gate. The owner holding
// OWNER_TEST_TOKEN can test whenever GENERATION_ENABLED=1, which is how the
// model got verified before anybody was charged. Everybody else needs
// PUBLIC_GENERATION=1, a store, an account and enough credits — in that
// order, and missing any one of them is a clean refusal that costs nothing.
//
// Guardrails, in the order they bite:
//   1. Allowlists for model, resolution, ratio and whole-second duration.
//      Client-sent prices, model ids and pixel sizes are ignored.
//   2. Text + our own uploaded image references only. Reference video,
//      editing and extending are billed on input plus output, which breaks
//      flat pricing, and arbitrary URLs would make us a proxy for fetching
//      whatever somebody points at.
//   3. Prompt screening, then the provider's own content review.
//   4. The server prices the job from pricing.js.
//   5. Credits, the day's provider budget and the per-account rate limit
//      are taken in one atomic store operation, before submission. Two
//      instances racing can't overshoot the ceiling or double-spend a
//      balance, which the old in-memory reservations couldn't promise.
//
// Video has no free trial in any shape. Images are the free thing; see
// api/image.js.
"use strict";
const crypto = require("crypto");
const PRICING = require("../pricing.js");
const apimart = require("./_lib/apimart.js");
const jobs = require("./_lib/jobs.js");
const store = require("./_lib/store.js");
const auth = require("./_lib/auth.js");
const records = require("./_lib/records.js");
const { scanPrompt } = require("./_lib/moderation.js");
const { publicOpen, bad, jsonBody, today, minute, micro, LIMITS, providerOutOfMoney } = require("./_lib/http.js");
const { isOwner } = require("./_lib/owner.js");

module.exports = async (req, res) => {
  if (req.method !== "POST") return bad(res, 405, "POST only.");
  const key = process.env.APIMART_API_KEY;
  if (!key || process.env.GENERATION_ENABLED !== "1")
    return bad(res, 503, "Generation isn't enabled on this site yet. The prompt builder and calculator are free and don't need an account.");

  const body = jsonBody(req);
  if (!body) return bad(res, 400, "Invalid JSON.");
  if (body.trial === true)
    return bad(res, 400, "Video isn't free here — images are. Your first image is free; video runs on credits, and failures are refunded.");

  const owner = isOwner(req);
  // Video sold to the public is Seedance 2.6 only. Owner tests may still
  // call the older 2.5 Flash path; customers may not.
  if (body.model === "draft" && !owner)
    return bad(res, 400, "Video on this site is Seedance 2.6 only. We don't sell a Seedance 2.5 Flash draft tier.");
  const model = body.model === "draft" ? "draft" : "flagship";
  const resolution = String(body.resolution || "");
  const duration = Number(body.duration);
  const ratio = String(body.ratio || "16:9");
  const prompt = String(body.prompt || "").trim();
  const images = Array.isArray(body.referenceImages) ? body.referenceImages : [];
  const maxImages = model === "draft" ? 10 : 30;

  if (!(resolution in PRICING.creditsPerSecond[model])) return bad(res, 400, "Unsupported resolution for this model.");
  if (!PRICING.ratios.includes(ratio)) return bad(res, 400, "Unsupported aspect ratio.");
  // Length caps are ours, not the model's: 4K stops at 10s and flagship
  // 1080p at 15s, because a 30s 4K clip costs $30.33 and one chargeback
  // wipes out several good orders. Owner tests included.
  const limits = PRICING.limitsFor(model, resolution);
  if (!Number.isInteger(duration) || duration < limits[0] || duration > limits[1])
    return bad(res, 400, `We sell ${model === "draft" ? "owner draft tests at" : "flagship"} ${resolution === "4k" ? "4K" : resolution} from ${limits[0]} to ${limits[1]} seconds. ` +
      (limits[1] < PRICING.duration.max
        ? "The model itself goes to 30s — we cap it because one chargeback on a clip that expensive hurts more than the sale helps. Split the scene, or run it at 720p."
        : "Duration has to be a whole number of seconds."));
  if (!prompt) return bad(res, 400, "A prompt is required.");
  if (prompt.length > 20000) return bad(res, 400, "That prompt is longer than the provider accepts.");
  if (images.length > maxImages) return bad(res, 400, `This model takes at most ${maxImages} reference images.`);
  if (body.referenceVideos || body.referenceAudios || body.video || body.video_urls || body.audio_urls)
    return bad(res, 400, "Reference video, editing and extending aren't sold here yet — they're billed on input plus output duration, and we won't price that by guesswork.");
  for (const im of images) {
    // Public callers may only reference images they uploaded through us.
    // The owner keeps the wider rule for testing asset ids.
    const ok = typeof im === "string" && (owner
      ? /^(https:\/\/|asset:\/\/)/.test(im)
      : /^https:\/\/[a-z0-9-]+\.public\.blob\.vercel-storage\.com\/refs\//.test(im));
    if (!ok) return bad(res, 400, "Reference images have to be uploaded here first, so we know what we're sending the provider.");
  }

  const mod = await scanPrompt(prompt);
  if (!mod.allowed) return bad(res, mod.status, mod.message, {
    screened: mod.id, charged: false,
    moderationRequestId: mod.requestId || undefined,
    reasonCode: mod.reasonCode || undefined
  });

  const credits = PRICING.quote(model, resolution, duration);
  if (credits == null) return bad(res, 400, "That combination isn't for sale.");
  const estimatedUSD = PRICING.apimartCostUSD(model, resolution, duration);
  if (estimatedUSD > LIMITS.maxRequestUSD)
    return bad(res, 400, `That clip would cost about $${estimatedUSD.toFixed(2)} in provider fees, over this site's $${LIMITS.maxRequestUSD} per-request ceiling.`);

  let user = null;
  const ref = crypto.randomUUID();
  const date = today();
  const job = { ref, kind: "video", model, resolution, duration, ratio, prompt,
    credits: owner ? 0 : credits, estimatedUSD, date, refs: images.length,
    status: "processing", createdAt: new Date().toISOString(), email: null, owner,
    moderation: { source: "waffo_prompt_sift", action: mod.action, reasonCode: mod.reasonCode,
      requestId: mod.requestId, requestIds: mod.requestIds, semanticStatus: mod.semanticStatus,
      checkedAt: mod.checkedAt } };

  if (!owner) {
    if (!publicOpen()) return bad(res, 503, "Generation isn't open to the public yet. The prices are set and the tools are free; checkout waits until credits can land the moment you pay.");
    user = await auth.currentUser(req);
    if (!user) return bad(res, 401, "Sign in before generating. Video runs on credits, so we need to know whose they are.");
    job.email = user.email;

    const out = await store.debit({ email: user.email, credits, ref, date,
      costMicro: micro(estimatedUSD), budgetMicro: micro(LIMITS.dailyUSD),
      minute: minute(), rateMax: LIMITS.ratePerMinute,
      entry: { ts: job.createdAt, kind: "video", ref, credits: -credits, model, resolution, duration } });
    if (out.status === "short")
      return bad(res, 402, `This clip costs ${credits.toLocaleString("en-US")} credits and your balance is ${out.balance.toLocaleString("en-US")}. Packs start at $5 and credits never expire.`,
        { credits, balance: out.balance, pricing: "/pricing/" });
    if (out.status === "budget")
      return bad(res, 429, "This site has hit its daily generation budget, so we haven't taken any credits. It resets at midnight Asia/Shanghai — that's a deliberate ceiling while the site is small, not a fault with your account.");
    if (out.status === "rate")
      return bad(res, 429, `That's ${LIMITS.ratePerMinute} submissions in a minute, which is our limit. Nothing was charged; give it a minute.`);
    if (out.status !== "ok") return bad(res, 409, "That job was already submitted.");
    job.balanceAfter = out.balance;
  } else if (store.available()) {
    // The owner spends real provider money too, so the same daily ceiling
    // applies once there's a store to keep it in.
    const out = await store.reserveBudget({ date, costMicro: micro(estimatedUSD), budgetMicro: micro(LIMITS.dailyUSD) });
    if (out.status === "budget") return bad(res, 429, "Daily generation budget reached. It resets at midnight Asia/Shanghai.");
  } else {
    const spent = await apimart.spendTodayUSD(key);
    if (spent == null) return bad(res, 503, "Couldn't read today's provider spend, so we won't submit blind. Try again in a minute.");
    if (spent + estimatedUSD > LIMITS.dailyUSD) return bad(res, 429, "Daily generation budget reached.");
  }

  let out;
  try {
    out = await apimart.submit(key, { model, prompt, ratio, resolution, duration, images, audio: body.audio !== false });
  } catch {
    // Unknown outcome: the job may exist and be billed, and we don't have
    // its task id. Never resubmit automatically, and don't keep the
    // credits for a clip we can't deliver — the provider bill, if there is
    // one, is ours to absorb. The record stays for reconciliation.
    job.status = "unknown"; job.refunded = true;
    job.message = "The connection dropped during submission, so we don't know whether the job was created.";
    if (store.available()) { await records.saveJob(job); await records.refund(job, "submission unknown"); }
    console.log("SD26_JOB " + JSON.stringify({ event: "submit_unknown", ref, model, resolution, duration, estimatedUSD, credits: job.credits, owner, moderationRequestId: mod.requestId }));
    return bad(res, 502, "The connection dropped during submission, so we don't know whether the job was created. Your credits are back, and we won't resubmit it for you — if a clip turns up in your history later, it was free.");
  }
  if (!out.ok) {
    job.status = "error"; job.refunded = true; job.message = out.message;
    if (store.available()) { await records.saveJob(job); await records.refund(job, "provider refused"); }
    console.log("SD26_JOB " + JSON.stringify({ event: "submit_refused", ref, model, resolution, duration, estimatedUSD, providerStatus: out.status, moderationRequestId: mod.requestId }));
    const broke = providerOutOfMoney(out.status, out.message);
    return res.status(502).json({ error: true, charged: false, refunded: true,
      message: broke
        ? "Our provider balance is empty, which is our problem and not yours. Your credits are back in full. Try again later today — we top up in batches rather than leaving a card attached."
        : "The provider refused the job, so your credits are back in full. " + out.message,
      providerStatus: out.status, raw: owner ? out.raw : undefined });
  }

  job.taskId = out.taskId;
  if (store.available()) await records.saveJob(job);
  const signed = jobs.sign({ taskId: out.taskId, ref, model, resolution, duration, ratio,
    estimatedUSD, credits: job.credits, owner, accountId: job.email, ts: Date.now() });
  console.log("SD26_JOB " + JSON.stringify({ event: "submitted", ref, taskId: out.taskId, model, resolution,
    duration, refs: images.length, estimatedUSD, credits: job.credits, owner, moderationRequestId: mod.requestId }));
  return res.status(202).json({ job: signed, ref, taskId: out.taskId, status: "processing",
    credits: job.credits, balance: job.balanceAfter, estimatedUSD: owner ? estimatedUSD : undefined,
    raw: owner ? out.raw : undefined, message: "Poll /api/status?job=<job> every 5-10 seconds." });
};
