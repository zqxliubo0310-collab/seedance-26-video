// Shared owner-test gate. Token comes in a header only, never the URL.
"use strict";
const crypto = require("crypto");
function isOwner(req) {
  const expected = process.env.OWNER_TEST_TOKEN || "";
  const given = String((req.headers && req.headers["x-owner-token"]) || "");
  if (expected.length < 24 || given.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}
module.exports = { isOwner };
