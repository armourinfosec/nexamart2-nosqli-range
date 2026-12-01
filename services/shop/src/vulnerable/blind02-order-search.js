'use strict';
/*
 * Lab BLIND-02 · Slow order search · CWE-943 (+CWE-95) · INTENTIONALLY VULNERABLE
 * Route: GET /account/orders · parameter: q (query string) · engine: MongoDB 8.0.38
 * Query context: JavaScript string literal inside $where. After an earlier leak someone added a post-filter
 * instead of fixing the query, so the page only ever lists the visitor's own orders: the remaining channel is
 * how long the query takes (sleep() inside $where), or whether it fails.
 * Secure counterpart: src/features/account.js, region NM2:BLIND-02 secure (searchOrders).
 */
// #region NM2:BLIND-02 vulnerable
async function searchOrders(db, user, query, { projection, maxTimeMS }) {
  const term = String(query.q ?? '');
  const js = `this.customerRef == '${user.customerRef}' && this.searchText.indexOf('${term}'.toLowerCase()) >= 0`;
  let rows = [];
  try {
    rows = await db.collection('orders').find({ $where: js }, { projection, maxTimeMS })
      .sort({ placedAt: -1 }).limit(50).toArray();
  } catch {
    rows = [];
  }
  return rows.filter((o) => o.customerId.equals(user._id));
}
// #endregion
module.exports = { searchOrders, usesServerSideJs: true };
