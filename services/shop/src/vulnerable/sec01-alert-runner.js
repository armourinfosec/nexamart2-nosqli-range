'use strict';
/*
 * Lab SEC-01 · Saved search alerts (second-order) · CWE-943 (+CWE-95) · INTENTIONALLY VULNERABLE
 * Store: POST /account/saved-searches (q is a valid string of at most 80 characters, stored as is)
 * Later: POST /account/alerts/run and the alert job · engine: MongoDB 8.0.38
 * Query context: the *stored* q inside a JavaScript string literal in $where, built when alerts run.
 * Secure counterpart: src/features/account.js, region NM2:SEC-01 secure (runAlert).
 */
// #region NM2:SEC-01 vulnerable
async function runAlert(db, s, { projection, maxTimeMS }) {
  const js = `this.status == 'published' && this.categoryId == '${s.categoryId}' && this.nameLower.indexOf('${s.q}'.toLowerCase()) >= 0`;
  return db.collection('products').find({ $where: js }, { projection, maxTimeMS }).limit(20).toArray();
}
// #endregion
module.exports = { runAlert, usesServerSideJs: true };
