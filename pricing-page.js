// Pricing page: the estimator, and checkout buttons that tell the truth.
//
// Structure notes, from reading the sites that already sell this model
// (21 Dec 2026): Seedance26.site puts "about how many 5-second videos"
// inside each pack card and keeps its rate table open, with a 5s dollar
// figure in every cell. OpenClips translates every card into finished
// videos, publishes a pay-as-you-go $/second column, and offers a
// calculator that prices your actual usage. AiWings and Melies show rates
// per second plus typical clips, which is what stops a credit table feeling
// like a trap. ElevenLabs, by contrast, publishes no price per model at
// all — "up to 211 seconds" a plan, real cost only inside the app. We took
// the first three and deliberately not the last: opacity works when you
// already have the brand, and the exact-cost-on-the-button promise that
// every one of them makes is only believable if the rates are public too.
//
// Checkout: config.js holds a Waffo link per pack and they're empty until
// the store is approved, real jobs have confirmed costs, and the ledger can
// deliver credits. An empty link renders the honest state — the button says
// "Tell me when it opens", counts generate_intent, and offers the email
// list. There is no state in which this page shows a buy button that 404s
// or takes money we can't honour.
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var L = window.L || function (en) { return en; };
  var P = window.PRICING;
  var state = { model: "flagship", resolution: "720p", duration: 5 };
  var chosenPack = "";

  function seg(id, key) {
    var box = $(id);
    box.addEventListener("click", function (e) {
      var b = e.target.closest("button[data-v]");
      if (!b || b.disabled) return;
      state[key] = b.dataset.v;
      render();
    });
  }
  seg("pRes", "resolution");
  $("pDuration").addEventListener("input", function () { state.duration = Number(this.value); render(); });

  function press(id, value) {
    $(id).querySelectorAll("button").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.dataset.v === value));
    });
  }
  function money(n) { return "$" + n.toFixed(2); }

  function render() {
    // Video is Seedance 2.6 only. Hide resolutions the model doesn't sell
    // rather than quoting what the server refuses.
    var sold = P.creditsPerSecond[state.model];
    if (!(state.resolution in sold)) state.resolution = "720p";
    $("pRes").querySelectorAll("button").forEach(function (b) { b.hidden = !(b.dataset.v in sold); });
    var limits = P.limitsFor(state.model, state.resolution);
    var slider = $("pDuration");
    slider.min = limits[0]; slider.max = limits[1];
    state.duration = Math.min(Math.max(state.duration, limits[0]), limits[1]);
    slider.value = state.duration;
    press("pRes", state.resolution);
    $("pDurationOut").textContent = state.duration + L(" seconds", " วินาที");
    $("pLimit").textContent = limits[1] < P.duration.max
      ? L("We sell this up to " + limits[1] + "s. The model goes to 30s — one chargeback on a clip that expensive hurts more than the sale helps, so split the scene or drop to 720p.",
        "ที่นี่ขายได้สูงสุด " + limits[1] + " วินาที โมเดลทำได้ถึง 30 วินาที — คลิปแพงขนาดนั้นถ้าถูก chargeback จะเสียมากกว่าที่ได้ จึงควรตัดฉากหรือลดเป็น 720p")
      : L("The full 4–30 seconds, native audio included.", "ครบ 4–30 วินาที รวมเสียงในตัว");
    var credits = P.quote(state.model, state.resolution, state.duration);
    $("pCredits").innerHTML = credits.toLocaleString("en-US") + L(" <small>credits</small>", " <small>เครดิต</small>");
    $("pDollars").textContent = money(P.usdEquivalent(credits, "starter")) + L(" on the $5 pack, ", " จากแพ็ก $5, ") +
      money(P.usdEquivalent(credits, "studio")) + L(" on the $39 pack. Three takes is ", " จากแพ็ก $39 สามเทคคือ ") +
      (credits * 3).toLocaleString("en-US") + L(" credits, and three takes is usually the honest budget.",
        " เครดิต และสามเทคคือบที่ตรงไปตรงมา");
    $("pPacks").innerHTML = P.packs.map(function (pack) {
      var n = Math.floor(pack.credits / credits);
      return "<b>$" + pack.usd + "</b> " + (n ? L("covers ", "ครอบคลุม ") + n + (n === 1 ? L(" clip like this", " คลิปแบบนี้") : L(" clips like this", " คลิปแบบนี้"))
        : L("doesn't cover one — this clip needs a bigger pack", "ไม่พอสำหรับหนึ่งคลิป — คลิปนี้ต้องใช้แพ็กที่ใหญ่กว่า"));
    }).join("<br>");
  }
  render();

  // ── Checkout, or the honest version of it ───────────────────────────────
  var links = (window.SITE_CONFIG && window.SITE_CONFIG.checkout) || {};
  document.querySelectorAll("[data-checkout]").forEach(function (btn) {
    var id = btn.dataset.checkout;
    var pack = P.packs.filter(function (x) { return x.id === id; })[0];
    var url = String(links[id] || "");
    if (/^https:\/\//.test(url)) {
      btn.textContent = L("Buy ", "ซื้อ ") + pack.credits.toLocaleString("en-US") + L(" credits — $", " เครดิต — $") + pack.usd;
      btn.addEventListener("click", function () {
        window.track("generate_intent", { source: "pricing-checkout", pack: id });
        // Credits land on the checkout email, so pre-fill the signed-in one.
        // Waffo's purchase links take ?email= for exactly this; typing a
        // different address there would strand the pack on another account.
        fetch("/api/auth").then(function (r) { return r.json(); }).then(function (d) {
          var target = url;
          if (d.user && d.user.email)
            target += (url.indexOf("?") < 0 ? "?" : "&") + "email=" + encodeURIComponent(d.user.email);
          location.href = target;
        }).catch(function () { location.href = url; });
      });
      return;
    }
    btn.addEventListener("click", function () {
      chosenPack = id;
      window.track("generate_intent", { source: "pricing", pack: id,
        resolution: state.resolution, duration: state.duration, model: state.model });
      $("intentTitle").textContent = L("The $" + pack.usd + " pack isn't on sale yet.", "แพ็ก $" + pack.usd + " ยังไม่เปิดขาย");
      var p = $("intentPanel");
      p.hidden = false;
      p.scrollIntoView({ behavior: "smooth", block: "nearest" });
      $("email").focus();
    });
  });

  $("emailForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var email = $("email").value.trim();
    var out = $("emailStatus");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      out.textContent = L("That doesn't look like an email address.", "ดูไม่เหมือนที่อยู่อีเมล"); return;
    }
    fetch("/api/event", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event: "email_signup", page: location.pathname, email: email,
        source: "pricing", pack: chosenPack }) })
      .then(function (r) {
        out.textContent = r.ok
          ? L("Got it — one email the day generation and checkout open, nothing else.",
            "รับแล้ว — จะส่งอีเมลฉบับเดียวในวันที่เปิดสร้างและชำระเงิน ไม่มีอย่างอื่น")
          : L("That didn't go through, so no address was stored. Try again in a minute.",
            "ส่งไม่สำเร็จ จึงยังไม่ได้บันทึกที่อยู่ ลองอีกครั้งในอีกสักครู่");
        if (r.ok) $("email").value = "";
      })
      .catch(function () {
        out.textContent = L("Couldn't reach the server, so nothing was stored. If you're viewing a local copy, that's expected.",
          "ติดต่อเซิร์ฟเวอร์ไม่ได้ จึงยังไม่ได้บันทึก ถ้ากำลังเปิดสำเนาในเครื่อง นี่เป็นเรื่องปกติ");
      });
  });
})();
