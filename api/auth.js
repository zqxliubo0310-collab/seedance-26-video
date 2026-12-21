// /api/auth — sign up, sign in, sign out, and who am I.
//
// GET returns what's open as well as who's asking, so the homepage can
// tell the truth without a second request. The generator is always the
// first thing on the page; when public generation is off, this is how it
// knows which pieces to name as missing instead of pretending to render.
"use strict";
const store = require("./_lib/store.js");
const auth = require("./_lib/auth.js");
const { publicOpen, bad, jsonBody } = require("./_lib/http.js");
const PRICING = require("../pricing.js");

async function state(req) {
  const open = publicOpen();
  const base = { publicGeneration: open, uploads: Boolean(process.env.BLOB_READ_WRITE_TOKEN),
    freeImages: PRICING.images.freePerAccount, user: null,
    // Which pieces exist, never their values. The generator is visible
    // before public generation opens, so it should be able to say exactly
    // what's still being connected instead of a vague "coming soon".
    setup: { database: store.available(),
      uploads: Boolean(process.env.BLOB_READ_WRITE_TOKEN),
      publicSwitch: process.env.PUBLIC_GENERATION === "1",
      provider: process.env.GENERATION_ENABLED === "1" && Boolean(process.env.APIMART_API_KEY) } };
  if (!open) return base;
  const user = await auth.currentUser(req);
  if (!user) return base;
  const { balance, freeUsed } = await auth.accountState(user.email);
  base.user = { email: user.email, balance,
    freeImagesLeft: Math.max(0, PRICING.images.freePerAccount - freeUsed) };
  return base;
}

module.exports = async (req, res) => {
  if (req.method === "GET") return res.json(await state(req));
  if (req.method !== "POST") return bad(res, 405, "POST only.");
  if (!publicOpen()) return bad(res, 503, "Accounts aren't open yet. The prompt builder and calculator are free and don't need one.");

  const body = jsonBody(req);
  if (!body) return bad(res, 400, "Invalid JSON.");
  const action = String(body.action || "");

  if (action === "logout") {
    await auth.destroySession(req);
    res.setHeader("Set-Cookie", auth.cookieHeader(auth.COOKIE, "", 0));
    return res.json({ ok: true });
  }
  if (action !== "signup" && action !== "login") return bad(res, 400, "Unknown action.");

  const email = auth.normalizeEmail(body.email);
  const password = String(body.password || "");
  if (!email) return bad(res, 400, "That doesn't look like an email address.");
  if (password.length < 10 || password.length > 200)
    return bad(res, 400, "Use a password of at least 10 characters. There's no reset link here yet, so put it in your password manager.");

  const rateKey = auth.sha(email + ":" + auth.clientIP(req)).slice(0, 32);
  if (await store.authFailures(rateKey, false) >= 10)
    return bad(res, 429, "Too many failed attempts for that address. Try again in 15 minutes.");

  if (action === "signup") {
    const created = await store.setJSONNX(`user:${email}`, {
      email, pw: auth.hashPassword(password), createdAt: new Date().toISOString(),
      verified: false   // no sending service yet; see api/_lib/auth.js
    });
    if (!created) {
      await store.authFailures(rateKey, true);
      return bad(res, 409, "There's already an account with that email. Sign in instead — credits bought with it will be there.");
    }
  } else {
    const user = await store.getJSON(`user:${email}`);
    // Same work either way, so timing doesn't reveal who has an account.
    const ok = auth.verifyPassword(password, user ? user.pw : auth.DUMMY) && Boolean(user);
    if (!ok) {
      await store.authFailures(rateKey, true);
      return bad(res, 401, "That email and password don't match an account here.");
    }
  }

  const token = await auth.createSession(email);
  auth.setAuthCookies(res, req, token);
  const { balance, freeUsed } = await auth.accountState(email);
  return res.json({ ok: true, user: { email, balance,
    freeImagesLeft: Math.max(0, PRICING.images.freePerAccount - freeUsed) } });
};
