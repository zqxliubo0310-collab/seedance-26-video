// GET /api/status?taskUUID=… — poll one job.
//
// Runware: POST https://api.runware.ai/v1 with [{ taskType:"getResponse",
// taskUUID }]. Each generation comes back as processing / success / error,
// and finished ones carry videoURL. Poll with backoff — the homepage does.
"use strict";

module.exports = async (req, res) => {
  const key = process.env.RUNWARE_API_KEY;
  if (!key || process.env.GENERATION_ENABLED !== "1") {
    return res.status(503).json({ error: true, message: "Generation isn't enabled on this site yet." });
  }
  const taskUUID = String((req.query && req.query.taskUUID) || "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(taskUUID)) {
    return res.status(400).json({ error: true, message: "That isn't a job id." });
  }
  // TODO with accounts: check this job belongs to the signed-in account
  // before returning a video URL. UUIDs aren't guessable, but "hard to
  // guess" is not an access control.

  let r;
  try {
    r = await fetch("https://api.runware.ai/v1", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify([{ taskType: "getResponse", taskUUID }])
    });
  } catch (e) {
    return res.status(502).json({ status: "processing", message: "Couldn't reach the provider just now; the job may still be running." });
  }
  const data = await r.json().catch(() => ({}));
  const rows = Array.isArray(data.data) ? data.data : [];
  const row = rows.find(x => x && (x.videoURL || x.status)) || rows[0];
  if (!row) return res.json({ status: "processing" });

  if (row.videoURL) return res.json({ status: "success", videoURL: row.videoURL, cost: row.cost });
  if (row.status === "error" || row.error) {
    // TODO with the ledger: refund(taskUUID), idempotently. The terms page
    // promises an automatic refund for failed jobs, so this is where that
    // promise has to be kept — not in a support inbox.
    return res.json({ status: "error", message: (row.error && row.error.message) || row.message || "The provider reported an error." });
  }
  return res.json({ status: row.status || "processing" });
};
