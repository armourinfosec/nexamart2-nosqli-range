'use strict';
/*
 * Lab AUTH-03 · Reset without the link · CWE-943 (+CWE-640) · INTENTIONALLY VULNERABLE
 * Route: POST /api/account/recovery/complete · parameter: token (JSON) · engine: MongoDB 8.0
 * Query context: equality value in findOneAndUpdate on `users`.
 * Secure counterpart: src/features/account.js, region NM2:AUTH-03 secure (completeRecovery).
 */
// #region NM2:AUTH-03 vulnerable
async function completeRecovery(db, body, passwordHash, { maxTimeMS }) {
  return db.collection('users').findOneAndUpdate(
    { email: body.email, 'recovery.token': body.token, 'recovery.expiresAt': { $gt: new Date() } },
    { $set: { passwordHash }, $unset: { recovery: '' } },
    { maxTimeMS },
  );
}
// #endregion
module.exports = { completeRecovery };
