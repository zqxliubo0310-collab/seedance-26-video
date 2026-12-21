// ── Single source of truth for pricing ─────────────────────────────────────
// Loaded by the browser (window.PRICING) AND required by the Vercel
// functions (module.exports), so the credit cost a visitor sees can never
// drift from the cost the server charges. The server still recomputes the
// price itself — a client-sent credit number is never trusted.
//
// Economics (checked 2026-12-21, full table in README.md):
//   100 credits = $1 list. Packs discount that, so the worst case for us
//   is the largest pack: $49.99 / 6,000 = $0.008332 per credit.
//   Provider cost per second, no video input (BytePlus list / Runware):
//     flagship 720p $0.253/$0.255 · 1080p $0.622/$0.627 · 4K $1.011/$1.019
//     Flash    720p $0.102 · 1080p $0.204   (BytePlus list; API not open yet)
//   Every pack × resolution × duration combination stays profitable after
//   ~5% payment fees and a 10% failed-generation assumption. See README.
//
// MVP is text + image references only. Reference video / edit / extend are
// billed on input + output duration, which breaks flat per-second pricing,
// so they are not sold here until pricing for them is worked out properly.
(function (root) {
  "use strict";
  var PRICING = {
    creditsPerSecond: {
      flagship: { "720p": 50, "1080p": 125, "4k": 200 },
      flash: { "720p": 20, "1080p": 40 }
    },
    packs: [
      { id: "starter", name: "Starter", usd: 9.99, credits: 1000 },
      { id: "creator", name: "Creator", usd: 24.99, credits: 2800 },
      { id: "studio", name: "Studio", usd: 49.99, credits: 6000 }
    ],
    duration: { min: 4, max: 30 },
    ratios: ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"],
    // Output pixel sizes sent to the provider, by resolution tier × ratio.
    // TODO before enabling generation: confirm every pair against the
    // Runware playground allowlist for bytedance:seedance@2.6 — the docs
    // page lists width/height as parameters but does not print the fixed
    // combinations, and an unlisted pair may be rejected or snapped.
    dimensions: {
      "720p": {
        "21:9": [1680, 720], "16:9": [1280, 720], "4:3": [960, 720],
        "1:1": [720, 720], "3:4": [720, 960], "9:16": [720, 1280]
      },
      "1080p": {
        "21:9": [2520, 1080], "16:9": [1920, 1080], "4:3": [1440, 1080],
        "1:1": [1080, 1080], "3:4": [1080, 1440], "9:16": [1080, 1920]
      },
      "4k": {
        "21:9": [5040, 2160], "16:9": [3840, 2160], "4:3": [2880, 2160],
        "1:1": [2160, 2160], "3:4": [2160, 2880], "9:16": [2160, 3840]
      }
    },
    // One free trial, and only once the Flash API actually opens:
    // 4s Flash 720p costs us ~$0.41. A free flagship trial would cost
    // ~$1.01 a head and would be farmed within a day, so there isn't one.
    trial: { model: "flash", resolution: "720p", duration: 4, perAccount: 1 }
  };

  PRICING.quote = function (model, resolution, duration) {
    var tiers = PRICING.creditsPerSecond[model];
    if (!tiers || !(resolution in tiers)) return null;
    duration = Number(duration);
    if (!Number.isInteger(duration) ||
        duration < PRICING.duration.min || duration > PRICING.duration.max) return null;
    return tiers[resolution] * duration;
  };

  if (typeof module !== "undefined" && module.exports) module.exports = PRICING;
  root.PRICING = PRICING;
})(typeof window !== "undefined" ? window : globalThis);

// ── What the public calculator shows ───────────────────────────────────────
// The site doesn't sell credits. It shows what the clip costs at the
// providers that actually have the model, checked 2026-12-21. Kling's
// numbers are a subscriber promo through 21 Dec 2026, labelled as such
// everywhere they appear.
(function (root) {
  var P = root.PRICING || (typeof module !== "undefined" && module.exports);
  P.providerRates = [
    { id: "byteplus", name: "BytePlus ModelArk (flagship)", note: "ByteDance's own API. Activation needs a balance above $30.", available: true,
      perSecond: { "720p": 0.253, "1080p": 0.622, "4k": 1.011 } },
    { id: "runware", name: "Runware (flagship)", note: "bytedance:seedance@2.6, no subscription or minimums.", available: true,
      perSecond: { "720p": 0.25483, "1080p": 0.62726, "4k": 1.0193 } },
    { id: "flash", name: "Seedance 2.6 Flash", note: "In Dreamina/CapCut; API still \"coming soon\", so this is list price, not a checkout.", available: false,
      perSecond: { "720p": 0.102, "1080p": 0.204 } },
    { id: "kling", name: "Kling 4.5 Preview (for comparison)", note: "Subscriber promo through 21 Dec 2026: 480p drafts from $0.014/s, 1080p $0.072/s. No 4K. Expect this to move.", available: true,
      perSecond: { "720p": null, "1080p": 0.072, "4k": null } }
  ];
})(typeof window !== "undefined" ? window : globalThis);
