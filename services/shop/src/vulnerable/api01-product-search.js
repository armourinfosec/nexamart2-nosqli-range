'use strict';
/*
 * Lab API-01 · Upcoming products in the search API · CWE-943 (+CWE-915) · INTENTIONALLY VULNERABLE
 * Route: POST /api/products/search · parameter: filters (JSON object) · engine: MongoDB 8.0
 * Query context: client JSON spread after the server's keys (status, audience), so it can replace them.
 * Secure counterpart: src/features/storefront.js, region NM2:API-01 secure (searchProducts).
 */
// #region NM2:API-01 vulnerable
async function searchProducts(db, body, { projection, sort, maxTimeMS }) {
  const filter = { status: 'published', audience: 'consumer', ...body.filters };
  if (body.q) filter.$text = { $search: String(body.q) };
  return db.collection('products').find(filter, { projection, maxTimeMS }).sort(sort).limit(24).toArray();
}
// #endregion
module.exports = { searchProducts };
