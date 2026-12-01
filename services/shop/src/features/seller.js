'use strict';
// Seller Hub (CouchDB): listings overview, payouts search (CDB-01), settlement statements (CDB-02), buyer
// verification page (MDB-01 runs in verify.js) and API key settings.
const express = require('express');
const { vuln } = require('../dispatch');
const { observe } = require('../observe');
const V = require('../validation');
const { requireUser } = require('../context');

const router = express.Router();
const PAYOUT_FIELDS = ['_id', 'period', 'amount', 'status', 'reference', 'bank_last4'];
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

router.use('/seller', requireUser('seller'));

router.get('/seller', async (req, res) => {
  const profile = await req.inst.couch.get(`/${req.inst.couch.db}/${encodeURIComponent(`${req.user.sellerId}:profile`)}`).catch(() => null);
  const listings = await req.db.collection('products').find({ brand: req.user.company ? { $in: ['Copperleaf', req.user.company] } : 'Copperleaf', status: 'published' })
    .project({ name: 1, slug: 1, sku: 1, priceCents: 1, art: 1, categoryId: 1 }).limit(12).toArray();
  res.render('seller/home.njk', { title: 'Seller Hub | NexaMart2', profile, listings });
});

router.get('/seller/payouts', (req, res) => res.render('seller/payouts.njk', { title: 'Payouts | Seller Hub', queryStyle: 'mango' }));

// #region NM2:CDB-01 secure
const PAYOUT_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    selector: {
      type: 'object', additionalProperties: false,
      properties: { status: { type: 'string', enum: ['paid', 'scheduled'] }, period: {
        type: 'object', additionalProperties: false,
        properties: { $gte: { type: 'string', pattern: PERIOD.source }, $lte: { type: 'string', pattern: PERIOD.source } } } },
    },
  },
};

async function searchPayouts(couch, seller, body) {
  V.body('seller.payouts', PAYOUT_SCHEMA, body);
  const s = body.selector || {};
  const selector = { type: 'payout' };
  if (s.status) selector.status = { $eq: s.status };
  if (s.period) selector.period = { ...(s.period.$gte && { $gte: s.period.$gte }), ...(s.period.$lte && { $lte: s.period.$lte }) };
  // A partitioned query: CouchDB itself keeps it inside this seller's partition.
  return couch.post(`/${couch.db}/_partition/${encodeURIComponent(seller.sellerId)}/_find`, { selector, fields: PAYOUT_FIELDS, limit: 50 });
}
// #endregion

router.post('/seller/api/payouts/search', async (req, res) => {
  if (!req.is('application/json')) return res.status(415).json({ error: 'Send JSON.' });
  const v = vuln(req, 'CDB-01');
  const out = v ? await v.searchPayouts(req.inst.couch, req.user, req.body || {}, PAYOUT_FIELDS) : await searchPayouts(req.inst.couch, req.user, req.body || {});
  const docs = (out.docs || []).sort((a, b) => String(b.period).localeCompare(String(a.period)));
  await observe(req, { feature: 'seller.payouts.search', ids: docs.map((d) => d._id).filter(Boolean) });
  res.json({ payouts: docs, warning: out.warning ? 'Some results may be incomplete.' : undefined });
});

// #region NM2:CDB-02 secure
async function statements(couch, seller, query) {
  const from = V.text(query.from, { pattern: PERIOD });
  const to = V.text(query.to, { pattern: PERIOD });
  const url = new URL(`http://x/${couch.db}/_partition/${encodeURIComponent(seller.sellerId)}/_design/statements/_view/by_period`);
  url.searchParams.set('include_docs', 'true');
  url.searchParams.set('startkey', JSON.stringify(from));
  url.searchParams.set('endkey', JSON.stringify(to));
  return (await couch.get(url.pathname + url.search)).rows;
}
// #endregion

router.get('/seller/statements', async (req, res) => {
  const query = { from: req.query.from || '2026-01', to: req.query.to || '2026-12' };
  const v = vuln(req, 'CDB-02');
  let rows = [];
  let error = null;
  try {
    rows = v ? await v.statements(req.inst.couch, req.user, query) : await statements(req.inst.couch, req.user, query);
  } catch (e) {
    if (!(e instanceof V.BadInput) && !e.couch) throw e;
    error = 'Choose a valid period (YYYY-MM).';
  }
  const docs = rows.map((r) => r.doc).filter(Boolean);
  await observe(req, { feature: 'seller.statements', ids: docs.map((d) => d._id) });
  res.render('seller/statements.njk', { title: 'Statements | Seller Hub', docs, from: typeof query.from === 'string' ? query.from : '', to: typeof query.to === 'string' ? query.to : '', error });
});

router.get('/seller/verify-buyer', (req, res) => res.render('seller/verify.njk', { title: 'Verify a buyer | Seller Hub' }));

router.get('/seller/settings', (req, res) => {
  const key = (req.user.apiKeys || [])[0];
  res.render('seller/settings.njk', { title: 'Settings | Seller Hub', key });
});

module.exports = router;
module.exports.secure = { searchPayouts, statements };
