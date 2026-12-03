'use strict';
/*
 * Lab SOAP-02 · The ops account's token · CWE-943 (+CWE-287) · INTENTIONALLY VULNERABLE
 * Header: wsse:Security / wsse:UsernameToken of every request to POST /soap/FulfilmentService · MongoDB 8.0
 * Query context: the token goes through the partner kit's mapper, so <wsse:Password op="ne">x</wsse:Password>
 * becomes {"$ne": "x"} and the account is found without its password.
 * Secure counterpart: src/features/soap.js, region NM2:SOAP-02 secure (authenticate).
 */
const { toObject } = require('../soap/xml');

// #region NM2:SOAP-02 vulnerable
async function authenticate(db, token) {
  const t = toObject(token); // { Username, Password, Nonce?, Created? }
  return db.collection('partners').findOne({ username: t.Username, wsPassword: t.Password, active: true });
}
// #endregion
module.exports = { authenticate };
