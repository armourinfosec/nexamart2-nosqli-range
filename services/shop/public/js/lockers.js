// NexaMart2 pickup lockers: GET /api/v2/lockers/<store>, and check a code before walking to the locker
// (GET /api/v2/lockers/<store>/<locker>/check?code=…).
(function () {
  'use strict';
  var select = document.getElementById('locker-store');
  var table = document.getElementById('locker-list');
  var body = table.querySelector('tbody');
  var form = document.getElementById('locker-open');
  var check = document.getElementById('locker-check');
  function cell(tr, text) { var td = document.createElement('td'); td.textContent = text; tr.appendChild(td); }
  function list() {
    fetch(table.dataset.api + encodeURIComponent(select.value)).then(function (r) { return r.json(); }).then(function (d) {
      body.textContent = '';
      (d.lockers || []).forEach(function (l) {
        var tr = document.createElement('tr'); cell(tr, l.locker); cell(tr, l.size); cell(tr, l.status); body.appendChild(tr);
      });
    }).catch(function () { body.textContent = ''; });
  }
  function verify() {
    var store = form.elements.store.value.trim(); var locker = form.elements.locker.value.trim(); var code = form.elements.code.value.trim();
    if (!store || !locker || code.length !== 6) { check.textContent = ''; return; }
    fetch('/api/v2/lockers/' + encodeURIComponent(store) + '/' + encodeURIComponent(locker) + '/check?code=' + encodeURIComponent(code))
      .then(function (r) { return r.json(); })
      .then(function (d) { check.textContent = d.valid ? 'Code accepted: go to the locker.' : 'That code does not match this locker.'; })
      .catch(function () { check.textContent = ''; });
  }
  select.addEventListener('change', list);
  form.elements.code.addEventListener('change', verify);
  list();
})();
