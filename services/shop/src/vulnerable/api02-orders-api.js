'use strict';
/*
 * Lab API-02 · Your orders, and everyone else's · CWE-943 (+CWE-639) · INTENTIONALLY VULNERABLE
 * Route: POST /api/orders · parameter: filter (JSON object, built by the browser) · engine: MongoDB 8.0
 * Query context: the client-built MongoDB filter is spread after the scope key (customerId).
 * Secure counterpart: src/features/account.js, region NM2:API-02 secure (listOrders).
 */
// #region NM2:API-02 vulnerable
async function listOrders(db, user, body, { projection, maxTimeMS }) {
  return db.collection('orders').find({ customerId: user._id, ...body.filter }, { projection, maxTimeMS })
    .sort({ placedAt: -1 }).limit(20).toArray();
}
// #endregion
module.exports = { listOrders };
