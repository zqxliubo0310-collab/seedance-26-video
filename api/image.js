// POST /api/image — one Seedream image, free while the account has free
// ones left, five credits after that.
//
// Images carry the free offer because one costs us about 1.4 cents and
// shows somebody their own character before they spend anything. One per
// account, and the claim is recorded before anything is submitted: account,
// device and IP limits plus a dollar ceiling for the day all have to agree
// in one atomic operation. The dollar ceiling is the one that bounds the
// loss. The other three only make farming tedious, and anyone determined
// can rotate them, so we don't pretend they're a wall.
//
// A paid image never happens by accident. When the free ones are gone the
// endpoint says so and waits for allowPaid, because quietly switching
// somebody from free to charged is how small tools earn chargebacks.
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

const RATIOS = ["1:1", "4:3", "3:4", "16:9", "9:16", "3:2", "2:3", "21:9"];
const RESOLUTIONS = ["1K", "1.5K", "2K"];

const FREE_REFUSALS = {
  exhausted: "You've used your free image. Images are five credits each from here, and a $5 pack makes a hundred of them.",
  device: "This browser has already had its free image. Images are five credits each if you'd like to keep going.",
  ip: "A lot of free images have come from this network already, so free ones are paused here. Paid images still work, at five credits each.",
  budget: "Today's free-image budget is spent. It's a small, deliberate ceiling and it resets at midnight Asia/Shanghai. Paid images still work."
};

module.exports = async (req, res) => {
  if (req.method !== "POST") return bad(res, 405, "POST only.");
  const key = process.env.APIMART_API_KEY;
  if (!key || process.env.GENERATION_ENABLED !== "1")
    return bad(res, 503, "Generation isn't enabled on this site yet.");

  const body = jsonBody(req);
  if (!body) return bad(res, 400, "Invalid JSON.");
  const owner = isOwner(req);
  const prompt = String(body.prompt || "").trim();
  const ratio = String(body.ratio || "16:9");
  const resolution = String(body.resolution || "1.5K");
  if (!prompt) return bad(res, 400, "A prompt is required.");
  if (prompt.length > 5000) return bad(res, 400, "That prompt is longer than the provider accepts.");
  if (!RATIOS.includes(ratio)) return bad(res, 400, "Unsupported aspect ratio.");
  if (!RESOLUTIONS.includes(resolution)) return bad(res, 400, "Unsupported resolution.");
  const mod = await scanPrompt(prompt);
  if (!mod.allowed) return bad(res, mod.status, mod.message, {
    screened: mod.id, charged: false,
    moderationRequestId: mod.requestId || undefined,
    reasonCode: mod.reasonCode || undefined
  });

  const estimatedUSD = PRICING.images.costUSDEach;
  const ref = crypto.randomUUID();
  const date = today();
  const job = { ref, kind: "image", model: "seedream", resolution, duration: null, ratio, prompt,
    credits: 0, free: false, estimatedUSD, date, refs: 0, status: "processing",
    createdAt: new Date().toISOString(), email: null, owner,
    moderation: { source: "waffo_prompt_sift", action: mod.action, reasonCode: mod.reasonCode,
      requestId: mod.requestId, requestIds: mod.requestIds, semanticStatus: mod.semanticStatus,
      checkedAt: mod.checkedAt } };

  if (!owner) {
    if (!publicOpen()) return bad(res, 503, "Accounts aren't open yet, so free images aren't either. The prompt builder is free and doesn't need one.");
    const user = await auth.currentUser(req);
    if (!user) return bad(res, 401, "Sign in to use credits.");
    job.email = user.email;
    job.deviceHash = auth.deviceHash(req);
    job.ipHash = auth.ipHash(req);

    const claim = body.allowPaid === true && body.preferPaid === true ? { status: "skipped" }
      : await store.claimFreeImage({ email: user.email, ref, deviceHash: job.deviceHash, ipHash: job.ipHash,
          date, minute: minute(), costMicro: micro(estimatedUSD), budgetMicro: micro(LIMITS.freeDailyUSD),
          rateMax: LIMITS.ratePerMinute, freeMax: PRICING.images.freePerAccount });

    if (claim.status === "ok") {
      job.free = true;
      job.freeImagesLeft = Math.max(0, PRICING.images.freePerAccount - claim.used);
    } else if (claim.status === "rate") {
      return bad(res, 429, `That's ${LIMITS.ratePerMinute} submissions in a minute, which is our limit. Nothing was charged.`);
    } else if (body.allowPaid !== true) {
      const { balance } = await auth.accountState(user.email);
      return bad(res, 402, FREE_REFUSALS[claim.status] || FREE_REFUSALS.exhausted,
        { freeRefusal: claim.status, credits: PRICING.images.creditsEach, balance, needsConfirmation: true });
    } else {
      job.credits = PRICING.images.creditsEach;
      const out = await store.debit({ email: user.email, credits: job.credits, ref, date,
        costMicro: micro(estimatedUSD), budgetMicro: micro(LIMITS.dailyUSD),
        minute: minute(), rateMax: LIMITS.ratePerMinute,
        entry: { ts: job.createdAt, kind: "image", ref, credits: -job.credits, resolution } });
      if (out.status === "short")
        return bad(res, 402, `An image is ${job.credits} credits and your balance is ${out.balance}. Packs start at $5.`,
          { credits: job.credits, balance: out.balance, pricing: "/pricing/" });
      if (out.status === "budget") return bad(res, 429, "This site has hit its daily generation budget, so we haven't taken any credits. It resets at midnight Asia/Shanghai.");
      if (out.status === "rate") return bad(res, 429, "Too many submissions in a minute. Nothing was charged.");
      if (out.status !== "ok") return bad(res, 409, "That job was already submitted.");
      job.balanceAfter = out.balance;
    }
  } else if (store.available()) {
    const out = await store.reserveBudget({ date, costMicro: micro(estimatedUSD), budgetMicro: micro(LIMITS.dailyUSD) });
    if (out.status === "budget") return bad(res, 429, "Daily generation budget reached.");
  }

  let out;
  try { out = await apimart.submitImage(key, { prompt, ratio, resolution }); }
  catch {
    job.status = "unknown"; job.refunded = true;
    if (store.available()) { await records.saveJob(job); await records.refund(job, "submission unknown"); }
    return bad(res, 502, "The connection dropped during submission, so we don't know whether the image was created. You haven't been charged for it, and a free image stays free.");
  }
  if (!out.ok) {
    job.status = "error"; job.refunded = true; job.message = out.message;
    if (store.available()) { await records.saveJob(job); await records.refund(job, "provider refused"); }
    const broke = providerOutOfMoney(out.status, out.message);
    return res.status(502).json({ error: true, charged: false, refunded: true,
      message: broke ? "Our provider balance is empty, which is our problem and not yours. Nothing was charged."
        : "The provider refused that image, so nothing was charged. " + out.message,
      providerStatus: out.status, raw: owner ? out.raw : undefined });
  }

  job.taskId = out.taskId;
  if (store.available()) await records.saveJob(job);
  const signed = jobs.sign({ taskId: out.taskId, ref, model: "seedream", kind: "image", resolution,
    duration: null, ratio, estimatedUSD, credits: job.credits, owner, accountId: job.email, ts: Date.now() });
  return res.status(202).json({ job: signed, ref, taskId: out.taskId, status: "processing",
    free: job.free, freeImagesLeft: job.freeImagesLeft, credits: job.credits, balance: job.balanceAfter,
    estimatedUSD: owner ? estimatedUSD : undefined, raw: owner ? out.raw : undefined });
};
