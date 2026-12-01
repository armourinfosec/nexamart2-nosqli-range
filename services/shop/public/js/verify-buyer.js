// Seller Hub "Verify a buyer": POST /api/customers/search with the seller session.
(function () {
  'use strict';
  var form = document.getElementById('verify-form');
  var out = document.getElementById('verify-result');
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    fetch('/api/customers/search', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: form.email.value.trim(), accountNumber: form.accountNumber.value.trim() }) })
      .then(function (r) { return r.json(); }).then(function (d) {
        out.hidden = false;
        out.textContent = '';
        var p = document.createElement('p');
        if (d.verified) {
          p.textContent = 'Verified: ' + d.buyer.name + (d.buyer.company ? ' (' + d.buyer.company + ')' : '') + ', ' + (d.buyer.city || '') + ', ' + d.buyer.tier + ' member since ' + d.buyer.memberSince + '.';
        } else {
          p.textContent = d.error || 'No buyer matches that email and account number.';
        }
        out.appendChild(p);
      });
  });
})();
