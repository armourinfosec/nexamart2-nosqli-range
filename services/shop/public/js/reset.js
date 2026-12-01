// NexaMart2 password reset: check the link, then send the new password with the token.
(function () {
  'use strict';
  var p = new URLSearchParams(location.search);
  var email = p.get('email') || '';
  var token = p.get('token') || '';
  var form = document.getElementById('reset-form');
  function show(id) { document.getElementById(id).hidden = false; }
  function hide(id) { document.getElementById(id).hidden = true; }
  fetch('/api/account/recovery/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: token }) })
    .then(function (r) { hide('reset-checking'); if (r.status === 204) show('reset-form'); else show('reset-expired'); })
    .catch(function () { hide('reset-checking'); show('reset-expired'); });
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var pw = form.newPassword.value;
    var err = document.getElementById('reset-error');
    if (pw !== form.confirm.value) { err.textContent = "The passwords don't match."; err.hidden = false; return; }
    fetch('/api/account/recovery/complete', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email, token: token, newPassword: pw }) })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
      .then(function (x) {
        if (x.ok) { hide('reset-form'); show('reset-done'); } else { err.textContent = x.d.error || 'Something went wrong.'; err.hidden = false; }
      });
  });
})();
