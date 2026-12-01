// NexaMart2 "My orders": filter by status through POST /api/orders.
(function () {
  'use strict';
  var bar = document.getElementById('order-filter');
  var tbody = document.querySelector('#orders-table tbody');
  if (!bar) return;
  function money(n) { return '$' + Number(n).toFixed(2); }
  function load() {
    var statuses = Array.prototype.map.call(bar.querySelectorAll('input:checked'), function (i) { return i.value; });
    var filter = {};
    if (statuses.length) {
      // The original API takes a MongoDB-style filter built here; the current one takes plain fields.
      filter.status = bar.dataset.style === 'mongo' ? { $in: statuses } : statuses;
    }
    fetch('/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ filter: filter }) })
      .then(function (r) { return r.json(); }).then(function (d) {
        tbody.textContent = '';
        (d.orders || []).forEach(function (o) {
          var tr = document.createElement('tr');
          var cells = [o.number, (o.placedAt || '').slice(0, 10), (o.items || []).join(', '), o.status, money(o.total)];
          cells.forEach(function (c, i) {
            var td = document.createElement('td');
            if (i === 0) { var a = document.createElement('a'); a.href = '/account/orders/' + c; a.textContent = c; td.appendChild(a); } else td.textContent = c;
            tr.appendChild(td);
          });
          tbody.appendChild(tr);
        });
        if (!(d.orders || []).length) { var tr = document.createElement('tr'); var td = document.createElement('td'); td.colSpan = 5; td.textContent = 'No orders with that status.'; tr.appendChild(td); tbody.appendChild(tr); }
      });
  }
  bar.addEventListener('change', load);
})();
