'use strict';
// Limited-release "drops" on Redis (RED-02): stock and reservations live in the lab's namespace on redis-drops.
const express = require('express');
const { vuln } = require('../dispatch');
const { observe } = require('../observe');
const V = require('../validation');
const { requireUser } = require('../context');

const router = express.Router();
const DROP = 'aurora-x2-launch';
const SKUS = { 'AX2-LTD': 'Aurora X2 Limited Edition', 'AX2-MILK': 'Aurora X2 Milk Frother' };

function ns(req) {
  return req.inst.conn.drops.ns;
}

router.get('/drops/:dropId', async (req, res, next) => {
  if (req.params.dropId !== DROP) return next();
  const r = await req.inst.dropsClient();
  const [ltd, milk] = await Promise.all([r.sendCommand(['GET', `${ns(req)}:stock:AX2-LTD`]), r.sendCommand(['GET', `${ns(req)}:stock:AX2-MILK`])]);
  let mine = [];
  if (req.user && req.user.customerRef) {
    mine = await Promise.all(Object.keys(SKUS).map(async (sku) => ({ sku, qty: await r.sendCommand(['HGET', `${ns(req)}:reservations:${sku}`, req.user.customerRef]) })));
  }
  const products = await req.db.collection('products').find({ sku: { $in: Object.keys(SKUS) } }).project({ sku: 1, name: 1, priceCents: 1, art: 1, categoryId: 1, slug: 1 }).toArray();
  return res.render('drop.njk', {
    title: 'Aurora X2 midnight release | NexaMart2', products, stock: { 'AX2-LTD': Number(ltd || 0), 'AX2-MILK': Number(milk || 0) },
    mine: mine.filter((m) => m.qty), message: req.query.m, error: req.query.e,
  });
});

// #region NM2:RED-02 secure
// A Redis Function loaded once by the validator (library nm2drops). Keys travel as KEYS, values as ARGV, and the
// secure build's ACL user may call FCALL but not EVAL.
async function reserve(r, namespace, sku, customerRef, body) {
  const s = V.oneOf(sku, Object.keys(SKUS));
  const qty = V.int(body.qty, { min: 1, max: 2 });
  return r.sendCommand(['FCALL', 'reserve', '2', `${namespace}:stock:${s}`, `${namespace}:reservations:${s}`, customerRef, String(qty)]);
}
// #endregion

router.post('/drops/:dropId/reserve', requireUser('customer'), async (req, res, next) => {
  if (req.params.dropId !== DROP) return next();
  const back = `/drops/${DROP}`;
  const r = await req.inst.dropsClient();
  const sku = typeof req.body.sku === 'string' && SKUS[req.body.sku] ? req.body.sku : null;
  if (!sku) return res.redirect(303, `${back}?e=${encodeURIComponent('Choose an item.')}`);
  const v = vuln(req, 'RED-02');
  let reply;
  try {
    reply = v ? await v.reserve(r, ns(req), sku, req.user.customerRef, req.body) : await reserve(r, ns(req), sku, req.user.customerRef, req.body);
  } catch (e) {
    if (e instanceof V.BadInput) return res.redirect(303, `${back}?e=${encodeURIComponent('You can reserve one or two.')}`);
    return res.redirect(303, `${back}?e=${encodeURIComponent("We couldn't reserve that item right now. Please try again.")}`);
  }
  await observe(req, { feature: 'drops.reserve', kind: 'reservation', ids: [sku] });
  const [status, left] = Array.isArray(reply) ? reply : [reply, ''];
  const code = Number(status);
  if (code === 1) return res.redirect(303, `${back}?m=${encodeURIComponent(`Reserved! ${left} left.`)}`);
  if (code === -1) return res.redirect(303, `${back}?e=${encodeURIComponent('You already have a reservation for this item.')}`);
  return res.redirect(303, `${back}?e=${encodeURIComponent('Sorry, this item is sold out.')}`);
});

module.exports = router;
module.exports.secure = { reserve };
