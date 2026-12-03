'use strict';
// The NexaMart2 app API (REST, /api/v2) that the mobile app and partners use, the retired /api/v1 catalogue, the
// batch endpoint, the OpenAPI documents and the Developers page. Labs REST-01 to REST-09.
//
// The API uses the website's session cookie (sign in on the website or in the app). Every call goes through one
// route table, so /api/v2/batch runs the same handlers as single calls. The API edge accepts GET, HEAD, POST, PUT,
// DELETE and OPTIONS; clients that can only send POST may name another method in X-HTTP-Method-Override. A body
// that is not JSON must come with X-Requested-With (a cross-site form cannot set it).
const express = require('express');
const config = require('../config');
const { vuln } = require('../dispatch');
const { observe } = require('../observe');
const V = require('../validation');
const U = require('../util');
const openapi = require('../openapi');

const router = express.Router();
const opts = () => ({ maxTimeMS: config.maxQueryMs });
const CATEGORY_IDS = ['home', 'kitchen', 'audio', 'computing', 'cameras', 'outdoors', 'fitness', 'garden', 'toys', 'office', 'software', 'gift-cards'];
const PUBLIC_STORES = ['S-01', 'S-02', 'S-03', 'S-04', 'S-05'];
const CARD = { _id: 0, sku: 1, name: 1, brand: 1, categoryId: 1, priceCents: 1, rating: 1, slug: 1, status: 1, audience: 1 };
const INVITE_ONLY = ['UPC-LAP'];
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'OPTIONS'];
const OVERRIDES = ['PUT', 'PATCH', 'DELETE'];
const COUPON_CHECKS_PER_MINUTE = 20;
const BATCH_MAX = 50;

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
    this.expose = true;
  }
}

// The API edge: methods, the method override, and the header a cross-site form cannot send.
router.use(['/api/v1', '/api/v2'], (req, res, next) => {
  if (!METHODS.includes(req.method)) {
    res.set('Allow', METHODS.join(', '));
    return res.status(405).json({ error: `${req.method} is not accepted here. Clients that need it send POST with X-HTTP-Method-Override.` });
  }
  const override = req.get('X-HTTP-Method-Override');
  if (override && req.method === 'POST') {
    const m = override.trim().toUpperCase();
    if (!OVERRIDES.includes(m)) return res.status(400).json({ error: 'X-HTTP-Method-Override may name PUT, PATCH or DELETE.' });
    req.method = m;
  }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !req.is('application/json') && !req.get('X-Requested-With')) {
    return res.status(403).json({ error: 'Requests without a JSON body must send X-Requested-With.' });
  }
  return next();
});

const card = (p) => ({ sku: p.sku, name: p.name, brand: p.brand, category: p.categoryId, price: p.priceCents / 100,
  rating: p.rating ? p.rating.avg : null, url: p.status === 'published' && p.slug ? `/products/${p.slug}` : null });

function signedIn(req, kind) {
  const u = req.user;
  const ok = u && (kind === 'customer' ? u.type === 'customer' : (u.roles || []).includes(kind));
  if (!ok) throw new ApiError(401, 'Please sign in.');
  return u;
}

function wantJson(req) {
  if (!req.nm2Json && !req.is('application/json')) throw new ApiError(415, 'Send JSON.');
  return req.body || {};
}

// ------------------------------------------------------------------ catalogue (not a lab: typed in both builds)
async function listProducts(req) {
  const q = req.query;
  const category = V.oneOf(q.category, CATEGORY_IDS, { optional: true });
  const brand = V.text(q.brand, { max: 60, optional: true });
  const page = V.int(q.page, { optional: true, min: 1, max: 50 }) || 1;
  const filter = { status: 'published', audience: 'consumer' };
  if (category) filter.categoryId = { $eq: category };
  if (brand) filter.brand = { $eq: brand };
  const items = await req.db.collection('products').find(filter, { projection: CARD, ...opts() })
    .sort({ 'rating.count': -1 }).skip((page - 1) * 24).limit(24).toArray();
  return { body: { page, items: items.map(card) } };
}

// ------------------------------------------------------------------ REST-02: the v1 catalogue
// #region NM2:REST-02 secure
// API v1 was retired: every v1 route answers 410 Gone and points to v2, whose parameters are typed.
function v1Products() {
  throw new ApiError(410, 'API v1 was retired on 2025-06-30. Use /api/v2/products.');
}
// #endregion

router.get('/api/v1/products', async (req, res) => {
  const v = vuln(req, 'REST-02');
  if (!v) v1Products();
  let items;
  try {
    items = await v.v1Products(req.db, req.query, { projection: CARD, ...opts() });
  } catch (e) {
    if (e instanceof SyntaxError || e.name === 'MongoServerError') throw new ApiError(400, 'filter must be a JSON object.');
    throw e;
  }
  await observe(req, { feature: 'api.v1.products', ids: await idsOf(req, items) });
  res.set('Deprecation', 'true').set('Sunset', 'Mon, 30 Jun 2025 00:00:00 GMT');
  res.json({ count: items.length, products: items.map((p) => ({ ...card(p), status: p.status, audience: p.audience })) });
});
router.all('/api/v1/*rest', () => { throw new ApiError(410, 'API v1 was retired on 2025-06-30. Use /api/v2.'); });

async function idsOf(req, items) {
  const skus = items.map((p) => p.sku).filter((s) => typeof s === 'string');
  if (!skus.length) return [];
  const docs = await req.db.collection('products').find({ sku: { $in: skus } }, { projection: { _id: 1 } }).toArray();
  return docs.map((d) => d._id);
}

// ------------------------------------------------------------------ REST-04: one product, chosen fields
const FIELD_MAP = {
  sku: '$sku', name: '$name', brand: '$brand', category: '$categoryId', price: { $divide: ['$priceCents', 100] },
  rating: '$rating.avg', reviews: '$rating.count', description: '$description', digital: '$digital',
};

// #region NM2:REST-04 secure
// `fields` is a comma-separated list of documented names; each maps to a fixed expression chosen by the server,
// so no client text ever becomes a field path or an expression.
async function productFields(db, sku, fields) {
  const names = fields === undefined ? ['sku', 'name', 'brand', 'category', 'price', 'rating']
    : V.text(fields, { max: 120 }).split(',').map((f) => f.trim());
  const project = { _id: 0 };
  for (const name of names) {
    if (!Object.hasOwn(FIELD_MAP, name)) throw new V.BadInput(`Unknown field: use ${Object.keys(FIELD_MAP).join(', ')}.`);
    project[name] = FIELD_MAP[name];
  }
  return db.collection('products').aggregate([
    { $match: { sku: { $eq: sku }, status: 'published', audience: 'consumer' } }, { $project: project }, { $limit: 1 },
  ], opts()).toArray();
}
// #endregion

function leaves(value, out = []) {
  if (value === null || value === undefined || value instanceof Date || value._bsontype) return out;
  if (typeof value === 'object') Object.values(value).forEach((v) => leaves(v, out));
  else out.push(value);
  return out;
}

async function getProduct(req) {
  const sku = V.text(req.params.sku, { max: 16, pattern: /^[A-Z0-9]{2,5}-[A-Z0-9]{2,8}$/ });
  const v = vuln(req, 'REST-04');
  let rows;
  try {
    rows = v ? await v.productFields(req.db, sku, req.query.fields ?? 'sku,name,brand,category,price,rating', FIELD_MAP, opts())
      : await productFields(req.db, sku, req.query.fields);
  } catch (e) {
    if (e.name === 'MongoServerError') throw new ApiError(400, 'Those fields cannot be selected.');
    throw e;
  }
  if (!rows.length) throw new ApiError(404, 'No such product.');
  const doc = rows[0];
  // What left the API: the supplier's unit cost under any name (a product whose cost equals its price is a gift card).
  const p = await req.db.collection('products').findOne({ sku: { $eq: sku } }, { projection: { priceCents: 1, 'supplier.unitCostCents': 1 } });
  const cost = p && p.supplier ? p.supplier.unitCostCents : null;
  const exposed = cost != null && cost !== p.priceCents && leaves(doc).some((x) => Number(x) === cost);
  await observe(req, { feature: 'api.v2.product', ids: p ? [p._id] : [], fields: exposed ? ['supplier.unitCostCents'] : Object.keys(doc) });
  return { body: { product: { ...doc, ...(doc._id !== undefined && { _id: String(doc._id) }) } } };
}

// ------------------------------------------------------------------ REST-01: click & collect
const PICKUP_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['store', 'code'],
  properties: { store: { type: 'string', enum: PUBLIC_STORES }, code: { type: 'integer', minimum: 100000, maximum: 999999 } },
};

// #region NM2:REST-01 secure
// The body must match the documented types: store from the list, code a six-digit integer, compared with $eq.
async function lookupPickup(db, body) {
  V.body('api.pickups.lookup', PICKUP_SCHEMA, body);
  return db.collection('pickups').findOne({ storeId: { $eq: body.store }, code: { $eq: body.code }, status: 'ready' }, opts());
}
// #endregion

const pickupView = (p) => ({ orderNumber: p.orderNumber, customer: p.customerName, store: p.storeId, items: p.items,
  status: p.status, readyAt: p.readyAt, ...(p.code && { code: p.code }) });

async function pickupLookup(req) {
  const body = wantJson(req);
  const v = vuln(req, 'REST-01');
  let p;
  try {
    p = v ? await v.lookupPickup(req.db, body, opts()) : await lookupPickup(req.db, body);
  } catch (e) {
    if (e.name === 'MongoServerError') throw new ApiError(400, 'store and code are required.');
    throw e;
  }
  await observe(req, { feature: 'api.v2.pickups', ids: p ? [p._id] : [] });
  if (!p) throw new ApiError(404, 'No order is waiting for that code at this store.');
  const { code, ...rest } = p;
  return { body: { pickup: pickupView(rest) } };
}

async function myPickups(req) {
  const u = signedIn(req, 'customer');
  const rows = await req.db.collection('pickups').find({ customerId: u._id }).sort({ readyAt: -1 }).limit(20).toArray();
  return { body: { pickups: rows.map(pickupView) } };
}

// ------------------------------------------------------------------ REST-03: repair cases
const REPAIR_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['caseNumber', 'email'],
  properties: { caseNumber: { type: 'string', pattern: '^RC-[0-9]{6}$' }, email: { type: 'string', maxLength: 254 } },
};
const checkRepairJson = (body) => V.body('api.repairs.lookup', REPAIR_SCHEMA, body);

// #region NM2:REST-03 secure
// Whatever the content type, the values must be strings of the documented shape (a form field parsed into an
// object fails), and both are compared with $eq.
async function lookupCase(db, body) {
  const caseNumber = V.text(body.caseNumber, { pattern: /^RC-[0-9]{6}$/ });
  const email = V.email(body.email);
  return db.collection('repair_cases').findOne({ caseNumber: { $eq: caseNumber }, emailLower: { $eq: email } }, opts());
}
// #endregion

async function repairLookup(req) {
  const isJson = !!(req.nm2Json || req.is('application/json'));
  if (!isJson && !req.is('application/x-www-form-urlencoded')) throw new ApiError(415, 'Send JSON or a form body.');
  const body = req.body || {};
  const v = vuln(req, 'REST-03');
  let c;
  try {
    c = v ? await v.lookupCase(req.db, body, isJson, checkRepairJson, opts()) : await lookupCase(req.db, body);
  } catch (e) {
    if (e.name === 'MongoServerError') throw new ApiError(400, 'caseNumber and email are required.');
    throw e;
  }
  await observe(req, { feature: 'api.v2.repairs', ids: c ? [c._id] : [] });
  if (!c) throw new ApiError(404, 'We could not find a repair with those details.');
  return { body: { repair: { caseNumber: c.caseNumber, customer: c.customerName, company: c.company || null, product: c.product,
    status: c.status, notes: c.notes, createdAt: c.createdAt } } };
}

// ------------------------------------------------------------------ REST-05: billing profile and invoices
const PROFILE_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['company'],
  properties: {
    company: { type: 'string', minLength: 2, maxLength: 80 }, vatId: { type: 'string', pattern: '^[A-Z]{2}[0-9A-Z]{6,12}$' },
    invoiceEmail: { type: 'string', maxLength: 254 },
  },
};
const PATCH_SCHEMA = { ...PROFILE_SCHEMA, required: [] };

function profileView(p) {
  return { company: p ? p.company : null, vatId: p ? p.vatId : null, invoiceEmail: p ? p.invoiceEmail : null };
}

async function getProfile(req) {
  const u = signedIn(req, 'customer');
  return { body: { profile: profileView(await req.db.collection('billing_profiles').findOne({ userId: u._id })) } };
}

async function putProfile(req) {
  const u = signedIn(req, 'customer');
  const body = V.body('api.billing.put', PROFILE_SCHEMA, wantJson(req));
  if (body.invoiceEmail) V.email(body.invoiceEmail);
  await req.db.collection('billing_profiles').updateOne({ userId: u._id }, { $set: { company: body.company, vatId: body.vatId || null,
    invoiceEmail: body.invoiceEmail || u.email } }, { upsert: true });
  return getProfile(req);
}

// #region NM2:REST-05 secure
// PATCH checks its values like PUT, and the invoices query treats the stored company as a string ($eq), so neither
// handler lets a stored object act as an operator.
async function patchProfile(db, userId, body) {
  V.body('api.billing.patch', PATCH_SCHEMA, body);
  if (body.invoiceEmail) V.email(body.invoiceEmail);
  const set = {};
  for (const k of ['company', 'vatId', 'invoiceEmail']) if (body[k] !== undefined) set[k] = body[k];
  await db.collection('billing_profiles').updateOne({ userId }, { $set: set }, { upsert: true });
}

async function invoices(db, profile) {
  if (!profile || typeof profile.company !== 'string') return [];
  return db.collection('invoices').find({ company: { $eq: profile.company } }, opts()).sort({ issuedAt: -1 }).limit(50).toArray();
}
// #endregion

async function patchProfileRoute(req) {
  const u = signedIn(req, 'customer');
  const body = wantJson(req);
  const v = vuln(req, 'REST-05');
  if (v) await v.patchProfile(req.db, u._id, body);
  else await patchProfile(req.db, u._id, body);
  return getProfile(req);
}

async function myInvoices(req) {
  const u = signedIn(req, 'customer');
  const profile = await req.db.collection('billing_profiles').findOne({ userId: u._id });
  const v = vuln(req, 'REST-05');
  let rows = [];
  try {
    rows = profile ? (v ? await v.invoices(req.db, profile, opts()) : await invoices(req.db, profile)) : [];
  } catch (e) {
    if (e.name !== 'MongoServerError') throw e;
    throw new ApiError(400, 'Invoices are not available for this billing profile.');
  }
  await observe(req, { feature: 'api.v2.invoices', ids: rows.map((i) => i._id) });
  return { body: { invoices: rows.map((i) => ({ number: i.number, company: i.company, billedTo: i.billingName,
    orderNumber: i.orderNumber, total: i.totalCents / 100, issuedAt: i.issuedAt })) } };
}

// ------------------------------------------------------------------ REST-06: product waitlists (Redis)
const SKU_RE = /^[A-Z]{3}-[A-Z0-9]{2,5}$/;

// #region NM2:REST-06 secure
// The SKU must look like a SKU (no * ? [ ] \ or other glob characters), the invitation-only check runs on that
// exact value, and the keys are read by their exact names (an index of positions), never by a pattern.
async function waitlist(r, prefix, sku) {
  const s = V.text(sku, { max: 16, pattern: SKU_RE });
  if (INVITE_ONLY.includes(s)) return null;
  const rows = [];
  for (let pos = 1; pos <= 200; pos += 1) {
    const flat = await r.sendCommand(['HGETALL', `${prefix}:wl:${s}:${String(pos).padStart(3, '0')}`]);
    if (!flat || !flat.length) break;
    rows.push(flat);
  }
  return rows;
}
// #endregion

function hashOf(flat) {
  const doc = {};
  for (let i = 0; Array.isArray(flat) && i < flat.length; i += 2) doc[String(flat[i])] = String(flat[i + 1]);
  return doc;
}

async function getWaitlist(req) {
  const r = await req.inst.dropsClient();
  const prefix = req.inst.conn.drops.ns.split(':drop:')[0];
  const v = vuln(req, 'REST-06');
  const sku = req.params.sku;
  const flats = v ? await v.waitlist(r, prefix, sku, INVITE_ONLY) : await waitlist(r, prefix, sku);
  if (flats === null) throw new ApiError(403, 'This waitlist is by invitation only.');
  const rows = flats.map(hashOf).filter((w) => w.id);
  await observe(req, { feature: 'api.v2.waitlists', ids: rows.map((w) => w.id) });
  if (!rows.length) throw new ApiError(404, 'There is no waitlist for that product.');
  return { body: { sku: typeof sku === 'string' ? sku : null, waiting: rows.length,
    entries: rows.sort((a, b) => Number(a.position) - Number(b.position)).map((w) => ({
      position: Number(w.position), name: w.name, joined: w.joined, ...(w.company && { company: w.company }),
      ...(w.email && { email: w.email }) })) } };
}

async function listWaitlists(req) {
  const products = await req.db.collection('products').find({ sku: { $in: ['UPC-LNT', 'UPC-SKY', 'UPC-HLO'] } }, { projection: CARD }).toArray();
  return { body: { waitlists: products.map((p) => ({ sku: p.sku, name: p.name, url: `/api/v2/waitlists/${p.sku}` })) } };
}

// ------------------------------------------------------------------ REST-07: coupon checks
const COUPON_SCHEMA = { type: 'object', additionalProperties: false, required: ['code'], properties: { code: { type: 'string', minLength: 3, maxLength: 40 } } };
const couponWindows = new Map();

function rateLimit(req) {
  const key = `${req.binding ? req.binding.lab : 'live'}:${req.user ? req.user._id : req.ip}`;
  const now = Date.now();
  const w = couponWindows.get(key);
  if (!w || now - w.start > 60000) {
    couponWindows.set(key, { start: now, n: 1 });
    if (couponWindows.size > 5000) couponWindows.clear();
    return;
  }
  w.n += 1;
  if (w.n > COUPON_CHECKS_PER_MINUTE) throw new ApiError(429, `Too many coupon checks: ${COUPON_CHECKS_PER_MINUTE} a minute.`);
}

// #region NM2:REST-07 secure
// The code must be a string; it is compared with $eq, so a pattern or an operator is just a code that does not exist.
async function validateCoupon(db, body) {
  V.body('api.coupons.validate', COUPON_SCHEMA, body);
  return db.collection('coupons').findOne({ code: { $eq: body.code }, active: true }, { projection: { code: 1, description: 1, audience: 1 }, ...opts() });
}
// #endregion

async function couponValidate(req) {
  signedIn(req, 'customer');
  if (!req.nm2Batched) rateLimit(req);
  const body = wantJson(req);
  const v = vuln(req, 'REST-07');
  let c;
  try {
    c = v ? await v.validateCoupon(req.db, body, opts()) : await validateCoupon(req.db, body);
  } catch (e) {
    if (e.name !== 'MongoServerError') throw e;
    c = null;
  }
  // Confirmed: the exact code of a coupon was given (a pattern that only matches one confirms nothing).
  const exact = c && typeof body.code === 'string' && body.code === c.code;
  await observe(req, { feature: 'api.v2.coupons.validate', kind: 'confirmed', ids: exact ? [c._id] : [] });
  if (!c) return { body: { valid: false } };
  return { body: { valid: true, description: c.description, ...(c.audience !== 'public' && { note: 'Not available to all customers.' }) } };
}

// ------------------------------------------------------------------ REST-08: seller payouts (CouchDB)
const PAYOUT_FIELDS = ['_id', 'period', 'amount', 'status', 'reference'];

// #region NM2:REST-08 secure
// The cursor is opaque and signed: it carries CouchDB's bookmark only. The selector is built here from the seller's
// own id and the query runs inside the seller's partition, so no cursor can widen it.
async function payoutsPage(couch, seller, cursor) {
  let bookmark;
  if (cursor !== undefined) {
    const raw = U.unsign(V.text(cursor, { max: 2000 }));
    if (!raw) throw new V.BadInput('That cursor is not valid.');
    const cut = raw.indexOf('|');
    if (cut < 0 || raw.slice(0, cut) !== seller.sellerId) throw new V.BadInput('That cursor is not valid.');
    bookmark = raw.slice(cut + 1);
  }
  const find = { selector: { type: 'payout' }, fields: PAYOUT_FIELDS, limit: 10 };
  if (bookmark) find.bookmark = bookmark;
  const out = await couch.post(`/${couch.db}/_partition/${encodeURIComponent(seller.sellerId)}/_find`, find);
  const docs = out.docs || [];
  return { docs, next: docs.length === 10 ? U.sign(`${seller.sellerId}|${out.bookmark}`) : null };
}
// #endregion

async function sellerPayouts(req) {
  const u = signedIn(req, 'seller');
  const v = vuln(req, 'REST-08');
  let page;
  try {
    page = v ? await v.payoutsPage(req.inst.couch, u, req.query.cursor, PAYOUT_FIELDS) : await payoutsPage(req.inst.couch, u, req.query.cursor);
  } catch (e) {
    if (e instanceof SyntaxError || e.status === 502 || e instanceof TypeError) throw new ApiError(400, 'That cursor is not valid.');
    throw e;
  }
  await observe(req, { feature: 'api.v2.seller.payouts', ids: page.docs.map((d) => d._id).filter(Boolean) });
  return { body: { payouts: page.docs, next: page.next } };
}

// ------------------------------------------------------------------ REST-09: licence check (internal)
const LICENCE_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['orderNumber', 'key'],
  properties: { orderNumber: { type: 'string', pattern: '^NM2-[0-9]{6}$' }, key: { type: 'string', pattern: '^NXS-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$' } },
};

// #region NM2:REST-09 secure
// Both values must be strings of the documented shape, compared with $eq: the answer can only confirm a whole key.
async function verifyLicence(db, body) {
  V.body('api.licences.verify', LICENCE_SCHEMA, body);
  const order = await db.collection('orders').findOne({ orderNumber: { $eq: body.orderNumber } }, { projection: { _id: 1 }, ...opts() });
  if (!order) return null;
  return db.collection('licenses').findOne({ orderId: order._id, key: { $eq: body.key } }, { projection: { key: 1 }, ...opts() });
}
// #endregion

async function licenceVerify(req) {
  signedIn(req, 'customer');
  const body = wantJson(req);
  const v = vuln(req, 'REST-09');
  let lic;
  try {
    lic = v ? await v.verifyLicence(req.db, body, opts()) : await verifyLicence(req.db, body);
  } catch (e) {
    if (e.name !== 'MongoServerError') throw e;
    lic = null;
  }
  const exact = lic && typeof body.key === 'string' && body.key === lic.key;
  await observe(req, { feature: 'api.v2.licences.verify', kind: 'confirmed', ids: exact ? [lic._id] : [] });
  return { status: lic ? 204 : 404 };
}

// ------------------------------------------------------------------ route table, batch, edge rules
const ROUTES = [
  ['GET', '/products', listProducts],
  ['GET', '/products/:sku', getProduct],
  ['POST', '/pickups/lookup', pickupLookup],
  ['GET', '/me/pickups', myPickups],
  ['POST', '/repairs/lookup', repairLookup],
  ['GET', '/me/billing-profile', getProfile],
  ['PUT', '/me/billing-profile', putProfile],
  ['PATCH', '/me/billing-profile', patchProfileRoute],
  ['GET', '/me/invoices', myInvoices],
  ['GET', '/waitlists', listWaitlists],
  ['GET', '/waitlists/:sku', getWaitlist],
  ['POST', '/coupons/validate', couponValidate],
  ['GET', '/seller/payouts', sellerPayouts],
  ['POST', '/internal/licences/verify', licenceVerify],
].map(([method, pattern, handler]) => ({
  method, handler, names: [...pattern.matchAll(/:(\w+)/g)].map((m) => m[1]),
  re: new RegExp(`^${pattern.replace(/:(\w+)/g, '([^/]+)')}/?$`),
}));

function match(method, path) {
  let pathMatched = false;
  for (const r of ROUTES) {
    const m = r.re.exec(path);
    if (!m) continue;
    pathMatched = true;
    if (r.method === method || (method === 'HEAD' && r.method === 'GET')) {
      let params;
      try {
        params = Object.fromEntries(r.names.map((n, i) => [n, decodeURIComponent(m[i + 1])]));
      } catch {
        return { status: 400 };
      }
      return { route: r, params };
    }
  }
  return { status: pathMatched ? 405 : 404 };
}

async function run(req, method, path) {
  const found = match(method, path);
  if (!found.route) return { status: found.status, body: { error: found.status === 405 ? 'Method not allowed.' : found.status === 400 ? 'Bad path.' : 'Not found' } };
  req.params = found.params;
  try {
    const out = await found.route.handler(req);
    return { status: out.status || 200, body: out.body };
  } catch (e) {
    if (e instanceof V.BadInput) return { status: 400, body: { error: e.message } };
    if (e.expose && e.status) return { status: e.status, body: { error: e.message } };
    throw e;
  }
}

const BATCH_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['requests'],
  properties: {
    requests: {
      type: 'array', minItems: 1, maxItems: BATCH_MAX,
      items: {
        type: 'object', additionalProperties: false, required: ['method', 'path'],
        properties: {
          id: { type: 'string', maxLength: 40 }, method: { type: 'string', enum: ['GET', 'POST'] },
          path: { type: 'string', pattern: '^/[A-Za-z0-9/_.%?=&-]{0,300}$' }, body: {},
        },
      },
    },
  },
};

// One call, up to 50 sub-requests run in order through the same handlers. Coupon checks inside a batch count as
// one call against the per-minute allowance (the batch itself is the call).
async function batch(req) {
  const body = V.body('api.batch', BATCH_SCHEMA, wantJson(req));
  const coupons = body.requests.some((s) => s.path.startsWith('/coupons/'));
  if (coupons) rateLimit(req);
  const responses = [];
  for (const sub of body.requests) {
    const url = new URL(sub.path, 'http://nexamart2.invalid');
    if (url.pathname === '/batch') { responses.push({ id: sub.id, status: 400, body: { error: 'Batches cannot be nested.' } }); continue; }
    const subReq = Object.create(req, {
      method: { value: sub.method }, body: { value: sub.body === undefined ? {} : sub.body },
      query: { value: Object.fromEntries(url.searchParams) }, params: { value: {}, writable: true },
      nm2Json: { value: true }, nm2Batched: { value: true },
    });
    responses.push({ id: sub.id, ...(await run(subReq, sub.method, url.pathname)) });
  }
  return { body: { responses } };
}

router.get('/api/v2/openapi.json', (req, res) => res.json(openapi.publicSpec()));
router.get('/api/v2/openapi.internal.json', (req, res) => res.json(openapi.internalSpec()));

router.post('/api/v2/batch', async (req, res) => {
  try {
    const r = await batch(req);
    return res.json(r.body);
  } catch (e) {
    if (e instanceof V.BadInput) return res.status(400).json({ error: e.message });
    if (e.expose && e.status) return res.status(e.status).json({ error: e.message });
    throw e;
  }
});

// The Very Hard and Insane REST labs' routes (PLAN.md §13) run behind the same edge, before the route table.
router.use(require('./api-hard'));

router.use('/api/v2', async (req, res, next) => {
  if (req.method === 'OPTIONS') return res.set('Allow', METHODS.join(', ')).status(204).end();
  const out = await run(req, req.method, req.path);
  if (out.status === 404 && out.body && out.body.error === 'Not found') return next();
  if (out.body === undefined) return res.status(out.status).end();
  return res.status(out.status).json(out.body);
});

// ------------------------------------------------------------------ the Developers page
router.get('/developers', (req, res) => res.render('developers.njk', { title: 'Developers | NexaMart2' }));

module.exports = router;
module.exports.secure = { v1Products, productFields, lookupPickup, lookupCase, patchProfile, invoices, waitlist, validateCoupon, payoutsPage, verifyLicence };
