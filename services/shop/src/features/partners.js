'use strict';
// Affiliate programme: commission statement (AGG-01) and payout requests.
const express = require('express');
const config = require('../config');
const { vuln } = require('../dispatch');
const { observe } = require('../observe');
const V = require('../validation');
const { requireUser, saveSession, ensureSession } = require('../context');
const { audit } = require('../util');

const router = express.Router();
const opts = () => ({ maxTimeMS: config.maxQueryMs });

router.get('/partners', async (req, res) => res.render('partners/home.njk', { title: 'Affiliate programme | NexaMart2' }));

router.get('/partners/commissions', requireUser('affiliate'), async (req, res) => {
  const affiliate = await req.db.collection('affiliates').findOne({ _id: req.user.affiliateId });
  const payouts = await req.db.collection('payouts').find({ affiliateId: req.user.affiliateId }).sort({ requestedAt: -1 }).limit(12).toArray();
  res.render('partners/commissions.njk', { title: 'Commissions | NexaMart2 Partners', affiliate, payouts,
    queryStyle: vuln(req, 'AGG-01') ? 'mongo' : 'fields', message: req.query.m, error: req.query.e });
});

// #region NM2:AGG-01 secure
const REPORT_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    filter: {
      type: 'object', additionalProperties: false,
      properties: {
        status: { type: 'string', enum: ['approved', 'pending', 'paid'] },
        periods: { type: 'array', maxItems: 12, items: { type: 'string', pattern: '^\\d{4}-(0[1-9]|1[0-2])$' } },
      },
    },
    groupBy: { type: 'string', enum: ['period'] },
  },
};

async function commissionReport(db, affiliateId, body) {
  V.body('partners.report', REPORT_SCHEMA, body);
  const f = body.filter || {};
  const match = { status: f.status || 'approved' };
  if (f.periods && f.periods.length) match.period = { $in: f.periods };
  match.affiliateId = { $eq: affiliateId }; // set last, by the server
  return db.collection('commissions').aggregate([
    { $match: match },
    { $group: { _id: '$period', orders: { $sum: 1 }, commissionCents: { $sum: '$amountCents' } } },
    { $sort: { _id: 1 } },
  ], { maxTimeMS: config.maxQueryMs }).toArray();
}

// The payout is recomputed from approved, unpaid commissions in the database, never read from the report.
async function payoutAmount(db, affiliateId) {
  const [row] = await db.collection('commissions').aggregate([
    { $match: { affiliateId: { $eq: affiliateId }, status: 'approved' } },
    { $group: { _id: null, total: { $sum: '$amountCents' } } },
  ]).toArray();
  return row ? row.total : 0;
}
// #endregion

router.post('/api/partners/commissions/report', requireUser('affiliate'), async (req, res) => {
  if (!req.is('application/json')) return res.status(415).json({ error: 'Send JSON.' });
  const session = await ensureSession(req, res);
  const v = vuln(req, 'AGG-01');
  const rows = v ? await v.commissionReport(req.db, req.user.affiliateId, req.body || {}, opts())
    : await commissionReport(req.db, req.user.affiliateId, req.body || {});
  const totalCents = rows.reduce((n, r) => n + (r.commissionCents || 0), 0);
  await saveSession(req, { data: { ...session.data, statement: { totalCents, at: Date.now() } } });
  res.json({ rows: rows.map((r) => ({ period: r._id, orders: r.orders, commission: r.commissionCents / 100 })), total: totalCents / 100 });
});

router.post('/partners/payouts', requireUser('affiliate'), async (req, res) => {
  const v = vuln(req, 'AGG-01');
  const amount = v ? await v.payoutAmount(req.db, req.user.affiliateId, req.session.data.statement) : await payoutAmount(req.db, req.user.affiliateId);
  if (!amount || amount < 1000) return res.redirect(303, `/partners/commissions?e=${encodeURIComponent('There is nothing to pay out yet. Payouts start at $10.00.')}`);
  const { insertedId } = await req.db.collection('payouts').insertOne({
    affiliateId: req.user.affiliateId, amountCents: Math.round(amount), basis: { source: v ? 'statement' : 'ledger' }, status: 'requested', requestedAt: new Date(),
  });
  await audit(req, 'payout.requested', { type: 'payout', id: String(insertedId) }, { amountCents: amount }, 'finance');
  await observe(req, { feature: 'partners.payout', kind: 'payout', ids: [insertedId] });
  return res.redirect(303, `/partners/commissions?m=${encodeURIComponent(`Payout of $${(amount / 100).toFixed(2)} requested.`)}`);
});

module.exports = router;
module.exports.secure = { commissionReport, payoutAmount };
