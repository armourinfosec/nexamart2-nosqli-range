'use strict';
// The pages that go with the Very Hard and Insane REST labs (PLAN.md §13): robots.txt, the payroll report (finance
// managers), partner onboarding and its integration kit, pickup lockers, and the delivery options of an account.
// Their API routes are in features/api-hard.js. The pages of the Very Hard and Insane SOAP labs follow: the partner
// portal, the returns console, label reprints and the Seller Hub's integrations (services in features/soap-returns.js).
const crypto = require('crypto');
const express = require('express');
const config = require('../config');
const { observe } = require('../observe');
const V = require('../validation');
const U = require('../util');
const { requireUser, requireRole, ensureSession, saveSession } = require('../context');
const hard = require('./api-hard');
const returns = require('./soap-returns');
const hub = require('./graphql-hub');

const router = express.Router();
const opts = () => ({ maxTimeMS: config.maxQueryMs });
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
const sameText = (a, b) => typeof a === 'string' && typeof b === 'string' && crypto.timingSafeEqual(sha(a), sha(b));

router.get('/robots.txt', (req, res) => {
  res.type('text/plain').send([
    'User-agent: *',
    'Disallow: /account/',
    'Disallow: /cart',
    'Disallow: /checkout',
    'Disallow: /admin/',
    '# Finance: the payroll portal and the app\'s trusted-device check stay out of search results',
    'Disallow: /admin/payroll',
    'Disallow: /api/v2/devices/',
    'Disallow: /stores/lockers/open',
    '',
  ].join('\n'));
});

// ------------------------------------------------------------------ the payroll report (REST-INS-01)
router.get('/admin/payroll', requireRole('finance_manager'), (req, res) => {
  res.render('hard/payroll.njk', { title: 'Payroll | NexaMart2 Back office',
    periods: ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'] });
});

// ------------------------------------------------------------------ partner onboarding (REST-INS-02)
router.get('/partners/join', (req, res) => res.render('hard/partner-join.njk', { title: 'Partner with us | NexaMart2' }));

router.get('/partners/join/kit', async (req, res) => {
  const id = req.session && req.session.data ? req.session.data.onboarding : null;
  const app = typeof id === 'string' && /^[0-9a-f]{24}$/.test(id)
    ? await req.db.collection('partner_applications').findOne({ _id: require('../util').oid(id) }, opts()) : null;
  if (!app) return res.redirect(303, '/partners/join');
  return res.render('hard/partner-kit.njk', { title: 'Integration kit | NexaMart2 Partners', app });
});

// ------------------------------------------------------------------ pickup lockers (REST-INS-03)
const LOCKER_STORES = [['S-01', 'Downtown Flagship, Easton'], ['S-02', 'Riverside, Cedar Falls'], ['S-03', 'Harbourfront, Valden']];

router.get('/stores/lockers', (req, res) => res.render('hard/lockers.njk', { title: 'Pickup lockers | NexaMart2', stores: LOCKER_STORES }));

router.post('/stores/lockers/open', async (req, res) => {
  const b = req.body || {};
  let store; let locker; let code;
  try {
    store = V.text(b.store, { max: 4, pattern: /^S-[0-9]{2}$/ });
    locker = V.text(b.locker, { max: 2, pattern: /^[0-9]{2}$/ });
    code = V.text(b.code, { max: 6, min: 6, pattern: /^[A-Z0-9]{6}$/ });
  } catch (e) {
    if (!(e instanceof V.BadInput)) throw e;
    return res.status(400).render('hard/lockers.njk', { title: 'Pickup lockers | NexaMart2', stores: LOCKER_STORES,
      error: 'Enter the store, the two-digit locker number and the six-character code from your email.' });
  }
  const r = await req.inst.dropsClient();
  const ns = hard.lockerNs(req);
  const pin = await hard.hashOf(r, `${ns}:lockerpin:${store}:${locker}:${code}`);
  const parcel = pin.parcel ? await hard.hashOf(r, `${ns}:parcel:${pin.parcel}`) : null;
  if (!parcel || !parcel.id) {
    return res.status(403).render('hard/lockers.njk', { title: 'Pickup lockers | NexaMart2', stores: LOCKER_STORES,
      error: 'That code does not open this locker.' });
  }
  await observe(req, { feature: 'lockers.open', ids: [`parcel:${parcel.id}`] });
  return res.render('hard/locker-open.njk', { title: `Locker ${store} ${locker} | NexaMart2`, parcel });
});

// ------------------------------------------------------------------ delivery options (REST-INS-04)
router.get('/account/delivery', requireUser('customer'), async (req, res) => {
  const rows = await hard.myAddresses(req, req.user);
  const addresses = [];
  for (const row of rows) addresses.push({ address: row.address, zone: row.zone, delivery: await hard.deliveryFor(req, row.zone) });
  res.render('hard/delivery.njk', { title: 'Delivery options | NexaMart2', addresses });
});

// ------------------------------------------------------------------ the partner portal (SOAP-INS-01)
// Partners sign in with their partner service account. The portal lists their return authorisations and says whether
// the notification rule they set with SetNotificationRule matches an open return.
const PORTAL = 'Partner portal | NexaMart2 Partners';

async function portalPartner(req) {
  const id = req.session && req.session.data ? req.session.data.partnerPortal : null;
  if (typeof id !== 'string' || !/^[0-9a-f]{24}$/.test(id)) return null;
  return req.db.collection('partners').findOne({ _id: U.oid(id), active: true }, opts());
}

router.get('/partners/portal', async (req, res) => {
  const partner = await portalPartner(req);
  if (!partner) return res.render('hard/partner-portal.njk', { title: PORTAL, partner: null });
  const mine = await req.db.collection('return_auths').find({ partner: { $eq: partner.username } }, opts())
    .sort({ createdOn: -1 }).limit(20).toArray();
  const rule = await returns.ruleMatchesFor(req, partner);
  return res.render('hard/partner-portal.njk', { title: PORTAL, partner, returns: mine, rule });
});

router.post('/partners/portal', async (req, res) => {
  const b = req.body || {};
  const username = typeof b.username === 'string' ? b.username.trim() : '';
  const password = typeof b.password === 'string' ? b.password : '';
  const p = /^[a-z0-9-]{3,32}$/.test(username) && password && password.length <= 128
    ? await req.db.collection('partners').findOne({ username: { $eq: username }, active: true }, opts()) : null;
  if (!p || !sameText(p.wsPassword, password)) {
    return res.status(401).render('hard/partner-portal.njk', { title: PORTAL, partner: null,
      error: 'That partner account and password do not match.' });
  }
  await ensureSession(req, res);
  await saveSession(req, { data: { ...(req.session.data || {}), partnerPortal: String(p._id) } });
  return res.redirect(303, '/partners/portal');
});

// ------------------------------------------------------------------ the returns console (SOAP-INS-02)
router.get('/ops/returns', async (req, res) => {
  const ticket = await returns.opsTicket(req.db, typeof req.query.ticket === 'string' ? req.query.ticket : '');
  return res.status(ticket ? 200 : 401).render('hard/ops-returns.njk', { title: 'Returns console | NexaMart2 Operations', ticket });
});

// ------------------------------------------------------------------ label reprints (SOAP-INS-03)
const REPRINT = 'Reprint a return label | NexaMart2 Partners';

router.get('/returns/labels/reprint', (req, res) => res.render('hard/label-reprint.njk', { title: REPRINT }));

router.post('/returns/labels/reprint', async (req, res) => {
  const b = req.body || {};
  let queue; let position; let checksum;
  try {
    queue = V.text(b.queue, { max: 16, pattern: /^[A-Z][A-Z-]{1,15}$/ });
    position = V.text(b.position, { max: 2, pattern: /^[0-9]{2}$/ });
    checksum = V.text(b.checksum, { max: 8, min: 8, pattern: /^[A-Z0-9]{8}$/ });
  } catch (e) {
    if (!(e instanceof V.BadInput)) throw e;
    return res.status(400).render('hard/label-reprint.njk', { title: REPRINT,
      error: 'Enter the queue, the two-digit position and the 8-character reprint checksum printed on the label.' });
  }
  const r = await req.inst.dropsClient();
  const ns = returns.labelNs(req);
  const ck = await returns.hashOf(r, `${ns}:labelck:${queue}:${position}:${checksum}`);
  const label = typeof ck.label === 'string' && /^label:[A-Z][A-Z-]{1,15}:[0-9]{2}$/.test(ck.label) ? await returns.hashOf(r, `${ns}:${ck.label}`) : null;
  if (!label || !label.id) {
    return res.status(403).render('hard/label-reprint.njk', { title: REPRINT, error: 'No queued label matches that checksum.' });
  }
  await observe(req, { feature: 'returns.labels.reprint', ids: [label.id] });
  return res.render('hard/label-reprint.njk', { title: REPRINT, label });
});

// ------------------------------------------------------------------ Seller Hub integrations (SOAP-INS-04)
router.get('/seller/integrations', requireUser('seller'), async (req, res) => {
  const couch = req.inst.couch;
  const integrations = [];
  try {
    const out = await couch.post(`/${couch.db}/_partition/${encodeURIComponent(req.user.sellerId)}/_find`,
      { selector: { type: 'integration' }, limit: 10 });
    for (const i of out.docs || []) integrations.push({ id: i._id, name: i.name, events: await returns.integrationEvents(req, i, req.user, undefined) });
  } catch (e) {
    if (e.status !== 502) throw e;
  }
  const erp = await req.db.collection('partners').findOne({ sellerId: { $eq: req.user.sellerId }, role: 'seller', active: true }, opts());
  res.render('seller/integrations.njk', { title: 'Integrations | Seller Hub', integrations,
    erp: erp ? { username: erp.username, password: erp.wsPassword } : null });
});

// ------------------------------------------------------------------ gift registries (GQL-VH-01, GQL-INS-02)
// The registry page lists public registries with the hub API (registries(search), public/js/registry.js). A private
// registry opens with the passcode from the invitation card, compared exactly.
router.get('/registry', (req, res) => res.render('hard/registry.njk', { title: 'Gift registry | NexaMart2' }));

router.get('/registry/open', (req, res) => {
  const id = typeof req.query.id === 'string' ? req.query.id.trim().toUpperCase() : '';
  const passcode = typeof req.query.passcode === 'string' ? req.query.passcode.trim() : '';
  if (!/^REG-[0-9]{4}$/.test(id)) return res.redirect(303, '/registry');
  return res.redirect(303, `/registry/${id}${passcode ? `?passcode=${encodeURIComponent(passcode)}` : ''}`);
});

router.get('/registry/:id', async (req, res) => {
  const id = /^REG-[0-9]{4}$/.test(req.params.id) ? req.params.id : null;
  const registry = id ? await req.db.collection('registries').findOne({ id: { $eq: id } }, opts()) : null;
  if (!registry) return res.status(404).render('hard/registry-page.njk', { title: 'Gift registry | NexaMart2', missing: true });
  const title = `${registry.couple} | NexaMart2 Gift registry`;
  if (registry.visibility !== 'private') return res.render('hard/registry-page.njk', { title, registry });
  const passcode = typeof req.query.passcode === 'string' ? req.query.passcode : '';
  if (!passcode || !sameText(registry.passcode, passcode)) {
    return res.status(passcode ? 403 : 200).render('hard/registry-page.njk', { title, registry, locked: true,
      error: passcode ? 'That passcode does not open this registry.' : null });
  }
  await observe(req, { feature: 'registry.fund', ids: [registry._id] });
  return res.render('hard/registry-page.njk', { title, registry, fund: registry.fund || null });
});

// ------------------------------------------------------------------ the merchandising report (GQL-INS-01)
router.get('/admin/merchandising', requireRole('catalog_manager'), (req, res) => {
  res.render('hard/merchandising.njk', { title: 'Merchandising | NexaMart2 Back office' });
});

// ------------------------------------------------------------------ the Seller Hub dashboard (GQL-INS-03)
router.get('/seller/dashboard', requireUser('seller'), async (req, res) => {
  const widgets = await hub.widgetsFor(req, req.user);
  const ids = widgets.flatMap((w) => w.rows.map((r) => r._id));
  if (ids.length) await observe(req, { feature: 'seller.dashboard', ids });
  res.render('seller/dashboard.njk', { title: 'Dashboard | Seller Hub', widgets });
});

module.exports = router;
