'use strict';
// Marketplace page: catalogue search (the app API, /graphql/app), seller listings and top products (/graphql).
(function () {
  function gql(url, query, variables) {
    return fetch(url, {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: query, variables: variables || {} }),
    }).then(function (r) { return r.json(); });
  }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }
  function card(title, sub, price, href) {
    var c = el(href ? 'a' : 'div', 'mk-card');
    if (href) c.href = href;
    c.appendChild(el('strong', null, title));
    if (sub) c.appendChild(el('span', 'muted', sub));
    if (typeof price === 'number') c.appendChild(el('span', 'price', '$' + price.toFixed(2)));
    return c;
  }
  function fill(box, items, make) {
    box.textContent = '';
    if (!items || !items.length) { box.appendChild(el('p', 'muted', 'Nothing to show.')); return; }
    items.forEach(function (i) { box.appendChild(make(i)); });
  }

  var LISTINGS = 'query Listings($filter: JSON) { listings(filter: $filter, first: 12) { id seller title category price } }';
  function listings(category) {
    gql('/graphql', LISTINGS, { filter: category ? { category: category } : null }).then(function (out) {
      fill(document.getElementById('mk-listings'), out.data && out.data.listings, function (l) { return card(l.title, l.seller, l.price); });
    });
  }
  document.getElementById('mk-filters').addEventListener('click', function (ev) {
    var b = ev.target.closest('button[data-category]');
    if (b) listings(b.getAttribute('data-category'));
  });

  var SEARCH = 'query Search($text: String!) { search(text: $text, first: 12) { sku name brand price } }';
  document.getElementById('mk-search').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var text = ev.target.elements.text.value.trim();
    gql('/graphql/app', SEARCH, { text: text }).then(function (out) {
      fill(document.getElementById('mk-results'), out.data && out.data.search, function (p) { return card(p.name, p.brand, p.price); });
    });
  });

  gql('/graphql', '{ products(category: "kitchen", first: 8) { sku name brand price url } }').then(function (out) {
    fill(document.getElementById('mk-products'), out.data && out.data.products, function (p) { return card(p.name, p.brand, p.price, p.url); });
  });
  listings('');
})();
