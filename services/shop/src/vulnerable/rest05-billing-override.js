'use strict';
/*
 * Lab REST-05 · Invoices by company name (second-order) · CWE-943 (+CWE-20) · INTENTIONALLY VULNERABLE
 * Store: PATCH /api/v2/me/billing-profile, reached with POST + X-HTTP-Method-Override: PATCH (the API edge
 *        refuses a plain PATCH). This old handler saves the JSON values as sent; PUT checks them.
 * Later: GET /api/v2/me/invoices · engine: MongoDB 8.0
 * Query context: the *stored* company is the filter value, so a stored {"$ne": "…"} is an operator there.
 * Secure counterpart: src/features/api.js, region NM2:REST-05 secure (patchProfile, invoices).
 */
// #region NM2:REST-05 vulnerable
async function patchProfile(db, userId, body) {
  const set = {};
  for (const k of ['company', 'vatId', 'invoiceEmail']) if (k in body) set[k] = body[k];
  await db.collection('billing_profiles').updateOne({ userId }, { $set: set }, { upsert: true });
}

async function invoices(db, profile, { maxTimeMS }) {
  return db.collection('invoices').find({ company: profile.company }, { maxTimeMS }).sort({ issuedAt: -1 }).limit(50).toArray();
}
// #endregion
module.exports = { patchProfile, invoices };
