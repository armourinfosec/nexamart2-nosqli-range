// NexaMart2 back office sign-in.
// "digest": the original sign-in never sends the password; it sends SHA-256("username:password").
// "password": the current sign-in sends the password over the connection and the server checks it.
(function () {
  'use strict';
  var form = document.getElementById('staff-login');
  var err = document.getElementById('staff-error');
  function hex(buf) { return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); }
  function send(body) {
    return fetch('/api/staff/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
      .then(function (x) { if (x.ok) location.href = x.d.next || '/admin'; else { err.textContent = x.d.error || 'Sign-in failed.'; err.hidden = false; } });
  }
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var username = form.username.value.trim().toLowerCase();
    var password = form.password.value;
    if (form.dataset.style === 'digest') {
      crypto.subtle.digest('SHA-256', new TextEncoder().encode(username + ':' + password)).then(function (d) {
        send({ username: username, passwordDigest: hex(d) });
      });
    } else {
      send({ username: username, password: password });
    }
  });
})();
