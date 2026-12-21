// Accounts: email and a password, session in an HttpOnly cookie.
//
// Why not email codes or magic links? Both need a sending service, and
// every sending service worth using needs a verified domain before it will
// mail a stranger — Resend's test sender only reaches your own inbox. This
// site runs on a vercel.app subdomain on purpose, so a domain purchase
// would become the price of having accounts at all. A password needs
// nothing but scrypt from Node's standard library.
//
// What that costs, honestly:
//   - The email isn't verified. Somebody could register an address they
//     don't own, and if the real owner later bought credits with it, the
//     credits would land in that account. Checkout pre-fills the signed-in
//     email, which makes the ordinary path safe; the attack needs to know
//     in advance who is about to pay. Acceptable at this size, and the fix
//     when there's a domain is a verification flag on the user record —
//     the field is already there.
//   - There's no self-service password reset, because there's nowhere to
//     send one. The sign-up form says so plainly instead of implying a
//     reset link exists. scripts/reset-password.mjs is the owner's way in.
//
// Passwords are scrypt with a per-user salt. Session tokens are random and
// only their SHA-256 hash is stored, so a database leak doesn't hand out
// live sessions.
"use strict";
const crypto = require("crypto");
const store = require("./store.js");

const SESSION_DAYS = 30;
const COOKIE = "sd26_session";
const DEVICE_COOKIE = "sd26_device";

function normalizeEmail(raw) {
  const email = String(raw || "").trim().toLowerCase();
  return /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 120 ? email : null;
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString("base64")}$${hash.toString("base64")}`;
}
function verifyPassword(password, stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  try {
    const expected = Buffer.from(parts[5], "base64");
    const actual = crypto.scryptSync(password, Buffer.from(parts[4], "base64"), expected.length,
      { N: Number(parts[1]), r: Number(parts[2]), p: Number(parts[3]) });
    return crypto.timingSafeEqual(actual, expected);
  } catch { return false; }
}
// Spend the same time on an unknown email as on a wrong password, so the
// sign-in endpoint doesn't quietly list who has an account.
const DUMMY = hashPassword(crypto.randomBytes(16).toString("hex"));

function cookies(req) {
  const out = {};
  for (const part of String((req.headers && req.headers.cookie) || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function cookieHeader(name, value, maxAge) {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}
function sha(s) { return crypto.createHash("sha256").update(s).digest("hex"); }

// The client's address as Vercel reports it. x-forwarded-for's first entry
// is the one Vercel saw; later entries can be whatever the client claimed.
function clientIP(req) {
  const fwd = String((req.headers && req.headers["x-forwarded-for"]) || "");
  return (fwd.split(",")[0].trim() || (req.socket && req.socket.remoteAddress) || "unknown").slice(0, 64);
}
// IP and device are stored hashed. We need to count claims from the same
// place, not to know where anybody lives.
function ipHash(req) { return sha("sd26-ip:" + clientIP(req)).slice(0, 32); }
function deviceId(req) {
  const given = cookies(req)[DEVICE_COOKIE] || "";
  return /^[a-f0-9-]{36}$/.test(given) ? given : null;
}
function deviceHash(req) {
  const id = deviceId(req);
  // No device cookie means cookies are blocked or it's a script. Fall back
  // to the IP so the device limit still means something.
  return sha("sd26-dev:" + (id || "ip:" + clientIP(req))).slice(0, 32);
}

async function createSession(email) {
  const token = crypto.randomBytes(32).toString("base64url");
  await store.setJSON(`session:${sha(token)}`, { email, ts: Date.now() }, SESSION_DAYS * 86400);
  return token;
}
async function currentUser(req) {
  if (!store.available()) return null;
  const token = cookies(req)[COOKIE];
  if (!token) return null;
  const session = await store.getJSON(`session:${sha(token)}`);
  if (!session || !session.email) return null;
  const user = await store.getJSON(`user:${session.email}`);
  return user ? { email: user.email, tester: Boolean(user.tester), createdAt: user.createdAt } : null;
}
async function destroySession(req) {
  const token = cookies(req)[COOKIE];
  if (token) await store.del(`session:${sha(token)}`);
}

// Set the session cookie, and a device cookie if this browser hasn't got
// one. The device cookie is what makes "five free images" mean five per
// browser rather than five per throwaway address.
function setAuthCookies(res, req, token) {
  const headers = [cookieHeader(COOKIE, token, SESSION_DAYS * 86400)];
  if (!deviceId(req)) headers.push(cookieHeader(DEVICE_COOKIE, crypto.randomUUID(), 365 * 86400));
  res.setHeader("Set-Cookie", headers);
}

async function accountState(email) {
  const [balance, freeUsed] = await Promise.all([
    store.getInt(`balance:${email}`), store.getInt(`freeused:${email}`)]);
  return { balance, freeUsed };
}

module.exports = { normalizeEmail, hashPassword, verifyPassword, DUMMY, cookies, cookieHeader,
  COOKIE, DEVICE_COOKIE, sha, clientIP, ipHash, deviceHash, deviceId, createSession,
  currentUser, destroySession, setAuthCookies, accountState };
