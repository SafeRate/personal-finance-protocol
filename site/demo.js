// Stepping through a demo, and choosing whose view of it to take. Without this script the page is the whole
// transcript, in order, with the ledger as it stands after the last step. With it, the reader moves one step at a time
// and the ledger follows. Nothing plays by itself. Nothing is stored: the view and the step are in the page's address.
(function () {
  var root = document.querySelector(".demo");
  if (!root || !root.querySelector(".stepper")) return;
  var steps = [].slice.call(root.querySelectorAll(".dstep")), total = steps.length;
  var bar = root.querySelector(".stepper"), count = bar.querySelector(".count");
  var prev = bar.querySelector('[data-go="prev"]'), next = bar.querySelector('[data-go="next"]'), all = bar.querySelector('[data-go="all"]');
  var views = [].slice.call(root.querySelectorAll(".viewas [data-view]")), viewNote = root.querySelector(".viewas-note");
  var when = document.getElementById("ledger-when");
  var cells = [].slice.call(root.querySelectorAll("[data-party][data-fact]")), lines = [].slice.call(root.querySelectorAll("[data-party-line]"));
  var knows = steps.map(function (el) { return JSON.parse(el.getAttribute("data-knows")); });
  var NOTES = { shopper: "The conversation, and each message in words. The JSON is one click away.", lender: "Only what reaches a company or comes from one.", developer: "Every step, with each message open in full." };
  var asked = /[?&]view=(shopper|lender|developer)\b/.exec(location.search), view = asked ? asked[1] : "shopper", cur = 0, showAll = false;
  // ?video=1 makes the page a frame of a video: only the current step, and nothing to click (scripts/build-videos.ts)
  var video = /[?&]video=1\b/.test(location.search);
  if (video) document.documentElement.className += " video" + (/[?&]json=1\b/.test(location.search) ? " video-json" : "");
  var m = /^#step-(\d+)$/.exec(location.hash);
  if (m) cur = Math.min(total, Math.max(1, Number(m[1]))) - 1;

  /** Whether a step belongs in the current view. A lender's view keeps what involves a company, and the router's own steps. */
  function inView(el) {
    if (view !== "lender") return true;
    var who = el.getAttribute("data-who") || "";
    return who.indexOf("provider") >= 0 || who === "router";
  }
  function shown() { return steps.filter(inView); }
  function words(items) { return items.length < 2 ? items.join("") : items.slice(0, -1).join(", ") + " and " + items[items.length - 1]; }
  function ledger(at) {
    var now = knows[at], before = at > 0 ? knows[at - 1] : {};
    cells.forEach(function (td) {
      var p = td.getAttribute("data-party"), f = td.getAttribute("data-fact");
      var k = (now[p] || []).indexOf(f) >= 0, was = (before[p] || []).indexOf(f) >= 0;
      td.textContent = k ? "Knows" : "Doesn't know";
      td.className = (k ? "yes" : "no") + (!showAll && k && !was ? " changed" : "");
    });
    lines.forEach(function (li) {
      var p = li.getAttribute("data-party-line"), facts = (now[p] || []).map(function (x) { return /^Social Security/.test(x) ? x : x.charAt(0).toLowerCase() + x.slice(1); });
      li.querySelector("span").textContent = facts.length ? "knows " + words(facts) + "." : "knows none of these.";
      li.className = !showAll && facts.length !== (before[p] || []).length ? "changed" : "";
    });
  }
  function render(moved) {
    var list = shown(), pos = 0;
    // the current step, or the last one before it that this view keeps
    list.forEach(function (el, i) { if (steps.indexOf(el) <= cur) pos = i; });
    cur = steps.indexOf(list[pos]);
    steps.forEach(function (el) {
      var i = list.indexOf(el);
      el.hidden = i < 0 || (video ? i !== pos : !showAll && i > pos);
      el.classList.toggle("now", !showAll && i === pos);
    });
    root.setAttribute("data-view", view);
    views.forEach(function (b) { b.setAttribute("aria-pressed", String(b.getAttribute("data-view") === view)); });
    viewNote.textContent = NOTES[view];
    [].forEach.call(root.querySelectorAll(".card > details"), function (d) { d.open = view === "developer"; });
    count.textContent = showAll ? "All " + list.length + " steps" : "Step " + (pos + 1) + " of " + list.length;
    prev.disabled = showAll || pos === 0;
    next.disabled = showAll || pos === list.length - 1;
    all.textContent = showAll ? "Step through" : "Show all steps";
    ledger(showAll ? total - 1 : cur);
    when.textContent = showAll ? "After the last step" : "At step " + (pos + 1) + " of " + list.length;
    if (!video && history.replaceState) history.replaceState(null, "", location.pathname + (view === "shopper" ? "" : "?view=" + view) + (showAll ? "" : "#step-" + (cur + 1)));
    if (moved && !video) list[pos].scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }
  function go(by) {
    if (showAll) return;
    var list = shown(), pos = list.indexOf(steps[cur]) + by;
    if (pos < 0 || pos >= list.length) return;
    cur = steps.indexOf(list[pos]);
    render(true);
  }

  prev.addEventListener("click", function () { go(-1); });
  next.addEventListener("click", function () { go(1); });
  all.addEventListener("click", function () { showAll = !showAll; render(!showAll); });
  views.forEach(function (b) { b.addEventListener("click", function () { view = b.getAttribute("data-view"); render(false); }); });
  // Arrow keys step only when the reader is on the page itself or on the controls, never inside a message they are scrolling.
  document.addEventListener("keydown", function (e) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.target !== document.body && !bar.contains(e.target)) return;
    if (e.key === "ArrowRight") go(1);
    if (e.key === "ArrowLeft") go(-1);
  });
  bar.hidden = false;
  root.querySelector(".viewas").hidden = false;
  render(false);
})();
