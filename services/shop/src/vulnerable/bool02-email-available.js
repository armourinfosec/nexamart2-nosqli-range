'use strict';
/*
 * Lab BOOL-02 · Is this email taken? · CWE-943 (+CWE-95) · INTENTIONALLY VULNERABLE
 * Route: GET /api/account/email-available · parameter: email (query string) · engine: MongoDB 8.0.38
 * Query context: JavaScript string literal inside $where (server-side JavaScript, deprecated in MongoDB 8.0
 * but still executed).
 * Secure counterpart: src/features/account.js, region NM2:BOOL-02 secure (emailTaken).
 */
// #region NM2:BOOL-02 vulnerable
// Kept from the v1 platform "because emails were stored in mixed case".
async function emailTaken(db, query, { maxTimeMS }) {
  const email = String(query.email ?? '');
  const taken = await db.collection('users').findOne(
    { $where: `this.email.toLowerCase() == '${email}'.toLowerCase()` },
    { projection: { _id: 1 }, maxTimeMS },
  );
  return !!taken;
}
// #endregion
module.exports = { emailTaken, usesServerSideJs: true };
