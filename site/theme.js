// The light and dark toggle. Loaded in <head> so a chosen theme applies before the page paints. The choice is the only
// thing this site stores, in localStorage; if storage is blocked the toggle still works for the page.
(function () {
  var root = document.documentElement, key = "pfp-theme";
  try { var t = localStorage.getItem(key); if (t === "light" || t === "dark") root.dataset.theme = t; } catch (e) {}
  document.addEventListener("DOMContentLoaded", function () {
    var btn = document.getElementById("theme");
    if (!btn) return;
    function cur() { return root.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"); }
    function label() { btn.textContent = cur() === "dark" ? "Light" : "Dark"; }
    label();
    btn.addEventListener("click", function () {
      root.dataset.theme = cur() === "dark" ? "light" : "dark";
      try { localStorage.setItem(key, root.dataset.theme); } catch (e) {}
      label();
    });
  });
})();
