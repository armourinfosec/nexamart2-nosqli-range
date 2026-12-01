'use strict';
/*
 * Lab MDB-01 · Extended JSON past the sanitizer · CWE-943 (+CWE-184) · INTENTIONALLY VULNERABLE
 * Route: POST /api/customers/search · parameter: accountNumber (Extended JSON) · engine: MongoDB 8.0
 * Query context: a BSON regular expression *value* in an equality position. The body is parsed as Extended JSON
 * (integrators send {"$date": ...} and {"$oid": ...}), then a mongo-sanitize style filter strips "$" keys from
 * plain objects. {"$regularExpression": ...} has already become a BSONRegExp, which is not a plain object.
 * Secure counterpart: src/features/verify.js, region NM2:MDB-01 secure (verifyBuyer).
 */
const { BSON } = require('mongodb');

// #region NM2:MDB-01 vulnerable
function stripOperators(value) {
  if (Array.isArray(value)) return value.map(stripOperators);
  if (value && Object.getPrototypeOf(value) === Object.prototype) {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (k.startsWith('$') || k.includes('.')) continue;
      out[k] = stripOperators(v);
    }
    return out;
  }
  return value;
}

async function verifyBuyer(db, rawBody, { projection, maxTimeMS }) {
  const body = BSON.EJSON.parse(rawBody, { relaxed: false });
  const q = stripOperators(body);
  return db.collection('users').findOne(
    { type: 'customer', email: q.email, accountNumber: q.accountNumber },
    { projection, maxTimeMS },
  );
}
// #endregion
module.exports = { verifyBuyer, stripOperators };
