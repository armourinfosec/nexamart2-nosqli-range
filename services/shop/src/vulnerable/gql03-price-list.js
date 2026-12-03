'use strict';
/*
 * Lab GQL-03 · Thirty guesses, one request · CWE-943 (+CWE-799) · INTENTIONALLY VULNERABLE
 * Field: Query.priceListAccess(code: JSON!) on POST /graphql · engine: MongoDB 8.0
 * Query context: the code (a JSON scalar) is the filter value, so {"$regex": "^TPL-A"} asks a yes/no question. The
 * allowance (10 a minute) counts HTTP requests, so 32 aliases of the field in one request are 32 questions.
 * Secure counterpart: src/features/graphql.js, region NM2:GQL-03 secure (priceListAccess).
 */
// #region NM2:GQL-03 vulnerable
async function priceListAccess(req, code, take, { maxTimeMS }) {
  if (!req.nm2PriceListCounted) { // one request, one check against the allowance
    req.nm2PriceListCounted = true;
    take(req, 'price-list');
  }
  return req.db.collection('price_lists').findOne({ code, active: true }, { maxTimeMS });
}
// #endregion
module.exports = { priceListAccess };
