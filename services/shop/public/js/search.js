// NexaMart2 search page: POST /api/products/search with the chosen filters.
(function () {
  'use strict';
  var form = document.getElementById('search-form');
  var out = document.getElementById('search-results');
  var count = document.getElementById('search-count');
  function card(p) {
    var a = document.createElement('article'); a.className = 'card';
    var link = document.createElement('a'); link.className = 'pic'; link.href = '/products/' + p.slug;
    var img = document.createElement('img'); img.src = '/media/products/' + p.sku + '.svg'; img.alt = ''; img.width = 220; img.height = 220;
    link.appendChild(img); a.appendChild(link);
    var body = document.createElement('div'); body.className = 'body';
    var brand = document.createElement('p'); brand.className = 'brand'; brand.textContent = p.brand;
    var h = document.createElement('h3'); var t = document.createElement('a'); t.href = '/products/' + p.slug; t.textContent = p.name; h.appendChild(t);
    var price = document.createElement('p'); price.className = 'price'; price.textContent = '$' + Number(p.price).toFixed(2);
    body.appendChild(brand); body.appendChild(h); body.appendChild(price); a.appendChild(body);
    return a;
  }
  function run(e) {
    if (e) e.preventDefault();
    var f = new FormData(form);
    var filters = {};
    if (form.dataset.style === 'mongo') {
      // The original search API takes database field names and MongoDB conditions from the page.
      if (f.get('category')) filters.categoryId = f.get('category');
      if (f.get('brand')) filters.brand = f.get('brand');
      if (f.get('priceMax')) filters.priceCents = { $lte: Number(f.get('priceMax')) * 100 };
    } else {
      if (f.get('category')) filters.category = f.get('category');
      if (f.get('brand')) filters.brand = f.get('brand');
      if (f.get('priceMax')) filters.priceMax = Number(f.get('priceMax'));
    }
    fetch('/api/products/search', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ q: f.get('q') || '', filters: filters, sort: f.get('sort') || 'relevance' }),
    }).then(function (r) { return r.json(); }).then(function (d) {
      out.textContent = '';
      (d.items || []).forEach(function (p) { out.appendChild(card(p)); });
      count.textContent = (d.count || 0) + ' result' + (d.count === 1 ? '' : 's');
    }).catch(function () { count.textContent = 'Search is unavailable right now.'; });
  }
  form.addEventListener('submit', run);
  run();
})();
