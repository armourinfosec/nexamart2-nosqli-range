'use strict';
// Customer account: sign-in (password and emailed code: AUTH-01), registration (email check: BOOL-02), account
// recovery (AUTH-03, BLIND-01), dashboard with recommendations (SEC-02), profile and preferences, addresses,
// order history search (BLIND-02), the "My orders" API (API-02), licences, saved searches and alerts (SEC-01).
const crypto = require('crypto');
const express = require('express');
const config = require('../config');
const { vuln } = require('../dispatch');
const { observe } = require('../observe');
const { withJsSlot } = require('../jslimit');
const V = require('../validation');
const { createSession, endSession, ensureSession, requireUser } = require('../context');
const U = require('../util');

const router = express.Router();
const opts = () => ({ maxTimeMS: config.maxQueryMs });
const CARD = { sku: 1, slug: 1, name: 1, brand: 1, categoryId: 1, priceCents: 1, status: 1, audience: 1, rating: 1, art: 1 };
const ORDER_LIST = { orderNumber: 1, status: 1, placedAt: 1, itemNames: 1, 'totals.totalCents': 1, customerId: 1, 'billing.name': 1 };
const CATEGORY_IDS = ['home', 'kitchen', 'audio', 'computing', 'cameras', 'outdoors', 'fitness', 'garden', 'toys', 'office', 'software'];
const codeHmac = (code) => crypto.createHmac('sha256', config.secret).update(String(code)).digest('hex');

function safeNext(next, fallback = '/dashboard') {
  return typeof next === 'string' && /^\/[A-Za-z0-9/_?=&.%-]*$/.test(next) && !next.startsWith('//') ? next : fallback;
}

// ------------------------------------------------------------------ password sign-in (not a lab; the same in both builds)
router.get('/account/login', (req, res) => res.render('account/login.njk', { title: 'Sign in | NexaMart2', next: safeNext(req.query.next, ''), mode: req.query.mode }));

router.post('/account/login', async (req, res) => {
  let user = null;
  try {
    const email = V.email(req.body.email);
    const password = V.text(req.body.password, { max: 128 });
    user = await req.db.collection('users').findOne({ emailLower: { $eq: email }, type: 'customer', status: 'active' });
    if (user && !U.verifyPassword(password, user.passwordHash)) user = null;
    if (!user) {
      const admin = await req.db.collection('users').findOne({ emailLower: { $eq: email }, type: 'staff', roles: 'administrator', status: 'active' });
      if (admin && U.verifyPassword(password, admin.passwordHash)) user = admin;
    }
  } catch (e) {
    if (!(e instanceof V.BadInput)) throw e;
  }
  if (!user) return res.status(401).render('account/login.njk', { title: 'Sign in | NexaMart2', error: 'Incorrect email or password.', next: safeNext(req.body.next, '') });
  await createSession(req, res, user, 'password', user.type === 'staff' ? 'staff' : 'customer');
  await U.audit(req, 'auth.login', { type: 'user', id: String(user._id) }, { via: 'password' });
  return res.redirect(303, safeNext(req.body.next, user.type === 'staff' ? '/admin' : '/dashboard'));
});

router.post('/account/logout', async (req, res) => {
  await endSession(req, res);
  res.redirect(303, '/');
});

// ------------------------------------------------------------------ emailed sign-in code (AUTH-01)
router.post('/account/login/code/request', async (req, res) => {
  let email = '';
  try { email = V.email(req.body.email); } catch { /* same answer either way */ }
  const user = email ? await req.db.collection('users').findOne({ emailLower: { $eq: email }, status: 'active' }) : null;
  if (user) {
    const code = U.randomDigits(6);
    const entry = { email: user.emailLower, userId: user._id, attempts: 0, used: false, createdAt: new Date(), expiresAt: new Date(Date.now() + 10 * 60000) };
    if (config.build === 'secure') entry.codeHash = codeHmac(code); else entry.code = code;
    await req.db.collection('login_codes').insertOne(entry);
    await U.sendMail(req.db, user.emailLower, 'Your NexaMart2 sign-in code',
      `Hi ${user.name.first},\n\nYour sign-in code is ${code}. It expires in 10 minutes.\n\nIf you didn't ask for it, you can ignore this email.\n\nNexaMart2`, 'login-code');
  }
  res.render('account/login.njk', { title: 'Sign in | NexaMart2', mode: 'code', codeSent: true, email });
});

// #region NM2:AUTH-01 secure
async function redeemLoginCode(db, body) {
  const email = V.email(body.email);
  const code = V.text(body.code, { pattern: /^\d{6}$/ });
  const entry = await db.collection('login_codes').findOne(
    { email: { $eq: email }, used: false, expiresAt: { $gt: new Date() } }, { sort: { createdAt: -1 }, maxTimeMS: config.maxQueryMs });
  if (!entry) return null;
  const ok = entry.codeHash ? U.safeEqual(codeHmac(code), entry.codeHash) : U.safeEqual(code, entry.code);
  if (!ok) {
    const attempts = (entry.attempts || 0) + 1;
    await db.collection('login_codes').updateOne({ _id: entry._id }, { $set: { attempts, ...(attempts >= 5 && { used: true }) } });
    return null;
  }
  return db.collection('login_codes').findOneAndUpdate({ _id: entry._id, used: false }, { $set: { used: true } });
}
// #endregion

router.post('/account/login/code', async (req, res) => {
  const v = vuln(req, 'AUTH-01');
  let entry = null;
  try {
    entry = v ? await v.redeemLoginCode(req.db, req.body, opts()) : await redeemLoginCode(req.db, req.body);
  } catch (e) {
    if (!(e instanceof V.BadInput)) throw e;
  }
  const user = entry ? await req.db.collection('users').findOne({ _id: entry.userId, status: 'active' }) : null;
  if (!user) {
    return res.status(401).render('account/login.njk', { title: 'Sign in | NexaMart2', mode: 'code', codeSent: true,
      email: typeof req.body.email === 'string' ? req.body.email : '', error: "That code didn't work. Check it and try again." });
  }
  await createSession(req, res, user, 'email-code', user.type === 'staff' ? 'staff' : 'customer');
  await U.audit(req, 'auth.login', { type: 'user', id: String(user._id) }, { via: 'email-code' });
  return res.redirect(303, user.type === 'staff' ? '/admin' : '/dashboard');
});

// ------------------------------------------------------------------ registration and the email check (BOOL-02)
router.get('/account/register', (req, res) => res.render('account/register.njk', { title: 'Create an account | NexaMart2' }));

// #region NM2:BOOL-02 secure
async function emailTaken(db, query) {
  const email = V.email(query.email);
  return (await db.collection('users').countDocuments({ emailLower: { $eq: email } }, { limit: 1, maxTimeMS: config.maxQueryMs })) > 0;
}
// #endregion

router.get('/api/account/email-available', async (req, res) => {
  const v = vuln(req, 'BOOL-02');
  try {
    if (v) {
      const { value } = await withJsSlot(req, () => v.emailTaken(req.db, req.query, opts()));
      return res.json({ available: !value });
    }
    return res.json({ available: !(await emailTaken(req.db, req.query)) });
  } catch (e) {
    if (e instanceof V.BadInput) return res.json({ available: false, error: 'Enter a valid email address.' });
    throw e;
  }
});

router.post('/account/register', async (req, res) => {
  try {
    const first = V.text(req.body.first, { max: 60 });
    const last = V.text(req.body.last, { max: 60 });
    const email = V.email(req.body.email);
    const password = V.text(req.body.password, { min: 10, max: 128, message: 'Choose a password with at least 10 characters.' });
    if (await emailTaken(req.db, { email })) throw new V.BadInput('An account with that email already exists.');
    const doc = {
      type: 'customer', email, emailLower: email, passwordHash: U.hashPassword(password), name: { first, last },
      roles: ['customer'], region: 'NA-East', tier: 'standard', status: 'active',
      customerRef: `C-${String(300000 + crypto.randomInt(600000)).padStart(6, '0')}`,
      accountNumber: `${crypto.randomInt(1000, 9999)}-${crypto.randomInt(1000, 9999)}`,
      createdAt: new Date(), preferences: { favouriteCategory: '', favouriteBrand: '', marketingOptIn: false }, loyalty: { points: 0 },
    };
    const { insertedId } = await req.db.collection('users').insertOne(doc);
    await createSession(req, res, { ...doc, _id: insertedId }, 'register');
    return res.redirect(303, '/dashboard');
  } catch (e) {
    if (!(e instanceof V.BadInput)) throw e;
    return res.status(400).render('account/register.njk', { title: 'Create an account | NexaMart2', error: e.message });
  }
});

// ------------------------------------------------------------------ account recovery (AUTH-03, BLIND-01)
router.get('/account/recover', (req, res) => res.render('account/recover.njk', { title: 'Reset your password | NexaMart2' }));

router.post('/account/recover', async (req, res) => {
  let email = '';
  try { email = V.email(req.body.email); } catch { /* same answer either way */ }
  const user = email ? await req.db.collection('users').findOne({ emailLower: { $eq: email }, status: 'active' }) : null;
  if (user) {
    let token;
    const recovery = { expiresAt: new Date(Date.now() + 30 * 60000), requestedAt: new Date() };
    if (config.build === 'secure') {
      token = U.randomToken(32);
      recovery.tokenHash = U.sha256(token);
    } else {
      token = U.randomLower(20); // NexaMart2 as shipped: 20-character reset tokens stored as is
      recovery.token = token;
    }
    await req.db.collection('users').updateOne({ _id: user._id }, { $set: { recovery } });
    const link = `/account/reset?email=${encodeURIComponent(user.emailLower)}&token=${encodeURIComponent(token)}`;
    await U.sendMail(req.db, user.emailLower, 'Reset your NexaMart2 password',
      `Hi ${user.name.first},\n\nUse this link within 30 minutes to choose a new password:\n${link}\n\nIf you didn't ask for this, you can ignore this email.\n\nNexaMart2`, 'password-reset');
  }
  res.render('account/recover.njk', { title: 'Reset your password | NexaMart2', sent: true });
});

router.get('/account/reset', (req, res) => res.render('account/reset.njk', { title: 'Choose a new password | NexaMart2' }));

const TOKEN_RE = /^[A-Za-z0-9_-]{20,43}$/;

// #region NM2:BLIND-01 secure
async function verifyRecoveryToken(db, body) {
  V.body('recovery.verify', { type: 'object', additionalProperties: false, required: ['token'],
    properties: { token: { type: 'string', pattern: TOKEN_RE.source } } }, body);
  const n = await db.collection('users').countDocuments({
    $or: [{ 'recovery.tokenHash': { $eq: U.sha256(body.token) } }, { 'recovery.token': { $eq: body.token } }],
    'recovery.expiresAt': { $gt: new Date() },
  }, { limit: 1, maxTimeMS: config.maxQueryMs });
  return n > 0;
}
// #endregion

router.post('/api/account/recovery/verify', async (req, res) => {
  if (!req.is('application/json')) return res.status(415).end();
  const v = vuln(req, 'BLIND-01');
  let ok = false;
  try {
    ok = v ? await v.verifyRecoveryToken(req.db, req.body || {}, opts()) : await verifyRecoveryToken(req.db, req.body || {});
  } catch (e) {
    if (!(e instanceof V.BadInput)) throw e;
  }
  res.status(ok ? 204 : 404).end();
});

// #region NM2:AUTH-03 secure
const COMPLETE_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['email', 'token', 'newPassword'],
  properties: {
    email: { type: 'string', maxLength: 254, pattern: V.EMAIL_RE.source },
    token: { type: 'string', pattern: TOKEN_RE.source },
    newPassword: { type: 'string', minLength: 10, maxLength: 128 },
  },
};

async function completeRecovery(db, body, passwordHash) {
  V.body('recovery.complete', COMPLETE_SCHEMA, body, 'This link has expired. Please request a new one.');
  const user = await db.collection('users').findOne(
    { emailLower: { $eq: body.email.toLowerCase() }, 'recovery.expiresAt': { $gt: new Date() } }, { maxTimeMS: config.maxQueryMs });
  if (!user || !user.recovery) return null;
  const ok = user.recovery.tokenHash ? U.safeEqual(U.sha256(body.token), user.recovery.tokenHash) : U.safeEqual(body.token, user.recovery.token);
  if (!ok) return null;
  return db.collection('users').findOneAndUpdate({ _id: user._id }, { $set: { passwordHash }, $unset: { recovery: '' } });
}
// #endregion

router.post('/api/account/recovery/complete', async (req, res) => {
  if (!req.is('application/json')) return res.status(415).json({ error: 'Send JSON.' });
  const body = req.body || {};
  if (typeof body.newPassword !== 'string' || body.newPassword.length < 10 || body.newPassword.length > 128) {
    return res.status(400).json({ error: 'Choose a password with at least 10 characters.' });
  }
  const passwordHash = U.hashPassword(body.newPassword);
  const v = vuln(req, 'AUTH-03');
  let user = null;
  try {
    user = v ? await v.completeRecovery(req.db, body, passwordHash, opts()) : await completeRecovery(req.db, body, passwordHash);
  } catch (e) {
    if (!(e instanceof V.BadInput)) throw e;
  }
  if (!user) return res.status(400).json({ error: 'This link has expired. Please request a new one.' });
  await req.db.collection('sessions').deleteMany({ userId: user._id });
  await U.audit(req, 'password.recovered', { type: 'user', id: String(user._id) }, { via: 'recovery' });
  await U.sendMail(req.db, user.emailLower, 'Your NexaMart2 password was changed', `Hi ${user.name.first},\n\nYour password was just changed.\n\nNexaMart2`, 'password-changed');
  return res.json({ ok: true, next: '/account/login' });
});

// ------------------------------------------------------------------ dashboard and recommendations (SEC-02)
// #region NM2:SEC-02 secure
async function recommendations(db, p) {
  const filter = { status: 'published', audience: 'consumer' };
  if (p.favouriteCategory) filter.categoryId = { $eq: p.favouriteCategory };
  if (p.favouriteBrand) filter.brand = { $eq: p.favouriteBrand };
  return db.collection('products').find(filter, { projection: CARD, maxTimeMS: config.maxQueryMs }).limit(8).toArray();
}

async function validatePreferences(db, body) {
  const favouriteCategory = V.oneOf(body.favouriteCategory, CATEGORY_IDS, { optional: true }) || '';
  const brand = V.text(body.favouriteBrand, { max: 80, optional: true });
  if (brand && !(await db.collection('products').distinct('brand', { status: 'published' })).includes(brand)) {
    throw new V.BadInput('Choose a brand from the list.');
  }
  return { favouriteCategory, favouriteBrand: brand };
}
// #endregion

router.get('/dashboard', requireUser('customer'), async (req, res) => {
  const p = req.user.preferences || {};
  const v = vuln(req, 'SEC-02');
  let recs = [];
  let recsTitle = 'Popular right now';
  if (p.favouriteCategory || p.favouriteBrand) {
    recsTitle = 'Recommended for you';
    try {
      recs = v ? await v.recommendations(req.db, p, { projection: CARD, ...opts() }) : await recommendations(req.db, p);
    } catch {
      recs = [];
    }
    await observe(req, { feature: 'dashboard.recommendations', ids: recs.map((r) => r._id) });
  }
  if (!recs.length) {
    recs = await req.db.collection('products').find({ status: 'published', audience: 'consumer', categoryId: { $ne: 'gift-cards' } }, { projection: CARD })
      .sort({ 'rating.avg': -1 }).limit(8).toArray();
    recsTitle = 'Popular right now';
  }
  const [orders, notifications] = await Promise.all([
    req.db.collection('orders').find({ customerId: req.user._id }, { projection: ORDER_LIST }).sort({ placedAt: -1 }).limit(5).toArray(),
    req.db.collection('notifications').find({ userId: req.user._id }).sort({ createdAt: -1 }).limit(5).toArray(),
  ]);
  res.render('account/dashboard.njk', { title: 'Your account | NexaMart2', recs, recsTitle, orders, notifications });
});

router.get('/account/profile', requireUser('customer'), async (req, res) => {
  const brands = (await req.db.collection('products').distinct('brand', { status: 'published', audience: 'consumer' })).sort();
  res.render('account/profile.njk', { title: 'Profile | NexaMart2', brands, saved: req.query.saved, error: req.query.e });
});

router.post('/account/profile', requireUser('customer'), async (req, res) => {
  const first = V.text(req.body.first, { max: 60 });
  const last = V.text(req.body.last, { max: 60 });
  const phone = V.text(req.body.phone, { max: 32, optional: true, pattern: /^[0-9+() -]*$/ });
  await req.db.collection('users').updateOne({ _id: req.user._id }, { $set: { 'name.first': first, 'name.last': last, phone } });
  res.redirect(303, '/account/profile?saved=1');
});

router.post('/account/profile/preferences', requireUser('customer'), async (req, res) => {
  let prefs;
  try {
    if (vuln(req, 'SEC-02')) {
      // NexaMart2 as shipped: any text up to 80 characters is a valid preference.
      prefs = { favouriteCategory: V.text(req.body.favouriteCategory, { max: 80, optional: true }), favouriteBrand: V.text(req.body.favouriteBrand, { max: 80, optional: true }) };
    } else {
      prefs = await validatePreferences(req.db, req.body);
    }
  } catch (e) {
    if (!(e instanceof V.BadInput)) throw e;
    return res.redirect(303, `/account/profile?e=${encodeURIComponent(e.message)}`);
  }
  await req.db.collection('users').updateOne({ _id: req.user._id }, { $set: {
    'preferences.favouriteCategory': prefs.favouriteCategory, 'preferences.favouriteBrand': prefs.favouriteBrand,
    'preferences.marketingOptIn': V.bool(req.body.marketingOptIn) } });
  return res.redirect(303, '/account/profile?saved=1');
});

router.get('/account/addresses', requireUser('customer'), async (req, res) => {
  const addresses = await req.db.collection('addresses').find({ userId: req.user._id }).toArray();
  res.render('account/addresses.njk', { title: 'Addresses | NexaMart2', addresses });
});

router.post('/account/addresses', requireUser('customer'), async (req, res) => {
  await req.db.collection('addresses').insertOne({
    userId: req.user._id, label: V.text(req.body.label, { max: 40 }), line1: V.text(req.body.line1, { max: 200 }),
    city: V.text(req.body.city, { max: 80 }), region: V.text(req.body.region, { max: 40, optional: true }),
    postalCode: V.text(req.body.postalCode, { max: 16 }), country: V.text(req.body.country, { max: 2, min: 2, pattern: /^[A-Z]{2}$/ }),
    phone: '', isDefault: false,
  });
  res.redirect(303, '/account/addresses');
});

// ------------------------------------------------------------------ order history search (BLIND-02) and the orders API (API-02)
// #region NM2:BLIND-02 secure
async function searchOrders(db, user, query) {
  const term = V.text(query.q, { max: 80 });
  return db.collection('orders').find(
    { customerId: { $eq: user._id }, searchText: { $regex: V.escapeRegex(term.toLowerCase()) } },
    { projection: ORDER_LIST, maxTimeMS: config.maxQueryMs },
  ).sort({ placedAt: -1 }).limit(50).toArray();
}
// #endregion

router.get('/account/orders', requireUser('customer'), async (req, res) => {
  let orders;
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  if (req.query.q !== undefined && req.query.q !== '') {
    const v = vuln(req, 'BLIND-02');
    if (v) {
      const { value, elapsedMs } = await withJsSlot(req, () => v.searchOrders(req.db, req.user, req.query, { projection: ORDER_LIST, ...opts() }));
      orders = value;
      await observe(req, { feature: 'orders.search', ids: [], elapsedMs });
    } else {
      try { orders = await searchOrders(req.db, req.user, req.query); } catch (e) {
        if (!(e instanceof V.BadInput)) throw e;
        orders = [];
      }
    }
  } else {
    orders = await req.db.collection('orders').find({ customerId: req.user._id }, { projection: ORDER_LIST }).sort({ placedAt: -1 }).limit(50).toArray();
  }
  res.render('account/orders.njk', { title: 'Your orders | NexaMart2', orders, q, queryStyle: vuln(req, 'API-02') ? 'mongo' : 'fields' });
});

// #region NM2:API-02 secure
const STATUSES = ['processing', 'shipped', 'delivered', 'cancelled'];
const ORDERS_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    filter: {
      type: 'object', additionalProperties: false,
      properties: {
        status: { type: 'array', maxItems: 4, items: { type: 'string', enum: STATUSES } },
        placedFrom: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }, placedTo: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
      },
    },
    page: { type: 'integer', minimum: 1, maximum: 50 },
  },
};

async function listOrders(db, user, body) {
  V.body('orders.list', ORDERS_SCHEMA, body);
  const f = body.filter || {};
  const filter = { customerId: { $eq: user._id } };
  if (f.status && f.status.length) filter.status = { $in: f.status };
  if (f.placedFrom || f.placedTo) {
    filter.placedAt = { ...(f.placedFrom && { $gte: new Date(`${f.placedFrom}T00:00:00Z`) }), ...(f.placedTo && { $lt: new Date(`${f.placedTo}T23:59:59Z`) }) };
  }
  return db.collection('orders').find(filter, { projection: ORDER_LIST, maxTimeMS: config.maxQueryMs })
    .sort({ placedAt: -1 }).limit(20).toArray();
}
// #endregion

router.post('/api/orders', requireUser('customer'), async (req, res) => {
  if (!req.is('application/json')) return res.status(415).json({ error: 'Send JSON.' });
  const v = vuln(req, 'API-02');
  const rows = v ? await v.listOrders(req.db, req.user, req.body || {}, { projection: ORDER_LIST, ...opts() }) : await listOrders(req.db, req.user, req.body || {});
  await observe(req, { feature: 'api.orders', ids: rows.map((o) => o._id) });
  res.json({ orders: rows.map((o) => ({ id: String(o._id), number: o.orderNumber, status: o.status, placedAt: o.placedAt,
    items: o.itemNames, total: (o.totals ? o.totals.totalCents : 0) / 100, name: o.billing ? o.billing.name : '' })) });
});

router.get('/account/orders/:orderNumber', requireUser('customer'), async (req, res, next) => {
  const number = V.text(req.params.orderNumber, { max: 12, pattern: /^NM2-\d{6}$/ });
  const order = await req.db.collection('orders').findOne({ orderNumber: { $eq: number }, customerId: req.user._id });
  if (!order) return next();
  const items = await req.db.collection('order_items').find({ orderId: order._id }).toArray();
  return res.render('account/order.njk', { title: `Order ${number} | NexaMart2`, order, items });
});

// ------------------------------------------------------------------ licences (activation is exact-match in every build)
router.get('/account/licenses', requireUser('customer'), async (req, res) => {
  const licences = await req.db.collection('licenses').aggregate([
    { $match: { ownerId: req.user._id } }, { $sort: { activatedAt: -1 } },
    { $lookup: { from: 'products', localField: 'productId', foreignField: '_id', as: 'product', pipeline: [{ $project: { name: 1 } }] } },
  ]).toArray();
  res.render('account/licenses.njk', { title: 'Licences | NexaMart2', licences, message: req.query.m, error: req.query.e });
});

router.post('/account/licenses/activate', requireUser('customer'), async (req, res) => {
  let key;
  try { key = V.text(req.body.key, { max: 19, pattern: /^NXS-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/ }); } catch {
    return res.redirect(303, `/account/licenses?e=${encodeURIComponent('Enter the licence key exactly as it appears on your order.')}`);
  }
  const lic = await req.db.collection('licenses').findOneAndUpdate(
    { key: { $eq: key }, ownerId: { $ne: req.user._id } }, { $set: { ownerId: req.user._id, activatedAt: new Date() } });
  if (!lic) return res.redirect(303, `/account/licenses?e=${encodeURIComponent("That key can't be activated on this account.")}`);
  await U.audit(req, 'licence.activated', { type: 'licence', id: String(lic._id) }, {}, 'orders');
  await observe(req, { feature: 'licenses.activated', kind: 'activation', ids: [lic._id] });
  return res.redirect(303, `/account/licenses?m=${encodeURIComponent('Licence activated on your account.')}`);
});

// ------------------------------------------------------------------ saved searches and alerts (SEC-01)
router.get('/account/saved-searches', requireUser('customer'), async (req, res) => {
  const searches = await req.db.collection('saved_searches').find({ userId: req.user._id }).sort({ createdAt: -1 }).toArray();
  res.render('account/saved_searches.njk', { title: 'Saved searches | NexaMart2', searches, error: req.query.e });
});

router.post('/account/saved-searches', requireUser('customer'), async (req, res) => {
  try {
    const doc = {
      userId: req.user._id, name: V.text(req.body.name, { max: 60 }),
      q: V.text(req.body.q, { max: 80 }), // free text: a search box legitimately accepts quotes
      categoryId: V.oneOf(req.body.categoryId, CATEGORY_IDS),
      alert: V.bool(req.body.alert), createdAt: new Date(),
    };
    const max = V.int(req.body.maxPrice, { optional: true, min: 1, max: 100000 });
    if (max) doc.maxPriceCents = max * 100;
    await req.db.collection('saved_searches').insertOne(doc);
  } catch (e) {
    if (!(e instanceof V.BadInput)) throw e;
    return res.redirect(303, `/account/saved-searches?e=${encodeURIComponent('Give the search a name, a search text and a category.')}`);
  }
  return res.redirect(303, '/account/saved-searches');
});

router.post('/account/saved-searches/:id/delete', requireUser('customer'), async (req, res) => {
  const id = U.oid(req.params.id);
  if (id) await req.db.collection('saved_searches').deleteOne({ _id: id, userId: req.user._id });
  res.redirect(303, '/account/saved-searches');
});

// #region NM2:SEC-01 secure
async function runAlert(db, s) {
  const filter = {
    status: 'published', audience: 'consumer', categoryId: { $eq: s.categoryId },
    nameLower: { $regex: V.escapeRegex(String(s.q).toLowerCase()) },
  };
  if (s.maxPriceCents) filter.priceCents = { $lte: s.maxPriceCents };
  return db.collection('products').find(filter, { projection: CARD, maxTimeMS: config.maxQueryMs }).limit(20).toArray();
}
// #endregion

router.get('/account/alerts', requireUser('customer'), async (req, res) => {
  const notifications = await req.db.collection('notifications').find({ userId: req.user._id }).sort({ createdAt: -1 }).limit(20).toArray();
  res.render('account/alerts.njk', { title: 'Alerts | NexaMart2', notifications, ran: req.query.ran });
});

router.post('/account/alerts/run', requireUser('customer'), async (req, res) => {
  const searches = await req.db.collection('saved_searches').find({ userId: req.user._id, alert: true }).toArray();
  const v = vuln(req, 'SEC-01');
  const ids = [];
  for (const s of searches) {
    let matches = [];
    try {
      matches = v ? (await withJsSlot(req, () => v.runAlert(req.db, s, { projection: CARD, ...opts() }))).value : await runAlert(req.db, s);
    } catch (e) {
      if (e.status === 429) throw e;
      matches = [];
    }
    if (matches.length) {
      await req.db.collection('notifications').insertOne({
        userId: req.user._id, kind: 'saved-search', searchId: s._id, title: `New matches for "${s.name}"`,
        items: matches.map((m) => ({ id: m._id, name: m.name, slug: m.slug, sku: m.sku, priceCents: m.priceCents, status: m.status })),
        createdAt: new Date(), read: false,
      });
      ids.push(...matches.map((m) => m._id));
    }
    await req.db.collection('saved_searches').updateOne({ _id: s._id }, { $set: { lastRunAt: new Date() } });
  }
  await observe(req, { feature: 'alerts.run', kind: 'notification', ids });
  res.redirect(303, '/account/alerts?ran=1');
});

module.exports = router;
module.exports.secure = { redeemLoginCode, emailTaken, verifyRecoveryToken, completeRecovery, recommendations, validatePreferences, searchOrders, listOrders, runAlert };
