// Full public flow against a mock APIMart and the memory store.
//
//   node test/public-flow.test.mjs
//
// Nothing here touches a real provider, a real database or anybody's money.
// The Waffo events are signed with a throwaway RSA key generated in this
// process, which is the point: verification has to accept a genuine
// signature and refuse everything else.
import crypto from "crypto";
import { createRequire } from "module";

const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
Object.assign(process.env, {
  STORE_MEMORY: "1", GENERATION_ENABLED: "1", PUBLIC_GENERATION: "1",
  APIMART_API_KEY: "test-key-not-real", OWNER_TEST_TOKEN: "owner-token-for-tests-0123456789",
  WAFFO_WEBHOOK_PUBLIC_KEY: publicKey.export({ type: "spki", format: "pem" }),
  WAFFO_MERCHANT_ID: "MER_test",
  WAFFO_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }),
  WAFFO_STORE_ID: "STO_test", WAFFO_ENVIRONMENT: "prod",
  DAILY_SPEND_LIMIT_USD: "50", FREE_IMAGE_DAILY_SPEND_USD: "2", RATE_PER_MINUTE: "100"
});

// ── Mock provider ──────────────────────────────────────────────────────────
let taskSeq = 0;
const tasks = new Map();
let nextOutcome = "completed";       // completed | failed | refuse | broke
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  const json = (status, data) => ({ ok: status < 300, status, json: async () => data });
  if (u.includes("/v1/actions/verification/scan-prompt"))
    return json(200, { data: { action: "allow", reasonCode: "allowed", matchedCategories: [],
      requestId: "REQ_test", semanticStatus: "scored" } });
  if (u.includes("/v1/usage")) return json(200, { data: { total: { amount_usd: 0 } } });
  if (u.includes("/videos/generations") || u.includes("/images/generations")) {
    if (nextOutcome === "refuse") return json(400, { error: { message: "Content review rejected this prompt." } });
    if (nextOutcome === "broke") return json(402, { error: { message: "Insufficient balance" } });
    const id = "task-" + (++taskSeq);
    const body = JSON.parse(opts.body);
    tasks.set(id, { outcome: nextOutcome, body, image: u.includes("/images/") });
    return json(200, { data: [{ task_id: id, status: "submitted" }] });
  }
  if (u.includes("/v1/tasks/")) {
    const t = tasks.get(decodeURIComponent(u.split("/v1/tasks/")[1]));
    if (!t) return json(404, { error: { message: "no such task" } });
    if (t.outcome === "failed") return json(200, { data: { status: "failed", cost: 0, credits_cost: 0,
      error: { message: "Generation failed upstream." } } });
    return json(200, { data: { status: "completed", cost: t.image ? 0.0144 : 1.2635,
      credits_cost: t.image ? 0.144 : 12.636, usage: { completion_tokens: 123456 },
      result: t.image ? { images: [{ url: ["https://provider.example/img.png"] }] }
        : { videos: [{ url: ["https://provider.example/clip.mp4"] }], last_frame_url: "https://provider.example/last.jpg" } } });
  }
  throw new Error("unexpected fetch: " + u);
};

const require = createRequire(import.meta.url);
const auth = require("../api/auth.js");
const generate = require("../api/generate.js");
const image = require("../api/image.js");
const status = require("../api/status.js");
const waffo = require("../api/waffo.js");
const store = require("../api/_lib/store.js");

let passed = 0; const failures = [];
function check(name, cond, detail) {
  if (cond) { passed++; console.log("  ok  " + name); }
  else { failures.push(name); console.log("FAIL  " + name + (detail ? " — " + JSON.stringify(detail) : "")); }
}
function res() {
  const r = { statusCode: 200, headers: {}, body: null,
    status(c) { this.statusCode = c; return this; },
    json(d) { this.body = d; return this; },
    setHeader(k, v) { this.headers[k] = v; } };
  return r;
}
async function call(handler, { method = "POST", body, cookie = "", ip = "203.0.113.9", query = {}, headers = {}, rawBody } = {}) {
  const r = res();
  await handler({ method, body, rawBody, query,
    headers: { cookie, "x-forwarded-for": ip, ...headers } }, r);
  return r;
}
const cookiesOf = r => (r.headers["Set-Cookie"] || []).map(c => c.split(";")[0]).join("; ");

function signedEvent(event) {
  const raw = JSON.stringify(event);
  const t = Date.now();
  const signer = crypto.createSign("SHA256");
  signer.update(`${t}.${raw}`); signer.end();
  return { rawBody: raw, headers: { "x-waffo-signature": `t=${t},v1=${signer.sign(privateKey, "base64")}` } };
}
const order = (orderId, email, productName, amount) => signedEvent({
  id: orderId, eventType: "order.completed", eventId: orderId, storeId: "STO_test", mode: "prod",
  timestamp: new Date().toISOString(),
  data: { orderId, buyerEmail: email, currency: "USD", productName, amount: String(amount),
    chargedAmount: String(amount), orderMetadata: {}, productMetadata: {} } });

// ── Accounts ───────────────────────────────────────────────────────────────
console.log("\nAccounts");
let r = await call(auth, { body: { action: "signup", email: "Ada@Example.com", password: "correct horse battery" } });
check("sign-up creates a session", r.body.ok && r.body.user.email === "ada@example.com", r.body);
let ada = cookiesOf(r);
check("session and device cookies are HttpOnly", (r.headers["Set-Cookie"] || []).every(c => c.includes("HttpOnly") && c.includes("Secure")));
r = await call(auth, { body: { action: "signup", email: "ada@example.com", password: "another password here" } });
check("same email can't sign up twice", r.statusCode === 409);
r = await call(auth, { body: { action: "login", email: "ada@example.com", password: "wrong wrong wrong" } });
check("wrong password refused", r.statusCode === 401);
r = await call(auth, { method: "GET", cookie: ada });
check("me reports balance and free images", r.body.user.balance === 0 && r.body.user.freeImagesLeft === 1, r.body);

// ── Free images ────────────────────────────────────────────────────────────
console.log("\nFree images");
for (let i = 1; i <= 1; i++) {
  r = await call(image, { cookie: ada, body: { prompt: "A red teapot on slate, take " + i } });
  if (i === 1) {
    check("first image is free", r.statusCode === 202 && r.body.free === true && r.body.credits === 0, r.body);
    const s = await call(status, { method: "GET", cookie: ada, query: { job: r.body.job } });
    check("free image settles with a URL", s.body.status === "success" && s.body.imageURL, s.body);
  }
}
r = await call(image, { cookie: ada, body: { prompt: "A second teapot" } });
check("second image refused, not silently charged", r.statusCode === 402 && r.body.needsConfirmation === true, r.body);
check("refusal explains the price", /five credits/i.test(r.body.message));
r = await call(image, { cookie: ada, body: { prompt: "A second teapot", allowPaid: true } });
check("paid image with no balance refused", r.statusCode === 402 && r.body.balance === 0, r.body);

// A throwaway account in the same browser gets nothing.
r = await call(auth, { cookie: ada, body: { action: "signup", email: "farm1@example.com", password: "correct horse battery" } });
const farm = cookiesOf(r) + "; " + ada.match(/sd26_device=[^;]+/)[0];
r = await call(image, { cookie: farm, body: { prompt: "Free please" } });
check("new account, same device: no free images", r.statusCode === 402 && r.body.freeRefusal === "device", r.body);

// ── Screening ──────────────────────────────────────────────────────────────
console.log("\nScreening");
r = await call(image, { cookie: ada, body: { prompt: "explicit sex scene, hardcore", allowPaid: true } });
check("explicit prompt blocked before charging", r.statusCode === 400 && r.body.screened, r.body);
r = await call(generate, { cookie: ada, body: { model: "flagship", resolution: "720p", duration: 5,
  prompt: "A dancer in a red dress spins through a rainy neon alley, heels on wet stone." } });
check("ordinary short-drama prompt isn't blocked (it fails on balance instead)", r.statusCode === 402, r.body);
check("short balance names both numbers and the pricing page", r.body.credits === 325 && r.body.balance === 0 && r.body.pricing, r.body);

// ── Waffo ──────────────────────────────────────────────────────────────────
console.log("\nWaffo webhook");
let ev = order("ORD_1", "ada@example.com", "1,650 Credits Pack", 15);
r = await call(waffo, { ...ev, headers: { "x-waffo-signature": ev.headers["x-waffo-signature"].replace(/v1=.{8}/, "v1=AAAAAAAA") } });
check("tampered signature rejected", r.statusCode === 401);
check("balance untouched by the forgery", (await store.getInt("balance:ada@example.com")) === 0);
r = await call(waffo, ev);
check("signed order credits the pack", r.statusCode === 200 && r.body.status === "ok", r.body);
check("balance is 1,650", (await store.getInt("balance:ada@example.com")) === 1650);
r = await call(waffo, ev);
check("retried delivery doesn't credit twice", r.body.status === "duplicate" && (await store.getInt("balance:ada@example.com")) === 1650);
r = await call(waffo, order("ORD_2", "ghost@example.com", "500 Credits Pack", 5));
check("paying before signing up still records credits", (await store.getInt("balance:ghost@example.com")) === 500);
r = await call(waffo, order("ORD_3", "ada@example.com", "4,600 Credits Pack", 5));
check("underpaid event isn't honoured", r.body.unmatched === "amount" && (await store.getInt("balance:ada@example.com")) === 1650);

// ── Paid video ─────────────────────────────────────────────────────────────
console.log("\nPaid video");
r = await call(generate, { cookie: ada, body: { model: "flagship", resolution: "720p", duration: 5,
  prompt: "The perfume bottle from @Image1 on wet slate.", credits: 1, price: 0 } });
check("server prices the job, client price ignored", r.statusCode === 202 && r.body.credits === 325, r.body);
check("credits taken up front", r.body.balance === 1325);
let s = await call(status, { method: "GET", cookie: ada, query: { job: r.body.job } });
check("clip settles", s.body.status === "success" && s.body.videoURL, s.body);
check("provider cost isn't shown to customers", s.body.cost === undefined && s.body.raw === undefined);
s = await call(status, { method: "GET", query: { job: r.body.job } });
check("a stranger with the link can't poll it", s.statusCode === 401);

r = await call(generate, { cookie: ada, body: { model: "draft", resolution: "720p", duration: 10, prompt: "Rain on awnings." } });
check("public draft tier is refused", r.statusCode === 400 && /Seedance 2\.6 only/i.test(r.body.message), r.body);
check("refused draft doesn't take credits", (await store.getInt("balance:ada@example.com")) === 1325);
nextOutcome = "failed";
r = await call(generate, { cookie: ada, body: { model: "flagship", resolution: "720p", duration: 10, prompt: "Rain on awnings." } });
check("flagship 720p charges 65/s", r.body.credits === 650 && r.body.balance === 675, r.body);
s = await call(status, { method: "GET", cookie: ada, query: { job: r.body.job } });
check("failure refunds in full", s.body.status === "error" && s.body.refunded && s.body.balance === 1325, s.body);
s = await call(status, { method: "GET", cookie: ada, query: { job: r.body.job } });
check("polling again doesn't refund twice", (await store.getInt("balance:ada@example.com")) === 1325);

nextOutcome = "refuse";
r = await call(generate, { cookie: ada, body: { model: "flagship", resolution: "720p", duration: 5, prompt: "Blocked upstream." } });
check("upstream refusal refunds immediately", r.statusCode === 502 && (await store.getInt("balance:ada@example.com")) === 1325, r.body);
nextOutcome = "broke";
r = await call(generate, { cookie: ada, body: { model: "flagship", resolution: "720p", duration: 5, prompt: "No provider balance." } });
check("empty provider balance is owned, not blamed on the prompt", /our problem/i.test(r.body.message), r.body);
nextOutcome = "completed";

r = await call(generate, { cookie: ada, body: { model: "flagship", resolution: "4k", duration: 11, prompt: "Too long." } });
check("4K cap still enforced for paying customers", r.statusCode === 400);
r = await call(generate, { cookie: ada, body: { model: "flagship", resolution: "720p", duration: 5,
  prompt: "Use @Image1", referenceImages: ["https://evil.example/x.png"] } });
check("arbitrary reference URLs refused", r.statusCode === 400, r.body);
r = await call(generate, { cookie: ada, body: { trial: true, model: "draft", resolution: "480p", duration: 4, prompt: "Free?" } });
check("no free video in any shape", r.statusCode === 400);

// ── Paid image, history, cash refund ───────────────────────────────────────
console.log("\nHistory and refunds");
r = await call(image, { cookie: ada, body: { prompt: "A character sheet", allowPaid: true } });
check("paid image costs five credits", r.statusCode === 202 && r.body.credits === 5 && r.body.balance === 1320, r.body);
s = await call(status, { method: "GET", cookie: ada, query: { history: "1" } });
check("history lists jobs with statuses", s.body.jobs.length >= 6 && s.body.jobs.some(j => j.refunded), s.body.jobs && s.body.jobs.length);
check("history doesn't leak provider payloads", s.body.jobs.every(j => j.actualUSD === undefined && j.deviceHash === undefined));

ev = signedEvent({ id: "ORD_1", eventType: "refund.succeeded", eventId: "ORD_1", storeId: "STO_test", mode: "prod",
  data: { orderId: "ORD_1", buyerEmail: "ada@example.com", currency: "USD", productName: "1,650 Credits Pack",
    amount: "15", refundStatus: "succeeded", productMetadata: {} } });
r = await call(waffo, ev);
check("cash refund claws back what's left, not below zero", r.body.status === "ok" && (await store.getInt("balance:ada@example.com")) === 0, r.body);
r = await call(waffo, ev);
check("retried refund doesn't claw twice", r.body.status === "duplicate");

// ── Budgets and switches ───────────────────────────────────────────────────
console.log("\nBudgets and switches");
const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
check("daily budget tracked in micro-USD", (await store.getInt(`budget:${today}`)) > 0, await store.getInt(`budget:${today}`));
check("free-image budget tracked separately", (await store.getInt(`freebudget:${today}`)) === 1 * 14400, await store.getInt(`freebudget:${today}`));

process.env.PUBLIC_GENERATION = "0";
r = await call(auth, { method: "GET", cookie: ada });
check("switch off: homepage is told generation isn't open", r.body.publicGeneration === false && r.body.user === null);
r = await call(generate, { cookie: ada, body: { model: "flagship", resolution: "720p", duration: 4, prompt: "Anyone there?" } });
check("switch off: public generation refused", r.statusCode === 503);
r = await call(generate, { headers: { "x-owner-token": process.env.OWNER_TEST_TOKEN },
  body: { model: "draft", resolution: "480p", duration: 4, prompt: "Owner test still works." } });
check("switch off: owner testing still works", r.statusCode === 202 && r.body.credits === 0, r.body);

console.log(`\n${passed} passed, ${failures.length} failed${failures.length ? ": " + failures.join(", ") : ""}`);
process.exit(failures.length ? 1 : 0);
