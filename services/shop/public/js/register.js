// NexaMart2 registration: tell people early when an email address already has an account.
(function () {
  'use strict';
  var input = document.getElementById('register-email');
  var status = document.getElementById('email-status');
  var timer = null;
  input.addEventListener('input', function () {
    clearTimeout(timer);
    timer = setTimeout(function () {
      var v = input.value.trim();
      if (!/@/.test(v)) { status.textContent = ''; return; }
      fetch('/api/account/email-available?email=' + encodeURIComponent(v)).then(function (r) { return r.json(); }).then(function (d) {
        status.textContent = d.available ? '' : 'An account with this email already exists. Sign in instead?';
      }).catch(function () { status.textContent = ''; });
    }, 300);
  });
})();
