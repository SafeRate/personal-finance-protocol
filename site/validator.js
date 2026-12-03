// The record validator: checks a record the reader pastes against one of the published JSON Schemas. Each schema's
// check was compiled when the site was built and is loaded when it is chosen. Nothing the reader pastes leaves the page.
(function () {
  var schema = document.getElementById("v-schema"), record = document.getElementById("v-record"), out = document.getElementById("v-out");
  var check = document.getElementById("v-check"), example = document.getElementById("v-example");
  if (!schema || !record || !out) return;
  function esc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  function say(html) { out.innerHTML = html; }
  function withExample() { return schema.options[schema.selectedIndex].getAttribute("data-example") === "yes"; }
  function sync() { example.disabled = !withExample(); document.getElementById("v-example-why").hidden = withExample(); }

  example.addEventListener("click", function () {
    fetch("/validators/" + schema.value + ".example.json").then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.text(); })
      .then(function (text) { record.value = text; say('<p class="meta">The example is in the box. Change it and check it.</p>'); })
      .catch(function (e) { say('<p class="x-problem">The example could not be loaded: ' + esc(e.message) + ". Reload the page and try again.</p>"); });
  });
  schema.addEventListener("change", function () { sync(); say('<p class="meta">Paste a record, or use the example, then check it.</p>'); });
  check.addEventListener("click", function () {
    var value;
    if (!record.value.trim()) { say('<p class="x-problem">Paste a record first, or use the example.</p>'); return; }
    try { value = JSON.parse(record.value); } catch (e) { say('<p class="x-problem">This is not JSON: ' + esc(e.message) + "</p>"); return; }
    say('<p class="meta">Checking.</p>');
    import("/validators/" + schema.value + ".js").then(function (m) {
      var validate = m.default, name = esc(schema.options[schema.selectedIndex].textContent);
      if (validate(value)) { say('<p class="v-ok"><b>Valid.</b> This record passes the published JSON Schema for ' + name + ".</p>"); return; }
      var errors = validate.errors || [];
      say('<p class="x-problem"><b>Not valid.</b> ' + errors.length + (errors.length === 1 ? " problem" : " problems") + " against the published JSON Schema for " + name + '.</p><div class="table-wrap"><table class="used"><thead><tr><th>Where</th><th>What the validator says</th></tr></thead><tbody>'
        + errors.map(function (e) { return "<tr><td><code>" + esc(e.instancePath || "the record itself") + "</code></td><td>" + esc(e.message || "") + (e.params && e.params.allowedValues ? ": " + esc(e.params.allowedValues.join(", ")) : "") + "</td></tr>"; }).join("")
        + "</tbody></table></div>");
    }).catch(function (e) { say('<p class="x-problem">The check for this schema could not be loaded: ' + esc(e.message) + ". Reload the page and try again.</p>"); });
  });
  check.disabled = false;
  sync();
  say('<p class="meta">Paste a record, or use the example, then check it.</p>');
})();
