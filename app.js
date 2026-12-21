// Homepage workbench — a free tool, not a generator.
// Output is a paste-ready prompt, the APIMart request for it, and what the
// clip costs at each provider that actually has the model. "Generate here"
// is a demand signal: it says plainly that generation isn't open, offers
// the prompt, and counts the click. No fake progress, no fake result.
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var state = { model: "flagship", resolution: "720p", ratio: "16:9", duration: 5, audio: true, images: [] };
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
  seg("modelSeg", "model"); seg("resSeg", "resolution"); seg("ratioSeg", "ratio");
  $("duration").addEventListener("input", function () { state.duration = Number(this.value); render(); priced(); });
  $("audio").addEventListener("change", function () { state.audio = this.checked; render(); });
  $("prompt").addEventListener("input", render);

  // References never leave the browser. They're here so the @Image
  // numbering in your prompt matches the order you'll upload them in.
  $("imgFile").addEventListener("change", function () {
    Array.prototype.slice.call(this.files).forEach(function (f) {
      if (state.images.length >= 30 || !/^image\//.test(f.type)) return;
      var r = new FileReader();
      r.onload = function () { state.images.push({ name: f.name, dataUri: r.result }); renderRefs(); render(); };
      r.readAsDataURL(f);
    });
    this.value = "";
  });
  function renderRefs() {
    var box = $("refs"); box.innerHTML = "";
    state.images.forEach(function (im, i) {
      var d = document.createElement("div"); d.className = "ref";
      var img = document.createElement("img"); img.src = im.dataUri; img.alt = im.name;
      var s = document.createElement("span"); s.textContent = "@Image" + (i + 1);
      var x = document.createElement("button"); x.type = "button"; x.textContent = "×";
      x.title = "Remove @Image" + (i + 1);
      x.addEventListener("click", function () { state.images.splice(i, 1); renderRefs(); render(); });
      d.append(img, s, x); box.appendChild(d);
    });
    $("refHint").textContent = state.images.length
      ? state.images.length + " reference image(s), previewed locally and never uploaded here. Upload them in this exact order wherever you generate, or @Image1 won't be who you think it is."
      : "Optional, up to 30. They stay in your browser — this is for getting the @Image numbering right before you go anywhere that charges money.";
  }

  function money(n) { return "$" + n.toFixed(2); }
  function render() {
    var P = window.PRICING;
    // The draft tier is Seedance 2.5 Flash (480p/720p only) because 2.6
    // Flash has no API yet. Hide resolutions the chosen model doesn't
    // sell, and clamp the slider so the workbench never quotes a clip the
    // server would refuse; api/generate.js enforces the same limits.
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
      ? "We sell this up to " + limits[1] + "s, though the model goes to 30s. Providers below will sell you the longer clip; their prices here are for the length shown."
      : "";
    var dim = window.PRICING.dimensions[state.resolution][state.ratio];
    $("durationOut").textContent = state.duration + " seconds";
    $("costSize").textContent = dim[0] + "×" + dim[1] + " · 24fps · " + state.ratio;
    var rows = window.PRICING.providerRates.map(function (p) {
      var rate = p.perSecond[state.resolution];
      var cell = rate == null
        ? (p.id === "kling" && state.resolution === "720p" ? "no 720p — 480p draft " + money(0.014 * state.duration) + " / 1080p " + money(0.072 * state.duration)
           : "not offered")
        : "<b>" + money(rate * state.duration) + "</b> <span style='color:var(--faint)'>($" + rate.toFixed(3) + "/s)</span>";
      return "<tr><td><b>" + p.name + "</b>" + (p.available ? "" : " <span class='badge'>API not open</span>") +
        "<br><span style='font-size:13px;color:var(--faint)'>" + p.note + "</span></td><td>" + cell + "</td></tr>";
    }).join("");
    $("costRows").innerHTML = rows;
    var listRate = (state.model === "draft" ? { "480p": 0.063, "720p": 0.142 }
      : { "720p": 0.253, "1080p": 0.622, "4k": 1.011 })[state.resolution];
    var flagship = listRate * state.duration;
    $("costHeadline").innerHTML = money(flagship) + " <small>" +
      (state.model === "draft" ? "at APIMart, 2.5 Flash" : "at BytePlus list") + "</small>";
    // Our price sits under theirs, never instead of it. The calculator is
    // the reason people come here, and it stays useful to someone who'd
    // rather pay APIMart directly.
    var credits = P.quote(state.model, state.resolution, state.duration);
    $("ourPrice").innerHTML = 'Here, when generation opens: <b>' + credits.toLocaleString("en-US") +
      ' credits</b> — ' + money(P.usdEquivalent(credits, "starter")) + ' on the $5 pack, ' +
      money(P.usdEquivalent(credits, "studio")) + ' on the $39 one. Credits never expire and ' +
      'failures come back automatically. <a href="pricing/">See pricing</a>';
    $("costAttempts").textContent = "Budget for attempts, not clips: three takes of this is " +
      money(flagship * 3) + ", and ten is " + money(flagship * 10) +
      ". Audio and image references don't add anything — the provider charges by the second.";

    var prompt = $("prompt").value.trim();
    $("outPrompt").textContent = prompt || "Your prompt appears here, ready to paste. The builder writes a better one than a blank box does.";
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
    if (warn.length) w.textContent = "⚠ Your prompt mentions " + warn.join(", ") + " but you've only added " +
      state.images.length + " image(s) here. Add them in order, or fix the numbers — providers don't always tell you.";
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
      $("prompt").value = document.getElementById(b.dataset.usePrompt).textContent.trim();
      render();
      document.getElementById("workbench").scrollIntoView({ behavior: "smooth" });
    });
  });
  document.querySelectorAll("[data-copy]").forEach(function (b) {
    b.addEventListener("click", function () {
      window.copyText(document.getElementById(b.dataset.copy).textContent.trim(), b);
      window.track("prompt_copy", { source: "example-" + b.dataset.copy });
    });
  });

  // ── The demand test ─────────────────────────────────────────────────────
  $("generateHere").addEventListener("click", function () {
    window.track("generate_intent", { resolution: state.resolution, duration: state.duration,
      ratio: state.ratio, refs: state.images.length });
    var p = $("intentPanel");
    p.hidden = false;
    p.scrollIntoView({ behavior: "smooth", block: "nearest" });
  });
  $("intentCopy").addEventListener("click", function () { copyPrompt(this, "intent-panel"); });
  $("emailForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var email = $("email").value.trim();
    var out = $("emailStatus");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      out.textContent = "That doesn't look like an email address."; return;
    }
    fetch("/api/event", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event: "email_signup", page: location.pathname, email: email,
        resolution: state.resolution, duration: state.duration }) })
      .then(function (r) {
        out.textContent = r.ok
          ? "Got it — one email if and when generation opens here, nothing else. Copy your prompt in the meantime; it's yours either way."
          : "That didn't go through. No address was stored, and your prompt is still right there to copy.";
        if (r.ok) $("email").value = "";
      })
      .catch(function () {
        out.textContent = "Couldn't reach the server, so nothing was stored. If you're viewing a local copy, that's expected.";
      });
  });

  try {
    var carried = sessionStorage.getItem("seedancePrompt");
    if (carried) { $("prompt").value = carried; sessionStorage.removeItem("seedancePrompt"); }
  } catch (e) { /* private mode */ }
  renderRefs(); render();
  // studio.js drives real generation from this same state, so the clip
  // somebody priced is the clip they buy. It stays hidden until the
  // server says public generation is open.
  window.SD26 = { state: state, render: render };
})();
