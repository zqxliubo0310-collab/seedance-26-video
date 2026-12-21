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
  siteName: "Seedance 2.6 Video Generator"
};
