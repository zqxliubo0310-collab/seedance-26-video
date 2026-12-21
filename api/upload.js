// POST /api/upload — one reference image into Vercel Blob.
//
// APIMart takes public https URLs or approved asset ids and doesn't
// document data URIs, so references have to live somewhere reachable.
// Blob is that somewhere: it's in the same Vercel project, the Hobby plan
// includes 1 GB and 2,000 uploads a month, and overages pause the feature
// instead of billing anybody. This talks to Blob's REST endpoint directly
// rather than pulling in @vercel/blob, because the site has no package.json
// and one PUT doesn't justify one.
//
// Only signed-in accounts can upload, the file has to really be a JPEG,
// PNG or WebP (checked by magic bytes, not by what the browser claimed),
// and the pathname is random. The URL is public to anyone who has it —
// that's what the provider needs — so it must not be guessable, and the
// interface says plainly that uploading sends the image to us and on to
// the provider. Privacy page says the same.
"use strict";
const crypto = require("crypto");
const auth = require("./_lib/auth.js");
const { publicOpen, bad, jsonBody } = require("./_lib/http.js");
const { isOwner } = require("./_lib/owner.js");

const MAX_BYTES = 3 * 1024 * 1024;   // Vercel functions accept ~4.5 MB bodies

function sniff(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return ["image/jpeg", "jpg"];
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return ["image/png", "png"];
  if (buf.length > 12 && buf.subarray(0, 4).toString() === "RIFF" && buf.subarray(8, 12).toString() === "WEBP") return ["image/webp", "webp"];
  return null;
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return bad(res, 405, "POST only.");
  // The owner tests the homepage before public accounts exist; everybody
  // else needs the public switch and a session. Blob is required either way.
  const owner = isOwner(req);
  if (!owner && !publicOpen()) return bad(res, 503, "Generation isn't open here yet, so there's nothing to upload for.");
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) return bad(res, 503, "Reference uploads aren't configured yet — Vercel Blob isn't connected. Text-only generation still works.");
  const user = owner ? null : await auth.currentUser(req);
  if (!owner && !user) return bad(res, 401, "Sign in before uploading a reference image.");

  const body = jsonBody(req);
  const data = String((body && body.data) || "");
  const match = /^data:image\/[a-z+.-]+;base64,([A-Za-z0-9+/=]+)$/.exec(data);
  if (!match) return bad(res, 400, "Send the image as a base64 data URI.");
  const buf = Buffer.from(match[1], "base64");
  if (!buf.length) return bad(res, 400, "That image is empty.");
  if (buf.length > MAX_BYTES)
    return bad(res, 413, "That image is over 3 MB. A 1536px JPEG is plenty for a reference and uploads in a second.");
  const kind = sniff(buf);
  if (!kind) return bad(res, 400, "That file isn't a JPEG, PNG or WebP, whatever it's named.");

  const pathname = `refs/${new Date().toISOString().slice(0, 7)}/${crypto.randomUUID()}.${kind[1]}`;
  let r;
  try {
    r = await fetch(`https://blob.vercel-storage.com/?pathname=${encodeURIComponent(pathname)}`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        "x-api-version": "10",
        "x-vercel-blob-access": "public",
        "x-content-type": kind[0],
        "x-add-random-suffix": "0",
        "x-cache-control-max-age": "2592000"
      },
      body: buf,
      signal: AbortSignal.timeout(20000)
    });
  } catch {
    return bad(res, 502, "The upload didn't reach storage. Nothing was charged — try again.");
  }
  const out = await r.json().catch(() => ({}));
  if (!r.ok || !out.url) {
    console.log("SD26_JOB " + JSON.stringify({ event: "upload_failed", status: r.status }));
    return bad(res, 502, "Storage refused that upload. Nothing was charged.");
  }
  return res.json({ url: out.url, bytes: buf.length });
};

module.exports.sniff = sniff;
