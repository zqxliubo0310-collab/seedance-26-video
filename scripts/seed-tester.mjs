// Create the Waffo review account with the largest pack's credits.
//
// Waffo's Business details page requires a test account, and reviewers
// need enough credits to reach every resolution — the $5 pack can't buy
// flagship 1080p at all, so this grants the Studio pack.
//
//   KV_REST_API_URL=... KV_REST_API_TOKEN=... TESTER_PASSWORD='...' \
//     node scripts/seed-tester.mjs
//
// The password comes from the environment and is never printed, committed
// or defaulted. Pick one in a password manager and paste it into Waffo's
// form yourself. Running this twice won't grant the credits twice; it will
// reset the password, which is also how you recover the account.
import { createRequire } from "module";
const require = createRequire(import.meta.url);
const store = require("../api/_lib/store.js");
const auth = require("../api/_lib/auth.js");
const PRICING = require("../pricing.js");

const email = "waffotester@gmail.com";
const password = process.env.TESTER_PASSWORD || "";
if (!store.available() || store.backend() === "memory") {
  console.error("Set KV_REST_API_URL and KV_REST_API_TOKEN first. Refusing to seed a memory store that dies with the process.");
  process.exit(1);
}
if (password.length < 12) {
  console.error("Set TESTER_PASSWORD to at least 12 characters. This script won't invent one, because a generated password in a terminal scrollback is a shared password.");
  process.exit(1);
}

const pack = PRICING.packs[PRICING.packs.length - 1];
const existing = await store.getJSON(`user:${email}`);
await store.setJSON(`user:${email}`, {
  email, pw: auth.hashPassword(password), tester: true, verified: true,
  createdAt: (existing && existing.createdAt) || new Date().toISOString()
});
const out = await store.creditOrder({
  email, credits: pack.credits, orderId: "seed-waffo-tester",
  order: { orderId: "seed-waffo-tester", email, pack: pack.id, credits: pack.credits, usd: 0, ts: new Date().toISOString() },
  entry: { ts: new Date().toISOString(), kind: "seed", ref: "seed-waffo-tester", credits: pack.credits, pack: pack.id }
});
console.log(`${email}: ${existing ? "password reset" : "created"}, balance ${out.balance} credits` +
  (out.status === "duplicate" ? " (credits were already granted; not granted again)" : ` (${pack.name} pack granted)`));
console.log("Put that email and the password you just used into Waffo's Business details test-account fields.");
