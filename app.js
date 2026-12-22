// One shared state for the homepage: the generator in the first screen
// and the free calculator below it are two views of the same shot, so
// changing either one changes the other. studio.js owns what Generate
// does (accounts, credits, jobs); this file owns the settings, the
// calculator, the paste-ready prompt and the API request.
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var L = window.L || function (en) { return en; };
  // Two tabs: Image and Video. Video is always the real Seedance 2.6
  // flagship — the 2.5 draft tier isn't sold on this site, and nothing
  // here can set state.model to it. mode is what the generator makes;
  // because the calculator below prices video even while Seedream is chosen.
  var state = { mode: "flagship", model: "flagship", resolution: "720p",
    imageResolution: "1.5K", ratio: "16:9", duration: 5, audio: true, images: [] };
  var calcTimer = null;
  function priced() {  // one calculator_use per burst of fiddling, not per pixel of slider
    clearTimeout(calcTimer);
    calcTimer = setTimeout(function () {
      window.track("calculator_use", { resolution: state.resolution, duration: state.duration,
        ratio: state.ratio, refs: state.images.length, model: state.model });
    }, 1200);
  }

  function seg(id, key) {
    var box = $(id);
    box.addEventListener("click", function (e) {
      var b = e.target.closest("button[data-v]");
      if (!b) return;
      state[key] = b.dataset.v;
      box.querySelectorAll("button").forEach(function (x) { x.setAttribute("aria-pressed", String(x === b)); });
      render(); priced();
    });
  }
  seg("resSeg", "resolution"); seg("ratioSeg", "ratio");
  $("heroModelSeg").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-v]"); if (!b) return;
    state.mode = b.dataset.v;
    if (state.mode !== "image") state.model = state.mode;
    render(); priced();
  });
  $("heroResSeg").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-v]"); if (!b) return;
    if (state.mode === "image") state.imageResolution = b.dataset.v; else state.resolution = b.dataset.v;
    render(); priced();
  });
  $("heroRatio").addEventListener("change", function () { state.ratio = this.value; render(); priced(); });
  $("duration").addEventListener("input", function () { state.duration = Number(this.value); render(); priced(); });
  $("heroDuration").addEventListener("input", function () { state.duration = Number(this.value); render(); priced(); });
  $("audio").addEventListener("change", function () { state.audio = this.checked; render(); });
  function setPrompt(v) { $("prompt").value = v; $("heroPrompt").value = v; }
  $("prompt").addEventListener("input", function () { $("heroPrompt").value = this.value; render(); });
  $("heroPrompt").addEventListener("input", function () { $("prompt").value = this.value; render(); });

  // References stay in the browser until somebody actually generates a
  // video with them; studio.js uploads them at that moment and not before.
  function addFiles(input) {
    Array.prototype.slice.call(input.files).forEach(function (f) {
      if (state.images.length >= 30 || !/^image\//.test(f.type)) return;
      var r = new FileReader();
      r.onload = function () { state.images.push({ name: f.name, dataUri: r.result }); renderRefs(); render(); };
      r.readAsDataURL(f);
    });
    input.value = "";
  }
  $("imgFile").addEventListener("change", function () { addFiles(this); });
  $("heroImgFile").addEventListener("change", function () { addFiles(this); });
  function renderRefs() {
    ["refs", "heroRefs"].forEach(function (id) {
      var box = $(id); if (!box) return; box.innerHTML = "";
      state.images.forEach(function (im, i) {
        var d = document.createElement("div"); d.className = "ref";
        var img = document.createElement("img"); img.src = im.dataUri; img.alt = im.name;
        var s = document.createElement("span"); s.textContent = "@Image" + (i + 1);
        var x = document.createElement("button"); x.type = "button"; x.textContent = "×";
        x.title = L("Remove @Image", "ลบ @Image") + (i + 1);
        x.addEventListener("click", function () { state.images.splice(i, 1); renderRefs(); render(); });
        d.append(img, s, x); box.appendChild(d);
      });
    });
    $("heroRefHint").textContent = state.mode !== "image" && state.images.length
      ? state.images.length + L(" attached — @Image1, @Image2…", " ภาพที่แนบ — @Image1, @Image2…") : "";
    $("refHint").textContent = state.images.length
      ? state.images.length + L(" reference image(s). They stay in your browser until you generate a video with them; keep this exact order anywhere else too, or @Image1 won't be who you think it is.",
        " ภาพอ้างอิง ภาพจะอยู่ในเบราว์เซอร์จนกว่าจะสร้างวิดีโอ ถ้าไปใช้ที่อื่น ให้เรียงลำดับแบบนี้ ไม่งั้น @Image1 อาจไม่ใช่คนที่คุณคิด")
      : L("Optional, up to 30. The same list as the generator at the top — @Image numbering is the thing that ruins first attempts.",
        "ไม่บังคับ สูงสุด 30 ภาพ รายการเดียวกับตัวสร้างด้านบน — การเรียงเลข @Image คือจุดที่ทำให้ครั้งแรกพังบ่อยที่สุด");
  }

  function renderRefsHintOnly() {
    $("heroRefHint").textContent = state.mode !== "image" && state.images.length
      ? state.images.length + L(" attached — @Image1, @Image2…", " ภาพที่แนบ — @Image1, @Image2…") : "";
  }
  function money(n) { return "$" + n.toFixed(2); }
  function render() {
    var P = window.PRICING;
    // Hide resolutions the model doesn't sell, and clamp the slider so
    // the workbench never quotes a clip the server would refuse;
    // api/generate.js enforces the same limits.
    var sold = P.creditsPerSecond[state.model];
    if (!(state.resolution in sold)) state.resolution = "720p";
    $("resSeg").querySelectorAll("button").forEach(function (b) {
      b.hidden = !(b.dataset.v in sold);
      b.setAttribute("aria-pressed", String(b.dataset.v === state.resolution)); });
    var limits = P.limitsFor(state.model, state.resolution);
    var slider = $("duration");
    slider.min = limits[0]; slider.max = limits[1];
    state.duration = Math.min(Math.max(state.duration, limits[0]), limits[1]);
    slider.value = state.duration;
    $("limitHint").textContent = limits[1] < P.duration.max
      ? L("We sell this up to " + limits[1] + "s, though the model goes to 30s. Providers below will sell you the longer clip; their prices here are for the length shown.",
        "ที่นี่ขายได้สูงสุด " + limits[1] + " วินาที แม้โมเดลทำได้ถึง 30 วินาที ผู้ให้บริการด้านล่างอาจขายคลิปที่ยาวกว่า ราคาที่แสดงเป็นของความยาวที่เลือก")
      : "";
    // ── Keep the first-screen generator in lockstep ─────────────────────
    $("heroModelSeg").querySelectorAll("button").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.dataset.v === state.mode)); });
    $("ratioSeg").querySelectorAll("button").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.dataset.v === state.ratio)); });
    var heroRes = state.mode === "image" ? state.imageResolution : state.resolution;
    $("heroResSeg").querySelectorAll("button").forEach(function (b) {
      b.hidden = state.mode === "image" ? ["1K", "1.5K", "2K"].indexOf(b.dataset.v) < 0
                                        : !(b.dataset.v in sold);
      b.setAttribute("aria-pressed", String(b.dataset.v === heroRes)); });
    $("heroRatio").value = state.ratio;
    var hSlider = $("heroDuration");
    hSlider.min = limits[0]; hSlider.max = limits[1]; hSlider.value = state.duration;
    $("heroDurationOut").textContent = state.duration + L(" seconds", " วินาที");
    $("heroDurationRow").hidden = state.mode === "image";
    $("heroDrop").classList.toggle("disabled", state.mode === "image");
    $("heroImgFile").disabled = state.mode === "image";
    $("heroLimitHint").textContent = state.mode !== "image" && limits[1] < P.duration.max ? L("Up to " + limits[1] + "s here.", "ที่นี่สูงสุด " + limits[1] + " วินาที") : "";
    // free image is still there and corrects the image price.
    $("genPrice").textContent = state.mode === "image" ? L("Free", "ฟรี")
      : P.quote(state.model, state.resolution, state.duration).toLocaleString("en-US") + L(" credits", " เครดิต");
    renderRefsHintOnly();
    var dim = window.PRICING.dimensions[state.resolution][state.ratio];
    $("durationOut").textContent = state.duration + L(" seconds", " วินาที");
    $("costSize").textContent = dim[0] + "×" + dim[1] + " · 24fps · " + state.ratio;
    var rows = window.PRICING.providerRates.map(function (p) {
      var rate = p.perSecond[state.resolution];
      var cell = rate == null
        ? (p.id === "kling" && state.resolution === "720p" ? L("no 720p — 480p draft ", "ไม่มี 720p — ดราฟต์ 480p ") + money(0.014 * state.duration) + " / 1080p " + money(0.072 * state.duration)
           : L("not offered", "ไม่มีให้บริการ"))
        : "<b>" + money(rate * state.duration) + "</b> <span style='color:var(--faint)'>($" + rate.toFixed(3) + "/s)</span>";
      return "<tr><td><b>" + p.name + "</b>" + (p.available ? "" : L(" <span class='badge'>API not open</span>", " <span class='badge'>API ยังไม่เปิด</span>")) +
        "<br><span style='font-size:13px;color:var(--faint)'>" + p.note + "</span></td><td>" + cell + "</td></tr>";
    }).join("");
    $("costRows").innerHTML = rows;
    var listRate = (state.model === "draft" ? { "480p": 0.063, "720p": 0.142 }
      : { "720p": 0.253, "1080p": 0.622, "4k": 1.011 })[state.resolution];
    var flagship = listRate * state.duration;
    $("costHeadline").innerHTML = money(flagship) + " <small>" +
      (state.model === "draft" ? L("at APIMart, 2.5 Flash", "ที่ APIMart, 2.5 Flash") : L("at BytePlus list", "ตามราคา BytePlus")) + "</small>";
    // Our price sits under theirs, never instead of it. The calculator is
    // the reason people come here, and it stays useful to someone who'd
    // rather pay APIMart directly.
    var credits = P.quote(state.model, state.resolution, state.duration);
    $("ourPrice").innerHTML = L('On this site: <b>', 'บนเว็บนี้: <b>') + credits.toLocaleString("en-US") +
      L(' credits</b> — ', ' เครดิต</b> — ') + money(P.usdEquivalent(credits, "starter")) + L(' on the $5 pack, ', ' จากแพ็ก $5, ') +
      money(P.usdEquivalent(credits, "studio")) + L(' on the $39 one. Credits never expire and ', ' จากแพ็ก $39 เครดิตไม่หมดอายุ และ') +
      L('failures come back automatically. <a href="pricing/">See pricing</a>',
        'ถ้าสร้างไม่สำเร็จ เครดิตคืนอัตโนมัติ <a href="pricing/">ดูราคา</a>');
    $("costAttempts").textContent = L("Budget for attempts, not clips: three takes of this is ",
      "คิดงบจากจำนวนเทค ไม่ใช่คลิปเดียว: สามเทคของคลิปนี้คือ ") +
      money(flagship * 3) + L(", and ten is ", " และสิบเทคคือ ") + money(flagship * 10) +
      L(". Audio and image references don't add anything — the provider charges by the second.",
        " เสียงและภาพอ้างอิงไม่คิดเพิ่ม — ผู้ให้บริการคิดตามวินาที");

    var prompt = $("prompt").value.trim();
    $("outPrompt").textContent = prompt || L("Your prompt appears here, ready to paste. The builder writes a better one than a blank box does.",
      "พรอมต์จะปรากฏที่นี่ พร้อมคัดลอก ตัวสร้างพรอมต์เขียนได้ดีกว่ากล่องว่าง");
    var task = {
      model: state.model === "draft" ? "seedance-2-5-flash" : "seedance-2-6",
      prompt: (prompt || "<your prompt>").replace(/@Image(\d+)/g, "@\u56fe\u7247$1"),
      size: state.ratio, resolution: state.resolution, duration: state.duration,
      generate_audio: state.audio
    };
    if (state.images.length) {
      task.image_urls = state.images.map(function (im, i) {
        return "<@Image" + (i + 1) + ": " + im.name + " \u2014 public https URL or asset:// id>"; });
      task.omni_reference_task_type = "reference";
    }
    $("outJson").textContent = "POST https://api.apimart.ai/v1/videos/generations\nAuthorization: Bearer $APIMART_API_KEY\n\n" +
      JSON.stringify(task, null, 2) +
      "\n\n// Hyphens matter: seedance-2.6 with a dot is rejected. Reference\n" +
      "// tags become @\u56fe\u7247N on APIMart, and images must be public URLs,\n" +
      "// not data URIs. Poll GET /v1/tasks/{data[0].task_id} every 5-10s;\n" +
      "// the finished task carries data.cost, and failures are refunded.";
    // Reference sanity: the silent failure this site exists to catch.
    var warn = [];
    (prompt.match(/@Image(\d+)/g) || []).forEach(function (m) {
      var n = Number(m.slice(6));
      if (n > state.images.length && warn.indexOf(m) < 0) warn.push(m);
    });
    var w = $("refWarn");
    w.hidden = !warn.length;
    if (warn.length) w.textContent = L("⚠ Your prompt mentions ", "⚠ พรอมต์พูดถึง ") + warn.join(", ") +
      L(" but you've only added ", " แต่คุณเพิ่มไว้เพียง ") +
      state.images.length + L(" image(s) here. Add them in order, or fix the numbers — providers don't always tell you.",
        " ภาพที่นี่ เพิ่มตามลำดับ หรือแก้เลข — ผู้ให้บริการไม่ได้แจ้งเสมอ");
    document.dispatchEvent(new CustomEvent("sd26:render"));
  }

  function copyPrompt(btn, source) {
    var p = $("prompt").value.trim();
    if (!p) { $("prompt").focus(); return; }
    window.copyText(p, btn);
    window.track("prompt_copy", { resolution: state.resolution, duration: state.duration,
      ratio: state.ratio, refs: state.images.length, source: source });
  }
  $("copyPrompt").addEventListener("click", function () { copyPrompt(this, "workbench"); });
  $("copyJson").addEventListener("click", function () {
    window.copyText($("outJson").textContent, this);
    window.track("prompt_copy", { resolution: state.resolution, duration: state.duration, source: "api-json" });
  });
  document.querySelectorAll("[data-use-prompt]").forEach(function (b) {
    b.addEventListener("click", function () {
      setPrompt(document.getElementById(b.dataset.usePrompt).textContent.trim());
      if (state.mode === "image") state.mode = state.model;
      render();
      document.getElementById("generator").scrollIntoView({ behavior: "smooth" });
      $("heroPrompt").focus({ preventScroll: true });
    });
  });
  document.querySelectorAll("[data-copy]").forEach(function (b) {
    b.addEventListener("click", function () {
      window.copyText(document.getElementById(b.dataset.copy).textContent.trim(), b);
      window.track("prompt_copy", { source: "example-" + b.dataset.copy });
    });
  });

  try {
    var carried = sessionStorage.getItem("seedancePrompt");
    if (carried) { setPrompt(carried); sessionStorage.removeItem("seedancePrompt"); }
  } catch (e) { /* private mode */ }
  renderRefs(); render();
  // studio.js drives the Generate button from this same state, so the
  // clip somebody priced is the clip they buy. Render fires an event so
  // the account-aware price and balance never go stale.
  window.SD26 = { state: state, render: render, renderRefs: renderRefs, setPrompt: setPrompt };
})();
