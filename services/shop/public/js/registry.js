// NexaMart2 gift registry: public registries from the hub API (registries(search)), and the private registry check
// (registryUnlock) before the registry page opens.
(function () {
  'use strict';
  var form = document.getElementById('registry-search');
  var list = document.querySelector('#registry-list tbody');
  var open = document.getElementById('registry-open');
  var status = document.getElementById('registry-check');
  function hub(query, variables) {
    return fetch(form.dataset.api, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: query, variables: variables }) }).then(function (r) { return r.json(); });
  }
  function load(search) {
    hub('query($s: String) { registries(search: $s) { id couple event date } }', { s: search || null }).then(function (d) {
      list.textContent = '';
      ((d.data && d.data.registries) || []).forEach(function (r) {
        var tr = document.createElement('tr');
        var a = document.createElement('a');
        a.href = '/registry/' + encodeURIComponent(r.id);
        a.textContent = r.couple;
        [a, document.createTextNode(r.event || ''), document.createTextNode(r.date || '')].forEach(function (n) {
          var td = document.createElement('td'); td.appendChild(n); tr.appendChild(td);
        });
        list.appendChild(tr);
      });
    });
  }
  form.addEventListener('submit', function (e) { e.preventDefault(); load(new FormData(form).get('search')); });
  open.addEventListener('submit', function (e) {
    e.preventDefault();
    var f = new FormData(open);
    var id = (f.get('id') || '').trim().toUpperCase();
    var passcode = (f.get('passcode') || '').trim().toUpperCase();
    hub('query($id: ID!, $p: JSON!) { registryUnlock(id: $id, passcode: $p) }', { id: id, p: passcode }).then(function (d) {
      if (d.data && d.data.registryUnlock) { window.location.assign('/registry/' + encodeURIComponent(id) + '?passcode=' + encodeURIComponent(passcode)); return; }
      status.textContent = (d.errors && d.errors[0].message) || 'That passcode does not open this registry.';
    });
  });
  load('');
})();
