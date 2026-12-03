'use strict';
/*
 * Lab REST-VH-01 · Stock behind the edge rules · CWE-943 · INTENTIONALLY VULNERABLE
 * Route: POST /api/v2/stores/stock (JSON or form) · engine: MongoDB 8.0
 * The edge rule set in front of the route reads the raw body: it refuses `$` (also URL-encoded), non-ASCII bytes and
 * bodies over 160 bytes. The JSON parser runs on the same bytes and decodes \u0024 to `$` after the rules passed,
 * and this handler puts `sku` and `store` into the filter as they are.
 * Secure counterpart: src/features/api-hard.js, region NM2:REST-VH-01 secure (stockFor).
 */
// #region NM2:REST-VH-01 vulnerable
async function stockFor(db, body, { maxTimeMS }) {
  return db.collection('store_stock').find({ sku: body.sku, store: body.store }, { maxTimeMS }).limit(50).toArray();
}
// #endregion
module.exports = { stockFor };
