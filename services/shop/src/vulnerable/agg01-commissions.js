'use strict';
/*
 * Lab AGG-01 · Inflated commission statement · CWE-943 (+CWE-639) · INTENTIONALLY VULNERABLE
 * Route: POST /api/partners/commissions/report · parameter: filter (JSON object) · engine: MongoDB 8.0
 * Query context: client object inside the $match stage. The statement is kept in the session and
 * "Request payout" pays its total.
 * Secure counterpart: src/features/partners.js, region NM2:AGG-01 secure (commissionReport, payoutAmount).
 */
// #region NM2:AGG-01 vulnerable
async function commissionReport(db, affiliateId, body, { maxTimeMS }) {
  const pipeline = [
    { $match: { affiliateId, ...body.filter } },
    { $group: { _id: '$period', orders: { $sum: 1 }, commissionCents: { $sum: '$amountCents' } } },
    { $sort: { _id: 1 } },
  ];
  return db.collection('commissions').aggregate(pipeline, { maxTimeMS }).toArray();
}

// The payout pays what the statement in the session says.
async function payoutAmount(db, affiliateId, statement) {
  return statement ? statement.totalCents : 0;
}
// #endregion
module.exports = { commissionReport, payoutAmount };
