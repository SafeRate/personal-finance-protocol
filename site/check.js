// The integration check page: sends the domain to the API's checker and lists each result. No storage, no cookies.
(function () {
  var api = location.hostname.indexOf("staging.") === 0 ? "https://api-staging.personalfinanceprotocol.org" : "https://api.personalfinanceprotocol.org";
  var form = document.getElementById("check"), out = document.getElementById("check-result");
  if (!form || !out) return;
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  form.addEventListener("submit", function (ev) {
    ev.preventDefault();
    var domain = document.getElementById("check-domain").value.trim();
    if (!domain) return;
    out.replaceChildren(el("p", "check-wait", "Checking " + domain + "…"));
    fetch(api + "/v1/check?domain=" + encodeURIComponent(domain), { headers: { accept: "application/json" } })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
      .then(function (r) {
        if (!r.ok) { out.replaceChildren(el("p", "check-error", r.body.error || "The check didn't run.")); return; }
        var s = r.body.summary, list = el("ul", "check-list");
        r.body.checks.forEach(function (c) {
          var li = el("li", "check-item check-" + c.status);
          li.append(el("span", "check-status", { pass: "Pass", fail: "Fail", warn: "Warning", skip: "Skipped" }[c.status]), el("strong", null, c.title), el("span", "check-detail", c.detail));
          list.append(li);
        });
        out.replaceChildren(el("p", "check-summary", r.body.domain + ": " + s.pass + " passed, " + s.fail + " failed, " + s.warn + " warnings, " + s.skip + " skipped."), list);
      })
      .catch(function () { out.replaceChildren(el("p", "check-error", "The check couldn't reach the API. Try again in a moment.")); });
  });
})();
