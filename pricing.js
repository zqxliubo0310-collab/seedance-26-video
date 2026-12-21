// ── Single source of truth for pricing ─────────────────────────────────────
// Loaded by the browser (window.PRICING) AND required by the Vercel
// functions (module.exports), so the credit cost a visitor sees can never
// drift from the cost the server charges. The server still recomputes the
// price itself — a client-sent credit number is never trusted. The future
// credit ledger must import packs, creditsPerSecond, durationLimits and
// quote() from here rather than keeping its own copy.
//
// Pricing decided 2026-12-21 after a competitor sweep (AiWings, Melies,
// Oakgen, Seedance26.site, OpenClips, Pollo, Makify, Dreamina and others).
// The old $9.99/$24.99/$49.99 packs are void. Real retail for flagship 720p
// clusters at $0.34-$0.39/second, only 1.35-1.55x our $0.253 cost, and every
// independent site that actually runs 2.6 starts at a $5 pack, not $9.99.
// Annual-plan subsidy prices ($0.05-$0.26/s) sit below our API cost and we
// don't chase them; we win on structure instead — no subscription, credits
// that never expire, failures refunded, the exact credit price before you
// press generate, and one real free Flash clip, which nobody in the sample
// offers (their free credits all stop short of a single 2.6 clip).
//
//   Packs: $5/500 · $15/1,650 · $39/4,600 credits, one-time, never expire.
//   Per second: Flash 17 (720p) / 34 (1080p); flagship 38 / 92 / 150 (4K).
//   That makes flagship 720p $0.38/s on the $5 pack and $0.32/s on $39,
//   Flash 720p $0.17-$0.14/s. 1 credit = $0.01 on the $5 pack, less above.
//
// Economics (rechecked 2026-12-21):
//   Provider cost per second, no video input:
//     flagship 720p $0.253 · 1080p $0.622 · 4K $1.011 (APIMart equals
//       BytePlus list to the fourth decimal; their advertised flat 20%
//       discount doesn't show up on this model).
//     Flash    720p $0.102 · 1080p $0.204, which is BYTEPLUS LIST, not a
//       verified APIMart rate. ⚠ UNTESTED RISK: APIMart's Flash page hides
//       numbers in a live table, and one token-formula estimate put Flash
//       720p nearer $0.16/s. At $0.16 the 17-credit Flash rate roughly
//       breaks even on the $5 pack and loses money on $39. Do NOT sell
//       Flash, or open the free trial, until one real job logs data.cost
//       in /api/status and this comment gets the measured number.
//   APIMart reserves per second and settles on actual tokens, so these are
//   estimates for a 16:9 clip. Other ratios have other pixel counts.
//   Waffo (docs.waffo.ai/mor/fees, updated 2026-12-16): cards 3.9% + $0.50,
//   refund $1 with the original fee kept, first chargeback $25, payout 1%
//   with a $10 MINIMUM per payout, settlement T+10 business days.
//   Worst case per pack — every credit spent on flagship 1080p, the highest
//   cost per credit ($0.00676), after card fees and 1% payout:
//     $5  pack: net $4.26, provider $3.38, margin +$0.88 (~21%)
//     $15 pack: net $13.78, provider $11.16, margin +$2.62 (~19%)
//     $39 pack: net $36.61, provider $31.10, margin +$5.51 (~15%)
//   Cost rising 5% still leaves all three profitable, and APIMart refunds
//   failed jobs in full, so failures don't eat the margin. The trap is
//   payout size: withdrawing $100 costs the $10 minimum, which can erase
//   the small packs' margin entirely. Batch payouts toward $1,000.
//   The $5 pack can't buy 4K (the shortest 4s clip is 600 credits). That's
//   deliberate: 4K is a reason to step up to $15.
//
// What we deliberately don't sell:
//   4K beyond 10s and flagship 1080p beyond 15s. A 30s 4K clip costs
//   $30.33; one chargeback ($25 fee plus principal) wipes out several good
//   orders. 720p and all of Flash stay open to 30s. These limits live in
//   durationLimits below and the server enforces them — the slider clamping
//   in the browser is only a courtesy.
//   Reference video / edit / extend: billed on input + output duration,
//   which breaks flat per-second pricing. The API returns 400.
//   Subscriptions, annual plans and "unlimited": games for people with a
//   cash pool betting you won't use what you bought.
(function (root) {
  "use strict";
  var PRICING = {
    creditsPerSecond: {
      flagship: { "720p": 38, "1080p": 92, "4k": 150 },
      flash: { "720p": 17, "1080p": 34 }
    },
    // One-time packs. Credits never expire, there's no subscription, and
    // the checkout links live in config.js (empty until Waffo approves the
    // store and the ledger can actually deliver credits).
    packs: [
      { id: "starter", name: "Starter", usd: 5, credits: 500 },
      { id: "creator", name: "Creator", usd: 15, credits: 1650 },
      { id: "studio", name: "Studio", usd: 39, credits: 4600 }
    ],
    duration: { min: 4, max: 30 },
    // What we'll sell, per model and resolution. The model itself does 30s
    // at 4K; we cap it because one chargeback on a $30 clip hurts more than
    // the sale helps. api/generate.js enforces this, owner tests included.
    durationLimits: {
      flagship: { "720p": [4, 30], "1080p": [4, 15], "4k": [4, 10] },
      flash: { "720p": [4, 30], "1080p": [4, 30] }
    },
    refund: { unusedPackDays: 14, failedJobsInCredits: true, usedPacks: false },
    ratios: ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"],
    // Output pixel sizes, shown to visitors so they know what they're
    // pricing. APIMart takes resolution + size rather than pixels, so these
    // never go over the wire and can't be rejected.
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
    // One free trial, on Flash, which APIMart already lists as callable:
    // 4s Flash 720p costs us ~$0.41. A free flagship trial would cost
    // ~$1.01 a head and would be farmed within a day, so there isn't one.
    trial: { model: "flash", resolution: "720p", duration: 4, perAccount: 1 }
  };

  PRICING.limitsFor = function (model, resolution) {
    var m = PRICING.durationLimits[model];
    return (m && m[resolution]) || null;
  };

  // Credits for one clip, or null when we don't sell that combination —
  // including lengths past the caps above, so the server and every page
  // refuse the same things for the same reason.
  PRICING.quote = function (model, resolution, duration) {
    var tiers = PRICING.creditsPerSecond[model];
    var limits = PRICING.limitsFor(model, resolution);
    if (!tiers || !(resolution in tiers) || !limits) return null;
    duration = Number(duration);
    if (!Number.isInteger(duration) || duration < limits[0] || duration > limits[1]) return null;
    return tiers[resolution] * duration;
  };

  // What a credit amount is worth in dollars on a given pack (default: the
  // $5 pack, where 1 credit is exactly a cent). Pages must name the pack
  // they used, because the bigger packs make the same clip cheaper.
  PRICING.usdEquivalent = function (credits, packId) {
    var pack = PRICING.packs.filter(function (x) { return x.id === packId; })[0] || PRICING.packs[0];
    return credits * pack.usd / pack.credits;
  };

  // Whole seconds a pack buys at one setting, for the pricing page.
  PRICING.secondsInPack = function (packId, model, resolution) {
    var pack = PRICING.packs.filter(function (x) { return x.id === packId; })[0];
    var rate = (PRICING.creditsPerSecond[model] || {})[resolution];
    return pack && rate ? Math.floor(pack.credits / rate) : null;
  };

  if (typeof module !== "undefined" && module.exports) module.exports = PRICING;
  root.PRICING = PRICING;
})(typeof window !== "undefined" ? window : globalThis);

// ── What the public calculator shows ───────────────────────────────────────
// The calculator stays a traffic tool even now that packs exist. It
// shows what the clip costs at the
// providers that actually have the model, checked 2026-12-21. Kling's
// numbers are a subscriber promo through 21 Dec 2026, labelled as such
// everywhere they appear.
(function (root) {
  var P = root.PRICING || (typeof module !== "undefined" && module.exports);
  P.providerRates = [
    { id: "apimart", name: "APIMart (flagship)", note: "seedance-2-6. $1 minimum top-up, Alipay/WeChat, failed jobs refunded. List price, though — the advertised flat discount isn't on this model.", available: true,
      perSecond: { "720p": 0.2527, "1080p": 0.6221, "4k": 1.0109 } },
    { id: "byteplus", name: "BytePlus ModelArk (flagship)", note: "ByteDance's own API. Activation needs a balance above $30.", available: true,
      perSecond: { "720p": 0.253, "1080p": 0.622, "4k": 1.011 } },
    { id: "runware", name: "Runware (flagship)", note: "bytedance:seedance@2.6, no subscription or minimums.", available: true,
      perSecond: { "720p": 0.25483, "1080p": 0.62726, "4k": 1.0193 } },
    { id: "fal", name: "fal (flagship)", note: "The same model at roughly twice the price. Billed by token, so this is the 16:9 equivalent. Worth it only if your pipeline already lives there.", available: true,
      perSecond: { "720p": 0.4882, "1080p": 1.2053, "4k": 1.944 } },
    { id: "flash", name: "Seedance 2.6 Flash", note: "Callable on APIMart as seedance-2-6-flash, even though BytePlus still lists its own Flash API as coming soon. Price shown is BytePlus list; APIMart doesn't print its Flash rate in text.", available: true,
      perSecond: { "720p": 0.102, "1080p": 0.204 } },
    { id: "kling", name: "Kling 4.5 Preview (for comparison)", note: "Subscriber promo through 21 Dec 2026: 480p drafts from $0.014/s, 1080p $0.072/s. No 4K. Expect this to move.", available: true,
      perSecond: { "720p": null, "1080p": 0.072, "4k": null } }
  ];
  // What one job should cost us at APIMart. The server uses this for its
  // per-request and daily ceilings, then logs it next to the real charge.
  P.apimartCostUSD = function (model, resolution, duration) {
    var rates = model === "flash"
      ? { "720p": 0.102, "1080p": 0.204 }
      : { "720p": 0.2527, "1080p": 0.6221, "4k": 1.0109 };
    return rates[resolution] == null ? null : Number((rates[resolution] * duration).toFixed(6));
  };
})(typeof window !== "undefined" ? window : globalThis);
