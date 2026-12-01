'use strict';
// Storefront: home, catalogue, product pages, reviews, deals, the search page and its JSON API (API-01), instant
// search on the Redis Query Engine (RED-01), and the procedural product pictures.
const express = require('express');
const config = require('../config');
const { vuln } = require('../dispatch');
const { observe } = require('../observe');
const { search } = require('../db');
const V = require('../validation');
const art = require('../art');
const { csrf } = require('../context');

const router = express.Router();
const CARD = { sku: 1, slug: 1, name: 1, brand: 1, categoryId: 1, priceCents: 1, status: 1, audience: 1, rating: 1, art: 1, launchAt: 1, digital: 1 };
const CATEGORY_IDS = ['home', 'kitchen', 'audio', 'computing', 'cameras', 'outdoors', 'fitness', 'garden', 'toys', 'office', 'software', 'gift-cards'];
const SORTS = { relevance: { 'rating.count': -1 }, 'price-asc': { priceCents: 1 }, 'price-desc': { priceCents: -1 }, rating: { 'rating.avg': -1 }, newest: { createdAt: -1 } };
const opts = () => ({ maxTimeMS: config.maxQueryMs });

router.get('/', async (req, res) => {
  const products = req.db.collection('products');
  const [featured, kitchen, brands] = await Promise.all([
    products.find({ status: 'published', audience: 'consumer', categoryId: { $ne: 'gift-cards' } }, { projection: CARD }).sort({ 'rating.count': -1 }).limit(8).toArray(),
    products.find({ status: 'published', audience: 'consumer', categoryId: 'kitchen' }, { projection: CARD }).sort({ 'rating.avg': -1 }).limit(4).toArray(),
    products.distinct('brand', { status: 'published', audience: 'consumer' }),
  ]);
  res.render('home.njk', { title: 'NexaMart2 — Everything for home, work and play', featured, kitchen, brandCount: brands.length });
});

// Catalogue filters (not a lab): strict types and a server-built filter in both builds.
router.get('/products', async (req, res) => {
  const q = req.query;
  const category = V.oneOf(q.category, CATEGORY_IDS, { optional: true });
  const brand = V.text(q.brand, { max: 60, optional: true });
  const price = q.price && typeof q.price === 'object' && !Array.isArray(q.price) ? q.price : {};
  const min = V.int(price.min, { optional: true, max: 10000000 });
  const max = V.int(price.max, { optional: true, max: 10000000 });
  const sort = V.oneOf(q.sort, Object.keys(SORTS), { optional: true }) || 'relevance';
  const page = V.int(q.page, { optional: true, min: 1, max: 200 }) || 1;
  const filter = { status: 'published', audience: 'consumer' };
  if (category) filter.categoryId = { $eq: category };
  if (brand) filter.brand = { $eq: brand };
  if (min != null || max != null) filter.priceCents = { ...(min != null && { $gte: min * 100 }), ...(max != null && { $lte: max * 100 }) };
  const products = req.db.collection('products');
  const [items, total, brands] = await Promise.all([
    products.find(filter, { projection: CARD }).sort(SORTS[sort]).skip((page - 1) * 24).limit(24).toArray(),
    products.countDocuments(filter),
    products.distinct('brand', category ? { categoryId: category, status: 'published' } : { status: 'published' }),
  ]);
  res.render('products.njk', {
    title: category ? `${(CATEGORY_IDS.includes(category) && category.replace('-', ' '))} | NexaMart2` : 'All products | NexaMart2',
    items, total, page, pages: Math.max(1, Math.ceil(total / 24)), category, brand, brands: brands.sort(), min, max, sort,
  });
});

router.get('/categories/:slug', (req, res) => res.redirect(301, `/products?category=${encodeURIComponent(req.params.slug)}`));

router.get('/products/:productId', async (req, res, next) => {
  const slug = V.text(req.params.productId, { max: 160 });
  const product = await req.db.collection('products').findOne({ slug: { $eq: slug }, status: 'published' }, { projection: { supplier: 0 } });
  if (!product) return next();
  const [reviews, stock, stores, related] = await Promise.all([
    req.db.collection('reviews').find({ productId: product._id, status: 'published' }).sort({ createdAt: -1 }).limit(8).toArray(),
    req.db.collection('inventory').find({ productId: product._id }).toArray(),
    req.db.collection('stores').find({ public: true }).toArray(),
    req.db.collection('products').find({ categoryId: product.categoryId, status: 'published', audience: 'consumer', _id: { $ne: product._id } }, { projection: CARD }).limit(4).toArray(),
  ]);
  const availability = stores.map((s) => ({ store: s, onHand: (stock.find((i) => i.storeId === s._id) || {}).onHand || 0 }));
  return res.render('product.njk', { title: `${product.name} | NexaMart2`, product, reviews, availability, related });
});

router.post('/products/:productId/reviews', csrf, async (req, res, next) => {
  if (!req.user) return res.redirect(`/account/login?next=${encodeURIComponent(`/products/${req.params.productId}`)}`);
  const slug = V.text(req.params.productId, { max: 160 });
  const product = await req.db.collection('products').findOne({ slug: { $eq: slug }, status: 'published' });
  if (!product) return next();
  await req.db.collection('reviews').insertOne({
    productId: product._id, userId: req.user._id, authorName: `${req.user.name.first} ${req.user.name.last[0]}.`,
    rating: V.int(req.body.rating, { min: 1, max: 5 }), title: V.text(req.body.title, { max: 120 }),
    body: V.text(req.body.body, { max: 2000 }), status: 'published', createdAt: new Date(),
  });
  return res.redirect(303, `/products/${slug}#reviews`);
});

router.get('/deals', async (req, res) => {
  const coupons = await req.db.collection('coupons').find({ audience: 'public', active: true, validUntil: { $gt: new Date() } })
    .project({ code: 1, description: 1 }).toArray();
  res.render('deals.njk', { title: 'Deals | NexaMart2', coupons });
});

router.get('/search', (req, res) => {
  res.render('search.njk', { title: 'Search | NexaMart2', q: typeof req.query.q === 'string' ? req.query.q.slice(0, 80) : '',
    queryStyle: vuln(req, 'API-01') ? 'mongo' : 'fields' });
});

// #region NM2:API-01 secure
const SEARCH_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['q'],
  properties: {
    q: { type: 'string', maxLength: 80 },
    filters: {
      type: 'object', additionalProperties: false,
      properties: {
        category: { type: 'string', enum: CATEGORY_IDS }, brand: { type: 'string', maxLength: 60 },
        priceMin: { type: 'integer', minimum: 0, maximum: 100000 }, priceMax: { type: 'integer', minimum: 0, maximum: 100000 },
        inStock: { type: 'boolean' },
      },
    },
    sort: { type: 'string', enum: Object.keys(SORTS) }, page: { type: 'integer', minimum: 1, maximum: 50 },
  },
};

async function searchProducts(db, body) {
  V.body('products.search', SEARCH_SCHEMA, body);
  const f = body.filters || {};
  const filter = { status: 'published', audience: 'consumer' }; // never client-controlled
  if (f.category) filter.categoryId = { $eq: f.category };
  if (f.brand) filter.brand = { $eq: f.brand };
  if (f.priceMin != null || f.priceMax != null) {
    filter.priceCents = { ...(f.priceMin != null && { $gte: f.priceMin * 100 }), ...(f.priceMax != null && { $lte: f.priceMax * 100 }) };
  }
  if (body.q) filter.$text = { $search: body.q };
  return db.collection('products').find(filter, { projection: CARD, maxTimeMS: config.maxQueryMs })
    .sort(SORTS[body.sort || 'relevance']).limit(24).toArray();
}
// #endregion

router.post('/api/products/search', async (req, res) => {
  if (!req.is('application/json')) return res.status(415).json({ error: 'Send JSON.' });
  const body = req.body || {};
  const v = vuln(req, 'API-01');
  const items = v
    ? await v.searchProducts(req.db, body, { projection: CARD, sort: SORTS[body.sort] || SORTS.relevance, maxTimeMS: config.maxQueryMs })
    : await searchProducts(req.db, body);
  await observe(req, { feature: 'api.products.search', ids: items.map((p) => p._id) });
  res.json({ count: items.length, items: items.map((p) => ({ ...p, _id: String(p._id), price: p.priceCents / 100 })) });
});

// #region NM2:RED-01 secure
// The category must be a known slug (allowlist); the typed prefix travels as a query parameter (PARAMS, DIALECT 2),
// so neither can change the query's structure.
async function suggest(client, query) {
  const category = V.oneOf(query.category, CATEGORY_IDS, { optional: true });
  const term = V.text(query.q, { min: 2, max: 40, pattern: /^[\p{L}\p{N} '&-]+$/u });
  const words = term.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 4);
  const params = [];
  const terms = words.map((w, i) => { params.push(`t${i}`, w); return i === words.length - 1 ? `$t${i}*` : `$t${i}`; });
  let q = `@status:{published} @audience:{consumer} @name:(${terms.join(' ')})`;
  if (category) { q += ' @category:{$cat}'; params.push('cat', category); }
  return client.sendCommand(['FT.SEARCH', 'nm2:idx:catalog', q, 'PARAMS', String(params.length), ...params, 'LIMIT', '0', '8', 'DIALECT', '2']);
}
// #endregion

function parseSearch(reply) {
  const out = [];
  for (let i = 1; Array.isArray(reply) && i < reply.length; i += 2) {
    const flat = reply[i + 1] || [];
    const doc = { key: String(reply[i]) };
    for (let j = 0; j < flat.length; j += 2) doc[String(flat[j])] = String(flat[j + 1]);
    out.push(doc);
  }
  return out;
}

router.get('/search/suggest', async (req, res) => {
  const client = await search();
  const v = vuln(req, 'RED-01');
  let rows = [];
  try {
    if (v) {
      if (typeof req.query.q !== 'string' || req.query.q.length < 2) return res.json({ suggestions: [] });
      rows = parseSearch(await v.suggest(client, req.query));
    } else {
      rows = parseSearch(await suggest(client, req.query));
    }
  } catch (e) {
    if (e instanceof V.BadInput) return res.json({ suggestions: [] });
    return res.status(400).json({ error: 'Search is not available for that text.' });
  }
  await observe(req, { feature: 'search.suggest', ids: rows.map((r) => r.id) });
  return res.json({
    suggestions: rows.map((r) => ({ name: r.name, brand: r.brand, category: r.category, price: Number(r.price),
      url: r.status === 'published' ? `/products/${r.slug}` : null, status: r.status })),
  });
});

router.get('/media/products/:sku.svg', async (req, res, next) => {
  const sku = V.text(req.params.sku, { max: 16, pattern: /^[A-Z0-9]{2,5}-[A-Z0-9]{2,8}$/ });
  const p = await req.db.collection('products').findOne({ sku: { $eq: sku } }, { projection: { art: 1, categoryId: 1 } });
  if (!p) return next();
  res.set('Cache-Control', 'public, max-age=86400').type('image/svg+xml').send(art.svg(p, req.query.size === 'hero' ? 'hero' : 'card'));
});

module.exports = router;
module.exports.secure = { searchProducts, suggest };
