'use strict';
/*
 * Lab OPR-01 · Track any order · CWE-943 (+CWE-20) · INTENTIONALLY VULNERABLE
 * Route: GET /orders/track · parameter: email (query string) · engine: MongoDB 8.0
 * Query context: equality value in a find() filter on `orders`.
 * Secure counterpart: src/features/cart.js, region NM2:OPR-01 secure (trackOrder).
 */
// #region NM2:OPR-01 vulnerable
// The extended query parser turns email[$ne]=x into { $ne: 'x' }, and the value goes into the filter unchanged.
async function trackOrder(db, query, { projection, maxTimeMS }) {
  return db.collection('orders').findOne(
    { orderNumber: query.order, 'billing.email': query.email },
    { projection, maxTimeMS },
  );
}
// #endregion
module.exports = { trackOrder };
