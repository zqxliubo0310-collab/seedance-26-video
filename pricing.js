// ── Single source of truth for pricing ─────────────────────────────────────
// Loaded by the browser (window.PRICING) AND required by the Vercel
// functions (module.exports), so the credit cost a visitor sees can never
// drift from the cost the server charges. The server still recomputes the
// price itself — a client-sent credit number is never trusted. The future
// credit ledger must import packs, creditsPerSecond, durationLimits,
// images and quote() from here rather than keeping its own copy.
//
// Re-priced 2026-12-21, by the owner's decision: video matches Pollo,
// images carry the free offer. The first cut ($0.32-$0.38/s flagship, one
// free video) was too cheap for a site with no cash pool — those prices
// came from small sites betting on volume they may not have.
//
// Pollo benchmark (their own pages, checked 2026-12-21): Lite is $15/month
// for 400 credits; a 5s flagship 720p clip lists at 150 credits and sells
// at 90 during their standing 40%-off, which is ~$0.68/second. 1080p is
// ~$1.69/s and 4K ~$2.79/s on the same maths. Their credits reset monthly.
// Ours: flagship 720p is $0.65/s on the $5 pack, $0.59 on $15 and $0.55 on
// $39 — the same shelf as Pollo's promo price, slightly under it, and the
// credits never expire. That last part is the whole pitch: same money, no
// month-end confiscation. We don't chase the $0.34-$0.39 cluster or annual
// subsidy prices ($0.05-$0.26/s, below our API cost).
//
//   Packs: $5/500 · $15/1,650 · $39/4,600 credits, one-time, never expire.
//   Per second: flagship 2.6 65 (720p) / 165 (1080p) / 270 (4K).
//               Video sold here is Seedance 2.6 only. The unused draft
//               rates below (18 at 480p / 35 at 720p) are kept so owner
//               tests can still price a 2.5 Flash job; they are not a
//               public product.
//   Images: Seedream, one free per person (guests included), then 5 credits each.
//   Video has NO free trial. Images are the free thing, because a free
//   image costs us 1.4 cents and a free flagship clip costs a dollar.
//
// Verified provider cost (APIMart, checked logged-in 2026-12-21):
//   seedance-2-6: 720p $0.253/s · 1080p $0.622 · 4K $1.011, which is
//     BytePlus list to the fourth decimal.
//   seedance-2-5-flash: 480p $0.063/s · 720p $0.142, no 1080p.
//   Seedream 5.0 Flash ~$0.0144/image, Lite $0.028.
//   ⚠ seedance-2-6-flash DOES NOT EXIST on APIMart. The logged-in model
//     plaza returns zero models for it, whatever public pages and other
//     people's blogs claimed earlier on 2026-12-21 — this site repeated
//     that claim for a few hours and has since corrected it everywhere.
//     BytePlus says its own 2.6 Flash API opens within about a week of
//     18-19 Dec. Until a provider we use really has it, this site still
//     sells Seedance 2.6 only and does not offer 2.5 Flash.
//   ⚠ TOP-UP TRAP: a single APIMart top-up under $10 credits only 80% of
//     it. $5 in buys $4 of balance, which silently raises every cost
//     above by 25% and eats most of the margin on the $39 pack. $10 and
//     up credits 100%. Production top-ups MUST be $10 or more; the $5 the
//     owner is testing with is a test, not inventory.
//
// Margins at these rates (gross, before payment fees):
//   Flagship 720p keeps 61% on the $5 pack down to 54% on $39; 1080p and
//   4K are similar. Images keep roughly 71% on $5 and 66% on $39 at
//   Seedream Flash cost. 2.5 Flash is not sold here.
//   Waffo (docs.waffo.ai/mor/fees): cards 3.9% + $0.50, refund $1 with the
//   original fee kept, payout 1% with a $10 MINIMUM, settlement T+10
//   business days. Worst case per pack after card fees and 1% payout
//   (the unused draft-720p figures below are historical, not a product):
//     $5  pack: net ~$4.26, provider $2.03, margin ~+$2.23 (~52% of net)
//     $15 pack: net ~$13.78, provider $6.69, margin ~+$7.09 (~51%)
//     $39 pack: net ~$36.61, provider $18.66, margin ~+$17.95 (~49%)
//   Failures don't eat this: APIMart refunds failed jobs in full. Payout
//   size still matters — withdrawing $100 costs the $10 minimum. Batch
//   payouts, and note the $5 pack can't buy flagship 1080p at all (the
//   shortest clip is 660 credits) let alone 4K (1,080). That's deliberate:
//   $5 is for 720p and images; $15 is where 1080p starts.
//
// Free images: one per person, no account needed. The owner set the
// guest ceiling at 5 provider Credits a day; at 0.144 Credits an image
// that is 34 images, and the endpoint counts Credits rather than images
// so a price change upstream can't push a day past 5. See api/free-image.js.
//
// What we deliberately don't sell:
//   4K beyond 10s and flagship 1080p beyond 15s. A 30s 4K clip costs
//   $30.33; one chargeback wipes out several good orders. Flagship 720p
//   stays open to 30s. These limits live in durationLimits below and the
//   server enforces them.
//   Reference video / edit / extend: billed on input + output duration,
//   which breaks flat per-second pricing. The API returns 400.
//   Subscriptions, annual plans and "unlimited": games for people with a
//   cash pool betting you won't use what you bought.
(function (root) {
  "use strict";
  var PRICING = {
    creditsPerSecond: {
      flagship: { "720p": 65, "1080p": 165, "4k": 270 },
      // Not sold. Kept only so owner tests can still quote a 2.5 Flash
      // job. Public generation refuses this model. 2.6 Flash has no API yet.
      draft: { "480p": 18, "720p": 35 }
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
      draft: { "480p": [4, 30], "720p": [4, 30] }
    },
    refund: { unusedPackDays: 14, failedJobsInCredits: true, usedPacks: false },
    ratios: ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"],
    // Output pixel sizes, shown to visitors so they know what they're
    // pricing. APIMart takes resolution + size rather than pixels, so these
    // never go over the wire and can't be rejected.
    dimensions: {
      "480p": {
        "21:9": [1120, 480], "16:9": [854, 480], "4:3": [640, 480],
        "1:1": [480, 480], "3:4": [480, 640], "9:16": [480, 854]
      },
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
    // Images are the free offer; video isn't. One free image shows a
    // visitor their own character before
    // they spend anything, which is the exact moment a reference-driven
    // video tool should earn trust. After that, 5 credits an image.
    images: { model: "seedream", creditsEach: 5, freePerAccount: 1,
      freeDailyBudgetUSD: 2, costUSDEach: 0.0144, providerCreditsEach: 0.144, freeDailyProviderCredits: 5 }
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

  // Whole images a pack buys, for the pricing page.
  PRICING.imagesInPack = function (packId) {
    var pack = PRICING.packs.filter(function (x) { return x.id === packId; })[0];
    return pack ? Math.floor(pack.credits / PRICING.images.creditsEach) : null;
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
    { id: "apimart", name: "APIMart (flagship)", note: "seedance-2-6. Alipay/WeChat, failures refunded. Top up $10 or more: smaller top-ups credit only 80%.", available: true,
      perSecond: { "720p": 0.2527, "1080p": 0.6221, "4k": 1.0109 } },
    { id: "byteplus", name: "BytePlus ModelArk (flagship)", note: "ByteDance's own API. Activation needs a balance above $30.", available: true,
      perSecond: { "720p": 0.253, "1080p": 0.622, "4k": 1.011 } },
    { id: "runware", name: "Runware (flagship)", note: "bytedance:seedance@2.6, no subscription or minimums.", available: true,
      perSecond: { "720p": 0.25483, "1080p": 0.62726, "4k": 1.0193 } },
    { id: "fal", name: "fal (flagship)", note: "The same model at roughly twice the price. Billed by token, so this is the 16:9 equivalent. Worth it only if your pipeline already lives there.", available: true,
      perSecond: { "720p": 0.4882, "1080p": 1.2053, "4k": 1.944 } },
    { id: "draft", name: "APIMart Seedance 2.5 Flash (older model)", note: "Cheaper because it is older. We don't sell it here — video on this site is 2.6 only — but it belongs in a cost comparison. It is 2.5, not 2.6; anyone labelling it 2.6 Flash is guessing or selling something else.", available: true,
      perSecond: { "480p": 0.063, "720p": 0.142 } },
    { id: "flash26", name: "Seedance 2.6 Flash", note: "BytePlus list price only. Its API isn't open: BytePlus says within about a week of 18-19 Dec, and APIMart's logged-in catalogue has no such model, whatever other pages claim.", available: false,
      perSecond: { "720p": 0.102, "1080p": 0.204 } },
    { id: "kling", name: "Kling 4.5 Preview (for comparison)", note: "Subscriber promo through 21 Dec 2026: 480p drafts from $0.014/s, 1080p $0.072/s. No 4K. Expect this to move.", available: true,
      perSecond: { "480p": 0.014, "720p": null, "1080p": 0.072, "4k": null } }
  ];
  // What one job should cost us at APIMart. The server uses this for its
  // per-request and daily ceilings, then logs it next to the real charge.
  P.apimartCostUSD = function (model, resolution, duration) {
    var rates = model === "draft"
      ? { "480p": 0.063, "720p": 0.142 }
      : { "720p": 0.2527, "1080p": 0.6221, "4k": 1.0109 };
    return rates[resolution] == null ? null : Number((rates[resolution] * duration).toFixed(6));
  };
})(typeof window !== "undefined" ? window : globalThis);
