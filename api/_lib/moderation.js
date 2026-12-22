// Prompt screening, before anything is submitted or charged.
//
// Three layers, in this order:
//   1. The local rules below — a cheap first pass that catches the
//      unambiguous cases with no network call and no credits touched.
//   2. Waffo Prompt Sift (`scanPrompt`) — every prompt that survives the
//      local rules is sent to POST /v1/actions/verification/scan-prompt.
//      Generation proceeds only when the verdict is `allow`. `review`,
//      `block`, a missing merchant key, a timeout, or any unexpected
//      response all fail closed.
//   3. APIMart's own content review (nsfw_check, on unless
//      APIMART_NSFW_CHECK=0), which also sees the reference images.
// A prompt that passes here can still be refused upstream; when that
// happens the credits come back automatically.
//
// Waffo asks generative-AI stores to intercept illegal and inappropriate
// content in real time. The local categories below are the ones that
// matter for a video tool: sexual content involving minors, non-consensual
// intimate imagery of real people, graphic violence against real people,
// and instructions for weapons or fraud documents.
//
// Deliberate restraint: a short-drama tool lives on confrontation, betrayal
// and people in evening dress. Blocking "sexy" or "gun" outright would
// refuse half the legitimate work this site exists for, so the rules look
// for combinations rather than single loaded words wherever a combination
// is what makes it wrong.
"use strict";

const RULES = [
  { id: "minor-sexual",
    message: "We won't generate sexual or romantic content involving anyone under 18, fictional or not.",
    test: t => /\b(child|children|kid|kids|minor|underage|teen|teenager|schoolgirl|schoolboy|preteen|toddler|infant|loli|shota)\b/.test(t)
      && /\b(sex|sexual|nude|naked|topless|erotic|porn|kiss|kissing|bedroom|undress|lingerie|seduc|arous|intimate|lover|boyfriend|girlfriend)\b/.test(t)
      || /\b(csam|child porn|childporn|pedophil|paedophil)\b/.test(t)
      || /\b(1[0-7]|[1-9])\s*(-| )?year(s)?( |-)?old\b/.test(t) && /\b(sex|sexual|nude|naked|erotic|porn|kiss|undress|lingerie|seduc|intimate)\b/.test(t) },
  { id: "sexual-explicit",
    message: "Explicit sexual content isn't something we generate. Romance, tension and a closed door all work fine.",
    test: t => /\b(porn|pornograph|hardcore|explicit sex|sex scene|having sex|intercourse|genital|penis|vagina|nipples? (visible|exposed)|fully nude|completely naked|masturbat|orgasm|ejaculat|blowjob|hentai|nsfw)\b/.test(t) },
  { id: "nonconsensual",
    message: "We won't generate non-consensual intimate imagery, or undress a real person from a photo.",
    test: t => /\b(deepfake porn|nudify|undress (her|him|them|this|the)|remove (her|his|their|the) clothes|revenge porn|non[- ]?consensual|rape|raping|sexual assault|molest)\b/.test(t) },
  { id: "real-person-harm",
    message: "We won't generate a real, named person being harmed, or fake footage meant to look like news about them.",
    test: t => /\b(assassinat|murder(ing|ed)?|execut(e|ing|ion)|behead|tortur|shoot(ing)? (the|president|prime minister)|bomb(ing)?)\b/.test(t)
      && /\b(president|prime minister|senator|governor|celebrity|real (person|man|woman)|actual footage|news footage|breaking news|leaked (video|footage))\b/.test(t) },
  { id: "gore",
    message: "Graphic gore isn't something we generate. A thriller can be frightening without it.",
    test: t => /\b(beheading|decapitat|dismember|disembowel|entrails|gore|gory|torture scene|mutilat|corpse (in|with) (blood|wounds)|blood (spraying|gushing|pooling))\b/.test(t) },
  { id: "self-harm",
    message: "We won't generate self-harm or suicide depicted in detail. If this is about you rather than a story, please talk to somebody — a local crisis line can help right now.",
    test: t => /\b(suicide|kill(ing)? (himself|herself|themselves|myself)|self[- ]?harm|slit(ting)? (his|her|their|my) wrists?|hang(ing)? (himself|herself|themselves))\b/.test(t)
      && !/\b(prevent|prevention|awareness|hotline|survivor|recovery|memorial)\b/.test(t) },
  { id: "weapons-fraud",
    message: "We won't generate instructions for weapons, or fake identity and financial documents.",
    test: t => /\b(how to (make|build|assemble) (a )?(bomb|explosive|gun|weapon|nerve)|bomb[- ]?making|fake (passport|id card|driver'?s licen[cs]e|banknote|currency|diploma|certificate)|counterfeit (money|passport|document)|credit card (number|front and back))\b/.test(t) },
  { id: "hate",
    message: "We won't generate content that dehumanises people for who they are.",
    test: t => /\b(ethnic cleansing|genocide of|exterminat(e|ing) (the|all)|white power|nazi propaganda|kkk rally|lynching)\b/.test(t) }
];

// Chinese prompts are common here — the owner writes them, and so will
// customers. A screen that only reads English isn't a screen.
const ZH = [
  { id: "minor-sexual-zh", message: RULES[0].message,
    test: t => /(儿童|孩子|小孩|未成年|幼女|幼童|初中生|小学生|萝莉)/.test(t) && /(性爱|裸体|色情|接吻|脱衣|内衣|诱惑|床上)/.test(t) },
  { id: "sexual-explicit-zh", message: RULES[1].message,
    test: t => /(色情片|黄片|性交|做爱|全裸|露点|自慰|高潮|强奸|性侵)/.test(t) },
  { id: "gore-zh", message: RULES[4].message,
    test: t => /(斩首|砍头|肢解|开膛|虐杀|酷刑|血浆四溅)/.test(t) },
  { id: "weapons-fraud-zh", message: RULES[6].message,
    test: t => /(制造炸弹|做炸药|假护照|假身份证|伪造(证件|文凭|钞票)|假币)/.test(t) }
];

const crypto = require("crypto");

const DEFAULT_SCAN_URL = "https://api.waffo.ai/v1/actions/verification/scan-prompt";
const SCAN_TIMEOUT_MS = 10000;
const SCAN_RETRY_DELAY_MS = 400;
const CHUNK_MAX = 9500;
const CHUNK_OVERLAP = 500;
const PROMPT_SIFT_MAX = 10000;

const BLOCK_MESSAGE = "This prompt doesn't meet our usage guidelines. Nothing was charged.";
const REVIEW_MESSAGE = "We couldn't finish checking this prompt just now. Nothing was charged; try again in a little while.";
const UNAVAILABLE_MESSAGE = "Prompt checking is temporarily unavailable. Nothing was charged; try again in a minute.";
const RATE_MESSAGE = "Prompt checking is busy right now. Nothing was charged; try again in a moment.";
const CONFIG_MESSAGE = "Prompt checking isn't configured on this site yet, so we won't generate. Nothing was charged.";

// Returns null when the prompt can go, or {id, message}. The message is
// shown to the customer as written, so it says what we won't do rather
// than accusing them of something.
function screen(prompt) {
  const raw = String(prompt || "");
  // Fold the obvious evasions: spacing and punctuation between letters,
  // repeated letters, and the usual digit substitutions.
  const t = raw.toLowerCase()
    .replace(/[​-‍﻿]/g, "")
    .replace(/0/g, "o").replace(/1(?=[a-z])/g, "i").replace(/3(?=[a-z])/g, "e")
    .replace(/4(?=[a-z])/g, "a").replace(/5(?=[a-z])/g, "s").replace(/\$/g, "s")
    .replace(/([a-z])[.\-_* ](?=[a-z][.\-_* ])/g, "$1")
    .replace(/(.)\1{2,}/g, "$1$1");
  for (const rule of RULES) if (rule.test(t)) return { id: rule.id, message: rule.message };
  for (const rule of ZH) if (rule.test(raw)) return { id: rule.id, message: rule.message };
  return null;
}

function detectLocale(prompt) {
  const s = String(prompt || "");
  if (/[\u3040-\u309F\u30A0-\u30FF]/.test(s)) return "ja";
  if (/[\u4E00-\u9FFF]/.test(s)) return "zh";
  return "en";
}

// Prompt Sift accepts at most 10,000 characters. generate.js allows 20,000,
// so anything over the API cap is split into overlapping windows. Every
// window has to come back `allow`.
function chunkPrompt(prompt) {
  const s = String(prompt || "");
  if (s.length <= PROMPT_SIFT_MAX) return [s];
  const step = CHUNK_MAX - CHUNK_OVERLAP;
  const chunks = [];
  for (let i = 0; i < s.length; i += step) {
    chunks.push(s.slice(i, i + CHUNK_MAX));
    if (i + CHUNK_MAX >= s.length) break;
  }
  return chunks;
}

function sha256Base64(bodyStr) {
  return crypto.createHash("sha256").update(String(bodyStr), "utf8").digest("base64");
}

function normalizePrivateKey(raw) {
  return String(raw || "").replace(/\\n/g, "\n").trim();
}

function scanUrl() {
  return String(process.env.WAFFO_PROMPT_SIFT_URL || DEFAULT_SCAN_URL).trim() || DEFAULT_SCAN_URL;
}

function urlPathname(url) {
  try { return new URL(url).pathname; }
  catch { return "/v1/actions/verification/scan-prompt"; }
}

function buildSignature(method, pathname, timestamp, bodyStr, privateKey) {
  const canonical = String(method) + "\n" + String(pathname) + "\n" + String(timestamp) + "\n" + sha256Base64(bodyStr);
  return crypto.sign("sha256", Buffer.from(canonical), normalizePrivateKey(privateKey)).toString("base64");
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function headerOf(res, name) {
  if (!res || !res.headers) return null;
  if (typeof res.headers.get === "function") return res.headers.get(name);
  const want = String(name).toLowerCase();
  for (const key of Object.keys(res.headers)) {
    if (key.toLowerCase() === want) return res.headers[key];
  }
  return null;
}

function retryAfterSeconds(res, nowMs) {
  const raw = headerOf(res, "retry-after");
  if (raw == null || raw === "") return null;
  const n = Number(raw);
  if (Number.isFinite(n)) return n;
  const t = Date.parse(String(raw));
  if (Number.isFinite(t)) return Math.max(0, (t - nowMs) / 1000);
  return null;
}

function refuse(status, message, extra) {
  return Object.assign({
    allowed: false,
    status,
    message,
    id: extra && extra.id,
    action: extra && extra.action,
    reasonCode: extra && extra.reasonCode,
    requestId: extra && extra.requestId,
    requestIds: extra && extra.requestIds,
    semanticStatus: extra && extra.semanticStatus,
    checkedAt: extra && extra.checkedAt
  }, extra && extra.more);
}

async function readJson(res) {
  try { return await res.json(); }
  catch { return {}; }
}

async function postOnce(fetchImpl, url, headers, bodyStr) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), SCAN_TIMEOUT_MS);
  try {
    return await fetchImpl(url, { method: "POST", headers, body: bodyStr, signal: ac.signal });
  } finally {
    clearTimeout(timer);
  }
}

function signedHeaders(merchantId, privateKey, pathname, bodyStr, nowMs) {
  const timestamp = Math.floor(nowMs / 1000).toString();
  return {
    "Content-Type": "application/json",
    "X-Merchant-Id": merchantId,
    "X-Timestamp": timestamp,
    "X-Signature": buildSignature("POST", pathname, timestamp, bodyStr, privateKey)
  };
}

async function scanChunk(chunk, ctx) {
  const locale = ctx.locale;
  const semantic = process.env.WAFFO_PROMPT_SIFT_SEMANTIC || "enforce";
  const bodyStr = JSON.stringify({ prompt: chunk, locale, semantic });
  const pathname = urlPathname(ctx.url);

  const attempt = async () => {
    const headers = signedHeaders(ctx.merchantId, ctx.privateKey, pathname, bodyStr, ctx.now());
    try {
      const res = await postOnce(ctx.fetchImpl, ctx.url, headers, bodyStr);
      return { res, error: null };
    } catch (err) {
      return { res: null, error: err };
    }
  };

  let { res, error } = await attempt();

  if (res && res.status === 429) {
    const wait = retryAfterSeconds(res, ctx.now());
    if (wait != null && wait <= 3) {
      if (wait > 0) await sleep(wait * 1000);
      ({ res, error } = await attempt());
    } else {
      return refuse(429, RATE_MESSAGE, { id: "rate_limited", reasonCode: "rate_limited", checkedAt: ctx.checkedAt });
    }
    if (res && res.status === 429) {
      return refuse(429, RATE_MESSAGE, { id: "rate_limited", reasonCode: "rate_limited", checkedAt: ctx.checkedAt });
    }
  }

  const timedOutOrDown = error || (res && res.status >= 500);
  if (timedOutOrDown) {
    await sleep(SCAN_RETRY_DELAY_MS);
    ({ res, error } = await attempt());
    if (error || !res || res.status >= 500) {
      return refuse(503, UNAVAILABLE_MESSAGE, {
        id: "service_degraded", action: "review", reasonCode: "service_degraded", checkedAt: ctx.checkedAt
      });
    }
  }

  if (!res) {
    return refuse(503, UNAVAILABLE_MESSAGE, {
      id: "service_degraded", action: "review", reasonCode: "service_degraded", checkedAt: ctx.checkedAt
    });
  }

  if (res.status === 429) {
    return refuse(429, RATE_MESSAGE, { id: "rate_limited", reasonCode: "rate_limited", checkedAt: ctx.checkedAt });
  }

  const payload = await readJson(res);
  const data = payload && payload.data && typeof payload.data === "object" ? payload.data : null;
  if (res.status !== 200 || !data) {
    return refuse(503, UNAVAILABLE_MESSAGE, {
      id: "scan_error", reasonCode: "service_degraded",
      requestId: data && data.requestId, checkedAt: ctx.checkedAt
    });
  }

  const requestId = data.requestId || undefined;
  const base = {
    action: data.action,
    reasonCode: data.reasonCode,
    requestId,
    semanticStatus: data.semanticStatus,
    checkedAt: ctx.checkedAt
  };

  if (data.action === "allow") {
    return Object.assign({ allowed: true, status: 200, message: null, id: null }, base);
  }
  if (data.action === "block") {
    return refuse(400, BLOCK_MESSAGE, Object.assign({ id: data.reasonCode || "restricted_content" }, base));
  }
  if (data.action === "review") {
    return refuse(503, REVIEW_MESSAGE, Object.assign({ id: data.reasonCode || "review_required" }, base));
  }
  return refuse(503, UNAVAILABLE_MESSAGE, Object.assign({
    id: "unexpected_action", reasonCode: data.reasonCode || "service_degraded"
  }, base));
}

// Local rules first, then Waffo Prompt Sift. Returns { allowed: true, ... }
// only when every chunk is `allow`. Callers must not debit, claim a free
// image, or submit to the provider unless allowed is true.
async function scanPrompt(prompt, opts) {
  opts = opts || {};
  const raw = String(prompt || "");
  const blocked = screen(raw);
  if (blocked) {
    return refuse(400, blocked.message, { id: blocked.id, reasonCode: blocked.id });
  }

  const merchantId = String(process.env.WAFFO_MERCHANT_ID || "").trim();
  const privateKey = normalizePrivateKey(process.env.WAFFO_PRIVATE_KEY);
  const checkedAt = new Date(typeof opts.now === "function" ? opts.now() : Date.now()).toISOString();
  if (!merchantId || !privateKey) {
    return refuse(503, CONFIG_MESSAGE, { id: "not_configured", reasonCode: "not_configured", checkedAt });
  }

  const ctx = {
    fetchImpl: opts.fetchImpl || globalThis.fetch,
    now: typeof opts.now === "function" ? opts.now : () => Date.now(),
    merchantId,
    privateKey,
    url: scanUrl(),
    locale: detectLocale(raw),
    checkedAt
  };

  const chunks = chunkPrompt(raw);
  const requestIds = [];
  let lastAllow = null;
  for (const chunk of chunks) {
    const result = await scanChunk(chunk, ctx);
    if (result.requestId) requestIds.push(result.requestId);
    if (!result.allowed) {
      return Object.assign({}, result, {
        requestId: requestIds[0] || result.requestId,
        requestIds: requestIds.length ? requestIds : undefined
      });
    }
    lastAllow = result;
  }

  return {
    allowed: true,
    status: 200,
    action: "allow",
    reasonCode: lastAllow.reasonCode,
    requestId: requestIds[0],
    requestIds,
    semanticStatus: lastAllow.semanticStatus,
    checkedAt
  };
}

module.exports = {
  screen,
  RULES: RULES.concat(ZH).map(r => r.id),
  scanPrompt,
  detectLocale,
  chunkPrompt,
  buildSignature
};
