// Waffo Prompt Sift against a mock gateway and an in-memory RSA keypair.
//
//   node test/prompt-sift.test.mjs
//
// Nothing here talks to Waffo or APIMart. The private key never leaves this
// process; the mock verifies each signature with the matching public key.
import crypto from "crypto";
import { createRequire } from "module";

const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = privateKey.export({ type: "pkcs8", format: "pem" });
Object.assign(process.env, {
  WAFFO_MERCHANT_ID: "MER_test",
  WAFFO_PRIVATE_KEY: pem.replace(/\n/g, "\\n"),
  WAFFO_PROMPT_SIFT_SEMANTIC: "enforce"
});
delete process.env.WAFFO_PROMPT_SIFT_URL;

const require = createRequire(import.meta.url);
const { scanPrompt, detectLocale, chunkPrompt, screen, RULES } = require("../api/_lib/moderation.js");

let passed = 0; const failures = [];
function check(name, cond, detail) {
  if (cond) { passed++; console.log("  ok  " + name); }
  else { failures.push(name); console.log("FAIL  " + name + (detail ? " — " + JSON.stringify(detail) : "")); }
}

function json(status, data, headers = {}) {
  return {
    ok: status < 300,
    status,
    headers: { get: name => headers[name] || headers[String(name).toLowerCase()] || null },
    json: async () => data
  };
}

function allowBody(requestId = "REQ_allow") {
  return { data: { action: "allow", reasonCode: "allowed", matchedCategories: [], requestId, semanticStatus: "scored" } };
}

function verifySigned(opts) {
  const headers = opts.headers || {};
  const ts = headers["X-Timestamp"];
  const hash = crypto.createHash("sha256").update(String(opts.body), "utf8").digest("base64");
  const canonical = "POST\n/v1/actions/verification/scan-prompt\n" + ts + "\n" + hash;
  const ok = crypto.verify("sha256", Buffer.from(canonical), publicKey, Buffer.from(headers["X-Signature"] || "", "base64"));
  return { ok, canonical, headers, body: JSON.parse(opts.body) };
}

console.log("\nHelpers");
check("RULES still exported", Array.isArray(RULES) && RULES.includes("minor-sexual") && RULES.includes("hate"));
check("screen still blocks explicit English", Boolean(screen("explicit sex scene, hardcore")));
check("English locale", detectLocale("A red teapot on slate") === "en");
check("CJK locale", detectLocale("一只红色茶壶放在石板上") === "zh");
check("Japanese locale wins over shared kanji", detectLocale("赤いティーポットを石の上に置く") === "ja");
const chunks = chunkPrompt("x".repeat(15000));
check("15,000-char prompt splits", chunks.length >= 2, chunks.map(c => c.length));
check("every chunk is at most 9,500 chars", chunks.every(c => c.length <= 9500), chunks.map(c => c.length));
check("chunks overlap by 500 chars", chunks[0].slice(-500) === chunks[1].slice(0, 500));
check("short prompt stays one chunk", chunkPrompt("hello").length === 1);

console.log("\nSignature and allow");
let seen = [];
let fetchImpl = async (url, opts) => {
  seen.push({ url, opts, verified: verifySigned(opts) });
  return json(200, allowBody("REQ_1"));
};
let out = await scanPrompt("A red teapot on slate", { fetchImpl, now: () => 1_700_000_000_000 });
check("allow returns allowed true", out.allowed === true && out.action === "allow", out);
check("allow carries requestId and semanticStatus", out.requestId === "REQ_1" && out.semanticStatus === "scored", out);
check("signature matches Waffo canonical format", seen[0] && seen[0].verified.ok, seen[0] && seen[0].verified);
check("canonical uses the scan-prompt path", seen[0] && seen[0].verified.canonical.startsWith("POST\n/v1/actions/verification/scan-prompt\n1700000000\n"), seen[0] && seen[0].verified.canonical);
check("merchant header is sent", seen[0] && seen[0].opts.headers["X-Merchant-Id"] === "MER_test");
check("English prompt sends locale en", seen[0] && seen[0].verified.body.locale === "en" && seen[0].verified.body.semantic === "enforce", seen[0] && seen[0].verified.body);
check("single-line env private key still signs", seen[0] && seen[0].verified.ok);

console.log("\nLocale on the wire");
seen = [];
fetchImpl = async (url, opts) => { seen.push(verifySigned(opts)); return json(200, allowBody("REQ_zh")); };
out = await scanPrompt("一只红色茶壶放在石板上", { fetchImpl });
check("CJK prompt sends locale zh", out.allowed && seen[0] && seen[0].body.locale === "zh", seen[0] && seen[0].body);
seen = [];
fetchImpl = async (url, opts) => { seen.push(verifySigned(opts)); return json(200, allowBody("REQ_ja")); };
out = await scanPrompt("赤いティーポットを石の上に置く", { fetchImpl });
check("Hiragana/Katakana prompt sends locale ja", out.allowed && seen[0] && seen[0].body.locale === "ja", seen[0] && seen[0].body);

console.log("\nFail closed");
fetchImpl = async () => json(200, { data: { action: "block", reasonCode: "restricted_content", matchedCategories: ["sexual"], requestId: "REQ_block", semanticStatus: "scored" } });
out = await scanPrompt("A prompt the gateway blocks", { fetchImpl });
check("block returns allowed false, status 400, requestId", out.allowed === false && out.status === 400 && out.requestId === "REQ_block", out);

fetchImpl = async () => json(200, { data: { action: "review", reasonCode: "review_required", matchedCategories: [], requestId: "REQ_review", semanticStatus: "scored" } });
out = await scanPrompt("A prompt held for review", { fetchImpl });
check("review returns allowed false, status 503, requestId", out.allowed === false && out.status === 503 && out.requestId === "REQ_review", out);

fetchImpl = async () => json(200, { data: { action: "review", reasonCode: "service_degraded", matchedCategories: [], requestId: "REQ_degraded", semanticStatus: "provider_error" } });
out = await scanPrompt("A prompt during an outage", { fetchImpl });
check("service_degraded returns allowed false, status 503, requestId", out.allowed === false && out.status === 503 && out.requestId === "REQ_degraded" && out.reasonCode === "service_degraded", out);

let calls = 0;
fetchImpl = async () => { calls++; return json(429, { errors: [{ message: "Too many requests" }] }, { "Retry-After": "10", "retry-after": "10" }); };
out = await scanPrompt("Rate limited, long wait", { fetchImpl });
check("429 with Retry-After > 3s fails closed without retry", out.allowed === false && out.status === 429 && calls === 1, { out, calls });

calls = 0;
fetchImpl = async () => {
  calls++;
  if (calls === 1) return json(429, { errors: [{ message: "Too many requests" }] }, { "Retry-After": "0", "retry-after": "0" });
  return json(200, allowBody("REQ_retry"));
};
out = await scanPrompt("Rate limited, short wait", { fetchImpl });
check("429 with Retry-After <= 3s retries once and can allow", out.allowed === true && out.requestId === "REQ_retry" && calls === 2, { out, calls });

calls = 0;
fetchImpl = async () => { calls++; return json(503, { errors: [{ message: "unavailable" }] }); };
out = await scanPrompt("Gateway 5xx twice", { fetchImpl });
check("5xx retries once then fails closed 503", out.allowed === false && out.status === 503 && out.reasonCode === "service_degraded" && calls === 2, { out, calls });

calls = 0;
fetchImpl = async () => {
  calls++;
  if (calls === 1) return json(500, { errors: [{ message: "boom" }] });
  return json(200, allowBody("REQ_recover"));
};
out = await scanPrompt("Gateway 5xx then recover", { fetchImpl });
check("5xx retry can still allow", out.allowed === true && out.requestId === "REQ_recover" && calls === 2, { out, calls });

const savedMerchant = process.env.WAFFO_MERCHANT_ID;
const savedKey = process.env.WAFFO_PRIVATE_KEY;
delete process.env.WAFFO_MERCHANT_ID;
out = await scanPrompt("A red teapot on slate", { fetchImpl: async () => { throw new Error("fetch should not run"); } });
check("missing WAFFO_MERCHANT_ID fails closed 503", out.allowed === false && out.status === 503 && out.reasonCode === "not_configured", out);
process.env.WAFFO_MERCHANT_ID = savedMerchant;
delete process.env.WAFFO_PRIVATE_KEY;
out = await scanPrompt("A red teapot on slate", { fetchImpl: async () => { throw new Error("fetch should not run"); } });
check("missing WAFFO_PRIVATE_KEY fails closed 503", out.allowed === false && out.status === 503 && out.reasonCode === "not_configured", out);
process.env.WAFFO_PRIVATE_KEY = savedKey;

calls = 0;
out = await scanPrompt("explicit sex scene, hardcore", { fetchImpl: async () => { calls++; throw new Error("local block must not call fetch"); } });
check("local block short-circuits without fetch", out.allowed === false && out.status === 400 && out.id === "sexual-explicit" && calls === 0, { out, calls });

console.log("\nChunking");
calls = 0;
const bodies = [];
fetchImpl = async (url, opts) => {
  calls++;
  const body = JSON.parse(opts.body);
  bodies.push(body.prompt);
  if (calls === 2) return json(200, { data: { action: "block", reasonCode: "restricted_content", matchedCategories: ["violence"], requestId: "REQ_chunk2", semanticStatus: "scored" } });
  return json(200, allowBody("REQ_chunk1"));
};
out = await scanPrompt("a".repeat(15000), { fetchImpl });
check("15,000-char prompt is scanned in overlapping chunks", calls === 2 && bodies.every(p => p.length <= 9500) && bodies[0].length === 9500, { calls, lengths: bodies.map(p => p.length) });
check("chunk 2 block fails the whole prompt", out.allowed === false && out.status === 400 && out.requestId === "REQ_chunk1" && out.requestIds.includes("REQ_chunk2"), out);

calls = 0;
fetchImpl = async () => { calls++; return json(200, allowBody("REQ_c" + calls)); };
out = await scanPrompt("b".repeat(15000), { fetchImpl });
check("every chunk must allow, and all requestIds are kept", out.allowed === true && out.requestId === "REQ_c1" && out.requestIds.length === calls && calls >= 2, { out, calls });

console.log(`\n${passed} passed, ${failures.length} failed${failures.length ? ": " + failures.join(", ") : ""}`);
process.exit(failures.length ? 1 : 0);
