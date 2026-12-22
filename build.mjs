// Regenerates sitemap.xml, robots.txt and llms.txt from the domain in
// config.js. Run `node build.mjs` after setting the real domain — that's
// the whole build step, the site itself is plain HTML.
import { readFileSync, writeFileSync } from "node:fs";

const cfg = readFileSync(new URL("./config.js", import.meta.url), "utf8");
const domain = (cfg.match(/domain:\s*"([^"]+)"/) || [])[1].replace(/\/$/, "");
const pages = [
  ["/", "1.0", "Seedance 2.6 Video Generator — free prompt builder and provider price calculator, 4-30s up to 4K with native audio"],
  ["/seedance-2-6-prompts/", "0.9", "Free Seedance 2.6 prompt builder: @Image1/@Video1/@Audio1 numbering, shot timing, 11-language dialogue, camera moves, sound, plus original templates"],
  ["/seedance-2-6-flash/", "0.8", "Seedance 2.6 Flash status: live in Dreamina/CapCut, no API we could verify as of 21 Dec 2026 (APIMart logged-in catalogue has no such model), with specs and list pricing. Video on this site is Seedance 2.6 only"],
  ["/seedance-2-6-vs-kling-4-5/", "0.8", "Seedance 2.6 vs Kling 4.5 Preview on verified specs only, with cost per finished clip and a verdict by use case"],
  ["/pricing/", "0.9", "Seedance 2.6 pricing: your first image free, $5/$15/$39 one-time credit packs that never expire, every rate for Seedance 2.6 flagship video and images, failures refunded. Video here is Seedance 2.6 only. Checkout isn't open yet"],
  ["/privacy/", "0.3", "Privacy"],
  ["/terms/", "0.3", "Terms: credits that never expire, refunds, free images and no free video"],
  ["/support/", "0.3", "Customer support: email zqx0310liubo@gmail.com for account, refund and generation questions"]
];
const thaiPages = [
  ["/th/", "1.0", "เครื่องมืออิสระ Seedance 2.6: ตัวสร้างพรอมต์ฟรี เครื่องคำนวณต้นทุนต่อคลิปเป็น USD และภาพแรกฟรี", "/"],
  ["/th/seedance-2-6-prompts/", "0.9", "พรอมต์ Seedance 2.6: ตัวสร้างพรอมต์ฟรี เทมเพลต และบทพูดภาษาไทยพร้อมลิปซิงก์", "/seedance-2-6-prompts/"],
  ["/th/pricing/", "0.9", "ราคา Seedance 2.6: แพ็กเครดิตเริ่ม $5 ไม่มีรายเดือน ภาพแรกฟรี ระบบชำระเงินยังไม่เปิด", "/pricing/"]
];
const today = new Date().toISOString().slice(0, 10);

function altLinks(enPath, thPath) {
  return (
    `<xhtml:link rel="alternate" hreflang="en" href="${domain}${enPath}"/>` +
    `<xhtml:link rel="alternate" hreflang="th" href="${domain}${thPath}"/>` +
    `<xhtml:link rel="alternate" hreflang="x-default" href="${domain}${enPath}"/>`
  );
}

function urlEntry(path, priority, alts) {
  return `  <url><loc>${domain}${path}</loc><lastmod>${today}</lastmod><priority>${priority}</priority>${alts || ""}</url>`;
}

const sitemapUrls = [];
for (const [p, pr] of pages) {
  const th = thaiPages.find((row) => row[3] === p);
  sitemapUrls.push(urlEntry(p, pr, th ? altLinks(p, th[0]) : ""));
}
for (const [p, pr, , en] of thaiPages) {
  sitemapUrls.push(urlEntry(p, pr, altLinks(en, p)));
}

writeFileSync(new URL("./sitemap.xml", import.meta.url),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n` +
  sitemapUrls.join("\n") +
  `\n</urlset>\n`);

writeFileSync(new URL("./robots.txt", import.meta.url),
  `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /owner/\n\nSitemap: ${domain}/sitemap.xml\n`);

writeFileSync(new URL("./llms.txt", import.meta.url),
`# Seedance 2.6 Video Generator

An independent site for ByteDance's Seedance 2.6 video model, not affiliated
with ByteDance. Its free prompt builder and cost calculator work without an
account, and the first image is free with no account. Video runs on credits;
checkout opens shortly. Its pricing page publishes the final rates: one free image with no account, then 5 credits an image;
one-time packs of $5/500, $15/1,650 and $39/4,600 credits that never expire;
flagship at 65 credits/second (720p), 165 (1080p) and 270 (4K), roughly
Pollo's price without monthly expiry; video is Seedance 2.6 only, with no
2.5 Flash draft tier; no free video; automatic credit refunds
when a generation fails. 4K is capped at 10s and flagship 1080p at 15s.
Checkout opens only after real provider jobs confirm the costs.

Verified facts the site is built on (checked 21 December 2026): Seedance 2.6
was announced 16 December 2026 and the flagship API opened 18-19 December
through BytePlus ModelArk and partners. The flagship makes 4-30s clips at
24fps in 720p/1080p/4K with native synchronized audio, lip-sync in 11
languages, and up to 50 references (30 images, 10 videos, 10 audio)
addressed as @Image1/@Video1/@Audio1. Flash is in Dreamina and CapCut, but
its API isn't open: BytePlus says within about a week of 18-19 Dec, and
APIMart's logged-in catalogue has no seedance-2-6-flash at all, despite
public pages implying otherwise. APIMart's cheap tier is seedance-2-5-flash
at $0.063/s (480p) and $0.142/s (720p) — this site does not offer 2.5 Flash —
its flagship equals BytePlus list,
a top-up under $10 credits only 80%, and fal charges roughly double. BytePlus list prices without video
input: flagship $0.253/s 720p, $0.622/s 1080p, $1.011/s 4K; Flash $0.102/s
720p, $0.204/s 1080p. Kling 4.5 is a Preview: 3-45s, 480p Draft Mode, 1080p
final, no 4K.

Thai MVP pages live under /th/ with the same slugs as the English homepage,
prompt builder and pricing pages. They are an independent tool, not an
official ByteDance or BytePlus site. Thai dialogue is in the model's listed
lip-sync languages; Thai prompt-input support was reported by a third-party
article (CoAI) and is not yet verified on official BytePlus docs.

## Pages
${pages.map(([p, , d]) => `- ${domain}${p} — ${d}`).join("\n")}
${thaiPages.map(([p, , d]) => `- ${domain}${p} — ${d}`).join("\n")}
`);
console.log("Wrote sitemap.xml, robots.txt, llms.txt for", domain);
