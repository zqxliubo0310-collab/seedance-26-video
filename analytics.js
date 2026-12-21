// Demand-validation beacons — the actual reason this site exists.
//
// Four events, nothing else:
//   page_view       someone arrived
//   calculator_use  they changed resolution/duration/ratio (real intent to price a clip)
//   prompt_copy     they took a prompt away to run somewhere (strongest free signal)
//   generate_intent they pressed "Generate here" (they'd pay us if we let them)
//   email_signup    they left an address to be told when generation opens
//
// No cookies, no fingerprint, no personal data. The only personal field
// that ever travels is an email the visitor typed themselves, on that one
// event. Prompts are never sent — we count that a copy happened, not what
// was in it. Events land in the Vercel function logs; README explains how
// to read them and what counts as "worth funding the API".
(function () {
  "use strict";
  var sent = {};
  window.track = function (event, data, once) {
    if (once && sent[event]) return;
    sent[event] = true;
    var payload = JSON.stringify(Object.assign(
      { event: event, page: location.pathname, ts: new Date().toISOString() }, data || {}));
    try {
      if (navigator.sendBeacon &&
          navigator.sendBeacon("/api/event", new Blob([payload], { type: "application/json" }))) return;
    } catch (e) { /* fall through */ }
    fetch("/api/event", { method: "POST", headers: { "Content-Type": "application/json" },
      body: payload, keepalive: true }).catch(function () { /* analytics never breaks the tool */ });
  };
  window.track("page_view", { ref: document.referrer ? new URL(document.referrer).hostname : "" });
})();
