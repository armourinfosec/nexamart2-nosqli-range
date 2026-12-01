'use strict';
// Customer verification API (MDB-01): Seller Hub's "Verify a buyer" page and helpdesk integrations call it with the
// seller's session or bearer API key. Mounted before the JSON parser: it reads its raw body.
const express = require('express');
const config = require('../config');
const { vuln } = require('../dispatch');
const { observe } = require('../observe');
const V = require('../validation');
const { sha256 } = require('../util');

const router = express.Router();
const BUYER_CARD = { 'name.first': 1, 'name.last': 1, city: 1, tier: 1, createdAt: 1, company: 1 };

// #region NM2:MDB-01 secure
const VERIFY_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['email', 'accountNumber'],
  properties: {
    email: { type: 'string', maxLength: 254, pattern: V.EMAIL_RE.source },
    accountNumber: { type: 'string', pattern: '^\\d{4}-\\d{4}$' },
  },
};

async function verifyBuyer(db, rawBody) {
  let body;
  try { body = JSON.parse(rawBody); } catch { throw new V.BadInput('The request was not valid JSON.'); }
  V.body('buyers.verify', VERIFY_SCHEMA, body);
  return db.collection('users').findOne(
    { type: 'customer', emailLower: { $eq: body.email.toLowerCase() }, accountNumber: { $eq: body.accountNumber } },
    { projection: BUYER_CARD, maxTimeMS: config.maxQueryMs },
  );
}
// #endregion

async function apiCaller(req) {
  if (req.user && (req.user.roles || []).includes('seller')) return req.user;
  const auth = req.get('authorization') || '';
  const m = /^Bearer (nm2_sk_[a-f0-9]{32})$/.exec(auth);
  if (!m) return null;
  return req.db.collection('users').findOne({ 'apiKeys.keyHash': { $eq: sha256(m[1]) }, roles: 'seller', status: 'active' });
}

router.post('/', async (req, res) => {
  const caller = await apiCaller(req);
  if (!caller) return res.status(401).json({ error: 'A seller session or API key is required.' });
  if (!req.is('application/json')) return res.status(415).json({ error: 'Send JSON.' });
  const raw = typeof req.body === 'string' ? req.body : '';
  const v = vuln(req, 'MDB-01');
  let buyer = null;
  try {
    buyer = v ? await v.verifyBuyer(req.db, raw, { projection: BUYER_CARD, maxTimeMS: config.maxQueryMs }) : await verifyBuyer(req.db, raw);
  } catch (e) {
    if (e instanceof V.BadInput || e.name === 'BSONError' || e instanceof SyntaxError) return res.status(400).json({ error: 'The request was not in the expected format.' });
    throw e;
  }
  const actor = { id: String(caller._id), kind: req.user ? 'seller' : 'api-key', roles: caller.roles, sellerId: caller.sellerId };
  await observe(req, { feature: 'api.customers.search', ids: buyer ? [buyer._id] : [], actor });
  if (!buyer) return res.json({ verified: false });
  return res.json({
    verified: true,
    buyer: { name: `${buyer.name.first} ${buyer.name.last}`, company: buyer.company || null, city: buyer.city || null, tier: buyer.tier,
      memberSince: buyer.createdAt ? new Date(buyer.createdAt).toISOString().slice(0, 7) : null },
  });
});

module.exports = router;
module.exports.secure = { verifyBuyer };
