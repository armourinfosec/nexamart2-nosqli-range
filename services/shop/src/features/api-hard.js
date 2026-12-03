'use strict';
// The app API (/api/v2) routes of the Very Hard and Insane REST labs (PLAN.md §13): store stock behind the edge rule
// set, the partner statements API, app search, Seller Hub listing transfers, device checks and the payroll report,
// partner onboarding and the partner sandbox, pickup lockers, and delivery zones and depots.
//
// Mounted inside features/api.js after the API edge (methods, X-HTTP-Method-Override, X-Requested-With) and before
// the route table's catch-all. The pages that go with these routes are in features/hard-pages.js.
const crypto = require('crypto');
const express = require('express');
const config = require('../config');
const db = require('../db');
const { vuln } = require('../dispatch');
const { observe } = require('../observe');
const V = require('../validation');
const U = require('../util');
const { ensureSession, saveSession } = require('../context');

const router = express.Router();
const opts = () => ({ maxTimeMS: config.maxQueryMs });
const PUBLIC_STORES = ['S-01', 'S-02', 'S-03', 'S-04', 'S-05'];
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
const sameText = (a, b) => typeof a === 'string' && typeof b === 'string' && crypto.timingSafeEqual(sha(a), sha(b));

class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.expose = true;
    this.extra = extra || {};
  }
}

// Runs a handler that returns { status, body, headers } and turns expected errors into JSON answers.
function handle(fn) {
  return async (req, res) => {
    try {
      const out = await fn(req, res);
      if (out.headers) res.set(out.headers);
      if (out.body === undefined) return res.status(out.status || 200).end();
      return res.status(out.status || 200).json(out.body);
    } catch (e) {
      if (e instanceof V.BadInput) return res.status(400).json({ error: e.message });
      if (e instanceof HttpError) return res.status(e.status).json({ error: e.message, ...e.extra });
      throw e;
    }
  };
}

function signedIn(req, kind) {
  const u = req.user;
  const ok = u && (kind === 'customer' ? u.type === 'customer' : (u.roles || []).includes(kind));
  if (!ok) throw new HttpError(401, 'Please sign in.');
  return u;
}

function staffWith(req, role) {
  const u = req.user;
  if (!u || u.type !== 'staff') throw new HttpError(401, 'Please sign in with a staff account.');
  if (!(u.roles || []).includes(role) && !(u.roles || []).includes('administrator')) throw new HttpError(403, 'Your role cannot use this report.');
  return u;
}

function wantJson(req) {
  if (!req.is('application/json')) throw new HttpError(415, 'Send JSON.');
  return req.body && typeof req.body === 'object' ? req.body : {};
}

const mongoFailed = (e) => e && (e.name === 'MongoServerError' || e.name === 'BSONError' || e.name === 'MongoInvalidArgumentError');

// ================================================================== REST-VH-01: store stock behind the edge rules
// The edge rule set (both builds) reads the raw request bytes, the way a WAF in front of the API does. The raw body is
// kept by the body parsers for /api/v2/stores/ (server.js).
const EDGE_MAX_BODY = 160;

function edgeRules(req) {
  const raw = typeof req.rawBody === 'string' ? req.rawBody : '';
  const q = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?') + 1) : '';
  let body;
  let query;
  try {
    body = decodeURIComponent(raw.replace(/\+/g, ' '));
    query = decodeURIComponent(q.replace(/\+/g, ' '));
  } catch {
    return 'NX-920230';  // invalid URL encoding
  }
  if (raw.length > EDGE_MAX_BODY) return 'NX-920380';  // body too large for this route
  if (/[^\t\n\r\x20-\x7e]/.test(raw)) return 'NX-920270';  // bytes outside printable ASCII
  if (body.includes('$') || query.includes('$')) return 'NX-942110';  // a database operator
  return null;
}

const STOCK_SKU = /^[A-Z0-9]{2,5}-[A-Z0-9]{3,5}$/;

// #region NM2:REST-VH-01 secure
// Both values must be strings: the SKU of the documented shape, the store one of the public stores, compared with $eq.
// The edge rules stay in front, but the handler no longer depends on them.
async function stockFor(dbh, body) {
  const sku = V.text(body.sku, { max: 12, pattern: STOCK_SKU, message: 'sku is a product SKU, for example AX2-MILK.' });
  const store = V.oneOf(body.store, PUBLIC_STORES, { message: `store is one of ${PUBLIC_STORES.join(', ')}.` });
  return dbh.collection('store_stock').find({ sku: { $eq: sku }, store: { $eq: store } }, opts()).limit(50).toArray();
}
// #endregion

router.post('/api/v2/stores/stock', handle(async (req) => {
  const rule = edgeRules(req);
  if (rule) throw new HttpError(403, 'Blocked by the API edge rule set.', { rule });
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const v = vuln(req, 'REST-VH-01');
  let rows;
  try {
    rows = v ? await v.stockFor(req.db, body, opts()) : await stockFor(req.db, body);
  } catch (e) {
    if (!mongoFailed(e)) throw e;
    throw new HttpError(400, 'The stock check could not be run.');
  }
  await observe(req, { feature: 'api.v2.stores.stock', ids: rows.map((r) => r._id) });
  return { body: { stock: rows.map((r) => ({ store: r.store, storeName: r.storeName, sku: r.sku, qty: r.qty,
    ...(r.allocation && { allocation: r.allocation, allocationRef: r.allocationRef }) })) } };
}));

// ================================================================== REST-VH-02: the partner statements API
const KEY_FORMAT = 'X-Api-Key is "<key id>.<secret>" as issued (partner SDK 2.x; SDK 1.x sent its JSON credentials object).';
const STATEMENTS_PATH = '/api/v2/partner/statements';

// #region NM2:REST-VH-02 secure
// Only the documented key format is read. The key is found by its exact id and the secret compared in the shop, in
// constant time, so the lookup cannot be asked a question about the secret.
function credentialsOf(header) {
  const m = /^(pk_live_[a-z]{3,20})\.([0-9a-f]{32})$/.exec(typeof header === 'string' ? header.trim() : '');
  return m ? { id: m[1], secret: m[2] } : null;
}

async function findKey(dbh, cred) {
  const key = await dbh.collection('partner_keys').findOne({ id: { $eq: cred.id }, active: true }, opts());
  return key && sameText(key.secret, cred.secret) ? key : null;
}
// #endregion

async function partnerKey(req) {
  const header = req.get('X-Api-Key');
  if (!header) throw new HttpError(401, `Send your partner key. ${KEY_FORMAT}`);
  const v = vuln(req, 'REST-VH-02');
  const cred = v ? v.credentialsOf(header) : credentialsOf(header);
  if (!cred) throw new HttpError(401, KEY_FORMAT);
  let key;
  try {
    key = v ? await v.findKey(req.db, cred, opts()) : await findKey(req.db, cred);
  } catch (e) {
    if (!mongoFailed(e)) throw e;
    key = null;
  }
  if (!key) throw new HttpError(401, 'That partner key is not valid.');
  return key;
}

router.get('/api/v2/partner/ping', handle(async (req) => {
  await partnerKey(req);
  return { status: 204 };
}));

router.get(STATEMENTS_PATH, handle(async (req) => {
  const key = await partnerKey(req);
  const ts = req.get('X-Timestamp') || '';
  if (!/^[0-9]{10}$/.test(ts) || Math.abs(Date.now() / 1000 - Number(ts)) > 300) {
    throw new HttpError(401, 'X-Timestamp is the Unix time in seconds, within 5 minutes of ours.');
  }
  const want = crypto.createHmac('sha256', String(key.secret)).update(`GET\n${STATEMENTS_PATH}\n${ts}`).digest('hex');
  const sig = (req.get('X-Signature') || '').toLowerCase();
  if (!sameText(sig, want)) throw new HttpError(401, 'X-Signature does not match: hex HMAC-SHA256 of "GET\\n<path>\\n<timestamp>" with your key secret.');
  const rows = await req.db.collection('partner_statements').find({ keyId: key.id }, opts()).sort({ period: 1 }).limit(24).toArray();
  await observe(req, { feature: 'api.v2.partner.statements', ids: rows.map((r) => r._id) });
  return { body: { partner: key.partner, statements: rows.map((r) => ({ period: r.period, amount: r.amountCents / 100, reference: r.reference })) } };
}));

// ================================================================== REST-VH-03: app search (Redis Query Engine)
// #region NM2:REST-VH-03 secure
// The words are normalised first, then only letters and digits are kept, and each word is a query parameter
// (PARAMS): no text from the request is ever query syntax.
async function appQuery(client, q) {
  const text = V.text(q, { max: 48, optional: true, message: 'q is 48 characters at most.' });
  const words = (text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).slice(0, 6);
  const params = [];
  const terms = words.map((w, i) => { params.push(`t${i}`, w); return `$t${i}`; });
  const query = `@status:{published} @audience:{consumer}${terms.length ? ` @name:(${terms.join(' ')})` : ''}`;
  const args = ['FT.SEARCH', 'nm2:idx:catalog', query];
  if (params.length) args.push('PARAMS', String(params.length), ...params);
  return client.sendCommand([...args, 'LIMIT', '0', '20', 'DIALECT', '2']);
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

router.get('/api/v2/search', handle(async (req) => {
  const client = await db.search();
  const v = vuln(req, 'REST-VH-03');
  let reply;
  try {
    reply = v ? await v.appQuery(client, req.query.q) : await appQuery(client, req.query.q);
  } catch (e) {
    if (e instanceof V.BadInput) throw e;
    if (e instanceof RangeError) throw new V.BadInput(e.message);
    throw new HttpError(400, 'The search could not be run.');
  }
  const rows = parseSearch(reply);
  await observe(req, { feature: 'api.v2.search', ids: rows.map((r) => r.id).filter(Boolean) });
  return { body: { count: rows.length, results: rows.map((r) => ({ sku: r.key.replace(/^nm2:prod:/, ''), name: r.name || null,
    brand: r.brand || null, price: r.price === undefined ? null : Number(r.price), status: r.status || null })) } };
}));

// ================================================================== REST-VH-04: Seller Hub listing transfers (CouchDB)
const LISTING_FIELDS = ['_id', 'sku', 'title', 'status', 'price', 'transfer_code'];

// #region NM2:REST-VH-04 secure
// The duplicate check takes one SKU, a string of the documented shape compared with $eq: no field name or operator
// from the request reaches the selector.
async function listingExists(couch, match) {
  const ok = match && typeof match === 'object' && !Array.isArray(match) && Object.keys(match).length === 1;
  const sku = ok ? V.text(match.sku, { max: 16, pattern: /^[A-Z]{3}-[A-Z0-9-]{3,8}$/, message: 'match is {"sku": "<SKU>"}.' }) : null;
  if (!sku) throw new V.BadInput('match is {"sku": "<SKU>"}.');
  const out = await couch.post(`/${couch.db}/_find`, { selector: { type: 'listing', sku: { $eq: sku } }, fields: ['_id'], limit: 1 });
  return (out.docs || []).length > 0;
}
// #endregion

router.get('/api/v2/seller/listings', handle(async (req) => {
  const u = signedIn(req, 'seller');
  const couch = req.inst.couch;
  const out = await couch.post(`/${couch.db}/_partition/${encodeURIComponent(u.sellerId)}/_find`,
    { selector: { type: 'listing', transfer_code: { $exists: true } }, fields: LISTING_FIELDS, limit: 50 });
  return { body: { listings: (out.docs || []).map((d) => ({ id: d._id, sku: d.sku, title: d.title, status: d.status,
    price: d.price, transfer_code: d.transfer_code })) } };
}));

router.post('/api/v2/seller/listings/exists', handle(async (req) => {
  signedIn(req, 'seller');
  const body = wantJson(req);
  const v = vuln(req, 'REST-VH-04');
  let exists;
  try {
    exists = v ? await v.listingExists(req.inst.couch, body.match) : await listingExists(req.inst.couch, body.match);
  } catch (e) {
    if (e instanceof TypeError) throw new V.BadInput(e.message);
    if (e.status === 502) throw new HttpError(400, 'The check could not be run.');
    throw e;
  }
  return { body: { exists } };
}));

router.post('/api/v2/seller/listings/transfer', handle(async (req) => {
  const u = signedIn(req, 'seller');
  const body = wantJson(req);
  const sku = V.text(body.sku, { max: 16, pattern: /^[A-Z]{3}-[A-Z0-9-]{3,8}$/, message: 'sku is the listing\'s SKU, for example BBC-107.' });
  const code = V.text(body.transferCode, { max: 12, min: 12, pattern: /^[A-Z0-9]{12}$/, message: 'transferCode is the 12-character transfer code.' });
  const couch = req.inst.couch;
  const found = await couch.post(`/${couch.db}/_find`, { selector: { type: 'listing', sku: { $eq: sku } }, limit: 1 });
  const doc = (found.docs || [])[0];
  if (!doc || !sameText(doc.transfer_code, code)) throw new HttpError(404, 'No listing matches that SKU and transfer code.');
  if (doc.seller_id === u.sellerId) throw new HttpError(400, 'That listing is already in your shop.');
  await observe(req, { feature: 'api.v2.seller.listings.transfer', ids: [doc._id] });
  return { status: 202, body: { listingId: doc._id, sku: doc.sku, title: doc.title, from: doc.seller_name, price: doc.price,
    status: 'transfer requested', note: 'The listing moves to your shop when the current seller confirms.' } };
}));

// ================================================================== SOAP-INS-04: integration webhook deliveries
// The second step of the seller sync chain (the first is PullListings, features/soap-returns.js). The scope (delivery
// events of the caller's own seller id) is set in integrationEvents, region NM2:SOAP-INS-04 secure.
router.post('/api/v2/seller/integrations/:id/events/search', handle(async (req) => {
  const u = signedIn(req, 'seller');
  const body = wantJson(req);
  const id = V.text(req.params.id, { max: 24, pattern: /^S-[0-9]{4}:int-[0-9a-f]{12}$/, message: 'Unknown integration.' });
  const couch = req.inst.couch;
  let events;
  try {
    const found = await couch.post(`/${couch.db}/_partition/${encodeURIComponent(id.split(':')[0])}/_find`,
      { selector: { type: 'integration', _id: { $eq: id } }, limit: 1 });
    const integration = (found.docs || [])[0];
    if (!integration) throw new HttpError(404, 'Unknown integration.');
    events = await require('./soap-returns').integrationEvents(req, integration, u, body.filter);
  } catch (e) {
    if (e instanceof TypeError) throw new V.BadInput(e.message);
    if (e.status === 502) throw new HttpError(400, 'The search could not be run.');
    throw e;
  }
  await observe(req, { feature: 'api.v2.seller.integrations.events', ids: events.map((d) => d._id) });
  return { body: { events: events.map(({ _rev, type, ...rest }) => ({ ...rest, id: rest._id })) } };
}));

// ================================================================== GQL-INS-04: trade price sheets
// The last step of the trade quote chain (features/graphql-hub.js): a price sheet opens with its exact access code.
router.get('/api/v2/price-sheets/:id', handle(async (req) => {
  signedIn(req, 'customer');
  const id = V.text(req.params.id, { max: 9, pattern: /^PS-[A-Z0-9]{4,6}$/, message: 'Unknown price sheet.' });
  const sheet = await req.db.collection('price_sheets').findOne({ _id: { $eq: id } }, opts());
  if (!sheet) throw new HttpError(404, 'Unknown price sheet.');
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  if (!code) throw new HttpError(403, 'A 10-character access code is needed: ?code=<code> (it is on your trade agreement).');
  if (!sameText(sheet.accessCode, code)) throw new HttpError(403, 'That access code does not open this price sheet.');
  await observe(req, { feature: 'api.v2.price-sheets', ids: [sheet._id] });
  return { body: { sheet: { id: sheet._id, accountNo: sheet.accountNo, company: sheet.company, discountPct: sheet.discountPct,
    contractRef: sheet.contractRef, lines: sheet.lines } } };
}));

// ================================================================== REST-INS-01: device check and the payroll report
const DEVICE_TOKEN = /^dt_[0-9a-f]{40}$/;
const COMPARE = ['payroll_runs_2025', 'payroll_budget'];
const ROW = { _id: 0, department: 1, headcount: 1, grossCents: 1 };

// #region NM2:REST-INS-01 secure
// The device check takes a token of the documented shape and compares it in the shop, in constant time, with the
// account's active devices. The report's comparison is one of two named collections; its pipeline is built here.
async function trustedDevice(dbh, user, token) {
  if (typeof token !== 'string' || !DEVICE_TOKEN.test(token)) return null;
  const devices = await dbh.collection('devices').find({ userId: user._id, revoked: false }, opts()).toArray();
  return devices.find((d) => sameText(d.token, token)) || null;
}

async function payrollReport(dbh, period, compareWith) {
  const compare = V.oneOf(compareWith, COMPARE, { optional: true, message: 'compareWith: payroll_runs_2025 or payroll_budget.' });
  const pipeline = [{ $match: { period: { $eq: period } } }, { $project: { ...ROW, source: { $literal: 'payroll_runs' } } }];
  if (compare) {
    const other = compare === 'payroll_budget' ? period : period.replace('2026', '2025');
    pipeline.push({ $unionWith: { coll: compare, pipeline: [{ $match: { period: { $eq: other } } }, { $project: { ...ROW, source: { $literal: compare } } }] } });
  }
  pipeline.push({ $sort: { department: 1, source: 1 } }, { $limit: 100 });
  return dbh.collection('payroll_runs').aggregate(pipeline, opts()).toArray();
}
// #endregion

router.post('/api/v2/devices/verify', handle(async (req) => {
  const body = wantJson(req);
  const email = V.email(body.email, { message: 'Send {"email": "<account email>", "token": "<device token>"}.' });
  const user = await req.db.collection('users').findOne({ emailLower: { $eq: email } }, opts());
  if (!user) return { body: { trusted: false } };
  const v = vuln(req, 'REST-INS-01');
  let device;
  try {
    device = v ? await v.trustedDevice(req.db, user, body.token, opts()) : await trustedDevice(req.db, user, body.token);
  } catch (e) {
    if (!mongoFailed(e)) throw e;
    device = null;
  }
  return { body: { trusted: !!device } };
}));

router.post('/api/v2/staff/payroll/report', handle(async (req) => {
  staffWith(req, 'finance_manager');
  const body = wantJson(req);
  const period = V.text(body.period, { max: 7, pattern: /^2026-0[1-6]$/, message: 'period is a 2026 month from 2026-01 to 2026-06.' });
  const v = vuln(req, 'REST-INS-01');
  let rows;
  try {
    rows = v ? await v.payrollReport(req.db, period, body.compareWith, opts()) : await payrollReport(req.db, period, body.compareWith);
  } catch (e) {
    if (e instanceof TypeError) throw new V.BadInput(e.message);
    if (!mongoFailed(e)) throw e;
    throw new HttpError(400, 'The report could not be run.');
  }
  await observe(req, { feature: 'api.v2.staff.payroll.report', ids: rows.map((r) => r._id).filter(Boolean) });
  return { body: { period, rows } };
}));

// ================================================================== REST-INS-02: partner onboarding and the sandbox
const ORDER_STATUSES = ['delivered', 'in transit', 'collected'];

// #region NM2:REST-INS-02 secure
// The partner code and passcode are strings of the documented shape; the passcode is compared in the shop. The
// sandbox search takes two documented filters, compared with $eq, and the sandbox scope is set by the server.
async function openApplication(dbh, body) {
  const code = V.text(body.partnerCode, { max: 8, pattern: /^[A-Z]{3}-[0-9]{4}$/, message: 'partnerCode looks like ABC-1234.' });
  const otp = V.text(body.otp, { max: 6, min: 6, pattern: /^[0-9]{6}$/, message: 'otp is the six-digit passcode.' });
  const app = await dbh.collection('partner_applications').findOne({ partnerCode: { $eq: code }, status: 'pending' }, opts());
  return app && sameText(app.otp, otp) ? app : null;
}

async function sandboxOrders(dbh, app, filter) {
  const f = filter === undefined ? {} : filter;
  if (!f || typeof f !== 'object' || Array.isArray(f) || Object.keys(f).some((k) => !['status', 'orderRef'].includes(k))) {
    throw new V.BadInput('filter takes status and orderRef.');
  }
  const query = { environment: 'sandbox', partnerId: app.partnerId };
  if (f.status !== undefined) query.status = { $eq: V.oneOf(f.status, ORDER_STATUSES, { message: `status is one of ${ORDER_STATUSES.join(', ')}.` }) };
  if (f.orderRef !== undefined) query.orderRef = { $eq: V.text(f.orderRef, { max: 20, pattern: /^SBX-[0-9]{6}$/, message: 'orderRef is a sandbox order reference.' }) };
  return dbh.collection('partner_orders').find(query, opts()).limit(50).toArray();
}
// #endregion

router.post('/api/v2/partners/onboarding/session', handle(async (req, res) => {
  const body = wantJson(req);
  const v = vuln(req, 'REST-INS-02');
  let app;
  try {
    app = v ? await v.openApplication(req.db, body, opts()) : await openApplication(req.db, body);
  } catch (e) {
    if (!mongoFailed(e)) throw e;
    app = null;
  }
  if (!app) throw new HttpError(401, 'That partner code and passcode do not match a pending application.');
  await ensureSession(req, res);
  await saveSession(req, { data: { ...(req.session.data || {}), onboarding: String(app._id) } });
  return { body: { ok: true, company: app.company, step: app.step, next: '/partners/join/kit' } };
}));

router.post('/api/v2/partners/sandbox/orders/search', handle(async (req) => {
  const key = V.text(req.get('X-Sandbox-Key'), { max: 28, pattern: /^sbx_[0-9a-f]{24}$/, message: 'Send your sandbox key in X-Sandbox-Key.' });
  const app = await req.db.collection('partner_applications').findOne({ sandboxKey: { $eq: key } }, opts());
  if (!app) throw new HttpError(401, 'That sandbox key is not valid.');
  const body = wantJson(req);
  const v = vuln(req, 'REST-INS-02');
  let rows;
  try {
    rows = v ? await v.sandboxOrders(req.db, app, body.filter, opts()) : await sandboxOrders(req.db, app, body.filter);
  } catch (e) {
    if (!mongoFailed(e)) throw e;
    throw new HttpError(400, 'The search could not be run.');
  }
  await observe(req, { feature: 'api.v2.partners.sandbox.orders', ids: rows.map((r) => r._id) });
  return { body: { environment: 'sandbox', count: rows.length, orders: rows.map(({ _id, ...rest }) => rest) } };
}));

// ================================================================== REST-INS-03: pickup lockers (Redis)
async function scanAll(r, pattern) {
  const keys = [];
  let cursor = '0';
  do {
    const [next, batch] = await r.sendCommand(['SCAN', cursor, 'MATCH', pattern, 'COUNT', '500']);
    cursor = String(next);
    keys.push(...batch.map(String));
  } while (cursor !== '0' && keys.length < 200);
  return keys;
}

// #region NM2:REST-INS-03 secure
// The store and locker are checked against their documented shapes before they are part of a key name or pattern,
// and the code check asks for one exact key (EXISTS), never a pattern.
async function lockersAt(r, ns, store) {
  V.text(store, { max: 4, pattern: /^S-0[1-5]$/, message: 'store is one of S-01 to S-05.' });
  return scanAll(r, `${ns}:locker:${store}:*`);
}

async function codeMatches(r, ns, store, locker, code) {
  V.text(store, { max: 4, pattern: /^S-0[1-5]$/, message: 'store is one of S-01 to S-05.' });
  V.text(locker, { max: 2, pattern: /^[0-9]{2}$/, message: 'locker is two digits.' });
  if (typeof code !== 'string' || !/^[A-Z0-9]{6}$/.test(code)) return false;
  return Number(await r.sendCommand(['EXISTS', `${ns}:lockerpin:${store}:${locker}:${code}`])) === 1;
}
// #endregion

const lockerNs = (req) => req.inst.conn.drops.ns.split(':drop:')[0];

async function hashOf(r, key) {
  const flat = await r.sendCommand(['HGETALL', key]);
  const doc = {};
  for (let i = 0; Array.isArray(flat) && i < flat.length; i += 2) doc[String(flat[i])] = String(flat[i + 1]);
  return doc;
}

router.get('/api/v2/lockers/:store', handle(async (req) => {
  const r = await req.inst.dropsClient();
  const ns = lockerNs(req);
  const v = vuln(req, 'REST-INS-03');
  const keys = v ? await v.lockersAt(r, ns, req.params.store) : await lockersAt(r, ns, req.params.store);
  const lockers = [];
  for (const key of keys.sort().slice(0, 100)) {
    const h = await hashOf(r, key);
    if (h.locker) lockers.push({ store: h.store, locker: h.locker, size: h.size, status: h.status });
  }
  return { body: { lockers } };
}));

router.get('/api/v2/lockers/:store/:locker/check', handle(async (req) => {
  const r = await req.inst.dropsClient();
  const ns = lockerNs(req);
  const v = vuln(req, 'REST-INS-03');
  const { store, locker } = req.params;
  const valid = v ? await v.codeMatches(r, ns, store, locker, req.query.code) : await codeMatches(r, ns, store, locker, req.query.code);
  return { body: { valid } };
}));

// ================================================================== REST-INS-04: addresses, delivery zones, depots
const ZONE_FIELDS = { _id: 0, postcodePrefix: 1, district: 1, depot: 1, sameDay: 1, active: 1, public: 1 };

// #region NM2:REST-INS-04 secure
// A stored zone is two documented fields, a three-digit prefix and an optional district name. The delivery page
// reads it back as data: the lookup compares the prefix with $eq after the server's own active and public scope.
async function saveZone(dbh, userId, addressId, zone) {
  const ok = zone && typeof zone === 'object' && !Array.isArray(zone) && Object.keys(zone).every((k) => ['postcodePrefix', 'district'].includes(k));
  if (!ok) throw new V.BadInput('zone is {"postcodePrefix": "021", "district": "Easton central"}.');
  const clean = { postcodePrefix: V.text(zone.postcodePrefix, { max: 3, min: 3, pattern: /^[0-9]{3}$/, message: 'postcodePrefix is three digits.' }) };
  if (zone.district !== undefined) clean.district = V.text(zone.district, { max: 60, message: 'district is a name.' });
  await dbh.collection('address_zones').deleteOne({ _id: addressId });
  await dbh.collection('address_zones').insertOne({ _id: addressId, userId, zone: clean, updatedAt: new Date() });
  return clean;
}

async function zoneFor(dbh, stored) {
  const prefix = stored && typeof stored.postcodePrefix === 'string' ? stored.postcodePrefix : null;
  if (!prefix) return null;
  return dbh.collection('delivery_zones').findOne({ active: true, public: true, postcodePrefix: { $eq: prefix } }, opts());
}
// #endregion

async function myAddresses(req, user) {
  const rows = await req.db.collection('addresses').find({ userId: user._id }, opts()).limit(20).toArray();
  const zones = await req.db.collection('address_zones').find({ userId: user._id }, opts()).toArray();
  const byId = new Map(zones.map((z) => [String(z._id), z.zone]));
  return rows.map((a) => ({ address: a, zone: byId.get(String(a._id)) || { postcodePrefix: String(a.postalCode || '').slice(0, 3) } }));
}

const addressOut = ({ address: a, zone }) => ({ id: String(a._id), label: a.label, line1: a.line1, city: a.city, region: a.region || null,
  postalCode: a.postalCode, country: a.country, isDefault: !!a.isDefault, zone });

async function ownAddress(req, user) {
  const id = V.text(req.params.id, { max: 24, min: 24, pattern: /^[0-9a-f]{24}$/, message: 'Address not found.' });
  const found = (await myAddresses(req, user)).find((x) => String(x.address._id) === id);
  if (!found) throw new HttpError(404, 'Address not found.');
  return found;
}

router.get('/api/v2/me/addresses', handle(async (req) => {
  const u = signedIn(req, 'customer');
  return { body: { addresses: (await myAddresses(req, u)).map(addressOut) } };
}));

router.options('/api/v2/me/addresses/:id', (req, res) => res.set('Allow', 'GET, PATCH, OPTIONS').status(204).end());

router.get('/api/v2/me/addresses/:id', handle(async (req) => {
  const u = signedIn(req, 'customer');
  return { body: addressOut(await ownAddress(req, u)) };
}));

router.patch('/api/v2/me/addresses/:id', handle(async (req) => {
  const u = signedIn(req, 'customer');
  const body = wantJson(req);
  const found = await ownAddress(req, u);
  const v = vuln(req, 'REST-INS-04');
  try {
    const zone = v ? await v.saveZone(req.db, u._id, found.address._id, body.zone) : await saveZone(req.db, u._id, found.address._id, body.zone);
    return { body: addressOut({ address: found.address, zone }) };
  } catch (e) {
    if (e instanceof TypeError) throw new V.BadInput(e.message);
    if (!mongoFailed(e)) throw e;
    throw new HttpError(400, 'That zone could not be saved.');
  }
}));

router.get('/api/v2/delivery/zones', handle(async (req) => {
  const zones = await req.db.collection('delivery_zones').find({ active: true, public: true }, { projection: ZONE_FIELDS, ...opts() })
    .sort({ postcodePrefix: 1 }).toArray();
  return { body: { zones } };
}));

// The delivery options page (features/hard-pages.js) uses this for every address.
async function deliveryFor(req, stored) {
  const v = vuln(req, 'REST-INS-04');
  let zone;
  try {
    zone = v ? await v.zoneFor(req.db, stored, opts()) : await zoneFor(req.db, stored);
  } catch (e) {
    if (!mongoFailed(e)) throw e;
    zone = null;
  }
  if (!zone) return null;
  const depot = await req.db.collection('depots').findOne({ _id: zone.depot }, opts());
  return { district: zone.district, sameDay: !!zone.sameDay, depot: zone.depot, depotName: depot ? depot.name : zone.depot };
}

router.post('/api/v2/depots/:id/collection', handle(async (req) => {
  const id = V.text(req.params.id, { max: 4, pattern: /^D-[0-9]{2}$/, message: 'Depot not found.' });
  const body = wantJson(req);
  const gate = V.text(body.gateCode, { max: 6, min: 6, pattern: /^[A-Z0-9]{6}$/, message: 'gateCode is the six-character gate code.' });
  const depot = await req.db.collection('depots').findOne({ _id: { $eq: id } }, opts());
  if (!depot) throw new HttpError(404, 'Depot not found.');
  if (!depot.gateCode) throw new HttpError(404, 'This depot has no night collections.');
  if (!sameText(depot.gateCode, gate)) throw new HttpError(403, 'Gate code not accepted.');
  await observe(req, { feature: 'api.v2.depots.collection', ids: [`night-collection:${depot._id}`] });
  return { body: { depot: depot._id, name: depot.name, collectionWindow: depot.collectionWindow, nightPin: depot.nightPin } };
}));

module.exports = router;
module.exports.myAddresses = myAddresses;
module.exports.deliveryFor = deliveryFor;
module.exports.hashOf = hashOf;
module.exports.lockerNs = lockerNs;
module.exports.secure = { stockFor, credentialsOf, findKey, appQuery, listingExists, trustedDevice, payrollReport, openApplication,
  sandboxOrders, lockersAt, codeMatches, saveZone, zoneFor };
