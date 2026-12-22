// What the Generate button in the first screen actually does.
//
// A guest gets one free image, for real, with no account — that endpoint
// needs no database, so there's no reason to make anybody read about our
// infrastructure first. When the free image is used, or when they ask for
// video without credits, they see credit packs. That's the whole flow a
// visitor meets.
//
// Behind it, unchanged: accounts and the credit ledger switch on with the
// store, checkout links arrive with the payment store's approval, and the
// owner can run real jobs with a token in this tab. Prices come from
// pricing.js and the server recomputes them; nothing here about money is
// believed. The generator itself carries no model names and almost no
// words — the owner asked for Image, Video and a button, and he was right.
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var L = window.L || function (en) { return en; };
  if (!$("heroGenerate") || !window.SD26) return;
  var state = window.SD26.state;
  var P = window.PRICING;
  var me = { publicGeneration: false, uploads: false, user: null, setup: null };
  var busy = false;
  var freeAvailable = true;   // corrected by GET /api/free-image on load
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
      '<button class="modal-x" id="modalX" type="button" aria-label="' + L("Close", "ปิด") + '">×</button>' + html + "</div></div>";
    $("modalX").addEventListener("click", closeModal);
    $("modalBack").addEventListener("click", function (e) { if (e.target === this) closeModal(); });
    var first = $("modalRoot").querySelector("input,button:not(.modal-x)");
    if (first) first.focus();
  }
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeModal(); });

  // ── Chrome: a price, and a balance if there is one ────────────────────
  function renderChrome() {
    var account = $("genAccount");
    $("genNote").textContent = "";
    if (state.mode === "image" && !isOwnerMode())
      $("genPrice").textContent = me.user
        ? (me.user.freeImagesLeft > 0 ? L("Free", "ฟรี") : P.images.creditsEach + L(" credits", " เครดิต"))
        : (freeAvailable ? L("Free", "ฟรี") : P.images.creditsEach + L(" credits", " เครดิต"));
    if (isOwnerMode()) {
      account.innerHTML = L('Owner test · <button type="button" class="linklike" id="ownerOff">off</button>',
        'ทดสอบเจ้าของ · <button type="button" class="linklike" id="ownerOff">ปิด</button>');
      $("ownerOff").addEventListener("click", function () {
        try { sessionStorage.removeItem(OWNER_KEY); } catch (e) {}
        renderChrome();
      });
      return;
    }
    if (!me.user) { account.textContent = ""; return; }
    account.innerHTML = "<b>" + num(me.user.balance) + "</b>" + L(" credits", " เครดิต") +
      L(' · <button type="button" class="linklike" id="genSignOut">sign out</button>',
        ' · <button type="button" class="linklike" id="genSignOut">ออกจากระบบ</button>');
    $("genSignOut").addEventListener("click", function () {
      api("/api/auth", { action: "logout" }).then(function () { me.user = null; renderChrome(); $("genHistory").innerHTML = ""; });
    });
  }
  document.addEventListener("sd26:render", renderChrome);

  // ── Accounts, in place ─────────────────────────────────────────────────
  function authModal(tab) {
    var signup = tab !== "login";
    modal(
      "<h3>" + (signup ? L("Create your account", "สร้างบัญชี") : L("Welcome back", "ยินดีต้อนรับกลับ")) + "</h3>" +
      "<p>" + (signup
        ? L("An email and a password, so credits have somewhere to land.", "ใช้อีเมลและรหัสผ่าน เพื่อให้เครดิตมีที่ลง")
        : L("Credits bought with this email will be waiting on the account.", "เครดิตที่ซื้อด้วยอีเมลนี้จะรออยู่ในบัญชี")) + "</p>" +
      '<form id="authForm" class="auth-stack">' +
      '<input id="authEmail" type="email" placeholder="you@example.com" autocomplete="email" required>' +
      '<input id="authPassword" type="password" placeholder="' + L("Password, 10+ characters", "รหัสผ่าน อย่างน้อย 10 ตัว") + '" autocomplete="' +
        (signup ? "new-password" : "current-password") + '" required>' +
      '<button class="btn" type="submit">' + (signup ? L("Create account", "สร้างบัญชี") : L("Sign in", "เข้าสู่ระบบ")) + "</button></form>" +
      '<p class="hint" id="authStatus" role="status"></p>' +
      (signup ? L('<p class="hint">No reset link yet — there\'s no sending domain behind this site — so put the password in your password manager. Use the same email at checkout and credits land here.</p>',
        '<p class="hint">ยังไม่มีลิงก์รีเซ็ต เพราะเว็บนี้ยังไม่มีโดเมนส่งเมล — เก็บรหัสผ่านไว้ในตัวจัดการรหัสผ่าน ใช้อีเมลเดียวกันตอนชำระเงิน แล้วเครดิตจะเข้าบัญชีนี้</p>') : "") +
      '<p class="hint">' + (signup ? L("Already have an account?", "มีบัญชีแล้ว?") : L("New here?", "เพิ่งมาที่นี่?")) +
      ' <button type="button" class="linklike" id="authSwitch">' + (signup ? L("Sign in", "เข้าสู่ระบบ") : L("Create one", "สร้างบัญชี")) + "</button></p>");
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

  // ── Packs ──────────────────────────────────────────────────────────────
  // The only thing standing between a visitor and more generation. Clean:
  // three packs, one line of context, nothing about how the site is built.
  function packsRows(needed, balance) {
    var links = (window.SITE_CONFIG && window.SITE_CONFIG.checkout) || {};
    return '<div class="modal-packs">' + P.packs.map(function (pack) {
      var covers = pack.credits + balance >= needed;
      var live = /^https:\/\//.test(String(links[pack.id] || ""));
      return '<div class="modal-pack' + (covers ? "" : " short") + '">' +
        "<div><b>$" + pack.usd + "</b> · " + num(pack.credits) + L(" credits", " เครดิต") +
        "<span>" + (covers ? L("credits never expire", "เครดิตไม่หมดอายุ") : L("doesn't cover this one", "ไม่พอสำหรับรายการนี้")) + "</span></div>" +
        '<button class="btn small" type="button" data-buy="' + pack.id + '">' + L("Buy", live ? "ซื้อ" : "แจ้งเมื่อเปิด") + "</button></div>";
    }).join("") + "</div>";
  }
  function bindPacks(root, needed, balance, what) {
    root.querySelectorAll("[data-buy]").forEach(function (b) {
      b.addEventListener("click", function () {
        var id = b.dataset.buy;
        var links = (window.SITE_CONFIG && window.SITE_CONFIG.checkout) || {};
        var url = String(links[id] || "");
        window.track("generate_intent", { source: "packs", pack: id,
          model: state.mode === "image" ? "image" : "video",
          resolution: state.mode === "image" ? state.imageResolution : state.resolution,
          duration: state.mode === "image" ? null : state.duration });
        if (/^https:\/\//.test(url)) {
          if (!me.user) { pending = state.mode === "image" ? "image" : "video"; return authModal("signup"); }
          location.href = url + (url.indexOf("?") < 0 ? "?" : "&") + "email=" + encodeURIComponent(me.user.email);
          return;
        }
        // Checkout isn't live yet. One short line and an email box — no
        // explanation of stores, reviews or databases.
        modal("<h3>" + L("Almost there", "ใกล้แล้ว") + "</h3><p>" +
          L("Checkout opens shortly. Leave your email and we'll tell you the moment you can buy credits.",
            "ระบบชำระเงินจะเปิดในไม่ช้า ฝากอีเมลไว้ แล้วเราจะแจ้งทันทีที่ซื้อเครดิตได้") + "</p>" +
          '<form id="emailForm" class="authform"><input id="email" type="email" placeholder="you@example.com" autocomplete="email">' +
          '<button class="btn" type="submit">' + L("Email me", "แจ้งทางอีเมล") + "</button></form>" +
          '<p class="hint" id="emailStatus" role="status"></p>');
        $("emailForm").addEventListener("submit", function (e) {
          e.preventDefault();
          var email = $("email").value.trim(), out = $("emailStatus");
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { out.textContent = L("That doesn't look like an email address.", "ดูไม่เหมือนที่อยู่อีเมล"); return; }
          fetch("/api/event", { method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ event: "email_signup", page: location.pathname, email: email,
              source: "packs-" + id }) })
            .then(function (r) {
              out.textContent = r.ok ? L("Done — one email when checkout opens.", "เรียบร้อย — จะส่งอีเมลฉบับเดียวเมื่อเปิดชำระเงิน")
                : L("That didn't go through. Try again in a minute.", "ส่งไม่สำเร็จ ลองอีกครั้งในอีกสักครู่");
              if (r.ok) $("email").value = "";
            }).catch(function () { out.textContent = L("Couldn't reach the server.", "ติดต่อเซิร์ฟเวอร์ไม่ได้"); });
        });
      });
    });
  }
  function packsModal(needed, balance, what) {
    modal("<h3>" + L("Add credits", "เติมเครดิต") + "</h3><p>" + esc(what) + L(" is <b>", " ใช้ <b>") + num(needed) + L(" credits</b>", " เครดิต</b>") +
      (balance ? L(" and you have ", " และคุณมี ") + num(balance) : "") + L(". One-time packs, no subscription.</p>", " แพ็กครั้งเดียว ไม่มีรายเดือน</p>") +
      packsRows(needed, balance) +
      L('<p class="hint"><a href="pricing/">All prices</a></p>', '<p class="hint"><a href="pricing/">ราคาทั้งหมด</a></p>'));
    bindPacks($("modalRoot"), needed, balance, what);
  }

  function confirmModal(title, body, actionLabel, run) {
    modal("<h3>" + esc(title) + "</h3><p>" + body + "</p>" +
      '<div class="btnrow"><button class="btn" id="confirmGo" type="button">' + esc(actionLabel) + "</button>" +
      '<button class="btn ghost" id="confirmNo" type="button">' + L("Not yet", "ยังไม่ทำ") + "</button></div>");
    $("confirmNo").addEventListener("click", closeModal);
    $("confirmGo").addEventListener("click", function () { closeModal(); run(); });
  }

  // ── Stage: progress and results, where the example used to be ─────────
  function stage(html) { $("genStage").innerHTML = html; }
  function stageBusy(kind, started) {
    var s = Math.round((Date.now() - started) / 1000);
    stage('<div class="gen-busy"><div class="gen-spinner" aria-hidden="true"></div>' +
      "<b>" + (kind === "image" ? L("Making your image", "กำลังสร้างภาพ") : L("Rendering your clip", "กำลังเรนเดอร์คลิป")) + "</b>" +
      "<p>" + s + L("s", " วินาที") + (kind === "image" ? "" : L(" · clips take a few minutes", " · คลิปใช้เวลาไม่กี่นาที")) + "</p></div>");
  }
  function stageError(message, owner) {
    stage('<div class="gen-empty"><b>' + L("That didn't go through", "รายการนี้ไม่สำเร็จ") + "</b><p>" + esc(message) + "</p>" +
      (owner ? '<button class="btn small ghost" id="ownerAgain" type="button">' + L("Re-paste owner token", "วางโทเคนเจ้าของอีกครั้ง") + "</button>" : "") + "</div>");
    var b = $("ownerAgain"); if (b) b.addEventListener("click", ownerModal);
  }

  function uploadRefs(owner) {
    var urls = [];
    return state.images.reduce(function (chain, im, i) {
      return chain.then(function () {
        if (im.url) { urls.push(im.url); return; }
        stage('<div class="gen-busy"><div class="gen-spinner"></div><b>' + L("Uploading reference ", "กำลังอัปโหลดภาพอ้างอิง ") +
          (i + 1) + L(" of ", " จาก ") + state.images.length + "</b><p>" +
          L("Only now, because you're generating with it.", "เพิ่งอัปโหลดตอนนี้ เพราะกำลังจะใช้สร้าง") + "</p></div>");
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
            return stageError(L("Still running after 20 minutes, which isn't normal. Don't submit it again — check your history in a while, and credits come back if it failed.",
              "ยังทำงานหลัง 20 นาที ซึ่งไม่ปกติ อย่าส่งซ้ำ — ดูประวัติอีกสักพัก และเครดิตจะคืนถ้างานล้มเหลว"));
          }
          return poll(job, kind, started, owner, kind === "image" ? 3000 : 6000);
        }
        busy = false; $("heroGenerate").disabled = false;
        if (d.status === "success") { showResult(d, owner); if (me.user) refreshAccount(); }
        else { stageError(d.message || L("That job failed, and your credits are back.", "งานนี้ล้มเหลว และเครดิตคืนแล้ว"), owner); if (me.user) refreshAccount(); }
      }).catch(function () { poll(job, kind, started, owner, 6000); });
    }, delay || 1500);
  }

  function showResult(d, owner) {
    var meta = owner && (d.creditsCost != null || d.cost != null)
      ? '<p class="hint">' + L("Provider charged ", "ผู้ให้บริการคิด ") + esc(d.creditsCost != null ? d.creditsCost + " Credits" : "") +
        (d.cost != null ? " ($" + esc(d.cost) + ")" : "") + ".</p>" : "";
    if (d.imageURL) {
      stage('<div class="result gen-result"><img src="' + esc(d.imageURL) + '" alt="' + L("Your generated image", "ภาพที่สร้างแล้ว") + '">' +
        '<div class="btnrow"><a class="btn small" href="' + esc(d.imageURL) + '" download target="_blank" rel="noopener">' + L("Download", "ดาวน์โหลด") + "</a>" +
        '<button class="btn small ghost" id="useRef" type="button">' + L("Use in a video", "ใช้ในวิดีโอ") + "</button></div>" +
        '<p class="hint">' + esc(d.note || "") + "</p>" + meta +
        (owner || me.user ? "" : '<div class="gen-keepgoing"><b>' + L("Keep going", "ทำต่อ") + "</b>" +
          packsRows(quote(), 0) + "</div>") + "</div>");
      if (!owner && !me.user) bindPacks($("genStage"), quote(), 0, L("A video like the one set up here", "วิดีโอแบบที่ตั้งไว้ที่นี่"));
      $("useRef").addEventListener("click", function () {
        fetch(d.imageURL).then(function (r) { return r.blob(); }).then(function (blob) {
          var reader = new FileReader();
          reader.onload = function () {
            state.images.unshift({ name: "image.png", dataUri: reader.result });
            state.mode = state.model;
            window.SD26.renderRefs(); window.SD26.render();
            $("heroPrompt").focus();
          };
          reader.readAsDataURL(blob);
        }).catch(function () { stageError(L("Couldn't pull that image back in. Download it and add it as a reference instead.",
          "ดึงภาพกลับมาไม่ได้ ดาวน์โหลดแล้วเพิ่มเป็นภาพอ้างอิงแทน")); });
      });
      return;
    }
    stage('<div class="result gen-result">' + (d.hevc
      ? (d.lastFrameURL ? '<img src="' + esc(d.lastFrameURL) + '" alt="' + L("Last frame of your clip", "เฟรมสุดท้ายของคลิป") + '">' : "")
        + '<video controls playsinline preload="metadata" src="' + esc(d.videoURL) + '" hidden></video>'
      : '<video controls playsinline src="' + esc(d.videoURL) + '"></video>') +
      '<div class="btnrow"><a class="btn" href="' + esc(d.videoURL) + '" download target="_blank" rel="noopener">' + L("Download the clip", "ดาวน์โหลดคลิป") + "</a>" +
      (d.hevc ? '<button class="btn ghost" id="tryPlay" type="button">' + L("Try playing it here", "ลองเล่นที่นี่") + "</button>" : "") + "</div>" +
      '<p class="hint">' + esc(d.note || "") +
      (d.hevc ? L(' For the web: <code>ffmpeg -i clip.mp4 -c:v libx264 -crf 20 -pix_fmt yuv420p -c:a copy clip-h264.mp4</code>',
        ' สำหรับเว็บ: <code>ffmpeg -i clip.mp4 -c:v libx264 -crf 20 -pix_fmt yuv420p -c:a copy clip-h264.mp4</code>') : "") +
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
    if (!owner && !me.user) {
      // The guest's one free image. Real job, no account.
      api("/api/free-image", { prompt: prompt(), ratio: state.ratio, resolution: state.imageResolution })
        .then(function (d) {
          if (d.error) {
            busy = false; $("heroGenerate").disabled = false;
            if (d.freeUsed || d._status === 402) {
              freeAvailable = false; renderChrome();
              stage('<div class="gen-empty"><b>' + esc(d.message || L("That was your free image.", "นั่นคือภาพฟรีของคุณแล้ว")) + "</b></div>");
              return packsModal(P.images.creditsEach, 0, L("Another image", "ภาพอีกภาพ"));
            }
            return stageError(d.message || L("The image didn't go through.", "สร้างภาพไม่สำเร็จ"));
          }
          freeAvailable = false;
          poll(d.job, "image", started, false);
        }).catch(function () { busy = false; $("heroGenerate").disabled = false; stageError(L("Couldn't reach the server.", "ติดต่อเซิร์ฟเวอร์ไม่ได้")); });
      return;
    }
    api("/api/image", { prompt: prompt(), ratio: state.ratio, resolution: state.imageResolution,
      allowPaid: Boolean(allowPaid) }, owner).then(function (d) {
      if (d.error && d.needsConfirmation && !owner) {
        busy = false; $("heroGenerate").disabled = false;
        if ((me.user.balance || 0) >= P.images.creditsEach)
          confirmModal(L("Your free image is used", "ใช้ภาพฟรีไปแล้ว"), esc(d.message), L("Make it for 5 credits", "สร้างด้วย 5 เครดิต"),
            function () { runImage(false, true); });
        else packsModal(P.images.creditsEach, d.balance || 0, L("An image", "ภาพหนึ่งภาพ"));
        return;
      }
      if (d.error) {
        busy = false; $("heroGenerate").disabled = false;
        if (!owner && d.credits != null && d._status === 402) return packsModal(d.credits, d.balance || 0, L("An image", "ภาพหนึ่งภาพ"));
        return stageError((d.message || L("The image didn't go through.", "สร้างภาพไม่สำเร็จ")) +
          (owner ? " If that sounds like the public path answering, the token in this tab doesn't match Vercel's." : ""), owner);
      }
      if (me.user) {
        if (d.freeImagesLeft != null) me.user.freeImagesLeft = d.freeImagesLeft;
        if (d.balance != null) me.user.balance = d.balance;
        renderChrome();
      }
      poll(d.job, "image", started, owner);
    }).catch(function () { busy = false; $("heroGenerate").disabled = false; stageError(L("Couldn't reach the server. Nothing was charged.", "ติดต่อเซิร์ฟเวอร์ไม่ได้ ยังไม่มีการตัดเครดิต"), owner); });
  }

  function runVideo(owner) {
    if (state.images.length && !(me.setup && me.setup.uploads) && !me.uploads) {
      return stageError(L("Reference uploads aren't connected yet. Remove them for a text-only clip. Nothing was charged.",
        "ยังเชื่อมการอัปโหลดภาพอ้างอิงไม่ได้ ลบออกเพื่อสร้างคลิปจากข้อความอย่างเดียว ยังไม่มีการตัดเครดิต"), owner);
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
        if (!owner && d._status === 402 && d.credits != null) return packsModal(d.credits, d.balance || 0, L("This clip", "คลิปนี้"));
        return stageError((d.message || L("The job didn't go through.", "งานนี้ไม่สำเร็จ")) +
          (owner ? " If that sounds like the public path answering, the token in this tab doesn't match Vercel's." : ""), owner);
      }
      if (me.user && d.balance != null) { me.user.balance = d.balance; renderChrome(); }
      poll(d.job, "video", started, owner);
    }).catch(function (e) {
      busy = false; $("heroGenerate").disabled = false;
      stageError(e.message || L("That didn't go through. Nothing was charged.", "รายการนี้ไม่สำเร็จ ยังไม่มีการตัดเครดิต"), owner);
    });
  }

  function proceed(kind) {
    if (kind === "image") {
      if (me.user.freeImagesLeft > 0) return runImage(false, false);
      if (me.user.balance >= P.images.creditsEach)
        return confirmModal(L("5 credits for this image", "5 เครดิตสำหรับภาพนี้"),
          L("Balance ", "ยอดคงเหลือ ") + num(me.user.balance) + L(", ", " และ ") + num(me.user.balance - 5) + L(" after.", " หลังสร้าง"),
          L("Generate", "สร้าง"), function () { runImage(false, true); });
      return packsModal(P.images.creditsEach, me.user.balance, L("An image", "ภาพหนึ่งภาพ"));
    }
    var q = quote();
    if (me.user.balance < q) return packsModal(q, me.user.balance, L("This " + state.duration + "s video", "วิดีโอ " + state.duration + " วินาทีนี้"));
    confirmModal(num(q) + L(" credits for this clip", " เครดิตสำหรับคลิปนี้"),
      state.resolution.replace("4k", "4K") + " · " + state.duration + L("s · ", " วินาที · ") + state.ratio +
      (state.images.length ? " · " + state.images.length + L(" reference(s)", " ภาพอ้างอิง") : "") +
      L(". Balance ", " ยอดคงเหลือ ") + num(me.user.balance) + L(" now, ", " ตอนนี้ ") + num(me.user.balance - q) +
      L(" after. A failure or a blocked prompt brings every credit back; a clip that succeeds but isn't to your taste is charged, because the provider billed us.",
        " หลังสร้าง ถ้าล้มเหลวหรือพรอมต์ถูกบล็อก เครดิตคืนทั้งหมด คลิปที่สำเร็จแต่ไม่ถูกใจยังถูกคิด เพราะผู้ให้บริการคิดเงินเราแล้ว"),
      L("Generate", "สร้าง"), function () { runVideo(false); });
  }

  $("heroGenerate").addEventListener("click", function () {
    if (busy) return;
    if (!prompt()) {
      $("heroPrompt").focus();
      $("genNote").textContent = L("Write a prompt first.", "เขียนพรอมต์ก่อน");
      return;
    }
    var kind = state.mode === "image" ? "image" : "video";
    if (isOwnerMode()) {
      if (kind === "image") return runImage(true, false);   // the test he asked for, no ceremony
      return confirmModal("Owner test — real provider money",
        state.resolution.replace("4k", "4K") + " · " + state.duration +
        "s, about $" + (P.apimartCostUSD(state.model, state.resolution, state.duration) || 0).toFixed(2) +
        " of APIMart balance. Failures are refunded upstream.",
        "Generate for real", function () { runVideo(true); });
    }
    if (!me.user) {
      // Guests: one free image runs for real; anything paid shows packs.
      if (kind === "image" && freeAvailable) return runImage(false, false);
      if (kind === "image") return packsModal(P.images.creditsEach, 0, L("Another image", "ภาพอีกภาพ"));
      return packsModal(quote(), 0, L("This " + state.duration + "s video", "วิดีโอ " + state.duration + " วินาทีนี้"));
    }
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
      $("genHistory").innerHTML = '<div class="gen-history"><h4>' + L("Your recent jobs", "งานล่าสุดของคุณ") + "</h4>" +
        d.jobs.slice(0, 8).map(function (j) {
          var what = j.kind === "image" ? L("Image", "ภาพ")
            : L("Video ", "วิดีโอ ") + j.resolution + " " + j.duration + L("s", " วินาที");
          var link = j.videoURL || j.imageURL;
          return '<div class="jobrow"><span><b>' + esc(what) + "</b> · " +
            (j.free ? L("free", "ฟรี") : j.credits + L(" credits", " เครดิต")) + " · " + esc(j.status) +
            (j.refunded ? L(" · refunded", " · คืนเครดิตแล้ว") : "") + '<br><span class="hint">' + esc((j.prompt || "").slice(0, 110)) + "</span></span>" +
            (link ? '<a class="btn small ghost" href="' + esc(link) + '" target="_blank" rel="noopener">' + L("Download", "ดาวน์โหลด") + "</a>" : "") + "</div>";
        }).join("") +
        L('<p class="hint">Records stay 90 days; provider file links expire much sooner, so download what you want to keep.</p></div>',
          '<p class="hint">เก็บบันทึก 90 วัน ลิงก์ไฟล์ของผู้ให้บริการหมดอายุเร็วกว่านั้น ดาวน์โหลดสิ่งที่ต้องการเก็บไว้</p></div>');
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

  }).catch(function () { renderChrome(); });
  api("/api/free-image").then(function (d) {
    if (typeof d.freeAvailable === "boolean") freeAvailable = d.freeAvailable;
    renderChrome();
  }).catch(function () {});
  renderChrome();
})();
