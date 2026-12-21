// Real generation, in the workbench that priced the clip.
//
// This whole panel is hidden until /api/auth says public generation is
// open. That's not a teaser strategy; it's the difference between a free
// tool that tells the truth and a Generate button that leads to an error.
// The server decides, so there's no flag in the browser to get out of step.
//
// Prices shown here come from pricing.js and the server recomputes them
// from the same file. Nothing this file sends about money is believed.
(function () {
  "use strict";
  var box = document.getElementById("studio");
  if (!box || !window.SD26) return;
  var state = window.SD26.state;
  var me = { publicGeneration: false, user: null, uploads: false };
  var busy = false;

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function api(path, body) {
    return fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body) } : {})
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { d._status = r.status; return d; }); });
  }
  function quote() { return window.PRICING.quote(state.model, state.resolution, state.duration); }
  function modelName() { return state.model === "draft" ? "Seedance 2.5 Flash (draft tier)" : "Seedance 2.6"; }
  function prompt() { return document.getElementById("prompt").value.trim(); }
  function note(html, kind) {
    var n = document.getElementById("studioNote");
    if (n) { n.className = "notice " + (kind || "info"); n.innerHTML = html; n.hidden = !html; }
  }

  function render() {
    if (!me.publicGeneration) { box.hidden = true; return; }
    box.hidden = false;
    if (!me.user) {
      box.innerHTML =
        '<div class="studio">' +
        "<h3>Generate it here</h3>" +
        "<p>Five free Seedream images to start, no card. Video runs on credits — this clip is " +
        "<b>" + quote() + " credits</b> on " + esc(modelName()) + ", and failures come back automatically.</p>" +
        '<form id="authForm" class="authform">' +
        '<input id="authEmail" type="email" placeholder="you@example.com" autocomplete="email" required>' +
        '<input id="authPassword" type="password" placeholder="Password, 10+ characters" autocomplete="current-password" required>' +
        '<button class="btn" type="submit" data-action="signup">Create account</button>' +
        '<button class="btn ghost" type="button" id="signIn">Sign in</button></form>' +
        '<p class="hint">We can\'t email you a reset link yet — there\'s no sending domain behind this site — so put the password in your password manager. ' +
        "Use the same email at checkout and credits land on this account.</p>" +
        '<div class="notice info" id="studioNote" hidden></div></div>';
      document.getElementById("authForm").addEventListener("submit", function (e) { e.preventDefault(); signIn("signup"); });
      document.getElementById("signIn").addEventListener("click", function () { signIn("login"); });
      return;
    }
    var u = me.user, q = quote();
    box.innerHTML =
      '<div class="studio">' +
      '<div class="studio-head"><h3>Generate it here</h3>' +
      '<span class="balance"><b>' + u.balance.toLocaleString("en-US") + "</b> credits · " +
      u.freeImagesLeft + " free image" + (u.freeImagesLeft === 1 ? "" : "s") + " left</span></div>" +
      '<p class="hint" style="margin:0 0 16px">' + esc(u.email) +
      ' · <a href="pricing/">Buy credits</a> · <button type="button" class="linklike" id="signOut">Sign out</button></p>' +
      '<div class="btnrow">' +
      '<button class="btn" id="makeVideo" type="button">Generate video — ' + q.toLocaleString("en-US") + " credits</button>" +
      '<button class="btn ghost" id="makeImage" type="button">' +
      (u.freeImagesLeft > 0 ? "Make an image — free" : "Make an image — 5 credits") + "</button></div>" +
      '<p class="hint">' + esc(modelName()) + " · " + state.resolution.toUpperCase() + " · " + state.duration +
      "s · " + state.ratio + (state.images.length ? " · " + state.images.length + " reference image(s), uploaded when you generate" : "") +
      ". " + (u.balance < q
        ? 'You\'re ' + (q - u.balance).toLocaleString("en-US") + ' credits short for this clip. <a href="pricing/">Packs start at $5</a>, and the draft tier above is roughly half the price.'
        : "Credits are taken when the job starts and returned in full if it fails or gets blocked.") + "</p>" +
      (state.resolution === "1080p" || state.resolution === "4k"
        ? '<p class="hint">1080p and 4K come back as 10-bit H.265. Some browsers show that as a black frame with sound, so you\'ll get a still and a download rather than a player that might not work. VLC and QuickTime play it fine.</p>' : "") +
      '<div class="notice info" id="studioNote" hidden></div>' +
      '<div id="studioResult"></div>' +
      '<div id="studioHistory"></div></div>';
    document.getElementById("signOut").addEventListener("click", function () {
      api("/api/auth", { action: "logout" }).then(refresh);
    });
    document.getElementById("makeVideo").addEventListener("click", makeVideo);
    document.getElementById("makeImage").addEventListener("click", function () { makeImage(u.freeImagesLeft <= 0); });
    loadHistory();
  }

  function signIn(action) {
    api("/api/auth", { action: action, email: document.getElementById("authEmail").value,
      password: document.getElementById("authPassword").value }).then(function (d) {
      if (d.error) return note(esc(d.message), "");
      me.user = d.user; render();
      note(d.user.balance > 0
        ? "Welcome back. <b>" + d.user.balance.toLocaleString("en-US") + " credits</b> are on this account."
        : "You're in, with five free images. Make one of your character first — it's the cheapest way to find out whether this tool is any good.");
    });
  }

  function uploadRefs() {
    var urls = [];
    return state.images.reduce(function (chain, im, i) {
      return chain.then(function () {
        if (im.url) { urls.push(im.url); return; }
        note("Uploading reference " + (i + 1) + " of " + state.images.length + "…");
        return api("/api/upload", { data: im.dataUri }).then(function (d) {
          if (d.error) throw new Error(d.message);
          im.url = d.url; urls.push(d.url);
        });
      });
    }, Promise.resolve()).then(function () { return urls; });
  }

  function makeVideo() {
    if (busy) return;
    if (!prompt()) { document.getElementById("prompt").focus(); return note("Write a prompt first. The builder writes a better one than a blank box does."); }
    var q = quote();
    if (!window.confirm("Generate " + state.duration + "s on " + modelName() + " at " + state.resolution +
      " for " + q + " credits?\n\nBalance now: " + me.user.balance + ". If the job fails or gets blocked, the credits come back in full.")) return;
    busy = true;
    (state.images.length ? uploadRefs() : Promise.resolve([])).then(function (urls) {
      note("Submitting…");
      return api("/api/generate", { model: state.model, resolution: state.resolution, duration: state.duration,
        ratio: state.ratio, prompt: prompt(), referenceImages: urls, audio: state.audio });
    }).then(function (d) {
      if (d.error) { busy = false; return note(esc(d.message) + (d.pricing ? ' <a href="pricing/">See packs</a>' : ""), ""); }
      if (d.balance != null) me.user.balance = d.balance;
      poll(d.job, "video", Date.now());
    }).catch(function (e) { busy = false; note(esc(e.message || "That didn't go through. Nothing was charged."), ""); });
  }

  function makeImage(paid) {
    if (busy) return;
    if (!prompt()) { document.getElementById("prompt").focus(); return note("Describe the image in the prompt box above. A character or a product is the useful thing to make first."); }
    busy = true;
    note("Making your image…");
    api("/api/image", { prompt: prompt(), ratio: state.ratio, allowPaid: Boolean(paid) }).then(function (d) {
      if (d.error && d.needsConfirmation) {
        busy = false;
        note(esc(d.message) + ' <button type="button" class="btn small" id="payImage">Make it for 5 credits</button>');
        var b = document.getElementById("payImage");
        if (b) b.addEventListener("click", function () { makeImage(true); });
        return;
      }
      if (d.error) { busy = false; return note(esc(d.message), ""); }
      if (d.freeImagesLeft != null) me.user.freeImagesLeft = d.freeImagesLeft;
      if (d.balance != null) me.user.balance = d.balance;
      poll(d.job, "image", Date.now());
    });
  }

  function poll(job, kind, started) {
    var seconds = Math.round((Date.now() - started) / 1000);
    note(kind === "video"
      ? "Rendering — " + seconds + "s so far. Clips usually take one to five minutes, longer with references. You can leave; the result stays in your history below."
      : "Making your image — " + seconds + "s so far.");
    setTimeout(function () {
      api("/api/status?job=" + encodeURIComponent(job)).then(function (d) {
        if (d.status === "processing") {
          if (Date.now() - started > 20 * 60 * 1000) {
            busy = false;
            return note("Still running after 20 minutes, which isn't normal. Don't submit it again — check your history below in a while, and the credits come back if it failed.", "");
          }
          return poll(job, kind, started);
        }
        busy = false;
        if (d.status === "success") { showResult(d); refresh(); }
        else { note(esc(d.message || "That job failed, and your credits are back."), ""); refresh(); }
      }).catch(function () { poll(job, kind, started); });
    }, kind === "video" ? 8000 : 4000);
  }

  function showResult(d) {
    var el = document.getElementById("studioResult");
    if (!el) return;
    if (d.imageURL) {
      el.innerHTML = '<div class="result"><img src="' + esc(d.imageURL) + '" alt="Your generated image">' +
        '<div class="btnrow"><a class="btn small" href="' + esc(d.imageURL) + '" download target="_blank" rel="noopener">Download image</a>' +
        '<button class="btn small ghost" id="useRef" type="button">Use it as @Image1</button></div>' +
        '<p class="hint">' + esc(d.note || "") + "</p></div>";
      var b = document.getElementById("useRef");
      if (b) b.addEventListener("click", function () {
        // The provider URL isn't ours to re-serve, so this downloads it back
        // through the browser and uploads it properly on the next job.
        fetch(d.imageURL).then(function (r) { return r.blob(); }).then(function (blob) {
          var reader = new FileReader();
          reader.onload = function () {
            state.images.unshift({ name: "seedream.png", dataUri: reader.result });
            window.SD26.render();
            note("It's @Image1 now. Name it in your prompt, or the model won't know you meant it.");
            document.getElementById("refs").scrollIntoView({ behavior: "smooth", block: "center" });
          };
          reader.readAsDataURL(blob);
        }).catch(function () { note("Couldn't pull that image back in. Download it and add it as a reference instead.", ""); });
      });
      return;
    }
    el.innerHTML = '<div class="result">' + (d.hevc
      ? (d.lastFrameURL ? '<img src="' + esc(d.lastFrameURL) + '" alt="Last frame of your clip">' : "")
        + '<video controls playsinline preload="metadata" src="' + esc(d.videoURL) + '" hidden></video>'
      : '<video controls playsinline src="' + esc(d.videoURL) + '"></video>') +
      '<div class="btnrow"><a class="btn" href="' + esc(d.videoURL) + '" download target="_blank" rel="noopener">Download the clip</a>' +
      (d.hevc ? '<button class="btn ghost" id="tryPlay" type="button">Try playing it here anyway</button>' : "") + "</div>" +
      '<p class="hint">' + esc(d.note || "") +
      (d.hevc ? ' For the web, <code>ffmpeg -i clip.mp4 -c:v libx264 -crf 20 -pix_fmt yuv420p -c:a copy clip-h264.mp4</code> gives you an H.264 copy everything plays.' : "") +
      "</p></div>";
    var t = document.getElementById("tryPlay");
    if (t) t.addEventListener("click", function () {
      var v = el.querySelector("video"); v.hidden = false; v.play().catch(function () {});
    });
  }

  function loadHistory() {
    var el = document.getElementById("studioHistory");
    if (!el) return;
    api("/api/status?history=1").then(function (d) {
      if (!d.jobs || !d.jobs.length) { el.innerHTML = ""; return; }
      el.innerHTML = "<h4>Your recent jobs</h4>" + d.jobs.slice(0, 10).map(function (j) {
        var what = j.kind === "image" ? "Image" : (j.model === "draft" ? "2.5 Flash" : "Seedance 2.6") + " " + j.resolution + " " + j.duration + "s";
        var link = j.videoURL || j.imageURL;
        return '<div class="jobrow"><span><b>' + esc(what) + "</b> · " +
          (j.free ? "free" : j.credits + " credits") + " · " + esc(j.status) +
          (j.refunded ? " · refunded" : "") + '<br><span class="hint">' + esc((j.prompt || "").slice(0, 110)) + "</span></span>" +
          (link ? '<a class="btn small ghost" href="' + esc(link) + '" target="_blank" rel="noopener">Download</a>' : "") + "</div>";
      }).join("") +
      '<p class="hint">Records stay for 90 days. Provider file links expire much sooner, so download what you want to keep.</p>';
    });
  }

  function refresh() {
    return api("/api/auth").then(function (d) {
      var result = document.getElementById("studioResult");
      var kept = result ? result.innerHTML : "";
      me = d; render();
      var again = document.getElementById("studioResult");
      if (again && kept) again.innerHTML = kept;
    });
  }

  // The workbench above changes the price; keep the button honest.
  var last = "";
  setInterval(function () {
    if (!me.publicGeneration || busy) return;
    var sig = [state.model, state.resolution, state.duration, state.ratio, state.images.length].join(":");
    if (sig !== last) { last = sig; if (me.user) render(); }
  }, 600);

  api("/api/auth").then(function (d) { me = d; render(); }).catch(function () {});
})();
