// GET /api/status?job=<signed descriptor> — poll one APIMart job.
//
// The descriptor is signed at submission, so this endpoint won't poll
// arbitrary task ids for strangers and it knows what we estimated. On
// completion it logs APIMart's real data.cost next to that estimate:
//   SD26_JOB {"event":"settled", ... "estimatedUSD":1.2635,"actualUSD":1.2635}
// That log line is the reconciliation. Grep it out of the Vercel logs after
// the first real jobs and fix pricing.js if the two numbers disagree —
// APIMart settles on actual tokens, so estimates can drift by ratio.
//
// Failure: APIMart refunds its own reservation in full and reports cost 0.
// Our side still owes the user their credits back, which is the TODO below
// and the reason public generation waits for a ledger.
"use strict";
const apimart = require("./_lib/apimart.js");
const jobs = require("./_lib/jobs.js");
const { isOwner } = require("./_lib/owner.js");

module.exports = async (req, res) => {
  const key = process.env.APIMART_API_KEY;
  if (!key || process.env.GENERATION_ENABLED !== "1") {
    return res.status(503).json({ error: true, message: "Generation isn't enabled on this site yet." });
  }
  const d = jobs.verify((req.query && req.query.job) || "");
  if (!d) return res.status(400).json({ error: true, message: "That isn't a job this site submitted, or it's more than a day old." });

  const owner = isOwner(req);
  let r;
  try { r = await apimart.poll(key, d.taskId); }
  catch { return res.json({ status: "processing", message: "Couldn't reach the provider just now; the job may still be running." }); }
  if (!r.ok) return res.json({ status: "processing", message: "The provider didn't answer cleanly (" + r.status + "). Keep polling rather than resubmitting." });

  if (r.status === "completed") {
    console.log("SD26_JOB " + JSON.stringify({ event: "settled", ref: d.ref, taskId: d.taskId, model: d.model,
      resolution: d.resolution, duration: d.duration, estimatedUSD: d.estimatedUSD, actualUSD: r.cost,
      deltaUSD: r.cost == null ? null : Number((r.cost - d.estimatedUSD).toFixed(6)),
      creditsCost: r.creditsCost, completionTokens: r.completionTokens, creditsCharged: d.credits,
      trial: !!d.trial, owner: !!d.owner }));
    if (!r.videoURL && !r.imageURL) return res.json({ status: "processing", raw: owner ? r.raw : undefined, message: "Completed, but the result URL hasn't appeared yet. Poll again." });
    return res.json({ status: "success", videoURL: r.videoURL, imageURL: r.imageURL, lastFrameURL: r.lastFrameURL,
      cost: r.cost, creditsCost: r.creditsCost, completionTokens: r.completionTokens,
      estimatedUSD: d.estimatedUSD, raw: owner ? r.raw : undefined,
      note: "Provider URLs expire — download it now. 1080p and 4K are 10-bit H.265, so some browsers preview them as a black frame." });
  }
  if (r.status === "failed") {
    console.log("SD26_JOB " + JSON.stringify({ event: "failed", ref: d.ref, taskId: d.taskId, model: d.model,
      resolution: d.resolution, duration: d.duration, estimatedUSD: d.estimatedUSD, actualUSD: r.cost,
      creditsCharged: d.credits, trial: !!d.trial, owner: !!d.owner, error: r.errorMessage }));
    // TODO with the ledger: refund(d.ref), idempotently, before replying.
    // APIMart has already refunded us; keeping the user's credits anyway is
    // exactly the kind of thing that kills a small tool's reputation.
    return res.json({ status: "error", cost: r.cost, creditsCost: r.creditsCost,
      refunded: r.cost === 0 || r.cost == null ? "APIMart refunds failed jobs in full; cost reported: " + r.cost : "Provider reported a non-zero cost despite failure — check the raw payload.",
      raw: owner ? r.raw : undefined,
      message: r.errorMessage || "The provider reported a failure. Its reservation was refunded." });
  }
  return res.json({ status: "processing", progress: r.progress, providerStatus: r.status, raw: owner ? r.raw : undefined });
};
