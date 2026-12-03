// NexaMart2 partner onboarding: POST /api/v2/partners/onboarding/session, then open the integration kit.
(function () {
  'use strict';
  var form = document.getElementById('join-form');
  var status = document.getElementById('join-status');
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var f = new FormData(form);
    fetch(form.dataset.api, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ partnerCode: (f.get('partnerCode') || '').trim().toUpperCase(), otp: (f.get('otp') || '').trim() }),
    }).then(function (r) { return r.json(); }).then(function (d) {
      if (d.ok) { window.location.assign(d.next); return; }
      status.textContent = d.error || 'Please check the details.';
    }).catch(function () { status.textContent = 'Onboarding is unavailable right now.'; });
  });
})();
