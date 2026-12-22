// Free Seedance 2.6 prompt builder. Everything runs in the browser: no
// account, no API key, nothing uploaded. It exists because the two things
// people get wrong — @Image numbering and shot timing that doesn't add up
// to the clip length — are bookkeeping, and bookkeeping is a computer's job.
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var L = window.L || function (en) { return en; };
  var TH = document.documentElement.lang === "th";
  var CAMERAS = ["", "static tripod", "slow push in", "slow pull back", "tracking alongside",
    "orbit a quarter turn", "full orbit", "handheld, slight drift", "low angle, looking up",
    "overhead top-down", "crane rising", "whip pan", "rack focus", "FPV drone dive",
    "close-up on the face", "extreme close-up on detail", "wide establishing shot"];
  var LANGS = ["English", "Chinese", "Spanish", "Japanese", "Korean", "Portuguese",
    "Indonesian", "Malay", "Thai", "Arabic", "Vietnamese"];
  var LIMITS = { Image: 30, Video: 10, Audio: 10 };

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  var CAM_TH = {
    "": "— ไม่ระบุกล้อง —", "static tripod": "ขาตั้งนิ่ง", "slow push in": "ดันเข้าช้า ๆ",
    "slow pull back": "ถอยออกช้า ๆ", "tracking alongside": "ติดตามด้านข้าง",
    "orbit a quarter turn": "โคจรรอบหนึ่งในสี่", "full orbit": "โคจรรอบเต็ม",
    "handheld, slight drift": "ถือกล้อง ขยับเล็กน้อย", "low angle, looking up": "มุมต่ำ มองขึ้น",
    "overhead top-down": "มุมสูงจากด้านบน", "crane rising": "เครนยกขึ้น", "whip pan": "แพนเร็ว",
    "rack focus": "เปลี่ยนโฟกัส", "FPV drone dive": "โดรน FPV พุ่งลง",
    "close-up on the face": "โคลสอัปใบหน้า", "extreme close-up on detail": "โคลสอัปสุดที่รายละเอียด",
    "wide establishing shot": "ไวด์เปิดฉาก"
  };
  var LANG_TH = {
    English: "อังกฤษ", Chinese: "จีน", Spanish: "สเปน", Japanese: "ญี่ปุ่น", Korean: "เกาหลี",
    Portuguese: "โปรตุเกส", Indonesian: "อินโดนีเซีย", Malay: "มลายู", Thai: "ไทย",
    Arabic: "อาหรับ", Vietnamese: "เวียดนาม"
  };
  var TYPE_TH = { Image: "ภาพ", Video: "วิดีโอ", Audio: "เสียง" };
  function select(options, value, label, labels) {
    var s = document.createElement("select");
    if (label) s.setAttribute("aria-label", label);
    options.forEach(function (o) {
      var shown = (labels && labels[o]) || o || L("— no camera note —", "— ไม่ระบุกล้อง —");
      var op = el("option", "", shown);
      op.value = o; if (o === value) op.selected = true;
      s.appendChild(op);
    });
    return s;
  }
  function removeBtn(row) {
    var b = el("button", "btn small ghost", L("Remove", "ลบ"));
    b.type = "button";
    b.addEventListener("click", function () { row.remove(); build(); });
    return b;
  }

  // ── References ──────────────────────────────────────────────────────────
  // Numbering is per type and follows order, which is exactly how the API
  // numbers the arrays you send. Reordering or deleting renumbers, and the
  // builder warns if your shot text still mentions a reference that's gone.
  function addRef(type, what, how) {
    var row = el("div", "shot ref-row");
    var head = el("div", "shot-head");
    var tag = el("b", "ref-tag", "@Image1");
    head.append(tag, removeBtn(row));
    var grid = el("div", "row3");
    var c1 = el("div"); c1.append(el("label", "f", L("Type", "ประเภท")));
    var t = select(["Image", "Video", "Audio"], type || "Image", L("Reference type", "ประเภทภาพอ้างอิง"), TH ? TYPE_TH : null);
    t.className = "ref-type"; c1.append(t);
    var c2 = el("div"); c2.append(el("label", "f", L("What it is", "ภาพอ้างอิงนี้คืออะไร")));
    var w = el("input"); w.type = "text"; w.className = "ref-what";
    w.placeholder = L("the woman in the red coat", "ผู้หญิงในเสื้อโค้ตสีแดง"); w.value = what || ""; c2.append(w);
    var c3 = el("div"); c3.append(el("label", "f", L("What must stay true", "สิ่งที่ต้องคงไว้")));
    var h = el("input"); h.type = "text"; h.className = "ref-how";
    h.placeholder = L("same face, hair and coat in every frame", "ใบหน้า ผม และเสื้อโค้ตเดิมทุกเฟรม"); h.value = how || ""; c3.append(h);
    grid.append(c1, c2, c3);
    row.append(head, grid);
    $("refList").appendChild(row);
    row.addEventListener("input", build);
    build();
  }

  function addShot(seconds, text, camera) {
    var row = el("div", "shot shot-row");
    var head = el("div", "shot-head");
    var tag = el("b", "shot-tag", "[0-4s]");
    head.append(tag, removeBtn(row));
    var grid = el("div", "row");
    var c1 = el("div"); c1.append(el("label", "f", L("Seconds", "วินาที")));
    var s = el("input"); s.type = "text"; s.className = "shot-sec"; s.inputMode = "decimal";
    s.value = seconds || 4; c1.append(s);
    var c2 = el("div"); c2.append(el("label", "f", L("Camera", "กล้อง")));
    var cam = select(CAMERAS, camera || "", L("Camera move", "การเคลื่อนกล้อง"), TH ? CAM_TH : null); cam.className = "shot-cam"; c2.append(cam);
    grid.append(c1, c2);
    var t = el("textarea"); t.className = "shot-text";
    t.placeholder = L("One action, one emotion. Name references here, e.g. @Image1 turns toward the window.",
      "หนึ่งการกระทำ หนึ่งอารมณ์ ระบุภาพอ้างอิงที่นี่ เช่น @Image1 หันไปทางหน้าต่าง");
    t.value = text || "";
    row.append(head, grid, el("label", "f", L("What happens", "ช็อตนี้เกิดอะไรขึ้น")), t);
    $("shotList").appendChild(row);
    row.addEventListener("input", build);
    build();
  }

  function addLine(speaker, lang, line, delivery) {
    var row = el("div", "shot line-row");
    var head = el("div", "shot-head");
    head.append(el("b", "", L("Dialogue", "บทพูด")), removeBtn(row));
    var grid = el("div", "row3");
    var c1 = el("div"); c1.append(el("label", "f", L("Who speaks", "ใครพูด")));
    var sp = el("input"); sp.type = "text"; sp.className = "line-who";
    sp.placeholder = "@Image1"; sp.value = speaker || ""; c1.append(sp);
    var c2 = el("div"); c2.append(el("label", "f", L("Language", "ภาษา")));
    var la = select(LANGS, lang || "English", L("Dialogue language", "ภาษาของบทพูด"), TH ? LANG_TH : null); la.className = "line-lang"; c2.append(la);
    var c3 = el("div"); c3.append(el("label", "f", L("Delivery", "น้ำเสียง")));
    var de = el("input"); de.type = "text"; de.className = "line-how";
    de.placeholder = L("calm and quiet", "สงบและเบา"); de.value = delivery || ""; c3.append(de);
    grid.append(c1, c2, c3);
    var t = el("input"); t.type = "text"; t.className = "line-text";
    t.placeholder = L("The exact line, without quotes — the builder adds them", "ประโยคจริง โดยไม่ต้องใส่เครื่องหมายคำพูด — ตัวสร้างจะใส่ให้");
    t.value = line || "";
    row.append(head, grid, el("label", "f", L("Line", "บทพูด")), t);
    $("lineList").appendChild(row);
    row.addEventListener("input", build);
    build();
  }

  function sentence(s) {
    s = (s || "").trim();
    if (!s) return "";
    return /[.!?。！？"]$/.test(s) ? s : s + ".";
  }
  function fmt(n) { return (Math.round(n * 10) / 10).toString().replace(/\.0$/, ""); }

  function build() {
    var warnings = [];
    var counts = { Image: 0, Video: 0, Audio: 0 };
    var refLines = [];
    document.querySelectorAll(".ref-row").forEach(function (row) {
      var type = row.querySelector(".ref-type").value;
      counts[type]++;
      var tag = "@" + type + counts[type];
      row.querySelector(".ref-tag").textContent = tag;
      var what = row.querySelector(".ref-what").value.trim();
      var how = row.querySelector(".ref-how").value.trim();
      if (what) refLines.push(sentence(what + " from " + tag + (how ? ", " + how : "")));
      else warnings.push(tag + L(" has no description, so it isn't named in the prompt. An unnamed reference is treated as loose inspiration.",
        " ยังไม่มีคำอธิบาย จึงยังไม่ถูกเรียกในพรอมต์ ภาพอ้างอิงที่ไม่มีชื่อจะถูกใช้แบบหลวม ๆ"));
    });
    Object.keys(LIMITS).forEach(function (t) {
      if (counts[t] > LIMITS[t]) warnings.push(L("Too many " + t.toLowerCase() + " references: " + counts[t] + ", the flagship takes " + LIMITS[t] + ".",
        "ภาพอ้างอิงประเภท" + (TYPE_TH[t] || t) + " มากเกินไป: " + counts[t] + " รุ่นหลักรับได้ " + LIMITS[t]));
    });
    if (counts.Image + counts.Video + counts.Audio > 50) warnings.push(L("That's over the 50-reference ceiling for one request.",
      "เกินเพดาน 50 ภาพอ้างอิงต่อหนึ่งคำขอ"));

    var duration = Number($("bDuration").value);
    var at = 0, shotLines = [];
    document.querySelectorAll(".shot-row").forEach(function (row) {
      var sec = parseFloat(row.querySelector(".shot-sec").value) || 0;
      row.querySelector(".shot-tag").textContent = "[" + fmt(at) + "-" + fmt(at + sec) + "s]";
      var text = row.querySelector(".shot-text").value.trim();
      var cam = row.querySelector(".shot-cam").value;
      if (text) {
        shotLines.push("[" + fmt(at) + "-" + fmt(at + sec) + "s] " + sentence(text) +
          (cam ? " Camera: " + cam + "." : ""));
      }
      at += sec;
    });
    if (shotLines.length && Math.abs(at - duration) > 0.01) {
      warnings.push(L("Your shots add up to " + fmt(at) + "s but the clip is " + duration +
        "s. The model will stretch or rush something to make up the difference — fix the timing here, it's free, whereas finding out afterwards isn't.",
        "ช็อตรวมได้ " + fmt(at) + " วินาที แต่คลิปยาว " + duration +
        " วินาที โมเดลจะยืดหรือเร่งบางส่วนให้ครบ — แก้จังหวะที่นี่ฟรี แต่รู้ทีหลังไม่ฟรี"));
    }

    var lines = [];
    document.querySelectorAll(".line-row").forEach(function (row) {
      var who = row.querySelector(".line-who").value.trim() || "The speaker";
      var lang = row.querySelector(".line-lang").value;
      var how = row.querySelector(".line-how").value.trim();
      var text = row.querySelector(".line-text").value.trim().replace(/^["“]|["”]$/g, "");
      if (text) {
        lines.push(who + " says in " + lang + (how ? ", " + how : "") +
          ", with accurate lip-sync: \"" + text + "\"");
        var words = text.split(/\s+/).length;
        if (words / 2.5 > duration) warnings.push("\"" + text.slice(0, 34) + L("…\" is roughly ", "…\" ประมาณ ") +
          Math.ceil(words / 2.5) + L("s of speech in a ", " วินาทีของคำพูดในคลิป ") + duration +
          L("s clip. It'll be rushed or cut off.", " วินาที จะถูกเร่งหรือถูกตัด"));
      }
    });

    var parts = [];
    var scene = $("bScene").value.trim();
    if (scene) parts.push(sentence(scene));
    if (refLines.length) parts.push(refLines.join(" "));
    if (shotLines.length) parts.push(shotLines.join(" "));
    if (lines.length) parts.push(lines.join(" "));
    var sound = $("bSound").value.trim();
    if (sound) parts.push("Sound: " + sentence(sound.replace(/^sound:\s*/i, "")));
    var style = $("bStyle").value.trim();
    if (style) parts.push(sentence(style));
    var negs = [];
    document.querySelectorAll(".neg:checked").forEach(function (c) { negs.push(c.value); });
    var extra = $("bNegExtra").value.trim();
    if (extra) negs.push(extra.replace(/\.$/, ""));
    if (negs.length) parts.push(negs.join(", ") + ".");

    var out = parts.join("\n\n");
    // Catch @Image4 in the text when only two images exist — the classic
    // silent failure, because the API won't always tell you.
    (out.match(/@(Image|Video|Audio)(\d+)/g) || []).forEach(function (m) {
      var p = m.match(/@(Image|Video|Audio)(\d+)/);
      if (Number(p[2]) > counts[p[1]] || Number(p[2]) === 0) {
        var w = m + L(" is mentioned but you only have " + counts[p[1]] + " " + p[1].toLowerCase() + " reference(s).",
          " ถูกพูดถึง แต่คุณมีภาพอ้างอิงประเภทนี้เพียง " + counts[p[1]]);
        if (warnings.indexOf(w) < 0) warnings.push(w);
      }
    });
    if (!sound) warnings.push(L("No sound described. Audio is included in the price either way, so leaving it blank just means the model guesses.",
      "ยังไม่ได้บรรยายเสียง เสียงรวมในราคาอยู่แล้ว ถ้าว่างไว้ โมเดลจะเดาเอง"));
    if (counts.Video) warnings.push(L("Heads up: reference video is billed on input plus output duration by the provider, and the calculator here doesn't quote it. The prompt is still correct if you're running it elsewhere.",
      "หมายเหตุ: วิดีโออ้างอิงถูกคิดทั้งความยาวอินพุตและเอาต์พุต และเครื่องคำนวณที่นี่ไม่ได้เสนอราคาให้ พรอมต์ยังใช้ได้ถ้าไปรันที่อื่น"));

    $("bOut").textContent = out || L("Fill in the scene above and your prompt appears here.",
      "กรอกฉากด้านบน แล้วพรอมต์จะปรากฏที่นี่");
    $("bChars").textContent = out.length + L(" characters · ", " ตัวอักษร · ") + counts.Image + L(" image / ", " ภาพ / ") +
      counts.Video + L(" video / ", " วิดีโอ / ") + counts.Audio + L(" audio references · shots ", " เสียง · ช็อต ") + fmt(at) + L("s of ", " วินาที จาก ") + duration + L("s", " วินาที");
    var res = $("bRes").value;
    var listRate = { "720p": 0.253, "1080p": 0.622, "4k": 1.011 }[res];
    // The builder stays unrestricted — it's for running the prompt
    // anywhere — so it says plainly when a length isn't one we sell. The
    // draft tier is 2.5 Flash and only covers 480p/720p, so it simply
    // isn't quoted at 1080p or 4K.
    var ours = window.PRICING ? window.PRICING.quote("flagship", res, duration) : null;
    var draftOurs = window.PRICING ? window.PRICING.quote("draft", res, duration) : null;
    $("bCost").innerHTML = L("This clip: $", "คลิปนี้: $") + (listRate * duration).toFixed(2) + L(" on the 2.6 flagship at ", " ที่รุ่นหลัก 2.6 ความละเอียด ") +
      res + L(" (BytePlus list) · three takes is $", " (ราคา BytePlus) · สามเทคคือ $") + (listRate * duration * 3).toFixed(2) + "<br>" +
      (ours ? L("Here, when generation opens: <b>", "ที่นี่ เมื่อเปิดสร้าง: <b>") + ours.toLocaleString("en-US") + L(" credits</b> flagship", " เครดิต</b> รุ่นหลัก") +
              (draftOurs ? L(" or <b>", " หรือ <b>") + draftOurs.toLocaleString("en-US") + L("</b> as a 2.5 Flash draft", "</b> เป็นดราฟต์ 2.5 Flash") : "") +
              L(' — <a href="../pricing/">packs from $5, credits never expire</a>.',
                ' — <a href="../pricing/">แพ็กเริ่ม $5 เครดิตไม่หมดอายุ</a>')
            : L("We don't sell flagship ", "ที่นี่ไม่ขายรุ่นหลัก ") + res + L(" at ", " ที่ ") + duration + L("s", " วินาที") +
              (draftOurs ? L(", though a 2.5 Flash draft covers it for <b>", " แต่ดราฟต์ 2.5 Flash ครอบคลุมได้ที่ <b>") + draftOurs.toLocaleString("en-US") + L(" credits</b>", " เครดิต</b>") : "") +
              L('. <a href="../pricing/">The pricing page</a> explains the caps; the prompt itself is correct wherever you run it.',
                ' <a href="../pricing/">หน้าราคา</a> อธิบายเพดานไว้ พรอมต์ยังใช้ได้ทุกที่ที่คุณรัน'));
    var thaiNote = $("bThaiNote");
    if (thaiNote) {
      thaiNote.textContent = out
        ? "คำอธิบายภาษาไทย: พรอมต์ด้านบนเป็นภาษาอังกฤษเพื่อความเสถียรของโมเดล ฉาก ช็อต กล้อง และข้อห้ามถูกจัดเป็นประโยคที่ Seedance อ่านได้ ส่วนบทพูดคงภาษาที่คุณเลือก — ถ้าเลือกไทย บรรทัดพูดจะเป็นภาษาไทยเพื่อลิปซิงก์ ตรวจตัวเลข @Image และจังหวะวินาทีก่อนคัดลอกไปใช้"
        : "กรอกฉาก ภาพอ้างอิง ช็อต และบทพูด แล้วคำอธิบายภาษาไทยจะปรากฏที่นี่";
    }
    var w = $("bWarnings");
    w.innerHTML = "";
    w.hidden = !warnings.length;
    warnings.forEach(function (x) { var d = el("div", "", "⚠ " + x); w.appendChild(d); });
    return out;
  }

  $("addRef").addEventListener("click", function () { addRef(); });
  $("addShot").addEventListener("click", function () { addShot(); });
  $("addLine").addEventListener("click", function () { addLine(); });
  ["bScene", "bSound", "bStyle", "bNegExtra", "bDuration", "bRes"].forEach(function (id) {
    $(id).addEventListener("input", build);
  });
  document.querySelectorAll(".neg").forEach(function (c) { c.addEventListener("change", build); });
  $("bDuration").addEventListener("input", function () { $("bDurationOut").textContent = this.value + L(" seconds", " วินาที"); });

  $("bCopy").addEventListener("click", function () {
    window.copyText(build(), this);
    window.track("prompt_copy", { resolution: $("bRes").value, duration: Number($("bDuration").value), source: "builder" });
  });
  $("bDownload").addEventListener("click", function () {
    var a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([build()], { type: "text/plain" }));
    a.download = "seedance-2-6-prompt.txt"; a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  });
  $("bSend").addEventListener("click", function () {
    window.track("calculator_use", { resolution: $("bRes").value, duration: Number($("bDuration").value), source: "builder-to-workbench" });
    try { sessionStorage.setItem("seedancePrompt", build()); } catch (e) { /* private mode */ }
    location.href = "../#workbench";
  });
  $("bClear").addEventListener("click", function () {
    ["refList", "shotList", "lineList"].forEach(function (id) { $(id).innerHTML = ""; });
    ["bScene", "bSound", "bStyle", "bNegExtra"].forEach(function (id) { $(id).value = ""; });
    build();
  });
  document.querySelectorAll("[data-copy]").forEach(function (b) {
    b.addEventListener("click", function () {
      window.copyText(document.getElementById(b.dataset.copy).textContent.trim(), b);
      window.track("prompt_copy", { source: "template-" + b.dataset.copy });
    });
  });

  // A worked example, so the output is useful before you touch anything.
  $("bScene").value = "A penthouse kitchen at night, city lights behind floor-to-ceiling glass, a marble island between the two of them";
  $("bSound").value = "paper sliding on stone, a distant city hum, no music until the last second";
  $("bStyle").value = "Photoreal, shallow depth of field, cool night light with one warm practical lamp";
  addRef("Image", "The woman", "same face, hair and black blazer in every frame");
  addRef("Image", "The man", "same face and grey suit in every frame");
  addShot(4, "Medium shot on @Image1, completely still. She slides a signed document across the stone toward @Image2", "static tripod");
  addShot(4, "@Image1 delivers her line without blinking or raising her voice", "slow push in");
  addShot(4, "Cut to @Image2 reading the page. No dialogue. The confidence leaves his face", "close-up on the face");
  if (TH) addLine("@Image1", "Thai", "คุณใส่ร้ายผิดคนแล้ว", "calm and quiet");
  else addLine("@Image1", "English", "You framed the wrong woman.", "calm and quiet");
  if ($("bDurationOut")) $("bDurationOut").textContent = $("bDuration").value + L(" seconds", " วินาที");
  build();
})();
