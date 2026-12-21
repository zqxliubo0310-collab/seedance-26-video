// POST /api/generate — one Seedance 2.6 job through APIMart.
//
// Default state is OFF, and it stays off until three things are true:
// GENERATION_ENABLED=1, APIMART_API_KEY is set, and the caller is either a
// real account with credits (accounts don't exist yet) or the owner holding
// OWNER_TEST_TOKEN. A stranger with the URL gets a clean 503/401 and costs
// the owner nothing. Nothing on the public pages calls this endpoint.
//
// Guardrails, in the order they bite:
//   1. Allowlists for model, resolution, ratio and whole-second duration.
//      Client-sent prices, model ids and pixel sizes are ignored.
//   2. Text + image references only. Reference video, editing and extending
//      are billed on input plus output, which breaks flat pricing.
//   3. The server prices the job from pricing.js and refuses anything over
//      MAX_REQUEST_USD.
//   4. Today's completed APIMart spend plus this instance's in-flight
//      reservations must leave room under DAILY_SPEND_LIMIT_USD. If the
//      usage query fails we refuse the job rather than assume zero.
//   5. Credits are debited before submission, never after.
//
// Honest limits of 4: APIMart posts spend at completion and caches usage
// queries for 60s, and in-flight reservations live in one serverless
// instance's memory. Two instances racing could overshoot the ceiling by
// roughly one job each. That's acceptable for owner testing and a small
// launch; TODO move reservations to KV/Postgres before real volume, along
// with the account ledger and trial claims below.
"use strict";
const crypto = require("crypto");
const PRICING = require("../pricing.js");
const apimart = require("./_lib/apimart.js");
const jobs = require("./_lib/jobs.js");

const DAILY_LIMIT = Number(process.env.DAILY_SPEND_LIMIT_USD || 50);
const MAX_REQUEST = Number(process.env.MAX_REQUEST_USD || 32);
const TRIAL_DAILY_LIMIT = Number(process.env.TRIAL_DAILY_SPEND_USD || 20);

// In-flight reservations for this instance: taskId -> {usd, trial, ts}.
// status.js can't see another instance's map, so entries also expire here.
const inFlight = new Map();
function reservedUSD(trialOnly) {
  const cutoff = Date.now() - 30 * 60 * 1000;
  let sum = 0;
  for (const [id, r] of inFlight) {
    if (r.ts < cutoff) { inFlight.delete(id); continue; }
    if (!trialOnly || r.trial) sum += r.usd;
  }
  return sum;
}

// ── The seam: accounts and money ───────────────────────────────────────────
// Auth and payments aren't faked. requireAccount() returns null until a
// real session check and credit ledger exist, which keeps public generation
// impossible even if someone flips GENERATION_ENABLED early.
//   debit() must be atomic and fail on a short balance.
//   refund() must be idempotent; status.js calls the equivalent on failure.
async function requireAccount(_req) { return null; }
async function debit(_accountId, _credits, _ref) { throw new Error("credit ledger not wired"); }

// One 4s Flash 720p trial per verified account, now that APIMart lists
// seedance-2-6-flash as callable. The shape is here; the storage isn't.
// A trial claim has to check account id, device fingerprint and IP together
// and record the claim BEFORE submitting, or a farming ring drains the
// daily ceiling every morning. Until that store exists this refuses.
async function claimTrial(_account, _req) {
  return { ok: false, reason: "Trials need accounts, and accounts aren't open yet." };
}

function ownerTest(req) {
  const expected = process.env.OWNER_TEST_TOKEN || "";
  const given = String(req.headers["x-owner-token"] || "");
  if (expected.length < 24 || given.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}
function bad(res, status, message) { return res.status(status).json({ error: true, message }); }

module.exports = async (req, res) => {
  if (req.method !== "POST") return bad(res, 405, "POST only.");
  const key = process.env.APIMART_API_KEY;
  if (!key || process.env.GENERATION_ENABLED !== "1") {
    return bad(res, 503, "Generation isn't enabled on this site yet. The prompt builder and calculator are free and don't need an account.");
  }

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { return bad(res, 400, "Invalid JSON."); } }
  body = body || {};

  const trial = body.trial === true;
  // A trial is a fixed product, not a discount on whatever was asked for.
  const model = trial ? PRICING.trial.model : (body.model === "flash" ? "flash" : "flagship");
  const resolution = trial ? PRICING.trial.resolution : String(body.resolution || "");
  const duration = trial ? PRICING.trial.duration : Number(body.duration);
  const ratio = String(body.ratio || "16:9");
  const prompt = String(body.prompt || "").trim();
  const images = Array.isArray(body.referenceImages) ? body.referenceImages : [];
  const maxImages = model === "flash" ? 10 : 30;

  if (!(resolution in PRICING.creditsPerSecond[model])) return bad(res, 400, "Unsupported resolution for this model.");
  if (!PRICING.ratios.includes(ratio)) return bad(res, 400, "Unsupported aspect ratio.");
  // Length caps are ours, not the model's: 4K stops at 10s and flagship
  // 1080p at 15s, because a 30s 4K clip costs $30.33 and one chargeback
  // wipes out several good orders. Enforced here so a hand-written request
  // can't buy what the pricing page doesn't sell; owner tests included.
  const limits = PRICING.limitsFor(model, resolution);
  if (!Number.isInteger(duration) || duration < limits[0] || duration > limits[1])
    return bad(res, 400, `We sell ${model === "flash" ? "Flash" : "flagship"} ${resolution === "4k" ? "4K" : resolution} from ${limits[0]} to ${limits[1]} seconds. ` +
      (limits[1] < PRICING.duration.max
        ? "The model itself goes to 30s — we cap it because one chargeback on a clip that expensive hurts more than the sale helps. Split the scene, or run it at 720p."
        : "Duration has to be a whole number of seconds."));
  if (!prompt) return bad(res, 400, "A prompt is required.");
  if (prompt.length > 20000) return bad(res, 400, "That prompt is longer than the provider accepts.");
  if (images.length > maxImages) return bad(res, 400, `This model takes at most ${maxImages} reference images.`);
  if (body.referenceVideos || body.referenceAudios || body.video || body.video_urls || body.audio_urls)
    return bad(res, 400, "Reference video, editing and extending aren't sold here yet — they're billed on input plus output duration, and we won't price that by guesswork.");
  for (const im of images) {
    if (typeof im !== "string" || !/^(https:\/\/|asset:\/\/)/.test(im))
      return bad(res, 400, "Reference images must be public https URLs or approved asset:// ids. Uploads from the browser aren't wired up yet.");
  }

  const credits = trial ? 0 : PRICING.quote(model, resolution, duration);
  if (credits == null) return bad(res, 400, "That combination isn't for sale.");
  const estimatedUSD = PRICING.apimartCostUSD(model, resolution, duration);
  if (estimatedUSD > MAX_REQUEST)
    return bad(res, 400, `That clip would cost about $${estimatedUSD.toFixed(2)} in provider fees, over this site's $${MAX_REQUEST} per-request ceiling.`);

  const isOwner = ownerTest(req);
  let account = null;
  if (!isOwner) {
    account = await requireAccount(req);
    if (!account) return bad(res, 401, "You need an account before generating. Accounts aren't open yet.");
    if (trial) {
      const claim = await claimTrial(account, req);
      if (!claim.ok) return bad(res, 403, claim.reason);
    } else if (account.credits < credits) {
      return bad(res, 402, `This clip costs ${credits} credits and your balance is ${account.credits}.`);
    }
  } else if (trial) {
    return bad(res, 400, "Owner testing doesn't use the trial path — submit a normal Flash job so the cost log is honest.");
  }

  const spent = await apimart.spendTodayUSD(key);
  if (spent == null) return bad(res, 503, "Couldn't read today's provider spend, so we won't submit blind. Try again in a minute.");
  if (spent + reservedUSD(false) + estimatedUSD > DAILY_LIMIT)
    return bad(res, 429, "This site has hit its daily generation budget. It resets at midnight Asia/Shanghai.");
  if (trial && reservedUSD(true) + estimatedUSD > TRIAL_DAILY_LIMIT)
    return bad(res, 429, "Today's free trials are gone. They come back at midnight Asia/Shanghai.");

  const ref = crypto.randomUUID();
  if (account && !trial) await debit(account.id, credits, ref);

  let out;
  try {
    out = await apimart.submit(key, { model, prompt, ratio, resolution, duration, images, audio: body.audio !== false });
  } catch (e) {
    // Unknown outcome: the job may exist and be billed, and we don't have
    // its task id. Never resubmit automatically. TODO with the ledger:
    // hold the debit and reconcile against APIMart's task list.
    console.log("SD26_JOB " + JSON.stringify({ event: "submit_unknown", ref, model, resolution, duration, estimatedUSD, credits, owner: isOwner }));
    return bad(res, 502, "The connection dropped during submission, so we don't know whether the job was created. We won't resubmit it for you — check before trying again, or you may pay twice.");
  }
  if (!out.ok) {
    // APIMart doesn't charge for a refused submission. TODO: refund(ref)
    // once the ledger exists; until then no account can reach this line.
    console.log("SD26_JOB " + JSON.stringify({ event: "submit_refused", ref, model, resolution, duration, estimatedUSD, providerStatus: out.status }));
    return bad(res, 502, "The provider refused the job, so nothing was charged. " + out.message);
  }

  inFlight.set(out.taskId, { usd: estimatedUSD, trial, ts: Date.now() });
  const job = jobs.sign({ taskId: out.taskId, ref, model, resolution, duration, ratio,
    estimatedUSD, credits, trial, owner: isOwner, accountId: account ? account.id : null, ts: Date.now() });
  console.log("SD26_JOB " + JSON.stringify({ event: "submitted", ref, taskId: out.taskId, model, resolution,
    duration, refs: images.length, estimatedUSD, credits, trial, owner: isOwner, spentTodayUSD: spent }));
  return res.status(202).json({ job, taskId: out.taskId, status: "processing", credits, estimatedUSD,
    message: "Poll /api/status?job=<job> every 5-10 seconds." });
};
