'use strict';
/*
 * Lab AUTH-01 · Sign in with someone else's code · CWE-943 (+CWE-287) · INTENTIONALLY VULNERABLE
 * Route: POST /account/login/code · parameter: code (form) · engine: MongoDB 8.0
 * Query context: equality value in findOneAndUpdate on `login_codes`.
 * Secure counterpart: src/features/account.js, region NM2:AUTH-01 secure (redeemLoginCode).
 */
// #region NM2:AUTH-01 vulnerable
async function redeemLoginCode(db, body, { maxTimeMS }) {
  return db.collection('login_codes').findOneAndUpdate(
    { email: body.email, code: body.code, used: false, expiresAt: { $gt: new Date() } },
    { $set: { used: true } },
    { maxTimeMS },
  );
}
// #endregion
module.exports = { redeemLoginCode };
