'use strict';
// Store till (POS) sign-in with username and 6-digit PIN. Exact-match with a lockout after 5 failures in every
// build (it is where the BOOL-02 PIN is used, not the vulnerable part).
const express = require('express');
const V = require('../validation');
const { createSession } = require('../context');
const { safeEqual, verifyPassword } = require('../util');
const config = require('../config');

const router = express.Router();

router.get('/store/pos', async (req, res) => {
  if (req.user && req.session.kind === 'pos') {
    const store = await req.db.collection('stores').findOne({ _id: req.user.storeId });
    const recent = await req.db.collection('orders').find({ storeId: req.user.storeId, channel: 'store' }).sort({ placedAt: -1 }).limit(8)
      .project({ orderNumber: 1, placedAt: 1, 'totals.totalCents': 1, itemNames: 1 }).toArray();
    return res.render('pos/till.njk', { title: 'Till | NexaMart2 Store', store, recent });
  }
  return res.render('pos/login.njk', { title: 'Store sign-in | NexaMart2' });
});

router.post('/store/pos', async (req, res) => {
  const fail = (msg = 'Incorrect name or PIN.') => res.status(401).render('pos/login.njk', { title: 'Store sign-in | NexaMart2', error: msg });
  let username;
  let pin;
  try {
    username = V.text(req.body.username, { max: 64, pattern: /^[a-z]+(\.[a-z]+)+$/ });
    pin = V.text(req.body.pin, { pattern: /^\d{6}$/ });
  } catch {
    return fail();
  }
  const users = req.db.collection('users');
  const staff = await users.findOne({ type: 'staff', 'pos.username': { $eq: username }, status: 'active' });
  if (!staff) return fail();
  if (staff.pos.lockedUntil && staff.pos.lockedUntil > new Date()) return fail('This till account is locked for 15 minutes.');
  const ok = config.build === 'secure' && staff.pos.pinHash ? verifyPassword(pin, staff.pos.pinHash) : safeEqual(pin, staff.pos.pin);
  if (!ok) {
    const failed = (staff.pos.failedAttempts || 0) + 1;
    await users.updateOne({ _id: staff._id }, { $set: { 'pos.failedAttempts': failed >= 5 ? 0 : failed,
      ...(failed >= 5 && { 'pos.lockedUntil': new Date(Date.now() + 15 * 60000) }) } });
    return fail();
  }
  await users.updateOne({ _id: staff._id }, { $set: { 'pos.failedAttempts': 0 } });
  await createSession(req, res, staff, 'pos-pin', 'pos');
  return res.redirect(303, '/store/pos');
});

module.exports = router;
