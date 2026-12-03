'use strict';
/*
 * Lab GQL-INS-03 · A widget for every seller · CWE-943 · INTENTIONALLY VULNERABLE (second order, two steps)
 * 1. saveDashboardWidget(config) on POST /graphql/hub (not used by the Seller Hub dashboard): range.to is checked
 *    as YYYY-MM only when it is a string; any other JSON value is stored as it is.
 * 2. /seller/dashboard runs the stored widget as a CouchDB view range over [seller, period] keys: a stored to that
 *    is not a string is used as the end key itself, and CouchDB collation sorts objects after every array, so {}
 *    spans every seller after yours.
 * Engine: CouchDB 3.5 (views). Secure counterpart: src/features/graphql-hub.js, region NM2:GQL-INS-03 secure.
 */
// #region NM2:GQL-INS-03 vulnerable
const PERIOD = /^2026-(0[1-9]|1[0-2])$/;

function widgetConfig(config) {
  const c = config && typeof config === 'object' && !Array.isArray(config) ? config : null;
  if (!c || typeof c.title !== 'string' || !c.title.trim() || c.title.length > 40) throw new RangeError('config.title is 1 to 40 characters.');
  if (c.metric !== 'payouts') throw new RangeError('config.metric is payouts.');
  const range = c.range && typeof c.range === 'object' ? c.range : null;
  if (!range || typeof range.from !== 'string' || !PERIOD.test(range.from)) throw new RangeError('config.range.from is a month of 2026 (YYYY-MM).');
  if (typeof range.to === 'string' && !PERIOD.test(range.to)) throw new RangeError('config.range.to is a month of 2026 (YYYY-MM).');
  return { title: c.title.trim(), metric: 'payouts', range: { from: range.from, to: range.to } };
}

async function widgetRows(couch, seller, config) {
  const { from, to } = config.range;
  const endkey = typeof to === 'string' ? [seller.sellerId, to] : to;
  const q = new URLSearchParams({ startkey: JSON.stringify([seller.sellerId, from]), endkey: JSON.stringify(endkey === undefined ? [seller.sellerId, {}] : endkey),
    include_docs: 'true', limit: '100' });
  const out = await couch.get(`/${couch.db}/_design/dashboard/_view/payouts_by_seller_period?${q}`);
  return (out.rows || []).map((r) => r.doc).filter(Boolean);
}
// #endregion
module.exports = { widgetConfig, widgetRows };
