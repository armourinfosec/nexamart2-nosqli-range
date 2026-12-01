'use strict';
// Help centre and support tickets (not a lab; the same in both builds).
const express = require('express');
const V = require('../validation');
const { requireUser } = require('../context');
const { randomDigits, audit } = require('../util');

const router = express.Router();
const ARTICLES = [
  ['delivery', 'Delivery times and tracking', 'Standard delivery takes 2 to 5 working days. Track any order from the order page or with your order number and email on the Track order page.'],
  ['returns', 'Returns and refunds', 'Return most items within 30 days. Refunds go back to the original payment method within 5 working days of the return arriving.'],
  ['gift-cards', 'Gift cards', 'NexaMart2 gift cards never expire for 18 months after purchase and can be combined with a card payment at checkout.'],
  ['licences', 'Software licences', 'Licence keys appear on the order page. Activate a key on your account under Licences; a key can be moved to another account once.'],
  ['sign-in', 'Signing in with a code', 'Choose "Email me a sign-in code" on the sign-in page. Codes expire after 10 minutes and work once.'],
  ['sellers', 'Selling on NexaMart2', 'Seller Hub shows your listings, payouts and monthly settlement statements. Integrations can verify buyers with your API key.'],
];

router.get('/support', (req, res) => res.render('support/home.njk', { title: 'Help centre | NexaMart2', articles: ARTICLES }));

router.get('/support/articles/:slug', (req, res, next) => {
  const a = ARTICLES.find(([slug]) => slug === req.params.slug);
  if (!a) return next();
  return res.render('support/article.njk', { title: `${a[1]} | NexaMart2`, article: a });
});

router.get('/support/tickets', requireUser('customer'), async (req, res) => {
  const tickets = await req.db.collection('support_tickets').find({ customerId: req.user._id }).sort({ createdAt: -1 }).toArray();
  res.render('support/tickets.njk', { title: 'Support tickets | NexaMart2', tickets });
});

router.get('/support/tickets/new', requireUser('customer'), async (req, res) => {
  const orders = await req.db.collection('orders').find({ customerId: req.user._id }).project({ orderNumber: 1 }).sort({ placedAt: -1 }).limit(10).toArray();
  res.render('support/ticket_new.njk', { title: 'New ticket | NexaMart2', orders });
});

router.post('/support/tickets', requireUser('customer'), async (req, res) => {
  const subject = V.text(req.body.subject, { max: 200 });
  const body = V.text(req.body.body, { max: 4000 });
  const orderNumber = V.text(req.body.orderNumber, { max: 12, pattern: /^NM2-\d{6}$/, optional: true }) || null;
  const number = `T-${String(300000 + Number(randomDigits(5))).padStart(6, '0')}`;
  await req.db.collection('support_tickets').insertOne({
    number, customerId: req.user._id, subject, status: 'open', priority: 'normal', orderNumber,
    messages: [{ from: 'customer', body, at: new Date() }], createdAt: new Date(),
  });
  await audit(req, 'ticket.created', { type: 'ticket', id: number }, {}, 'support');
  res.redirect(303, `/support/tickets/${number}`);
});

router.get('/support/tickets/:number', requireUser('customer'), async (req, res, next) => {
  const number = V.text(req.params.number, { max: 8, pattern: /^T-\d{6}$/ });
  const ticket = await req.db.collection('support_tickets').findOne({ number: { $eq: number }, customerId: req.user._id });
  if (!ticket) return next();
  return res.render('support/ticket.njk', { title: `Ticket ${number} | NexaMart2`, ticket });
});

module.exports = router;
