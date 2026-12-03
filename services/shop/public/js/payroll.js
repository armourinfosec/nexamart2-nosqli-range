// NexaMart2 back office, payroll: POST /api/v2/staff/payroll/report and show the rows.
(function () {
  'use strict';
  var form = document.getElementById('payroll-form');
  var body = document.querySelector('#payroll-rows tbody');
  var status = document.getElementById('payroll-status');
  function cell(tr, text) { var td = document.createElement('td'); td.textContent = text; tr.appendChild(td); }
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var f = new FormData(form);
    var req = { period: f.get('period') };
    var spec = (f.get('spec') || '').trim();
    if (spec) {
      // A spec exported from the BI connector is sent as it is: {"coll": …, "pipeline": […]}.
      try { req.compareWith = JSON.parse(spec); } catch (err) { status.textContent = 'The spec is not valid JSON.'; return; }
    } else if (f.get('compareWith')) {
      req.compareWith = f.get('compareWith');
    }
    fetch(form.dataset.api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(req) })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        body.textContent = '';
        if (d.error) { status.textContent = d.error; return; }
        (d.rows || []).forEach(function (row) {
          var tr = document.createElement('tr');
          cell(tr, row.source || ''); cell(tr, row.department || '');
          cell(tr, row.headcount === undefined ? '' : row.headcount);
          cell(tr, row.grossCents === undefined ? JSON.stringify(row) : '$' + (row.grossCents / 100).toFixed(2));
          body.appendChild(tr);
        });
        status.textContent = (d.rows || []).length + ' rows';
      })
      .catch(function () { status.textContent = 'The report is unavailable right now.'; });
  });
})();
