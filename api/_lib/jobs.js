// Signed job descriptors, so /api/status can trust what a job was supposed
// to cost without a database and without believing the browser.
//
// The descriptor carries the estimate we made at submission. When APIMart
// reports data.cost, status.js logs the two side by side — that's the
// reconciliation, and it's how the Flash rate in pricing.js stops being an
// estimate after the first real job. Signing also means a stranger can't
// poll arbitrary task ids through us: no signature, no poll.
//
// The signing secret is derived from the provider key with HMAC, so there's
// no extra env var to forget and the key itself never leaves the server.
"use strict";
const crypto = require("crypto");

function secret() {
  return crypto.createHmac("sha256", process.env.APIMART_API_KEY || "")
    .update("seedance-26-video/job-descriptor/v1").digest();
}
function sign(descriptor) {
  const body = Buffer.from(JSON.stringify(descriptor)).toString("base64url");
  const sig = crypto.createHmac("sha256", secret()).update(body).digest("base64url");
  return body + "." + sig;
}
function verify(token) {
  const [body, sig] = String(token || "").split(".");
  if (!body || !sig) return null;
  const expected = crypto.createHmac("sha256", secret()).update(body).digest("base64url");
  const a = Buffer.from(sig), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const d = JSON.parse(Buffer.from(body, "base64url").toString());
    if (!d || typeof d.taskId !== "string") return null;
    // Jobs older than a day aren't worth polling; result URLs expire anyway.
    if (!d.ts || Date.now() - d.ts > 24 * 3600 * 1000) return null;
    return d;
  } catch { return null; }
}
module.exports = { sign, verify };
