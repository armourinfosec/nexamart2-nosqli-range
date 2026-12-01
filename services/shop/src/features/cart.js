'use strict';
// Cart, coupons (OPR-02), checkout, gift cards (BOOL-01) and guest order tracking (OPR-01).
const express = require('express');
const config = require('../config');
const { vuln } = require('../dispatch');
const { observe } = require('../observe');
const V = require('../validation');
const { ensureSession, saveSession, requireUser } = require('../context');
const { oid, money, randomDigits, audit } = require('../util');

const router = express.Router();
const opts = () => ({ maxTimeMS: config.maxQueryMs });

function totals(cart, coupon) {
  const subtotal = cart.items.reduce((n, i) => n + i.priceCents * i.qty, 0);
  let discount = 0;
  let shipping = subtotal >= 5000 || subtotal === 0 ? 0 : 599;
  if (coupon) {
    if (coupon.type === 'percent') discount = Math.round((subtotal * coupon.value) / 100);
    if (coupon.type === 'fixed' && subtotal >= 15000) discount = Math.min(coupon.value, subtotal);
    if (coupon.type === 'shipping') shipping = 0;
  }
  const tax = Math.round((subtotal - discount) * 0.08);
  return { subtotalCents: subtotal, discountCents: discount, shippingCents: shipping, taxCents: tax, totalCents: subtotal - discount + shipping + tax };
}

async function cartCoupon(req) {
  const id = req.session && req.session.cart.couponId;
  return id ? req.db.collection('coupons').findOne({ _id: id }) : null;
}

router.get('/cart', async (req, res) => {
  const session = await ensureSession(req, res);
  const coupon = await cartCoupon(req);
  res.render('cart.njk', { title: 'Your cart | NexaMart2', cart: session.cart, coupon, t: totals(session.cart, coupon), message: req.query.m });
});

router.post('/cart/add', async (req, res, next) => {
  const session = await ensureSession(req, res);
  const sku = V.text(req.body.sku, { max: 16, pattern: /^[A-Z0-9]{2,5}-[A-Z0-9]{2,8}$/ });
  const qty = V.int(req.body.qty || '1', { min: 1, max: 10 });
  const p = await req.db.collection('products').findOne({ sku: { $eq: sku }, status: 'published', audience: 'consumer' });
  if (!p) return next();
  const items = session.cart.items.filter((i) => i.sku !== sku);
  const existing = session.cart.items.find((i) => i.sku === sku);
  items.push({ productId: p._id, sku, name: p.name, slug: p.slug, priceCents: p.priceCents, qty: Math.min(10, qty + (existing ? existing.qty : 0)), digital: p.digital });
  await saveSession(req, { cart: { ...session.cart, items } });
  return res.redirect(303, '/cart');
});

router.post('/cart/update', async (req, res) => {
  const session = await ensureSession(req, res);
  const sku = V.text(req.body.sku, { max: 16 });
  const qty = V.int(req.body.qty, { min: 0, max: 10 });
  const items = session.cart.items.map((i) => (i.sku === sku ? { ...i, qty } : i)).filter((i) => i.qty > 0);
  await saveSession(req, { cart: { ...session.cart, items } });
  res.redirect(303, '/cart');
});

// #region NM2:OPR-02 secure
function audiencesFor(user) {
  const a = ['public'];
  if (user && ['gold', 'enterprise'].includes(user.tier)) a.push('vip');
  if (user && user.type === 'staff') a.push('staff');
  return a;
}

async function findCoupon(db, body, user) {
  const code = V.text(body.code, { max: 32, pattern: /^[A-Za-z0-9-]{4,32}$/, message: "That code isn't valid." }).toUpperCase();
  return db.collection('coupons').findOne(
    { code: { $eq: code }, active: true, validUntil: { $gt: new Date() }, audience: { $in: audiencesFor(user) } },
    { maxTimeMS: config.maxQueryMs },
  );
}

function couponAllowedAtCheckout(coupon, user) {
  return audiencesFor(user).includes(coupon.audience);
}
// #endregion

router.post('/cart/coupon', async (req, res) => {
  const session = await ensureSession(req, res);
  const v = vuln(req, 'OPR-02');
  let coupon = null;
  try {
    coupon = v ? await v.findCoupon(req.db, req.body, req.user, opts()) : await findCoupon(req.db, req.body, req.user);
  } catch (e) {
    if (!(e instanceof V.BadInput)) throw e;
  }
  if (!coupon) return res.redirect(303, `/cart?m=${encodeURIComponent("That code isn't valid or has expired.")}`);
  await saveSession(req, { cart: { ...session.cart, couponId: coupon._id } });
  return res.redirect(303, `/cart?m=${encodeURIComponent(`${coupon.code} applied: ${coupon.description}`)}`);
});

router.post('/cart/coupon/remove', async (req, res) => {
  const session = await ensureSession(req, res);
  await saveSession(req, { cart: { ...session.cart, couponId: null } });
  res.redirect(303, '/cart');
});

router.get('/checkout', requireUser('customer'), async (req, res) => {
  const session = await ensureSession(req, res);
  if (!session.cart.items.length) return res.redirect('/cart');
  const coupon = await cartCoupon(req);
  const addresses = await req.db.collection('addresses').find({ userId: req.user._id }).toArray();
  return res.render('checkout.njk', { title: 'Checkout | NexaMart2', cart: session.cart, coupon, t: totals(session.cart, coupon), addresses, error: req.query.e });
});

router.post('/checkout', requireUser('customer'), async (req, res) => {
  const session = await ensureSession(req, res);
  const cart = session.cart;
  if (!cart.items.length) return res.redirect('/cart');
  let coupon = await cartCoupon(req);
  const v = vuln(req, 'OPR-02');
  if (coupon && !(v ? v.couponAllowedAtCheckout(coupon, req.user) : couponAllowedAtCheckout(coupon, req.user))) coupon = null;
  const t = totals(cart, coupon);
  const payment = { method: 'card', last4: '4242' };
  // Gift card redemption is exact-match and type-checked in every build.
  if (req.body.giftCard) {
    let code;
    try {
      code = V.text(req.body.giftCard, { max: 19, pattern: /^NM2[GC]-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/ });
    } catch {
      return res.redirect(303, `/checkout?e=${encodeURIComponent('Check the gift card number.')}`);
    }
    const card = await req.db.collection('gift_cards').findOne({ code: { $eq: code }, status: 'active', balanceCents: { $gt: 0 } });
    if (!card) return res.redirect(303, `/checkout?e=${encodeURIComponent("That gift card can't be used.")}`);
    const used = Math.min(card.balanceCents, t.totalCents);
    await req.db.collection('gift_cards').updateOne({ _id: card._id }, { $inc: { balanceCents: -used }, $set: { lastUsedAt: new Date() } });
    payment.method = 'giftcard';
    payment.giftCardId = card._id;
    payment.giftCardCents = used;
  }
  const number = `NM2-${String(121000 + Number(randomDigits(4))).padStart(6, '0')}`;
  const names = cart.items.map((i) => i.name);
  const order = {
    orderNumber: number, customerId: req.user._id, customerRef: req.user.customerRef,
    billing: { name: `${req.user.name.first} ${req.user.name.last}`, email: req.user.email, emailLower: req.user.emailLower },
    status: 'processing', placedAt: new Date(), totals: t, payment, storeId: 'S-01', channel: 'web', itemNames: names,
    searchText: `${number} ${names.join(' ')}`.toLowerCase(), fulfilment: { tracking: null, licenseKeys: [] },
  };
  if (coupon) order.couponId = coupon._id;
  const { insertedId } = await req.db.collection('orders').insertOne(order);
  await req.db.collection('order_items').insertMany(cart.items.map((i) => ({
    orderId: insertedId, productId: i.productId, sku: i.sku, name: i.name, qty: i.qty, unitPriceCents: i.priceCents,
    unitCostCents: 0, lineTotalCents: i.priceCents * i.qty, storeId: 'S-01', channel: 'web', placedAt: order.placedAt,
  })));
  if (coupon) await req.db.collection('coupons').updateOne({ _id: coupon._id }, { $inc: { redemptions: 1 } });
  await saveSession(req, { cart: { items: [], couponId: null } });
  await audit(req, 'order.placed', { type: 'order', id: String(insertedId) }, { total: t.totalCents }, 'orders');
  await observe(req, { feature: 'checkout.order', kind: 'order', ids: [insertedId] });
  return res.redirect(303, `/checkout/complete/${number}`);
});

router.get('/checkout/complete/:number', requireUser('customer'), async (req, res, next) => {
  const number = V.text(req.params.number, { max: 12, pattern: /^NM2-\d{6}$/ });
  const order = await req.db.collection('orders').findOne({ orderNumber: { $eq: number }, customerId: req.user._id });
  if (!order) return next();
  return res.render('order_complete.njk', { title: 'Thank you | NexaMart2', order });
});

// ------------------------------------------------------------------ gift cards
router.get('/giftcards', async (req, res) => {
  const cards = await req.db.collection('products').find({ categoryId: 'gift-cards', status: 'published' }).sort({ priceCents: 1 }).toArray();
  res.render('giftcards.njk', { title: 'Gift cards | NexaMart2', cards });
});

// #region NM2:BOOL-01 secure
async function checkBalance(db, body, session) {
  const code = V.text(body.code, { max: 19, pattern: /^NM2[GC]-[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){2}$/ });
  const recent = (session.data.balanceChecks || []).filter((t) => t > Date.now() - 60000);
  if (recent.length >= 10) {
    const e = new V.BadInput('Too many balance checks. Please wait a minute and try again.');
    e.status = 429;
    throw e;
  }
  session.data.balanceChecks = [...recent, Date.now()];
  return db.collection('gift_cards').findOne({ code: { $eq: code }, status: 'active' },
    { projection: { balanceCents: 1, currency: 1, expiresAt: 1 }, maxTimeMS: config.maxQueryMs });
}
// #endregion

router.post('/giftcards/balance', async (req, res) => {
  const session = await ensureSession(req, res);
  const v = vuln(req, 'BOOL-01');
  let card = null;
  let error = null;
  try {
    card = v ? await v.checkBalance(req.db, req.body, opts()) : await checkBalance(req.db, req.body, session);
    if (!v) await saveSession(req, { data: session.data });
  } catch (e) {
    if (!(e instanceof V.BadInput)) throw e;
    error = e.status === 429 ? e.message : null;
  }
  const cards = await req.db.collection('products').find({ categoryId: 'gift-cards', status: 'published' }).sort({ priceCents: 1 }).toArray();
  res.status(error ? 429 : 200).render('giftcards.njk', {
    title: 'Gift cards | NexaMart2', cards, checked: true, card, error,
  });
});

// ------------------------------------------------------------------ guest order tracking (OPR-01)
const TRACKING = { orderNumber: 1, status: 1, placedAt: 1, itemNames: 1, 'totals.totalCents': 1, 'fulfilment.tracking': 1, 'billing.name': 1, customerId: 1, storeId: 1 };

// #region NM2:OPR-01 secure
async function trackOrder(db, query) {
  const order = V.text(query.order, { max: 12, pattern: /^NM2-\d{6}$/ });
  const email = V.email(query.email);
  return db.collection('orders').findOne(
    { orderNumber: { $eq: order }, 'billing.emailLower': { $eq: email } },
    { projection: TRACKING, maxTimeMS: config.maxQueryMs },
  );
}
// #endregion

router.get('/orders/track', async (req, res) => {
  if (req.query.order === undefined && req.query.email === undefined) return res.render('track.njk', { title: 'Track an order | NexaMart2' });
  const v = vuln(req, 'OPR-01');
  let order = null;
  try {
    order = v ? await v.trackOrder(req.db, req.query, { projection: TRACKING, ...opts() }) : await trackOrder(req.db, req.query);
  } catch (e) {
    if (!(e instanceof V.BadInput)) throw e;
  }
  if (!order) {
    return res.status(404).render('track.njk', { title: 'Track an order | NexaMart2', notFound: true,
      orderValue: typeof req.query.order === 'string' ? req.query.order : '' });
  }
  await observe(req, { feature: 'orders.track', ids: [order._id] });
  return res.render('track.njk', { title: `Order ${order.orderNumber} | NexaMart2`, order });
});

module.exports = router;
module.exports.totals = totals;
module.exports.secure = { findCoupon, couponAllowedAtCheckout, checkBalance, trackOrder, audiencesFor };
