'use strict';
/*
 * Lab SOAP-VH-03 · The console session header · CWE-943 · INTENTIONALLY VULNERABLE
 * Header: rs:ConsoleSession on any operation of POST /soap/ReturnsService · engine: MongoDB 8.0
 * The console session header (documented only in the WSDL's schema) is read with the partner kit's mapper, so
 * op="ne" on <token> becomes an operator, and the token's pattern check only runs when the value is text.
 * Secure counterpart: src/features/soap-returns.js, region NM2:SOAP-VH-03 secure (consoleSession).
 */
const X = require('../soap/xml');

// #region NM2:SOAP-VH-03 vulnerable
async function consoleSession(db, el, { maxTimeMS }) {
  const userEl = X.child(el, 'user');
  const tokenEl = X.child(el, 'token');
  if (!userEl || !tokenEl) return null;
  const user = X.toValue(userEl);
  const token = X.toValue(tokenEl);
  if (typeof token === 'string' && !/^cs_[0-9a-f]{32}$/.test(token)) return null;
  return db.collection('console_sessions').findOne({ user, token, expiresAt: { $gt: new Date() } }, { maxTimeMS });
}
// #endregion
module.exports = { consoleSession };
