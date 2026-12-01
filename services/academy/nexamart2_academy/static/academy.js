/* NexaMart2 Security Academy: progressive enhancements. No inline scripts (CSP script-src 'self'). */
(function () {
  "use strict";

  var csrfMeta = document.querySelector('meta[name="csrf-token"]');
  var csrf = csrfMeta ? csrfMeta.getAttribute("content") : "";

  function byId(id) { return document.getElementById(id); }

  // Progress bars: the width comes from data-pct (style attributes are blocked by the CSP).
  document.querySelectorAll("[data-pct]").forEach(function (el) {
    var pct = parseFloat(el.getAttribute("data-pct")) || 0;
    el.style.width = Math.max(0, Math.min(100, pct)) + "%";
  });

  // Confirmation prompts on destructive buttons; a busy label while a slow action runs.
  document.querySelectorAll("[data-confirm]").forEach(function (el) {
    el.addEventListener("click", function (ev) {
      if (!window.confirm(el.getAttribute("data-confirm"))) { ev.preventDefault(); }
    });
  });
  document.querySelectorAll("form").forEach(function (form) {
    form.addEventListener("submit", function () {
      var button = form.querySelector("[data-busy]");
      if (button && !form.target) {
        window.setTimeout(function () { button.disabled = true; button.textContent = button.getAttribute("data-busy"); }, 0);
      }
    });
  });

  // ---------------------------------------------------------------- Labs page: filter without reloading.
  var form = byId("lab-filters");
  var grid = byId("lab-grid");
  if (form && grid) {
    var cards = Array.prototype.slice.call(grid.querySelectorAll(".lab-card"));
    var chips = Array.prototype.slice.call(form.querySelectorAll(".chip"));
    var difficulty = byId("f-difficulty");
    var status = byId("f-status");
    var engine = byId("f-engine");
    var search = byId("f-search");
    var hiddenCategory = byId("f-category");
    var empty = byId("lab-empty");
    var category = (chips.filter(function (c) { return c.classList.contains("on"); })[0] || {}).value || "";

    var apply = function () {
      var q = (search.value || "").trim().toLowerCase();
      var shown = 0;
      cards.forEach(function (card) {
        var ok = (!category || card.getAttribute("data-category") === category) &&
          (!difficulty.value || card.getAttribute("data-difficulty") === difficulty.value) &&
          (!status.value || card.getAttribute("data-status") === status.value) &&
          (!engine.value || card.getAttribute("data-engine") === engine.value) &&
          (!q || (card.getAttribute("data-search") || "").indexOf(q) !== -1);
        card.classList.toggle("hidden", !ok);
        if (ok) { shown += 1; }
      });
      if (empty) { empty.classList.toggle("hidden", shown !== 0); }
      if (hiddenCategory) { hiddenCategory.value = category; }
      var params = new URLSearchParams();
      if (category) { params.set("category", category); }
      if (difficulty.value) { params.set("difficulty", difficulty.value); }
      if (status.value) { params.set("status", status.value); }
      if (engine.value) { params.set("engine", engine.value); }
      if (q) { params.set("q", q); }
      var qs = params.toString();
      window.history.replaceState(null, "", window.location.pathname + (qs ? "?" + qs : ""));
    };

    chips.forEach(function (chip) {
      chip.addEventListener("click", function (ev) {
        ev.preventDefault();
        category = chip.value || "";
        chips.forEach(function (c) { c.classList.toggle("on", c === chip); });
        apply();
      });
    });
    [difficulty, status, engine].forEach(function (el) { el.addEventListener("change", apply); });
    search.addEventListener("input", apply);
    form.addEventListener("submit", function (ev) { ev.preventDefault(); apply(); });
  }

  // ---------------------------------------------------------------- Lab page: record that the solution was opened.
  var solution = byId("solution");
  if (solution && solution.getAttribute("data-progress-url")) {
    var recorded = solution.getAttribute("data-viewed") === "true";
    solution.addEventListener("toggle", function () {
      if (!solution.open || recorded) { return; }
      recorded = true;
      fetch(solution.getAttribute("data-progress-url"), {
        method: "POST", credentials: "same-origin", headers: { "X-CSRF-Token": csrf, "Accept": "application/json" }
      }).catch(function () { recorded = false; });
    });
  }

  // ---------------------------------------------------------------- Lab page: live completion status.
  var panel = byId("status");
  if (!panel || !panel.getAttribute("data-status-url")) { return; }
  var url = panel.getAttribute("data-status-url");

  function render(data) {
    var badge = byId("progress-badge");
    if (badge && data.progressStatus) {
      badge.className = "badge b-" + data.progressStatus;
      badge.textContent = data.progressLabel || data.progressStatus;
    }
    var solvedAt = byId("solved-at");
    if (solvedAt && data.solvedAt) {
      solvedAt.textContent = "Solved " + data.solvedAt;
      solvedAt.classList.remove("hidden");
    }
    var env = byId("env-state");
    if (env && data.stateLine) { env.textContent = data.stateLine; }
    var result = byId("check-result");
    if (result && data.result) {
      result.className = "result " + (["ok", "fail", "err", "info"].indexOf(data.result.kind) >= 0 ? data.result.kind : "info");
      result.textContent = "";
      var title = document.createElement("span");
      title.className = "result-title";
      title.textContent = data.result.title || "";
      result.appendChild(title);
      result.appendChild(document.createTextNode(data.result.text || ""));
    }
    var log = byId("check-log");
    if (log) {
      var lines = data.log || [];
      log.textContent = lines.join("\n");
      log.classList.toggle("hidden", lines.length === 0);
    }
  }

  function poll() {
    if (document.hidden) { return; }
    fetch(url, { headers: { "Accept": "application/json" }, cache: "no-store", credentials: "same-origin" })
      .then(function (r) { return r.json(); })
      .then(function (data) { if (data && data.result) { render(data); } })
      .catch(function () { /* transient; the next tick retries */ });
  }
  window.setInterval(poll, 3000);
  document.addEventListener("visibilitychange", poll);
})();
