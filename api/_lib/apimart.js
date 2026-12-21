// APIMart adapter — the only generation provider wired up, by choice.
//
// Extension point: a second provider means another module exporting the
// same two functions, submit(job) and poll(taskId), plus one line in
// generate.js to select it. fal was considered and dropped on 2026-12-21:
// at roughly twice BytePlus list it would only ever be a fallback, and a
// half-tested fallback that spends real money is worse than none.
//
// Verified against APIMart's own pages on 2026-12-21:
//   docs.apib.ai/en/api-reference/videos/seedance-2-6/generation
//   apib.ai/model/seedance-2-6, plus the logged-in catalogue and billing
//   page, which is where the Flash claim below fell apart
//   docs.apib.ai/en/api-reference/account/usage
//
//   POST https://api.apimart.ai/v1/videos/generations
//     Authorization: Bearer $APIMART_API_KEY
//     { model:"seedance-2-6"|"seedance-2-5-flash", prompt, size,
//       resolution, duration, generate_audio, image_urls?,
//       omni_reference_task_type?, output_format, watermark, nsfw_check }
//     Hyphens matter: "seedance-2.6" with a dot is rejected.
//     Response: data[0].task_id, data[0].status = "submitted".
//   GET https://api.apimart.ai/v1/tasks/{task_id}
//     data.status: pending | processing | completed | failed
//     data.result.videos[0].url[0]   (url is an array)
//     data.cost (final USD charge), data.credits_cost,
//     data.usage.completion_tokens, data.error.message, data.progress
//   Billing: submission reserves a per-second estimate, success settles on
//     actual tokens and refunds or charges the difference, failure refunds
//     the whole reservation. data.cost is the truth; our estimate isn't.
//
// Things the docs are clear about that shape this code:
//   - Media must be public http(s) URLs or approved asset:// ids. Data URIs
//     are NOT documented, so we refuse them rather than find out at $1.27 a
//     time. TODO before public generation: object storage for uploads, plus
//     the asset library review APIMart requires for real human faces.
//   - Reference tags in the prompt are @图片1 / @视频1 / @音频1 in their
//     docs. The site teaches @Image1, so we translate on the way out.
//   - duration:-1 reserves 30 seconds up front. We never send it.
//   - 1080p/4K come back as 10-bit H.265, which some browsers show as a
//     black preview. That's a display problem for whoever builds the
//     player, noted here so it isn't rediscovered as a "broken video" bug.
//
// Corrections from the logged-in check (2026-12-21):
//   - seedance-2-6-flash does not exist here. The model plaza returns zero
//     models for it, despite public pages that implied otherwise. The cheap
//     tier is seedance-2-5-flash: 480p $0.063/s, 720p $0.142/s, no 1080p.
//     Don't re-add a 2.6 Flash id until the catalogue really lists one.
//   - A single top-up under $10 credits only 80%. Production top-ups are
//     $10 or more, or every margin in pricing.js is fiction.
//
// Not verified, so not relied on:
//   - Whether nsfw_check:true adds a moderation fee. The docs say false
//     adds "no moderation cost", which implies true might. It's env-gated.
"use strict";

const BASE = "https://api.apimart.ai/v1";
const MODELS = { flagship: "seedance-2-6", draft: "seedance-2-5-flash" };

function translateTags(prompt) {
  return prompt
    .replace(/@Image(\d+)/g, "@图片$1")
    .replace(/@Video(\d+)/g, "@视频$1")
    .replace(/@Audio(\d+)/g, "@音频$1");
}

async function call(key, method, path, body) {
  const r = await fetch(BASE + path, {
    method,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000)
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data };
}

async function submit(key, job) {
  const body = {
    model: MODELS[job.model],
    prompt: translateTags(job.prompt),
    size: job.ratio,
    resolution: job.resolution,
    duration: job.duration,
    generate_audio: job.audio !== false,
    output_format: "mp4",
    watermark: false,
    nsfw_check: process.env.APIMART_NSFW_CHECK !== "0"
  };
  if (job.images.length) {
    body.image_urls = job.images;
    body.omni_reference_task_type = "reference";
  }
  const { ok, status, data } = await call(key, "POST", "/videos/generations", body);
  const task = Array.isArray(data.data) ? data.data[0] : null;
  if (!ok || !task || !task.task_id) {
    const msg = (data.error && data.error.message) || data.message || `APIMart said ${status}.`;
    return { ok: false, status, message: String(msg).slice(0, 300), raw: data };
  }
  return { ok: true, taskId: String(task.task_id), providerStatus: task.status || "submitted", raw: data };
}

async function poll(key, taskId) {
  const { ok, status, data } = await call(key, "GET", "/tasks/" + encodeURIComponent(taskId));
  if (!ok) return { ok: false, status, message: (data.error && data.error.message) || `APIMart said ${status}.` };
  const d = data.data || {};
  const video = d.result && Array.isArray(d.result.videos) && d.result.videos[0];
  const url = video && (Array.isArray(video.url) ? video.url[0] : video.url);
  const image = d.result && Array.isArray(d.result.images) && d.result.images[0];
  const imageURL = image && (Array.isArray(image.url) ? image.url[0] : image.url);
  return {
    ok: true,
    status: d.status || "processing",
    progress: Number.isFinite(Number(d.progress)) ? Number(d.progress) : null,
    videoURL: url || null,
    imageURL: imageURL || null,
    // Full provider payload. status.js only forwards this to a caller
    // holding the owner token; it's for verifying model and billing.
    raw: d,
    lastFrameURL: (d.result && d.result.last_frame_url) || null,
    cost: Number.isFinite(Number(d.cost)) ? Number(d.cost) : null,
    creditsCost: Number.isFinite(Number(d.credits_cost)) ? Number(d.credits_cost) : null,
    completionTokens: d.usage && Number.isFinite(Number(d.usage.completion_tokens))
      ? Number(d.usage.completion_tokens) : null,
    errorMessage: (d.error && d.error.message) || null
  };
}

// Today's completed spend on this API key, from APIMart's own usage
// endpoint. Caveats that matter: tasks post at completion rather than
// submission, identical queries cache for 60s, and the last minute can be
// incomplete — so this is a ceiling check, not a real-time ledger. The
// caller adds its own in-flight reservations on top. A failed query returns
// null and the caller must refuse the job: "couldn't check" is not "zero".
async function spendTodayUSD(key) {
  const now = new Date();
  // Asia/Shanghai midnight, since that's where the owner and the provider's
  // default timezone both live.
  const sh = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Shanghai" }));
  const midnightSh = new Date(sh.getFullYear(), sh.getMonth(), sh.getDate());
  const start = Math.floor((now.getTime() - (sh.getTime() - midnightSh.getTime())) / 1000);
  const q = new URLSearchParams({
    start: String(start), end: String(Math.floor(now.getTime() / 1000) + 1),
    models: "seedance-2-6,seedance-2-5-flash,seedream-5-0-flash", scope: "key", tz: "Asia/Shanghai"
  });
  try {
    const { ok, data } = await call(key, "GET", "/usage?" + q.toString());
    const total = data && data.data && data.data.total;
    if (!ok || !total || !Number.isFinite(Number(total.amount_usd))) return null;
    return Number(total.amount_usd);
  } catch { return null; }
}

// Seedream image, verified on apimart.ai/zh/model/seedream-5-0-flash
// (2026-12-21): POST /v1/images/generations {model:"seedream-5-0-flash",
// prompt, size?, resolution?:"1K"|"1.5K"|"2K", image_urls?, output_format?}
// Async like video: poll GET /v1/tasks/{task_id}, image at
// result.images[0].url[0], results kept 72h, failures refunded.
// 0.144 Credits/image at every size; reference images don't add cost.
async function submitImage(key, job) {
  const body = { model: "seedream-5-0-flash", prompt: job.prompt,
    size: job.ratio || "16:9", resolution: job.resolution || "1.5K", output_format: "png" };
  const { ok, status, data } = await call(key, "POST", "/images/generations", body);
  const task = Array.isArray(data.data) ? data.data[0] : (data.data && data.data.task_id ? data.data : null);
  if (!ok || !task || !task.task_id) {
    const msg = (data.error && data.error.message) || data.message || `APIMart said ${status}.`;
    return { ok: false, status, message: String(msg).slice(0, 300), raw: data };
  }
  return { ok: true, taskId: String(task.task_id), providerStatus: task.status || "submitted", raw: data };
}

module.exports = { MODELS, submit, submitImage, poll, spendTodayUSD, translateTags };
