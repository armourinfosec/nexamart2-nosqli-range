// NexaMart2 back office analytics: POST /api/analytics/query, then draw a bar chart and a table.
(function () {
  'use strict';
  var form = document.getElementById('analytics-form');
  var adv = document.querySelector('#analytics-advanced textarea');
  var chart = document.getElementById('analytics-chart');
  var tbody = document.querySelector('#analytics-table tbody');
  var err = document.getElementById('analytics-error');
  function run(e) {
    if (e) e.preventDefault();
    err.hidden = true;
    var body = { dataset: form.dataset.value, metric: form.metric.value, period: form.period.value, sort: form.sort.value, limit: Number(form.limit.value) || 90 };
    if (adv) {
      try { body.stages = JSON.parse(adv.value || '[]'); } catch (x) { err.textContent = 'Advanced options must be valid JSON.'; err.hidden = false; return; }
      delete body.sort; delete body.limit;
    }
    fetch('/api/analytics/query', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json(); }).then(function (d) {
        if (d.error) { err.textContent = d.error; err.hidden = false; return; }
        var rows = d.rows || [];
        var max = Math.max.apply(null, rows.map(function (r) { return Number(r.value) || 0; }).concat([1]));
        chart.textContent = ''; tbody.textContent = '';
        rows.forEach(function (r) {
          var bar = document.createElement('span'); bar.style.height = Math.max(2, Math.round(((Number(r.value) || 0) / max) * 100)) + '%'; chart.appendChild(bar);
          var tr = document.createElement('tr');
          var k = document.createElement('td'); k.textContent = typeof r._id === 'object' ? JSON.stringify(r._id) : r._id;
          var v = document.createElement('td'); v.textContent = r.value !== undefined ? r.value : JSON.stringify(r);
          tr.appendChild(k); tr.appendChild(v); tbody.appendChild(tr);
        });
      });
  }
  form.addEventListener('submit', run);
  run();
})();
