// Guest free image against a mock provider: one per person, and a day
// that never crosses 5 provider Credits.
//
//   node test/guest-free-image.test.mjs
import crypto from "crypto";
import { createRequire } from "module";
const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
Object.assign(process.env, {
  GENERATION_ENABLED: "1", APIMART_API_KEY: "test-key-not-real",
  WAFFO_MERCHANT_ID: "MER_test",
  WAFFO_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" })
});
delete process.env.PUBLIC_GENERATION;

let seq = 0, refuse = false;
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  const json = (status, data) => ({ ok: status < 300, status, json: async () => data });
  if (u.includes("/v1/actions/verification/scan-prompt"))
    return json(200, { data: { action: "allow", reasonCode: "allowed", matchedCategories: [],
      requestId: "REQ_guest", semanticStatus: "scored" } });
  if (u.includes("/images/generations")) {
    if (refuse) return json(400, { error: { message: "Content review rejected this prompt." } });
    return json(200, { data: [{ task_id: "task-" + (++seq), status: "submitted" }] });
  }
  if (u.includes("/v1/tasks/"))
    return json(200, { data: { status: "completed", cost: 0.0144, credits_cost: 0.144,
      result: { images: [{ url: ["https://provider.example/img.png"] }] } } });
  throw new Error("unexpected fetch: " + u);
};

const require = createRequire(import.meta.url);
const freeImage = require("../api/free-image.js");
const status = require("../api/status.js");

let passed = 0; const failures = [];
function check(name, cond, detail) {
  if (cond) { passed++; console.log("  ok  " + name); }
  else { failures.push(name); console.log("FAIL  " + name + (detail ? " — " + JSON.stringify(detail) : "")); }
}
async function call(handler, { method = "POST", body, cookie = "", ip = "203.0.113.1", query = {} } = {}) {
  const r = { statusCode: 200, headers: {}, body: null,
    status(c) { this.statusCode = c; return this; },
    json(d) { this.body = d; return this; },
    setHeader(k, v) { this.headers[k] = v; } };
  await handler({ method, body, query, headers: { cookie, "x-forwarded-for": ip } }, r);
  return r;
}
const prompt = { prompt: "A red teapot on slate", ratio: "16:9", resolution: "1.5K" };

freeImage._reset();
let r = await call(freeImage, { method: "GET" });
check("guest starts with a free image", r.body.freeAvailable === true, r.body);

r = await call(freeImage, { body: prompt });
check("guest image runs with no account", r.statusCode === 202 && r.body.free && r.body.job, r.body);
const cookie = String(r.headers["Set-Cookie"] || "");
check("used cookie is httpOnly and signed", /HttpOnly/.test(cookie) && /sd26_free_image=[^;]+\.[^;]+/.test(cookie), cookie);
const jar = cookie.split(";")[0];

let s = await call(status, { method: "GET", query: { job: r.body.job } });
check("guest job polls to an image", s.body.status === "success" && s.body.imageURL, s.body);

r = await call(freeImage, { body: prompt, cookie: jar });
check("second image asks for credits", r.statusCode === 402 && r.body.freeUsed === true, r.body);

r = await call(freeImage, { body: prompt });   // cookie deleted, same IP
check("deleting the cookie doesn't help on the same IP", r.statusCode === 402 && r.body.freeUsed === true, r.body);

r = await call(freeImage, { method: "GET", cookie: jar });
check("status says the free one is used", r.body.freeAvailable === false, r.body);

// A forged cookie isn't trusted either way: it neither grants nor blocks.
r = await call(freeImage, { body: prompt, ip: "203.0.113.2", cookie: "sd26_free_image=forged.sig" });
check("forged cookie ignored, new IP gets its image", r.statusCode === 202, r.body);

// Screening happens before anything is spent.
r = await call(freeImage, { body: { prompt: "explicit sex scene, hardcore" }, ip: "203.0.113.3" });
check("explicit prompt screened", r.statusCode === 400 && r.body.screened, r.body);
r = await call(freeImage, { body: prompt, ip: "203.0.113.3" });
check("screening didn't eat the free image", r.statusCode === 202, r.body);

// Provider refusal gives it back.
refuse = true;
r = await call(freeImage, { body: prompt, ip: "203.0.113.4" });
check("provider refusal surfaces", r.statusCode === 502, r.body);
refuse = false;
r = await call(freeImage, { body: prompt, ip: "203.0.113.4" });
check("refusal didn't eat the free image", r.statusCode === 202, r.body);

// The owner's ceiling: 5 provider Credits a day, counted in Credits.
// 34 × 0.144 = 4.896; a 35th would be 5.04, so it must never run.
freeImage._reset();
let made = 0, last;
for (let i = 0; i < 60; i++) {
  last = await call(freeImage, { body: prompt, ip: "198.51.100." + i });
  if (last.statusCode === 202) made++; else break;
}
check("a day makes 34 images and no more", made === 34, { made, state: freeImage._state() });
check("daily Credits stay under 5", freeImage._state().dailyCredits <= 5, freeImage._state());
check("past the ceiling it asks for credits, no budget lecture",
  last.statusCode === 402 && last.body.freeUsed === true && !/budget|gone|tomorrow/i.test(last.body.message), last.body);
r = await call(freeImage, { method: "GET", ip: "198.51.100.200" });
check("fresh visitor that day goes straight to packs", r.body.freeAvailable === false, r.body);

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);
