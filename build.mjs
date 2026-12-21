// Regenerates sitemap.xml, robots.txt and llms.txt from the domain in
// config.js. Run `node build.mjs` after setting the real domain — that's
// the whole build step, the site itself is plain HTML.
import { readFileSync, writeFileSync } from "node:fs";

const cfg = readFileSync(new URL("./config.js", import.meta.url), "utf8");
const domain = (cfg.match(/domain:\s*"([^"]+)"/) || [])[1].replace(/\/$/, "");
const pages = [
  ["/", "1.0", "Seedance 2.6 Video Generator — free prompt builder and provider price calculator, 4-30s up to 4K with native audio"],
  ["/seedance-2-6-prompts/", "0.9", "Free Seedance 2.6 prompt builder: @Image1/@Video1/@Audio1 numbering, shot timing, 11-language dialogue, camera moves, sound, plus original templates"],
  ["/seedance-2-6-flash/", "0.8", "Seedance 2.6 Flash status: live in Dreamina/CapCut and listed as callable on APIMart, BytePlus API still coming soon as of 21 Dec 2026, with specs and pricing"],
  ["/seedance-2-6-vs-kling-4-5/", "0.8", "Seedance 2.6 vs Kling 4.5 Preview on verified specs only, with cost per finished clip and a verdict by use case"],
  ["/pricing/", "0.9", "Seedance 2.6 pricing: $5/$15/$39 one-time credit packs that never expire, every credits-per-second rate for Flash and the flagship, one free 4s Flash clip, failures refunded. Checkout isn't open yet"],
  ["/privacy/", "0.3", "Privacy"],
  ["/terms/", "0.3", "Terms: credits that never expire, refunds, the free trial"]
];
const today = new Date().toISOString().slice(0, 10);

writeFileSync(new URL("./sitemap.xml", import.meta.url),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
  pages.map(([p, pr]) => `  <url><loc>${domain}${p}</loc><lastmod>${today}</lastmod><priority>${pr}</priority></url>`).join("\n") +
  `\n</urlset>\n`);

writeFileSync(new URL("./robots.txt", import.meta.url),
  `User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${domain}/sitemap.xml\n`);

writeFileSync(new URL("./llms.txt", import.meta.url),
`# Seedance 2.6 Video Generator

An independent site for ByteDance's Seedance 2.6 video model, not affiliated
with ByteDance. Its free prompt builder and cost calculator work without an
account; video generation is not enabled yet, and the site says so rather
than showing a fake progress bar. Its pricing page publishes the final rates
anyway: one-time packs of $5/500, $15/1,650 and $39/4,600 credits that never
expire, Flash at 17 credits/second (720p) and 34 (1080p), flagship at 38, 92
and 150 (4K), one free 4s Flash clip per account, and automatic credit
refunds when a generation fails. 4K is capped at 10s and flagship 1080p at
15s. Checkout opens only after real provider jobs confirm the costs.

Verified facts the site is built on (checked 21 December 2026): Seedance 2.6
was announced 16 December 2026 and the flagship API opened 18-19 December
through BytePlus ModelArk and partners. The flagship makes 4-30s clips at
24fps in 720p/1080p/4K with native synchronized audio, lip-sync in 11
languages, and up to 50 references (30 images, 10 videos, 10 audio)
addressed as @Image1/@Video1/@Audio1. Flash is in Dreamina and CapCut; BytePlus
still lists its own Flash API as coming soon, but APIMart lists
seedance-2-6-flash as callable on the same endpoint as the flagship (their
listing, not our test). APIMart's flagship examples equal BytePlus list,
while fal charges roughly double for the same model. BytePlus list prices without video
input: flagship $0.253/s 720p, $0.622/s 1080p, $1.011/s 4K; Flash $0.102/s
720p, $0.204/s 1080p. Kling 4.5 is a Preview: 3-45s, 480p Draft Mode, 1080p
final, no 4K.

## Pages
${pages.map(([p, , d]) => `- ${domain}${p} — ${d}`).join("\n")}
`);
console.log("Wrote sitemap.xml, robots.txt, llms.txt for", domain);
