// GET /api/status?job=<signed descriptor>   poll one job, settle it
// GET /api/status?history=1                 this account's recent jobs
//
// Settlement happens here because polling is when we learn the outcome.
// APIMart refunds its own reservation in full on failure, so keeping the
// customer's credits anyway would be taking money for nothing; the refund
// runs before we answer, and it's idempotent on the job ref, which means
// two tabs polling at once can't refund twice. History polls anything
// still processing, so closing the tab delays a refund rather than losing
// it. There's no cron behind this and we don't claim there is.
//
// Playback, verified against APIMart's own docs on 2026-12-21: 720p comes
// back as H.264 and plays anywhere. 1080p and 4K are 10-bit H.265, which
// some browsers show as a black frame with sound. The interface therefore
// leads with the last frame and a download at those resolutions instead of
// pretending an inline player will work.
"use strict";
const apimart = require("./_lib/apimart.js");
const jobs = require("./_lib/jobs.js");
const store = require("./_lib/store.js");
const auth = require("./_lib/auth.js");
const records = require("./_lib/records.js");
const { isOwner } = require("./_lib/owner.js");

async function settle(key, job) {
  let r;
  try { r = await apimart.poll(key, job.taskId); }
  catch { return { job, provider: null }; }
  if (!r.ok) return { job, provider: r };

  if (r.status === "completed" && (r.videoURL || r.imageURL)) {
    job.status = "success";
    job.videoURL = r.videoURL; job.imageURL = r.imageURL; job.lastFrameURL = r.lastFrameURL;
    job.actualUSD = r.cost; job.creditsCost = r.creditsCost; job.completionTokens = r.completionTokens;
    job.finishedAt = new Date().toISOString();
    if (store.available()) await records.saveJob(job);
    console.log("SD26_JOB " + JSON.stringify({ event: "settled", ref: job.ref, taskId: job.taskId,
      model: job.model, resolution: job.resolution, duration: job.duration,
      estimatedUSD: job.estimatedUSD, actualUSD: r.cost,
      deltaUSD: r.cost == null ? null : Number((r.cost - job.estimatedUSD).toFixed(6)),
      creditsCost: r.creditsCost, creditsCharged: job.credits, free: Boolean(job.free), owner: Boolean(job.owner) }));
  } else if (r.status === "failed") {
    job.status = "error";
    job.actualUSD = r.cost;
    job.message = r.errorMessage || "The provider reported a failure.";
    job.finishedAt = new Date().toISOString();
    if (store.available() && job.email) {
      const out = await records.refund(job, "provider failed");
      job.refunded = true;
      if (out && out.balance != null) job.balanceAfter = out.balance;
      await records.saveJob(job);
    }
    console.log("SD26_JOB " + JSON.stringify({ event: "failed", ref: job.ref, model: job.model,
      resolution: job.resolution, estimatedUSD: job.estimatedUSD, actualUSD: r.cost,
      creditsCharged: job.credits, free: Boolean(job.free), error: r.errorMessage }));
  }
  return { job, provider: r };
}

module.exports = async (req, res) => {
  const key = process.env.APIMART_API_KEY;
  if (!key || process.env.GENERATION_ENABLED !== "1")
    return res.status(503).json({ error: true, message: "Generation isn't enabled on this site yet." });
  const owner = isOwner(req);
  const q = req.query || {};

  if (q.history) {
    if (!store.available()) return res.status(503).json({ error: true, message: "Accounts aren't open yet." });
    const user = await auth.currentUser(req);
    if (!user) return res.status(401).json({ error: true, message: "Sign in to see your history." });
    const list = await records.history(user.email, 30);
    // Settle anything still running, newest few only, so one page load
    // can't turn into thirty provider calls.
    let polled = 0;
    for (const job of list) {
      if (job.status === "processing" && job.taskId && polled < 5) { polled++; await settle(key, job); }
    }
    const { balance, freeUsed } = await auth.accountState(user.email);
    return res.json({ jobs: list.map(records.publicJob), balance, freeUsed });
  }

  const d = jobs.verify(q.job || "");
  if (!d) return res.status(400).json({ error: true, message: "That isn't a job this site submitted, or it's more than a day old. Your history keeps it for 90 days." });

  let job = store.available() ? await records.getJob(d.ref) : null;
  if (!job) {
    // Owner testing before a store existed, or a record that expired. The
    // signed descriptor carries enough to poll and reconcile.
    job = { ref: d.ref, taskId: d.taskId, kind: d.kind || "video", model: d.model, resolution: d.resolution,
      duration: d.duration, ratio: d.ratio, estimatedUSD: d.estimatedUSD, credits: d.credits || 0,
      owner: d.owner, guest: Boolean(d.guest), free: Boolean(d.guest), email: d.accountId || null, status: "processing", date: null };
  }
  if (job.email && !owner) {
    const user = await auth.currentUser(req);
    if (!user || user.email !== job.email)
      return res.status(401).json({ error: true, message: "Sign in with the account that made this job." });
  }

  if (job.status === "processing" && job.taskId) {
    const out = await settle(key, job);
    job = out.job;
    if (job.status === "processing")
      return res.json({ status: "processing", ref: job.ref,
        progress: out.provider ? out.provider.progress : null,
        raw: owner && out.provider ? out.provider.raw : undefined,
        message: out.provider ? undefined : "Couldn't reach the provider just now; the job may still be running." });
    if (owner && out.provider) job._raw = out.provider.raw;
  }

  if (job.status === "success") {
    const hevc = job.kind === "video" && (job.resolution === "1080p" || job.resolution === "4k");
    return res.json({ status: "success", ref: job.ref, kind: job.kind, resolution: job.resolution,
      videoURL: job.videoURL, imageURL: job.imageURL, lastFrameURL: job.lastFrameURL,
      credits: job.credits, free: Boolean(job.free), hevc,
      cost: owner ? job.actualUSD : undefined, creditsCost: owner ? job.creditsCost : undefined,
      completionTokens: owner ? job.completionTokens : undefined,
      estimatedUSD: owner ? job.estimatedUSD : undefined, raw: owner ? job._raw : undefined,
      note: hevc
        ? "1080p and 4K are 10-bit H.265. Some browsers show a black frame with sound, so download it and open it in VLC or QuickTime, or transcode to H.264 for the web. Provider links expire — download now."
        : job.guest ? "Download it now — links expire."
        : "Provider links expire, so download it now. Your history keeps the record for 90 days, but not the file." });
  }
  return res.json({ status: "error", ref: job.ref, refunded: Boolean(job.refunded),
    credits: job.credits, free: Boolean(job.free), balance: job.balanceAfter,
    cost: owner ? job.actualUSD : undefined, raw: owner ? job._raw : undefined,
    message: (job.message || "The provider reported a failure.") +
      (job.email ? (job.free ? " That free image is yours again." : " Your credits are back in full.") : "") });
};

module.exports.settle = settle;
