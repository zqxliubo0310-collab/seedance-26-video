// Prompt screening, before anything is submitted or charged.
//
// Two layers, and it's worth being clear about which one does the work.
// This file is a cheap first pass that catches the unambiguous cases and
// refuses them in plain language, with no credits touched. APIMart's own
// content review (nsfw_check, on unless APIMART_NSFW_CHECK=0) is the real
// filter, because it sees the reference images too and we don't. A prompt
// that passes here can still be refused upstream; when that happens the
// credits come back automatically.
//
// Waffo asks generative-AI stores to intercept illegal and inappropriate
// content in real time. This is that interception, and the categories below
// are the ones that matter for a video tool: sexual content involving
// minors, non-consensual intimate imagery of real people, graphic violence
// against real people, and instructions for weapons or fraud documents.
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

module.exports = { screen, RULES: RULES.concat(ZH).map(r => r.id) };
