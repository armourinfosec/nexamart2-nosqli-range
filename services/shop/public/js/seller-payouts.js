// Seller Hub payouts: the table builds a Mango-style selector and posts it to the payouts search API.
(function () {
  'use strict';
  var form = document.getElementById('payout-filter');
  var tbody = document.querySelector('#payout-table tbody');
  function money(cents) { return '$' + (Number(cents) / 100).toFixed(2); }
  function run(e) {
    if (e) e.preventDefault();
    var selector = {};
    if (form.status.value) selector.status = form.status.value;
    if (form.from.value || form.to.value) {
      selector.period = {};
      if (form.from.value) selector.period.$gte = form.from.value;
      if (form.to.value) selector.period.$lte = form.to.value;
    }
    fetch('/seller/api/payouts/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ selector: selector }) })
      .then(function (r) { return r.json(); }).then(function (d) {
        tbody.textContent = '';
        (d.payouts || []).forEach(function (p) {
          var tr = document.createElement('tr');
          [p.period, p.reference, money(p.amount), '•••• ' + p.bank_last4, p.status].forEach(function (c) { var td = document.createElement('td'); td.textContent = c; tr.appendChild(td); });
          tbody.appendChild(tr);
        });
      });
  }
  form.addEventListener('submit', run);
  run();
})();
