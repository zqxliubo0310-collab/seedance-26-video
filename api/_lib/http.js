// Shared request handling and the switches that decide what's open.
//
// Two switches, deliberately separate:
//   GENERATION_ENABLED=1  the owner's own test path, which is already on
//   PUBLIC_GENERATION=1   strangers spending credits
// Public generation also needs a store. Flipping the flag without one
// changes nothing, because a site that can't remember a balance shouldn't
// take a job. Checkout links in config.js are the third gate, and they're
// empty until Waffo approves the store.
"use strict";
const store = require("./store.js");

function publicOpen() {
  return process.env.PUBLIC_GENERATION === "1"
    && process.env.GENERATION_ENABLED === "1"
    && Boolean(process.env.APIMART_API_KEY)
    && store.available();
}
function bad(res, status, message, extra) {
  return res.status(status).json(Object.assign({ error: true, message }, extra || {}));
}
function jsonBody(req) {
  let b = req.body;
  if (typeof b === "string") { try { b = JSON.parse(b); } catch { return null; } }
  return b && typeof b === "object" ? b : {};
}
// Asia/Shanghai, where the owner and the provider both live. Budgets reset
// at midnight there, and the error messages say so.
function today() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
}
function minute() { return Math.floor(Date.now() / 60000); }
const micro = usd => Math.round(Number(usd) * 1e6);

const LIMITS = {
  dailyUSD: Number(process.env.DAILY_SPEND_LIMIT_USD || 50),
  maxRequestUSD: Number(process.env.MAX_REQUEST_USD || 32),
  freeDailyUSD: Number(process.env.FREE_IMAGE_DAILY_SPEND_USD || 2),
  // Submissions per account per minute. Generous for a person, useless for
  // a script, and it's checked inside the same atomic operation as the
  // debit so parallel requests can't all read the same count.
  ratePerMinute: Number(process.env.RATE_PER_MINUTE || 6)
};

// Provider refusals that mean "our balance", not "your prompt". Customers
// deserve to know the difference, and their credits come back either way.
function providerOutOfMoney(status, message) {
  return status === 402 || /insufficient|not enough|balance|quota|arrears|余额不足|欠费/i.test(String(message || ""));
}

module.exports = { publicOpen, bad, jsonBody, today, minute, micro, LIMITS, providerOutOfMoney };
