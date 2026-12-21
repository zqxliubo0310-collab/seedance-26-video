// Job records and settlement.
//
// A job's record is what makes refunds and history possible: it knows who
// paid, how many credits, which day's budget the reservation came out of,
// and whether it was a free image. Settlement runs from the status
// endpoint, which means it runs when somebody polls — history polls too, so
// closing the tab doesn't strand a refund forever, it just delays it until
// they come back. There's no cron here and pretending otherwise would be
// worse than saying so.
"use strict";
const store = require("./store.js");
const { micro } = require("./http.js");

async function saveJob(job) {
  await store.setJSON(`job:${job.ref}`, job, 90 * 86400);
  if (job.email && !job.listed) {
    job.listed = true;
    await store.setJSON(`job:${job.ref}`, job, 90 * 86400);
    await store.pushList(`jobs:${job.email}`, job.ref, 200);
  }
}
async function getJob(ref) { return store.getJSON(`job:${ref}`); }

// Give back whatever this job took, exactly once. The store operations are
// idempotent on the job ref, so two polls racing each other can't refund
// twice even though both see an unsettled record.
async function refund(job, reason) {
  if (!job || !job.email) return null;
  const entry = { ts: new Date().toISOString(), kind: job.free ? "free-refund" : "refund",
    ref: job.ref, credits: job.free ? 0 : job.credits, reason };
  if (job.free) {
    await store.unclaimFreeImage({ email: job.email, ref: job.ref, deviceHash: job.deviceHash,
      ipHash: job.ipHash, date: job.date, costMicro: micro(job.estimatedUSD) });
    return { free: true };
  }
  if (!job.credits) return null;
  const out = await store.refundJob({ email: job.email, ref: job.ref, entry,
    date: job.date, costMicro: micro(job.estimatedUSD) });
  return { credits: job.credits, balance: out.balance, status: out.status };
}

async function history(email, n) {
  const refs = await store.listRange(`jobs:${email}`, n || 30);
  const jobs = [];
  for (const ref of refs) {
    const job = await getJob(ref);
    if (job) jobs.push(job);
  }
  return jobs;
}

// What the browser is allowed to see. Provider payloads, device hashes and
// our cost stay on the server; the owner test page is the one place that
// shows raw responses, and it needs the owner token.
function publicJob(job) {
  return { ref: job.ref, kind: job.kind, model: job.model, resolution: job.resolution,
    duration: job.duration, ratio: job.ratio, prompt: job.prompt, credits: job.credits,
    free: Boolean(job.free), status: job.status, createdAt: job.createdAt,
    videoURL: job.videoURL || null, imageURL: job.imageURL || null,
    lastFrameURL: job.lastFrameURL || null, message: job.message || null,
    refunded: Boolean(job.refunded), refs: job.refs || 0 };
}

module.exports = { saveJob, getJob, refund, history, publicJob };
