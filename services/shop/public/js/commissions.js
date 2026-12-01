// NexaMart2 Partners: commission statement via POST /api/partners/commissions/report.
(function () {
  'use strict';
  var form = document.getElementById('commission-form');
  var tbody = document.querySelector('#commission-table tbody');
  var total = document.getElementById('commission-total');
  function money(n) { return '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function run(e) {
    if (e) e.preventDefault();
    var status = form.status.value;
    var periods = form.periods.value.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    var filter = { status: status };
    if (periods.length) filter[form.dataset.style === 'mongo' ? 'period' : 'periods'] = form.dataset.style === 'mongo' ? { $in: periods } : periods;
    fetch('/api/partners/commissions/report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ filter: filter, groupBy: 'period' }) })
      .then(function (r) { return r.json(); }).then(function (d) {
        tbody.textContent = '';
        (d.rows || []).forEach(function (r) {
          var tr = document.createElement('tr');
          [r.period, r.orders, money(r.commission)].forEach(function (c) { var td = document.createElement('td'); td.textContent = c; tr.appendChild(td); });
          tbody.appendChild(tr);
        });
        total.textContent = money(d.total || 0);
      });
  }
  form.addEventListener('submit', run);
  run();
})();
