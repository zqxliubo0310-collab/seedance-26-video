// ── Launch config ──────────────────────────────────────────────────────────
// DOMAIN is the single place to change when a real domain exists.
// After changing it, run `node build.mjs` to regenerate sitemap.xml,
// robots.txt and llms.txt with absolute URLs, and update the canonical /
// og:url comments marked TODO in each HTML file.
//
// Live since 2026-12-21 on the Vercel subdomain below (Vercel added the
// -gpdc suffix; the plain project name wasn't available). No custom domain
// has been bought. Candidates that RDAP
// returned 404 for (likely available, price unconfirmed):
// runseedance.com, seedance26pro.com, seedance26lab.com,
// seedance26tool.com, seedance26maker.com
window.SITE_CONFIG = {
  domain: "https://seedance-26-video-gpdc.vercel.app",
  siteName: "Seedance 2.6 Video Generator",
  // Waffo checkout links, keyed by the pack ids in pricing.js. EMPTY IS THE
  // HONEST STATE: while a link is missing the pricing page says generation
  // isn't open yet and offers the email list instead of a buy button. Fill
  // these in only when all three are true — the Waffo store is approved,
  // real APIMart jobs have confirmed the costs, and the ledger can
  // deliver credits the moment payment lands. Taking $5 we can't honour
  // costs a $1 refund fee and the customer.
  checkout: { starter: "https://pancake.waffo.ai/store/seedance-2-6-video-generator-cggnnc52/product/PROD_06elTcTvbWyJR1DaURJ6Do?type=onetime&currency=USD", creator: "https://pancake.waffo.ai/store/seedance-2-6-video-generator-cggnnc52/product/PROD_0IQaAbsKQGI6gzsnx2Sx2J?type=onetime&currency=USD", studio: "https://pancake.waffo.ai/store/seedance-2-6-video-generator-cggnnc52/product/PROD_6v9Bh6uUjD2Q6GBtw1ubr4?type=onetime&currency=USD" }
};
