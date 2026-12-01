'use strict';
/*
 * Lab AGG-02 · Group by anything · CWE-943 (+CWE-200) · INTENTIONALLY VULNERABLE
 * Route: GET /admin/reports/sales · parameter: groupBy (query string) · engine: MongoDB 8.0
 * Query context: field path in $group._id built as "$" + input; "$ROOT" becomes the system variable $$ROOT.
 * Secure counterpart: src/features/admin.js, region NM2:AGG-02 secure (salesReport).
 */
// #region NM2:AGG-02 vulnerable
async function salesReport(db, storeId, { from, to }, query, { maxTimeMS }) {
  const pipeline = [
    { $match: { storeId, placedAt: { $gte: from, $lt: to } } },
    { $group: { _id: '$' + query.groupBy, units: { $sum: '$qty' }, revenueCents: { $sum: '$lineTotalCents' } } },
    { $sort: { revenueCents: -1 } },
    { $limit: 200 },
  ];
  return db.collection('order_items').aggregate(pipeline, { maxTimeMS }).toArray();
}
// #endregion
module.exports = { salesReport };
