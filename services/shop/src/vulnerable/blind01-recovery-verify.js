'use strict';
/*
 * Lab BLIND-01 · Valid link or not · CWE-943 (+CWE-640) · INTENTIONALLY VULNERABLE
 * Route: POST /api/account/recovery/verify · parameter: token (JSON) · engine: MongoDB 8.0
 * Query context: equality value in countDocuments; the response is 204 or 404 with an empty body.
 * In this lab /api/account/recovery/complete is the type-checked version ("the team fixed the endpoint that
 * changes passwords after the last incident"), so the token has to be extracted exactly.
 * Secure counterpart: src/features/account.js, region NM2:BLIND-01 secure (verifyRecoveryToken).
 */
// #region NM2:BLIND-01 vulnerable
async function verifyRecoveryToken(db, body, { maxTimeMS }) {
  const n = await db.collection('users').countDocuments(
    { 'recovery.token': body.token, 'recovery.expiresAt': { $gt: new Date() } },
    { limit: 1, maxTimeMS },
  );
  return n > 0;
}
// #endregion
module.exports = { verifyRecoveryToken };
