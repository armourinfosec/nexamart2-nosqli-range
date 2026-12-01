'use strict';
// Back office: staff sign-in (AUTH-02), dashboard, customers (OPR-03), orders, products, inventory, coupons,
// sales report (AGG-02), analytics (AGG-03), support queue, audit log and staff list.
const express = require('express');
const config = require('../config');
const { vuln } = require('../dispatch');
const { observe } = require('../observe');
const V = require('../validation');
const { createSession, endSession, requireRole } = require('../context');
const U = require('../util');

const router = express.Router();
const opts = () => ({ maxTimeMS: config.maxQueryMs });
const CUSTOMER_LIST = { 'name.first': 1, 'name.last': 1, email: 1, region: 1, tier: 1, city: 1, company: 1, customerRef: 1, createdAt: 1 };

// ------------------------------------------------------------------ staff sign-in (AUTH-02)
router.get('/admin/login', (req, res) => {
  if (req.user && req.user.type === 'staff') return res.redirect('/admin');
  return res.render('admin/login.njk', { title: 'Back office sign-in | NexaMart2', loginStyle: config.build === 'vulnerable' ? 'digest' : 'password' });
});

// #region NM2:AUTH-02 secure
const STAFF_LOGIN_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['username', 'password'],
  properties: { username: { type: 'string', pattern: '^[a-z]+(\\.[a-z]+)*$', maxLength: 64 }, password: { type: 'string', minLength: 8, maxLength: 128 } },
};

// The server receives the password and verifies its scrypt hash in code: a client-side digest is a password.
async function staffSignIn(db, body) {
  V.body('staff.login', STAFF_LOGIN_SCHEMA, body, 'Incorrect username or password.');
  const staff = await db.collection('users').findOne({ type: 'staff', username: { $eq: body.username }, status: 'active' }, { maxTimeMS: config.maxQueryMs });
  return staff && U.verifyPassword(body.password, staff.passwordHash) ? staff : null;
}
// #endregion

// NexaMart2 as shipped (vulnerable build): the browser sends SHA-256("username:password"); outside AUTH-02 the
// values are at least type-checked.
async function legacyDigestSignIn(db, body) {
  const username = V.text(body.username, { max: 64, pattern: /^[a-z]+(\.[a-z]+)*$/ });
  const digest = V.text(body.passwordDigest, { pattern: /^[0-9a-f]{64}$/ });
  return db.collection('users').findOne({ type: 'staff', username: { $eq: username }, 'legacy.passwordDigest': { $eq: digest }, status: 'active' });
}

router.post('/api/staff/session', async (req, res) => {
  if (!req.is('application/json')) return res.status(415).json({ error: 'Send JSON.' });
  const body = req.body || {};
  let staff = null;
  let via = 'staff-password';
  try {
    if (config.build === 'secure') {
      staff = await staffSignIn(req.db, body);
    } else {
      via = 'staff-digest';
      const v = vuln(req, 'AUTH-02');
      staff = v ? await v.findStaff(req.db, body, opts()) : await legacyDigestSignIn(req.db, body);
    }
  } catch (e) {
    if (!(e instanceof V.BadInput)) throw e;
  }
  if (!staff) return res.status(401).json({ error: 'Incorrect username or password.' });
  await createSession(req, res, staff, via, 'staff');
  await U.audit(req, 'auth.login', { type: 'user', id: String(staff._id) }, { via });
  return res.json({ ok: true, username: staff.username, name: `${staff.name.first} ${staff.name.last}`, team: staff.team, next: '/admin' });
});

router.post('/admin/logout', async (req, res) => {
  await endSession(req, res);
  res.redirect(303, '/admin/login');
});

// ------------------------------------------------------------------ dashboard
router.get('/admin', requireRole(), async (req, res) => {
  const since = new Date(Date.now() - 30 * 86400000);
  const [orders, revenue, openTickets, lowStock] = await Promise.all([
    req.db.collection('orders').countDocuments({ placedAt: { $gte: since } }),
    req.db.collection('orders').aggregate([{ $match: { placedAt: { $gte: since } } }, { $group: { _id: null, t: { $sum: '$totals.totalCents' } } }]).toArray(),
    req.db.collection('support_tickets').countDocuments({ status: 'open' }),
    req.db.collection('inventory').countDocuments({ onHand: { $lt: 3 } }),
  ]);
  res.render('admin/dashboard.njk', { title: 'Back office | NexaMart2', kpi: { orders, revenue: revenue[0] ? revenue[0].t : 0, openTickets, lowStock } });
});

// ------------------------------------------------------------------ customers (OPR-03)
// #region NM2:OPR-03 secure
const TIERS = ['standard', 'plus', 'gold', 'enterprise'];

async function searchCustomers(db, staff, query) {
  const f = query.filter === undefined ? {} : query.filter;
  if (!f || typeof f !== 'object' || Array.isArray(f)) throw new V.BadInput();
  const allowed = ['tier', 'city', 'q'];
  if (Object.keys(f).some((k) => !allowed.includes(k))) throw new V.BadInput('Unknown filter.');
  const filter = { type: 'customer' };
  const tier = V.oneOf(f.tier, TIERS, { optional: true });
  const city = V.text(f.city, { max: 60, optional: true });
  const q = V.text(f.q, { max: 60, optional: true });
  if (tier) filter.tier = { $eq: tier };
  if (city) filter.city = { $eq: city };
  if (q) filter['name.last'] = { $regex: `^${V.escapeRegex(q)}`, $options: 'i' };
  filter.region = { $eq: staff.region }; // the scope is set last, by the server
  return db.collection('users').find(filter, { projection: CUSTOMER_LIST, maxTimeMS: config.maxQueryMs }).sort({ 'name.last': 1 }).limit(50).toArray();
}
// #endregion

router.get('/admin/customers', requireRole('support_agent'), async (req, res) => {
  const staff = req.user.roles.includes('administrator') && !req.user.region ? { ...req.user, region: 'NA-East' } : req.user;
  const v = vuln(req, 'OPR-03');
  let rows = [];
  let error = null;
  try {
    rows = v ? await v.searchCustomers(req.db, staff, req.query, { projection: CUSTOMER_LIST, ...opts() }) : await searchCustomers(req.db, staff, req.query);
  } catch (e) {
    if (!(e instanceof V.BadInput) && e.name !== 'MongoServerError') throw e;
    error = 'Check the filters and try again.';
  }
  await observe(req, { feature: 'admin.customers', ids: rows.map((r) => r._id) });
  const f = req.query.filter && typeof req.query.filter === 'object' ? req.query.filter : {};
  res.render('admin/customers.njk', { title: 'Customers | Back office', rows, error, f: { tier: typeof f.tier === 'string' ? f.tier : '', city: typeof f.city === 'string' ? f.city : '', q: typeof f.q === 'string' ? f.q : '' }, region: staff.region, tiers: TIERS });
});

// ------------------------------------------------------------------ lists (not labs)
router.get('/admin/orders', requireRole('finance_manager', 'support_agent', 'store_manager'), async (req, res) => {
  const orders = await req.db.collection('orders').find({}).project({ orderNumber: 1, placedAt: 1, status: 1, 'billing.name': 1, 'totals.totalCents': 1, channel: 1, storeId: 1 }).sort({ placedAt: -1 }).limit(60).toArray();
  res.render('admin/orders.njk', { title: 'Orders | Back office', orders });
});

router.get('/admin/products', requireRole('catalog_manager', 'store_manager', 'analyst'), async (req, res) => {
  const products = await req.db.collection('products').find({}).project({ sku: 1, name: 1, brand: 1, categoryId: 1, priceCents: 1, status: 1, audience: 1 }).sort({ sku: 1 }).limit(200).toArray();
  res.render('admin/products.njk', { title: 'Products | Back office', products });
});

router.get('/admin/inventory', requireRole('inventory_manager', 'store_manager', 'catalog_manager'), async (req, res) => {
  const storeId = req.user.storeId || 'S-01';
  const rows = await req.db.collection('inventory').aggregate([
    { $match: { storeId } }, { $sort: { onHand: 1 } }, { $limit: 60 },
    { $lookup: { from: 'products', localField: 'productId', foreignField: '_id', as: 'p', pipeline: [{ $project: { name: 1, sku: 1 } }] } },
  ]).toArray();
  res.render('admin/inventory.njk', { title: 'Inventory | Back office', rows, storeId });
});

router.get('/admin/coupons', requireRole('marketing_manager'), async (req, res) => {
  const coupons = await req.db.collection('coupons').find({ audience: { $ne: 'staff' } }).sort({ active: -1, code: 1 }).toArray();
  res.render('admin/coupons.njk', { title: 'Coupons | Back office', coupons });
});

router.get('/admin/tickets', requireRole('support_agent'), async (req, res) => {
  const tickets = await req.db.collection('support_tickets').find({}).project({ number: 1, subject: 1, status: 1, priority: 1, createdAt: 1 }).sort({ createdAt: -1 }).limit(50).toArray();
  res.render('admin/tickets.njk', { title: 'Support queue | Back office', tickets });
});

router.get('/admin/audit', requireRole(), async (req, res) => {
  const entries = await req.db.collection('audit_logs').find({}).project({ details: 0 }).sort({ at: -1 }).limit(80).toArray();
  res.render('admin/audit.njk', { title: 'Audit log | Back office', entries });
});

router.get('/admin/staff', requireRole(), async (req, res) => {
  const staff = await req.db.collection('users').find({ type: 'staff' }).project({ username: 1, name: 1, team: 1, roles: 1, region: 1, storeId: 1, lastLoginAt: 1 }).sort({ team: 1 }).toArray();
  res.render('admin/staff.njk', { title: 'Staff | Back office', staff });
});

// ------------------------------------------------------------------ sales report (AGG-02)
router.get('/admin/reports', requireRole('store_manager', 'finance_manager', 'analyst'), async (req, res) => {
  const configs = await req.db.collection('report_configs').find({ ownerId: req.user._id }).toArray();
  res.render('admin/reports.njk', { title: 'Reports | Back office', configs });
});

// #region NM2:AGG-02 secure
const GROUPS = new Map([
  ['category', '$categoryId'], ['brand', '$brand'], ['channel', '$channel'],
  ['day', { $dateToString: { format: '%Y-%m-%d', date: '$placedAt' } }],
]);

async function salesReport(db, storeId, { from, to }, query) {
  const key = GROUPS.get(V.oneOf(query.groupBy, [...GROUPS.keys()]));
  return db.collection('order_items').aggregate([
    { $match: { storeId: { $eq: storeId }, placedAt: { $gte: from, $lt: to } } },
    { $group: { _id: key, units: { $sum: '$qty' }, revenueCents: { $sum: '$lineTotalCents' } } },
    { $project: { _id: 1, units: 1, revenueCents: 1 } },
    { $sort: { revenueCents: -1 } }, { $limit: 200 },
  ], { maxTimeMS: config.maxQueryMs }).toArray();
}
// #endregion

function dateParam(v, fallback) {
  if (v === undefined || v === '') return fallback;
  const s = V.text(v, { pattern: /^\d{4}-\d{2}-\d{2}$/ });
  return new Date(`${s}T00:00:00Z`);
}

router.get('/admin/reports/sales', requireRole('store_manager', 'finance_manager'), async (req, res) => {
  const storeId = req.user.storeId || 'S-01';
  const range = { from: dateParam(req.query.from, new Date('2026-06-01T00:00:00Z')), to: dateParam(req.query.to, new Date('2026-12-01T00:00:00Z')) };
  const groupBy = req.query.groupBy === undefined ? 'category' : req.query.groupBy;
  const v = vuln(req, 'AGG-02');
  let rows = [];
  let error = null;
  try {
    rows = v ? await v.salesReport(req.db, storeId, range, { groupBy }, opts()) : await salesReport(req.db, storeId, range, { groupBy });
  } catch (e) {
    if (!(e instanceof V.BadInput) && e.name !== 'MongoServerError') throw e;
    error = 'This report could not be produced for that grouping.';
  }
  const ids = [];
  const fields = new Set();
  const out = rows.map((r) => {
    let label = r._id;
    if (label && typeof label === 'object' && !(label instanceof Date)) {
      Object.keys(label).forEach((k) => fields.add(k));
      if (label._id) ids.push(String(label._id));
      label = JSON.stringify(label);
    }
    return { label: label == null ? '(none)' : String(label), units: r.units, revenueCents: r.revenueCents };
  });
  await observe(req, { feature: 'admin.reports.sales', ids, fields: [...fields] });
  if (req.query.format === 'csv') {
    res.type('text/csv').attachment('sales-report.csv');
    return res.send(['group,units,revenue', ...out.map((r) => `"${r.label.replace(/"/g, '""')}",${r.units},${(r.revenueCents / 100).toFixed(2)}`)].join('\n'));
  }
  return res.render('admin/sales.njk', { title: 'Sales report | Back office', rows: out, storeId, groupBy: typeof groupBy === 'string' ? groupBy : '',
    from: range.from.toISOString().slice(0, 10), to: range.to.toISOString().slice(0, 10), error, groups: [...GROUPS.keys()] });
});

// ------------------------------------------------------------------ analytics (AGG-03)
router.get('/admin/analytics', requireRole('analyst'), (req, res) => {
  res.render('admin/analytics.njk', { title: 'Analytics | Back office', advanced: config.build === 'vulnerable' });
});

const PERIODS = { '30d': 30, '90d': 90, '180d': 180 };
const DATASETS = { orders: 'orders', items: 'order_items' };
function basePipeline(dataset, metric, period) {
  const since = new Date(Date.UTC(2026, 11, 1) - PERIODS[period] * 86400000);
  if (dataset === 'items') {
    return [{ $match: { placedAt: { $gte: since } } },
      { $group: { _id: '$categoryId', value: { $sum: metric === 'units' ? '$qty' : '$lineTotalCents' } } }, { $sort: { value: -1 } }];
  }
  return [{ $match: { placedAt: { $gte: since } } },
    { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$placedAt' } }, value: { $sum: metric === 'orders' ? 1 : '$totals.totalCents' } } },
    { $sort: { _id: 1 } }];
}

// #region NM2:AGG-03 secure
const ANALYTICS_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['dataset', 'metric', 'period'],
  properties: {
    dataset: { type: 'string', enum: Object.keys(DATASETS) }, metric: { type: 'string', enum: ['revenue', 'orders', 'units'] },
    period: { type: 'string', enum: Object.keys(PERIODS) }, sort: { type: 'string', enum: ['date', 'value'] },
    limit: { type: 'integer', minimum: 1, maximum: 365 },
  },
};

// No client stages at all: sort and limit are options the server turns into stages. The query runs under an
// account whose role can only `find` on orders, order_items and products (inst.analytics()).
async function analyticsQuery(db, body) {
  V.body('analytics.query', ANALYTICS_SCHEMA, body);
  const pipeline = basePipeline(body.dataset, body.metric, body.period);
  if (body.sort === 'value') pipeline.push({ $sort: { value: -1 } });
  if (body.limit) pipeline.push({ $limit: body.limit });
  return db.collection(DATASETS[body.dataset]).aggregate(pipeline, { maxTimeMS: config.maxQueryMs }).toArray();
}
// #endregion

router.post('/api/analytics/query', requireRole('analyst'), async (req, res) => {
  if (!req.is('application/json')) return res.status(415).json({ error: 'Send JSON.' });
  const body = req.body || {};
  const v = vuln(req, 'AGG-03');
  let rows;
  try {
    if (v) {
      const dataset = Object.hasOwn(DATASETS, body.dataset) ? body.dataset : 'orders';
      const metric = ['revenue', 'orders', 'units'].includes(body.metric) ? body.metric : 'revenue';
      const period = Object.hasOwn(PERIODS, body.period) ? body.period : '90d';
      rows = await v.analyticsQuery(req.db, basePipeline(dataset, metric, period), DATASETS[dataset], body, opts());
    } else {
      rows = await analyticsQuery(req.inst.analytics(), body);
    }
  } catch (e) {
    if (e instanceof V.BadInput) return res.status(400).json({ error: e.message });
    if (e.name === 'MongoServerError') return res.status(400).json({ error: 'The query could not be run.' });
    throw e;
  }
  const ids = [];
  const fields = new Set();
  for (const r of rows) {
    if (r && r._id && typeof r._id === 'object' && r._id._bsontype === 'ObjectId') ids.push(String(r._id));
    Object.keys(r || {}).forEach((k) => fields.add(k));
  }
  await observe(req, { feature: 'api.analytics', ids, fields: [...fields] });
  return res.json({ rows });
});

module.exports = router;
module.exports.secure = { staffSignIn, searchCustomers, salesReport, analyticsQuery, GROUPS };
