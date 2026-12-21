// Reset one account's password by hand.
//
// There's no self-service reset because there's no sending service and no
// domain to send from. When somebody writes in, check they can name a
// recent order or clip first — the email alone proves nothing, since we
// never verified it.
//
//   KV_REST_API_URL=... KV_REST_API_TOKEN=... NEW_PASSWORD='...' \
//     node scripts/reset-password.mjs someone@example.com
import { createRequire } from "module";
const require = createRequire(import.meta.url);
const store = require("../api/_lib/store.js");
const auth = require("../api/_lib/auth.js");

const email = auth.normalizeEmail(process.argv[2]);
const password = process.env.NEW_PASSWORD || "";
if (!email || password.length < 10 || !store.available() || store.backend() === "memory") {
  console.error("Usage: NEW_PASSWORD='10+ chars' node scripts/reset-password.mjs someone@example.com  (with KV_REST_API_URL/TOKEN set)");
  process.exit(1);
}
const user = await store.getJSON(`user:${email}`);
if (!user) { console.error("No account with that email. Credits may still be waiting on it — signing up will claim them."); process.exit(1); }
user.pw = auth.hashPassword(password);
await store.setJSON(`user:${email}`, user);
console.log(`${email}: password reset. Existing sessions stay signed in until they expire.`);
