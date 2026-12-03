'use strict';
/*
 * Lab REST-02 · The v1 catalogue is still live · CWE-943 (+CWE-1059) · INTENTIONALLY VULNERABLE
 * Route: GET /api/v1/products · parameter: filter (a JSON object in the query string) · engine: MongoDB 8.0
 * Query context: the v1 client's JSON filter is spread after the server's keys (status, audience), so it can
 * replace them. /api/v2/products takes typed parameters instead; v1 was meant to be retired.
 * Secure counterpart: src/features/api.js, region NM2:REST-02 secure (v1Products: 410 Gone).
 */
// #region NM2:REST-02 vulnerable
async function v1Products(db, query, { projection, maxTimeMS }) {
  const extra = typeof query.filter === 'string' ? JSON.parse(query.filter) : (query.filter || {});
  const filter = { status: 'published', audience: 'consumer', ...extra };
  return db.collection('products').find(filter, { projection, maxTimeMS }).sort({ 'rating.count': -1 }).limit(50).toArray();
}
// #endregion
module.exports = { v1Products };
