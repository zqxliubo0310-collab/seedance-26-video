// Shared clipboard helper with a fallback for non-secure contexts.
// L() returns Thai copy on /th/ pages (html lang="th") and English elsewhere.
window.L = function (en, th) {
  return document.documentElement.lang === "th" ? th : en;
};
window.copyText = function (text, btn) {
  var done = function () {
    if (!btn) return;
    var old = btn.textContent;
    btn.textContent = window.L("Copied ✓", "คัดลอกแล้ว ✓");
    setTimeout(function () { btn.textContent = old; }, 1600);
  };
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(text).then(done, function () { fallback(); });
  } else fallback();
  function fallback() {
    var t = document.createElement("textarea");
    t.value = text; t.style.position = "fixed"; t.style.opacity = "0";
    document.body.appendChild(t); t.select();
    try { document.execCommand("copy"); done(); } catch (e) { /* leave text selectable */ }
    t.remove();
  }
};
