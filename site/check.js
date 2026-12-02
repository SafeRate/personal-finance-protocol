// The integration check page. The domain form sends the domain to the API's checker. The files form checks pasted or
// dropped JSON in the browser, with /check-files.js (built from src/check/files.ts), loaded only when it's first used:
// nothing pasted or dropped leaves the page. No storage, no cookies.
(function () {
  var api = location.hostname.indexOf("staging.") === 0 ? "https://api-staging.personalfinanceprotocol.org" : "https://api.personalfinanceprotocol.org";
  var LABEL = { pass: "Pass", fail: "Fail", warn: "Warning", skip: "Skipped" };
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function item(c) {
    var li = el("li", "check-item check-" + (c.info ? "info" : c.status));
    li.append(el("span", "check-status", c.info ? (c.status === "pass" ? "Eligible" : "Sample") : LABEL[c.status]), el("strong", null, c.title), el("span", "check-detail", c.detail));
    return li;
  }
  function summary(s) { return s.pass + " passed, " + s.fail + " failed, " + s.warn + " warnings, " + s.skip + " skipped."; }

  // ---- a live domain
  var form = document.getElementById("check"), out = document.getElementById("check-result");
  if (form && out) form.addEventListener("submit", function (ev) {
    ev.preventDefault();
    var domain = document.getElementById("check-domain").value.trim();
    if (!domain) return;
    out.replaceChildren(el("p", "check-wait", "Checking " + domain + "…"));
    fetch(api + "/v1/check?domain=" + encodeURIComponent(domain), { headers: { accept: "application/json" } })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
      .then(function (r) {
        if (!r.ok) { out.replaceChildren(el("p", "check-error", r.body.error || "The check didn't run.")); return; }
        var list = el("ul", "check-list");
        r.body.checks.forEach(function (c) { list.append(item(c)); });
        out.replaceChildren(el("p", "check-summary", r.body.domain + ": " + summary(r.body.summary)), list);
      })
      .catch(function () { out.replaceChildren(el("p", "check-error", "The check couldn't reach the API. Try again in a moment.")); });
  });

  // ---- files, checked on the page
  var files = document.getElementById("check-files"), fout = document.getElementById("check-files-result");
  if (!files || !fout) return;
  var input = document.getElementById("check-file-input"), drop = document.getElementById("check-drop"), names = document.getElementById("check-file-list");
  var dropped = [];
  function chosen() { return dropped.concat(Array.prototype.slice.call(input.files || [])); }
  var clear = document.getElementById("check-files-clear");
  function showNames() {
    var all = chosen();
    names.replaceChildren.apply(names, all.map(function (f) { return el("li", null, f.name); }));
    if (clear) clear.hidden = all.length === 0;
  }
  // forget the chosen and dropped files, so another set can be checked without reloading the page
  if (clear) clear.addEventListener("click", function () { dropped = []; input.value = ""; showNames(); fout.replaceChildren(); });
  input.addEventListener("change", showNames);
  drop.addEventListener("dragover", function (ev) { ev.preventDefault(); drop.classList.add("check-drop-over"); });
  drop.addEventListener("dragleave", function () { drop.classList.remove("check-drop-over"); });
  drop.addEventListener("drop", function (ev) {
    ev.preventDefault(); drop.classList.remove("check-drop-over");
    Array.prototype.forEach.call(ev.dataTransfer.files || [], function (f) { dropped.push(f); });
    showNames();
  });
  // the checker, loaded from this site the first time it's needed
  var loading = null;
  function checker() {
    if (window.pfpVerifyFiles) return Promise.resolve(window.pfpVerifyFiles);
    if (!loading) loading = new Promise(function (ok, fail) {
      var s = document.createElement("script");
      s.src = "/check-files.js";
      s.onload = function () { window.pfpVerifyFiles ? ok(window.pfpVerifyFiles) : fail(new Error("not loaded")); };
      s.onerror = function () { loading = null; fail(new Error("not loaded")); };
      document.head.append(s);
    });
    return loading;
  }
  files.addEventListener("submit", function (ev) {
    ev.preventDefault();
    var text = document.getElementById("check-json").value.trim(), list = chosen();
    if (!text && !list.length) { fout.replaceChildren(el("p", "check-error", "Paste some JSON, or choose or drop a file.")); return; }
    fout.replaceChildren(el("p", "check-wait", "Checking, in this browser…"));
    var reads = list.map(function (f) { return f.text().then(function (t) { return { name: f.name, content: t }; }); });
    Promise.all([checker(), Promise.all(reads)]).then(function (got) {
      var docs = (text ? [{ name: "pasted JSON", content: text }] : []).concat(got[1]);
      var role = document.getElementById("check-role").value, r = got[0](docs, { role: role || undefined, regulatory: document.getElementById("check-regulatory").checked });
      var verdicts = el("ul", "check-list"), samples = el("ul", "check-list");
      r.checks.forEach(function (c) { (c.info ? samples : verdicts).append(item(c)); });
      var parts = [el("p", "check-summary", r.documents.length + " document" + (r.documents.length === 1 ? "" : "s") + ": " + summary(r.summary)), verdicts];
      if (samples.childNodes.length) parts.push(el("h4", "check-samples", "Sample screens, for information"), el("p", "check-wait", "Made-up anonymous shoppers, screened against each product. A sample never fails the check."), samples);
      fout.replaceChildren.apply(fout, parts);
    }).catch(function (e) { fout.replaceChildren(el("p", "check-error", e && e.message === "not loaded" ? "The checker didn't load. Reload the page and try again." : "The check stopped: " + (e && e.message || e))); });
  });
})();
