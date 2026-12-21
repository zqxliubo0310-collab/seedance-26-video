// What the Generate button in the first screen actually does.
//
// Three honest states, one interface:
//   1. Public generation open: sign up or sign in in a modal, five free
//      images, video on credits, packs in a modal when the balance falls
//      short. Nobody leaves the homepage until checkout itself.
//   2. Not open yet (no database, no checkout): the generator still sets
//      up the exact shot and prices it, and Generate says plainly what's
//      missing and offers one email. Hiding the tool would be worse than
//      admitting the shop isn't open, and pretending to render would be
//      worse than both.
//   3. The owner, holding OWNER_TEST_TOKEN in this tab's sessionStorage:
//      real jobs through the same server endpoints, so the homepage can
//      be tested before the database exists. The token travels in a
//      header, never the URL, and without it this path doesn't exist —
//      the image endpoint is never exposed to guests.
//
// Prices here come from pricing.js and the server recomputes them from the
// same file. Nothing this file sends about money is believed.
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  if (!$("heroGenerate") || !window.SD26) return;
  var state = window.SD26.state;
  var P = window.PRICING;
  var me = { publicGeneration: false, uploads: false, user: null, setup: null };
  var busy = false;
  var pending = null;          // what they asked for before we interrupted them
  var OWNER_KEY = "sd26_owner";

  function ownerToken() {
    try { return sessionStorage.getItem(OWNER_KEY) || ""; } catch (e) { return ""; }
  }
  function isOwnerMode() { return ownerToken().length >= 24; }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function num(n) { return Number(n).toLocaleString("en-US"); }
  function prompt() { return $("heroPrompt").value.trim(); }
  function quote() { return P.quote(state.model, state.resolution, state.duration); }
  function modelName() {
    return state.mode === "image" ? "Seedream image"
      : state.model === "draft" ? "Seedance 2.5 Flash (draft)" : "Seedance 2.6";
  }

  function api(path, body, owner) {
    var headers = {};
    if (body) headers["Content-Type"] = "application/json";
    if (owner && ownerToken()) headers["x-owner-token"] = ownerToken();
    return fetch(path, body ? { method: "POST", headers: headers, body: JSON.stringify(body) }
                            : { headers: headers })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (d) { d._status = r.status; return d; });
      });
  }

  // ── Modal ──────────────────────────────────────────────────────────────
  function closeModal() { $("modalRoot").innerHTML = ""; }
  function modal(html) {
    $("modalRoot").innerHTML =
      '<div class="modal-back" id="modalBack"><div class="modal" role="dialog" aria-modal="true">' +
      '<button class="modal-x" id="modalX" type="button" aria-label="Close">×</button>' + html + "</div></div>";
    $("modalX").addEventListener("click", closeModal);
    $("modalBack").addEventListener("click", function (e) { if (e.target === this) closeModal(); });
    var first = $("modalRoot").querySelector("input,button:not(.modal-x)");
    if (first) first.focus();
  }
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeModal(); });

  // ── Account-aware chrome ───────────────────────────────────────────────
  function missingSetup() {
    var s = me.setup || {}, out = [];
    if (!s.database) out.push("the accounts database (Upstash Redis in Vercel Storage)");
    if (!s.uploads) out.push("reference-image storage (Vercel Blob, public)");
    if (!s.publicSwitch) out.push("the PUBLIC_GENERATION=1 switch");
    if (s.provider === false) out.push("the provider key and GENERATION_ENABLED=1");
    return out;
  }
  function renderChrome() {
    var status = $("genStatus"), account = $("genAccount"), note = $("genNote");
    if (isOwnerMode()) {
      status.innerHTML = '<span class="gen-live">Owner test · real generation</span>';
      account.innerHTML = 'Provider balance · <button type="button" class="linklike" id="ownerOff">turn off</button>';
      var off = $("ownerOff");
      if (off) off.addEventListener("click", function () {
        try { sessionStorage.removeItem(OWNER_KEY); } catch (e) {}
        renderChrome();
      });
      note.textContent = state.mode === "image"
        ? "Owner test: one real Seedream image, about $0.014 of provider balance."
        : "Owner test: about $" + (P.apimartCostUSD(state.model, state.resolution, state.duration) || 0).toFixed(2) +
          " of provider balance for this clip. The credits above are what a customer would pay.";
      return;
    }
    if (!me.publicGeneration) {
      status.innerHTML = '<span class="gen-soon">Public generation not open yet</span>';
      account.textContent = "";
      note.textContent = "Set the shot up and see the exact price. Generate will tell you what's still being connected — it won't pretend to render.";
      return;
    }
    status.innerHTML = '<span class="gen-live">Live</span>';
    if (!me.user) {
      account.innerHTML = '<button type="button" class="linklike" id="genSignIn">Sign in</button> · 5 images free, no card';
      $("genSignIn").addEventListener("click", function () { pending = null; authModal("login"); });
      note.textContent = "Exact credits, checked again on the server. Failures come back in full.";
      return;
    }
    var u = me.user;
    account.innerHTML = "<b>" + num(u.balance) + "</b> credits · " + u.freeImagesLeft +
      ' free image' + (u.freeImagesLeft === 1 ? "" : "s") +
      ' · <button type="button" class="linklike" id="genSignOut">sign out</button>';
    $("genSignOut").addEventListener("click", function () {
      api("/api/auth", { action: "logout" }).then(function () { me.user = null; renderChrome(); $("genHistory").innerHTML = ""; });
    });
    if (state.mode === "image") {
      $("genPrice").textContent = u.freeImagesLeft > 0 ? "Free — " + u.freeImagesLeft + " left" : "5 credits";
      $("genPriceNote").textContent = u.freeImagesLeft > 0 ? "No card · Seedream 5.0 Flash" : "Seedream 5.0 Flash";
      note.textContent = u.freeImagesLeft > 0
        ? "This one's free. Make your character, then use it as @Image1 in the video."
        : "Your free images are used. This one is 5 credits, and we'll ask before charging.";
    } else {
      var q = quote();
      note.textContent = u.balance < q
        ? "You're " + num(q - u.balance) + " credits short for this clip. Generate shows the packs; the 2.5 Flash draft is about half the price."
        : "Credits are taken when the job starts and returned in full if it fails or gets blocked.";
    }
  }
  document.addEventListener("sd26:render", renderChrome);

  // ── Not open yet ───────────────────────────────────────────────────────
  function notOpenModal() {
    window.track("generate_intent", { source: "hero", model: state.mode === "image" ? "image" : state.model,
      resolution: state.mode === "image" ? state.imageResolution : state.resolution,
      duration: state.mode === "image" ? null : state.duration, ratio: state.ratio, refs: state.images.length });
    var missing = missingSetup();
    modal(
      "<h3>Generation isn't open yet</h3>" +
      "<p>Your shot is priced and ready — " + (state.mode === "image"
        ? "one Seedream image, free with a new account"
        : "<b>" + num(quote()) + " credits</b> on " + esc(modelName())) +
      " — but public accounts aren't connected, so there's nowhere for credits or free images to live yet.</p>" +
      (missing.length
        ? '<p class="hint">Still to connect: ' + esc(missing.join("; ")) +
          ". The moment those exist, this same button generates for real. Nothing here will pretend to render in the meantime.</p>" : "") +
      "<p>One email the day it opens? Nothing else, ever.</p>" +
      '<form id="emailForm" class="authform"><input id="email" type="email" placeholder="you@example.com" autocomplete="email">' +
      '<button class="btn" type="submit">Tell me when it opens</button></form>' +
      '<p class="hint" id="emailStatus" role="status"></p>' +
      '<div class="btnrow"><button class="btn small ghost" id="modalCopy" type="button">Copy my prompt instead</button>' +
      '<a class="btn small ghost" href="seedance-2-6-prompts/">Build it properly — free</a></div>');
    $("modalCopy").addEventListener("click", function () {
      window.copyText(prompt(), this);
      window.track("prompt_copy", { source: "not-open-modal", refs: state.images.length });
    });
    $("emailForm").addEventListener("submit", function (e) {
      e.preventDefault();
      var email = $("email").value.trim(), out = $("emailStatus");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { out.textContent = "That doesn't look like an email address."; return; }
      fetch("/api/event", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ event: "email_signup", page: location.pathname, email: email, source: "hero",
          model: state.mode === "image" ? "image" : state.model,
          resolution: state.mode === "image" ? state.imageResolution : state.resolution,
          duration: state.mode === "image" ? null : state.duration }) })
        .then(function (r) {
          out.textContent = r.ok ? "Got it — one email when generation opens, nothing else."
            : "That didn't go through, so no address was stored. Try again in a minute.";
          if (r.ok) $("email").value = "";
        }).catch(function () { out.textContent = "Couldn't reach the server, so nothing was stored."; });
    });
  }

  // ── Accounts, in place ─────────────────────────────────────────────────
  function authModal(tab) {
    var signup = tab !== "login";
    modal(
      "<h3>" + (signup ? "Five free images to start" : "Welcome back") + "</h3>" +
      "<p>" + (signup
        ? "An email and a password, no card. " + (pending === "image"
            ? "Your image runs as soon as the account exists."
            : "Video runs on credits — this clip is <b>" + num(quote()) + " credits</b>, and you'll see the packs before anything is charged.")
        : "Credits bought with this email will be waiting on the account.") + "</p>" +
      '<form id="authForm" class="auth-stack">' +
      '<input id="authEmail" type="email" placeholder="you@example.com" autocomplete="email" required>' +
      '<input id="authPassword" type="password" placeholder="Password, 10+ characters" autocomplete="' +
        (signup ? "new-password" : "current-password") + '" required>' +
      '<button class="btn" type="submit">' + (signup ? "Create account" : "Sign in") + "</button></form>" +
      '<p class="hint" id="authStatus" role="status"></p>' +
      (signup ? '<p class="hint">No reset link yet — there\'s no sending domain behind this site — so put the password in your password manager. Use the same email at checkout and credits land here.</p>' : "") +
      '<p class="hint">' + (signup ? "Already have an account?" : "New here?") +
      ' <button type="button" class="linklike" id="authSwitch">' + (signup ? "Sign in" : "Create one, five images free") + "</button></p>");
    $("authSwitch").addEventListener("click", function () { authModal(signup ? "login" : "signup"); });
    $("authForm").addEventListener("submit", function (e) {
      e.preventDefault();
      api("/api/auth", { action: signup ? "signup" : "login",
        email: $("authEmail").value, password: $("authPassword").value }).then(function (d) {
        if (d.error) { $("authStatus").textContent = d.message; return; }
        me.user = d.user; closeModal(); renderChrome(); loadHistory();
        var go = pending; pending = null;
        if (go) proceed(go);          // finish what they originally asked for
      });
    });
  }

  // ── Packs, in place ────────────────────────────────────────────────────
  function packsModal(needed, balance, what) {
    var links = (window.SITE_CONFIG && window.SITE_CONFIG.checkout) || {};
    modal(
      "<h3>" + num(needed - balance) + " credits short</h3>" +
      "<p>" + esc(what) + " costs <b>" + num(needed) + " credits</b> and your balance is " + num(balance) +
      ". Packs are one-time, credits never expire, and failures come back.</p>" +
      '<div class="modal-packs">' + P.packs.map(function (pack) {
        var url = String(links[pack.id] || "");
        var covers = pack.credits + balance >= needed;
        var clips = state.mode === "image" ? Math.floor(pack.credits / 5) + " images"
          : Math.floor(pack.credits / quote()) + " clips like this one";
        return '<div class="modal-pack' + (covers ? "" : " short") + '">' +
          "<div><b>$" + pack.usd + "</b> · " + num(pack.credits) + " credits" +
          "<span>" + (covers ? clips : "doesn't cover this one") + "</span></div>" +
          (/^https:\/\//.test(url)
            ? '<button class="btn small" type="button" data-buy="' + pack.id + '">Buy — $' + pack.usd + "</button>"
            : '<button class="btn small ghost" type="button" data-buy="' + pack.id + '">Checkout not open</button>') +
          "</div>";
      }).join("") + "</div>" +
      '<p class="hint" id="packStatus">Credits land on ' + esc(me.user ? me.user.email : "your checkout email") +
      '. The 2.5 Flash draft is about half the flagship price if you\'d rather rehearse first. <a href="pricing/">Every rate</a></p>');
    $("modalRoot").querySelectorAll("[data-buy]").forEach(function (b) {
      b.addEventListener("click", function () {
        var id = b.dataset.buy, url = String(links[id] || "");
        window.track("generate_intent", { source: "hero-packs", pack: id,
          model: state.mode === "image" ? "image" : state.model,
          resolution: state.mode === "image" ? state.imageResolution : state.resolution,
          duration: state.mode === "image" ? null : state.duration });
        if (!/^https:\/\//.test(url)) {
          $("packStatus").textContent = "Checkout links aren't configured yet, so we won't take money we can't honour. Your account and free images are real; packs follow the payment store's approval.";
          return;
        }
        // Credits land on the checkout email, so pre-fill the signed-in one.
        location.href = url + (url.indexOf("?") < 0 ? "?" : "&") + "email=" + encodeURIComponent(me.user.email);
      });
    });
  }

  function confirmModal(title, body, actionLabel, run) {
    modal("<h3>" + esc(title) + "</h3><p>" + body + "</p>" +
      '<div class="btnrow"><button class="btn" id="confirmGo" type="button">' + esc(actionLabel) + "</button>" +
      '<button class="btn ghost" id="confirmNo" type="button">Not yet</button></div>');
    $("confirmNo").addEventListener("click", closeModal);
    $("confirmGo").addEventListener("click", function () { closeModal(); run(); });
  }

  // ── Stage: progress and results, where the example used to be ─────────
  function stage(html) { $("genStage").innerHTML = html; }
  function stageBusy(kind, started) {
    var s = Math.round((Date.now() - started) / 1000);
    stage('<div class="gen-busy"><div class="gen-spinner" aria-hidden="true"></div>' +
      "<b>" + (kind === "image" ? "Making your image" : "Rendering your clip") + "</b>" +
      "<p>" + s + "s so far. " + (kind === "image" ? "Images usually land in under a minute."
        : "Clips take one to five minutes, longer with references.") +
      " The result appears here" + (me.user ? " and stays in your history below" : "") + ".</p></div>");
  }
  function stageError(message, owner) {
    stage('<div class="gen-empty"><b>That didn\'t go through</b><p>' + esc(message) + "</p>" +
      (owner ? '<button class="btn small ghost" id="ownerAgain" type="button">Re-paste owner token</button>' : "") + "</div>");
    var b = $("ownerAgain"); if (b) b.addEventListener("click", ownerModal);
  }

  function uploadRefs(owner) {
    var urls = [];
    return state.images.reduce(function (chain, im, i) {
      return chain.then(function () {
        if (im.url) { urls.push(im.url); return; }
        stage('<div class="gen-busy"><div class="gen-spinner"></div><b>Uploading reference ' +
          (i + 1) + " of " + state.images.length + "</b><p>Only now, because you're generating with it.</p></div>");
        return api("/api/upload", { data: im.dataUri }, owner).then(function (d) {
          if (d.error) throw new Error(d.message);
          im.url = d.url; urls.push(d.url);
        });
      });
    }, Promise.resolve()).then(function () { return urls; });
  }

  function poll(job, kind, started, owner, delay) {
    stageBusy(kind, started);
    setTimeout(function () {
      api("/api/status?job=" + encodeURIComponent(job), null, owner).then(function (d) {
        if (d.status === "processing") {
          if (Date.now() - started > 20 * 60 * 1000) {
            busy = false; $("heroGenerate").disabled = false;
            return stageError("Still running after 20 minutes, which isn't normal. Don't submit it again — check your history in a while, and credits come back if it failed.");
          }
          return poll(job, kind, started, owner, kind === "image" ? 3000 : 6000);
        }
        busy = false; $("heroGenerate").disabled = false;
        if (d.status === "success") { showResult(d, owner); if (me.user) refreshAccount(); }
        else { stageError(d.message || "That job failed, and your credits are back.", owner); if (me.user) refreshAccount(); }
      }).catch(function () { poll(job, kind, started, owner, 6000); });
    }, delay || 1500);
  }

  function showResult(d, owner) {
    var meta = owner && (d.creditsCost != null || d.cost != null)
      ? '<p class="hint">Provider charged ' + esc(d.creditsCost != null ? d.creditsCost + " Credits" : "") +
        (d.cost != null ? " ($" + esc(d.cost) + ")" : "") + ".</p>" : "";
    if (d.imageURL) {
      stage('<div class="result gen-result"><img src="' + esc(d.imageURL) + '" alt="Your generated image">' +
        '<div class="btnrow"><a class="btn small" href="' + esc(d.imageURL) + '" download target="_blank" rel="noopener">Download</a>' +
        '<button class="btn small ghost" id="useRef" type="button">Use as @Image1 in a video</button></div>' +
        '<p class="hint">' + esc(d.note || "") + "</p>" + meta + "</div>");
      $("useRef").addEventListener("click", function () {
        fetch(d.imageURL).then(function (r) { return r.blob(); }).then(function (blob) {
          var reader = new FileReader();
          reader.onload = function () {
            state.images.unshift({ name: "seedream.png", dataUri: reader.result });
            state.mode = state.model;
            window.SD26.renderRefs(); window.SD26.render();
            $("heroPrompt").focus();
          };
          reader.readAsDataURL(blob);
        }).catch(function () { stageError("Couldn't pull that image back in. Download it and add it as a reference instead."); });
      });
      return;
    }
    stage('<div class="result gen-result">' + (d.hevc
      ? (d.lastFrameURL ? '<img src="' + esc(d.lastFrameURL) + '" alt="Last frame of your clip">' : "")
        + '<video controls playsinline preload="metadata" src="' + esc(d.videoURL) + '" hidden></video>'
      : '<video controls playsinline src="' + esc(d.videoURL) + '"></video>') +
      '<div class="btnrow"><a class="btn" href="' + esc(d.videoURL) + '" download target="_blank" rel="noopener">Download the clip</a>' +
      (d.hevc ? '<button class="btn ghost" id="tryPlay" type="button">Try playing it here</button>' : "") + "</div>" +
      '<p class="hint">' + esc(d.note || "") +
      (d.hevc ? ' For the web: <code>ffmpeg -i clip.mp4 -c:v libx264 -crf 20 -pix_fmt yuv420p -c:a copy clip-h264.mp4</code>' : "") +
      "</p>" + meta + "</div>");
    var t = $("tryPlay");
    if (t) t.addEventListener("click", function () {
      var v = $("genStage").querySelector("video"); v.hidden = false; v.play().catch(function () {});
    });
  }

  // ── Running jobs ───────────────────────────────────────────────────────
  function runImage(owner, allowPaid) {
    busy = true; $("heroGenerate").disabled = true;
    var started = Date.now(); stageBusy("image", started);
    api("/api/image", { prompt: prompt(), ratio: state.ratio, resolution: state.imageResolution,
      allowPaid: Boolean(allowPaid) }, owner).then(function (d) {
      if (d.error && d.needsConfirmation && !owner) {
        busy = false; $("heroGenerate").disabled = false;
        if ((me.user.balance || 0) >= P.images.creditsEach)
          confirmModal("Free images are done", esc(d.message), "Make it for 5 credits",
            function () { runImage(false, true); });
        else packsModal(P.images.creditsEach, d.balance || 0, "An image");
        return;
      }
      if (d.error) {
        busy = false; $("heroGenerate").disabled = false;
        if (!owner && d.credits != null && d._status === 402) return packsModal(d.credits, d.balance || 0, "An image");
        return stageError((d.message || "The image didn't go through.") +
          (owner ? " If that sounds like the public path answering, the token in this tab doesn't match Vercel's." : ""), owner);
      }
      if (me.user) {
        if (d.freeImagesLeft != null) me.user.freeImagesLeft = d.freeImagesLeft;
        if (d.balance != null) me.user.balance = d.balance;
        renderChrome();
      }
      poll(d.job, "image", started, owner);
    }).catch(function () { busy = false; $("heroGenerate").disabled = false; stageError("Couldn't reach the server. Nothing was charged.", owner); });
  }

  function runVideo(owner) {
    if (state.images.length && !(me.setup && me.setup.uploads) && !me.uploads) {
      return stageError("Reference-image storage (Vercel Blob) isn't connected yet, so references can't reach the provider. Remove them for a text-only clip, or connect Blob and try again. Nothing was charged.", owner);
    }
    busy = true; $("heroGenerate").disabled = true;
    var started = Date.now();
    (state.images.length ? uploadRefs(owner) : Promise.resolve([])).then(function (urls) {
      stageBusy("video", started);
      return api("/api/generate", { model: state.model, resolution: state.resolution, duration: state.duration,
        ratio: state.ratio, prompt: prompt(), referenceImages: urls, audio: state.audio }, owner);
    }).then(function (d) {
      if (d.error) {
        busy = false; $("heroGenerate").disabled = false;
        if (!owner && d._status === 402 && d.credits != null) return packsModal(d.credits, d.balance || 0, "This clip");
        return stageError((d.message || "The job didn't go through.") +
          (owner ? " If that sounds like the public path answering, the token in this tab doesn't match Vercel's." : ""), owner);
      }
      if (me.user && d.balance != null) { me.user.balance = d.balance; renderChrome(); }
      poll(d.job, "video", started, owner);
    }).catch(function (e) {
      busy = false; $("heroGenerate").disabled = false;
      stageError(e.message || "That didn't go through. Nothing was charged.", owner);
    });
  }

  function proceed(kind) {
    if (kind === "image") {
      if (me.user.freeImagesLeft > 0) return runImage(false, false);
      if (me.user.balance >= P.images.creditsEach)
        return confirmModal("5 credits for this image",
          "Your free images are used. Balance " + num(me.user.balance) + ", " + num(me.user.balance - 5) + " after.",
          "Generate image", function () { runImage(false, true); });
      return packsModal(P.images.creditsEach, me.user.balance, "An image");
    }
    var q = quote();
    if (me.user.balance < q) return packsModal(q, me.user.balance, "This " + state.duration + "s " + modelName() + " clip");
    confirmModal(num(q) + " credits for this clip",
      esc(modelName()) + " · " + state.resolution.replace("4k", "4K") + " · " + state.duration + "s · " + state.ratio +
      (state.images.length ? " · " + state.images.length + " reference(s)" : "") +
      ". Balance " + num(me.user.balance) + " now, " + num(me.user.balance - q) +
      " after. A failure or a blocked prompt brings every credit back; a clip that succeeds but isn't to your taste is charged, because the provider billed us.",
      "Generate video", function () { runVideo(false); });
  }

  $("heroGenerate").addEventListener("click", function () {
    if (busy) return;
    if (!prompt()) {
      $("heroPrompt").focus();
      $("genNote").textContent = state.mode === "image"
        ? "Describe the image first. A character or a product is the useful thing to make."
        : "Write a prompt first — picture and sound together. The builder below writes a better one than a blank box.";
      return;
    }
    var kind = state.mode === "image" ? "image" : "video";
    if (isOwnerMode()) {
      if (kind === "image") return runImage(true, false);   // the test he asked for, no ceremony
      return confirmModal("Owner test — real provider money",
        esc(modelName()) + " · " + state.resolution.replace("4k", "4K") + " · " + state.duration +
        "s, about $" + (P.apimartCostUSD(state.model, state.resolution, state.duration) || 0).toFixed(2) +
        " of APIMart balance. Failures are refunded upstream.",
        "Generate for real", function () { runVideo(true); });
    }
    if (!me.publicGeneration) return notOpenModal();
    if (!me.user) { pending = kind; return authModal("signup"); }
    proceed(kind);
  });

  var tryImage = $("genTryImage");
  if (tryImage) tryImage.addEventListener("click", function () {
    state.mode = "image"; window.SD26.render(); $("heroPrompt").focus();
  });

  // ── History, under the generator ───────────────────────────────────────
  function loadHistory() {
    if (!me.user) return;
    api("/api/status?history=1").then(function (d) {
      if (!d.jobs || !d.jobs.length) { $("genHistory").innerHTML = ""; return; }
      $("genHistory").innerHTML = '<div class="gen-history"><h4>Your recent jobs</h4>' +
        d.jobs.slice(0, 8).map(function (j) {
          var what = j.kind === "image" ? "Image"
            : (j.model === "draft" ? "2.5 Flash" : "Seedance 2.6") + " " + j.resolution + " " + j.duration + "s";
          var link = j.videoURL || j.imageURL;
          return '<div class="jobrow"><span><b>' + esc(what) + "</b> · " +
            (j.free ? "free" : j.credits + " credits") + " · " + esc(j.status) +
            (j.refunded ? " · refunded" : "") + '<br><span class="hint">' + esc((j.prompt || "").slice(0, 110)) + "</span></span>" +
            (link ? '<a class="btn small ghost" href="' + esc(link) + '" target="_blank" rel="noopener">Download</a>' : "") + "</div>";
        }).join("") +
        '<p class="hint">Records stay 90 days; provider file links expire much sooner, so download what you want to keep.</p></div>';
    });
  }
  function refreshAccount() {
    api("/api/auth").then(function (d) { me = d; renderChrome(); loadHistory(); });
  }

  // ── Owner entry: ?owner=1 or the small footer link, never advertised ───
  function ownerModal() {
    modal(
      "<h3>Owner test</h3>" +
      "<p>Paste the token you put in Vercel as <code>OWNER_TEST_TOKEN</code>. It stays in this tab's session storage and travels in a header — never the URL, never the server's logs. With it here, the homepage generator runs real jobs before the database exists.</p>" +
      '<form id="ownerForm" class="auth-stack">' +
      '<input id="ownerTok" type="password" placeholder="Owner token" autocomplete="off">' +
      '<button class="btn" type="submit">Use it in this tab</button></form>' +
      '<p class="hint" id="ownerStatus"></p>' +
      '<p class="hint">Already pasted it on <a href="owner/">/owner/</a> in this same tab? Then it\'s already here — close this and generate.</p>');
    $("ownerForm").addEventListener("submit", function (e) {
      e.preventDefault();
      var t = $("ownerTok").value.trim();
      if (t.length < 24) { $("ownerStatus").textContent = "That looks too short — the server wants at least 24 characters."; return; }
      try { sessionStorage.setItem(OWNER_KEY, t); } catch (err) {}
      closeModal(); renderChrome(); $("heroPrompt").focus();
    });
  }
  if (/[?&]owner=1\b/.test(location.search) && !isOwnerMode()) ownerModal();
  document.querySelectorAll(".ownerlink").forEach(function (a) {
    a.addEventListener("click", function (e) {
      e.preventDefault();
      document.getElementById("generator").scrollIntoView({ behavior: "smooth" });
      if (!isOwnerMode()) ownerModal();
    });
  });

  api("/api/auth").then(function (d) {
    me = d; renderChrome(); loadHistory();
    if (me.publicGeneration) {
      var faq = $("faqCanGenerate");
      if (faq) faq.textContent = "Yes — the generator is the first thing on this page. Five Seedream images are free with an account, video runs on credits that never expire, and the exact price is on the button before anything is charged.";
    }
  }).catch(function () { renderChrome(); });
  renderChrome();
})();
