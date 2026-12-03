'use strict';
// The pages that go with the Very Hard and Insane REST labs (PLAN.md §13): robots.txt, the payroll report (finance
// managers), partner onboarding and its integration kit, pickup lockers, and the delivery options of an account.
// Their API routes are in features/api-hard.js.
const express = require('express');
const config = require('../config');
const { observe } = require('../observe');
const V = require('../validation');
const { requireUser, requireRole } = require('../context');
const hard = require('./api-hard');

const router = express.Router();
const opts = () => ({ maxTimeMS: config.maxQueryMs });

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

module.exports = router;
