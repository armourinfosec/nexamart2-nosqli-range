'use strict';
/*
 * Lab AUTH-02 · The back office trusts a hash · CWE-943 (+CWE-836) · INTENTIONALLY VULNERABLE
 * Route: POST /api/staff/session · parameters: username, passwordDigest (JSON) · engine: MongoDB 8.0
 * Query context: both values of the credential filter. The legacy sign-in page hashes username:password in the
 * browser and the database comparison of that digest *is* the authentication.
 * Secure counterpart: src/features/admin.js, region NM2:AUTH-02 secure (staffSignIn).
 */
// #region NM2:AUTH-02 vulnerable
async function findStaff(db, body, { maxTimeMS }) {
  return db.collection('users').findOne(
    { type: 'staff', username: body.username, 'legacy.passwordDigest': body.passwordDigest, status: 'active' },
    { maxTimeMS },
  );
}
// #endregion
module.exports = { findStaff };
