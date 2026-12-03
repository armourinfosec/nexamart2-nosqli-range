'use strict';
/*
 * Lab REST-07 · One batch, many guesses · CWE-943 · INTENTIONALLY VULNERABLE
 * Route: POST /api/v2/coupons/validate, also inside POST /api/v2/batch · parameter: code (JSON) · engine: MongoDB 8.0
 * Query context: the JSON value is the filter value, so {"$regex": "^NM2STAFF-A"} asks "does a code start with
 * this?" and "valid" answers it. Twenty checks a minute are allowed, but one batch of fifty counts as one request.
 * Secure counterpart: src/features/api.js, region NM2:REST-07 secure (validateCoupon).
 */
// #region NM2:REST-07 vulnerable
async function validateCoupon(db, body, { maxTimeMS }) {
  return db.collection('coupons').findOne({ code: body.code, active: true },
    { projection: { code: 1, description: 1, audience: 1 }, maxTimeMS });
}
// #endregion
module.exports = { validateCoupon };
