// Free Seedance 2.6 prompt builder. Everything runs in the browser: no
// account, no API key, nothing uploaded. It exists because the two things
// people get wrong — @Image numbering and shot timing that doesn't add up
// to the clip length — are bookkeeping, and bookkeeping is a computer's job.
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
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
  function select(options, value, label) {
    var s = document.createElement("select");
    if (label) s.setAttribute("aria-label", label);
    options.forEach(function (o) {
      var op = el("option", "", o || "— no camera note —");
      op.value = o; if (o === value) op.selected = true;
      s.appendChild(op);
    });
    return s;
  }
  function removeBtn(row) {
    var b = el("button", "btn small ghost", "Remove");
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
    var c1 = el("div"); c1.append(el("label", "f", "Type"));
    var t = select(["Image", "Video", "Audio"], type || "Image", "Reference type");
    t.className = "ref-type"; c1.append(t);
    var c2 = el("div"); c2.append(el("label", "f", "What it is"));
    var w = el("input"); w.type = "text"; w.className = "ref-what";
    w.placeholder = "the woman in the red coat"; w.value = what || ""; c2.append(w);
    var c3 = el("div"); c3.append(el("label", "f", "What must stay true"));
    var h = el("input"); h.type = "text"; h.className = "ref-how";
    h.placeholder = "same face, hair and coat in every frame"; h.value = how || ""; c3.append(h);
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
    var c1 = el("div"); c1.append(el("label", "f", "Seconds"));
    var s = el("input"); s.type = "text"; s.className = "shot-sec"; s.inputMode = "decimal";
    s.value = seconds || 4; c1.append(s);
    var c2 = el("div"); c2.append(el("label", "f", "Camera"));
    var cam = select(CAMERAS, camera || "", "Camera move"); cam.className = "shot-cam"; c2.append(cam);
    grid.append(c1, c2);
    var t = el("textarea"); t.className = "shot-text";
    t.placeholder = "One action, one emotion. Name references here, e.g. @Image1 turns toward the window.";
    t.value = text || "";
    row.append(head, grid, el("label", "f", "What happens"), t);
    $("shotList").appendChild(row);
    row.addEventListener("input", build);
    build();
  }

  function addLine(speaker, lang, line, delivery) {
    var row = el("div", "shot line-row");
    var head = el("div", "shot-head");
    head.append(el("b", "", "Dialogue"), removeBtn(row));
    var grid = el("div", "row3");
    var c1 = el("div"); c1.append(el("label", "f", "Who speaks"));
    var sp = el("input"); sp.type = "text"; sp.className = "line-who";
    sp.placeholder = "@Image1"; sp.value = speaker || ""; c1.append(sp);
    var c2 = el("div"); c2.append(el("label", "f", "Language"));
    var la = select(LANGS, lang || "English", "Dialogue language"); la.className = "line-lang"; c2.append(la);
    var c3 = el("div"); c3.append(el("label", "f", "Delivery"));
    var de = el("input"); de.type = "text"; de.className = "line-how";
    de.placeholder = "calm and quiet"; de.value = delivery || ""; c3.append(de);
    grid.append(c1, c2, c3);
    var t = el("input"); t.type = "text"; t.className = "line-text";
    t.placeholder = "The exact line, without quotes — the builder adds them";
    t.value = line || "";
    row.append(head, grid, el("label", "f", "Line"), t);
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
      else warnings.push(tag + " has no description, so it isn't named in the prompt. An unnamed reference is treated as loose inspiration.");
    });
    Object.keys(LIMITS).forEach(function (t) {
      if (counts[t] > LIMITS[t]) warnings.push("Too many " + t.toLowerCase() + " references: " + counts[t] + ", the flagship takes " + LIMITS[t] + ".");
    });
    if (counts.Image + counts.Video + counts.Audio > 50) warnings.push("That's over the 50-reference ceiling for one request.");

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
      warnings.push("Your shots add up to " + fmt(at) + "s but the clip is " + duration +
        "s. The model will stretch or rush something to make up the difference — fix the timing here, it's free, whereas finding out afterwards isn't.");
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
        if (words / 2.5 > duration) warnings.push("\"" + text.slice(0, 34) + "…\" is roughly " +
          Math.ceil(words / 2.5) + "s of speech in a " + duration + "s clip. It'll be rushed or cut off.");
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
        var w = m + " is mentioned but you only have " + counts[p[1]] + " " + p[1].toLowerCase() + " reference(s).";
        if (warnings.indexOf(w) < 0) warnings.push(w);
      }
    });
    if (!sound) warnings.push("No sound described. Audio is included in the price either way, so leaving it blank just means the model guesses.");
    if (counts.Video) warnings.push("Heads up: reference video is billed on input plus output duration by the provider, and the calculator here doesn't quote it. The prompt is still correct if you're running it elsewhere.");

    $("bOut").textContent = out || "Fill in the scene above and your prompt appears here.";
    $("bChars").textContent = out.length + " characters · " + counts.Image + " image / " +
      counts.Video + " video / " + counts.Audio + " audio references · shots " + fmt(at) + "s of " + duration + "s";
    var rates = { "720p": [0.253, 0.102], "1080p": [0.622, 0.204], "4k": [1.011, null] }[$("bRes").value];
    // The builder stays unrestricted — it's for running the prompt
    // anywhere — so it says plainly when a length isn't one we sell.
    var ours = window.PRICING ? window.PRICING.quote("flagship", $("bRes").value, duration) : null;
    var flashOurs = window.PRICING ? window.PRICING.quote("flash", $("bRes").value, duration) : null;
    $("bCost").innerHTML = "This clip: $" + (rates[0] * duration).toFixed(2) + " on the flagship at " +
      $("bRes").value + " (BytePlus list)" +
      (rates[1] ? " · $" + (rates[1] * duration).toFixed(2) + " on Flash" : " · Flash doesn't do 4K") +
      " · three takes is $" + (rates[0] * duration * 3).toFixed(2) + "<br>" +
      (ours ? "Here, when generation opens: <b>" + ours.toLocaleString("en-US") + " credits</b> flagship" +
              (flashOurs ? " or <b>" + flashOurs.toLocaleString("en-US") + "</b> on Flash" : "") +
              ' — <a href="../pricing/">packs from $5, credits never expire</a>.'
            : "We don't sell flagship " + $("bRes").value + " at " + duration + "s" +
              (flashOurs ? ", though Flash covers it for <b>" + flashOurs.toLocaleString("en-US") + " credits</b>" : "") +
              '. <a href="../pricing/">The pricing page</a> explains the caps; the prompt itself is correct wherever you run it.');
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
  $("bDuration").addEventListener("input", function () { $("bDurationOut").textContent = this.value + " seconds"; });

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
  addLine("@Image1", "English", "You framed the wrong woman.", "calm and quiet");
  build();
})();
