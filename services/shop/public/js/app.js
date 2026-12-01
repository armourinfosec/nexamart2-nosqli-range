// NexaMart2: instant search suggestions in the header.
(function () {
  'use strict';
  var form = document.querySelector('form[data-suggest]');
  if (!form) return;
  var input = form.querySelector('input[name=q]');
  var category = form.querySelector('select[name=category]');
  var list = form.querySelector('.suggest');
  var timer = null;
  var seq = 0;
  function money(n) { return '$' + Number(n).toFixed(2); }
  function render(items) {
    list.textContent = '';
    items.forEach(function (s) {
      var li = document.createElement('li');
      var el = document.createElement(s.url ? 'a' : 'span');
      if (s.url) el.href = s.url;
      var name = document.createElement('span');
      name.textContent = s.name;
      var meta = document.createElement('span');
      meta.className = s.url ? '' : 'soon';
      meta.textContent = s.url ? money(s.price) : 'Coming soon';
      el.appendChild(name); el.appendChild(meta); li.appendChild(el); list.appendChild(li);
    });
    list.hidden = items.length === 0;
  }
  function lookup() {
    var q = input.value.trim();
    if (q.length < 2) { render([]); return; }
    var mine = ++seq;
    var url = '/search/suggest?q=' + encodeURIComponent(q) + (category && category.value ? '&category=' + encodeURIComponent(category.value) : '');
    fetch(url, { headers: { Accept: 'application/json' } }).then(function (r) { return r.json(); }).then(function (d) {
      if (mine === seq) render((d && d.suggestions) || []);
    }).catch(function () { render([]); });
  }
  input.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(lookup, 180); });
  input.addEventListener('blur', function () { setTimeout(function () { list.hidden = true; }, 200); });
  if (category) category.addEventListener('change', lookup);
})();
