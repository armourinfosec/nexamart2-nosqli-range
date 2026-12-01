'use strict';
/*
 * Lab SEC-02 · Recommended for you (second-order) · CWE-943 (+CWE-116) · INTENTIONALLY VULNERABLE
 * Store: POST /account/profile/preferences (favouriteCategory, favouriteBrand: strings of at most 80 characters)
 * Later: GET /dashboard, "Recommended for you" · engine: MongoDB 8.0
 * Query context: a JSON text template parsed into the filter; JSON.parse keeps the last duplicate key.
 * Secure counterpart: src/features/account.js, region NM2:SEC-02 secure (recommendations).
 */
// #region NM2:SEC-02 vulnerable
async function recommendations(db, p, { projection, maxTimeMS }) {
  const tpl = `{"status":"published","audience":"consumer","categoryId":"${p.favouriteCategory}","brand":"${p.favouriteBrand}"}`;
  return db.collection('products').find(JSON.parse(tpl), { projection, maxTimeMS }).limit(8).toArray();
}
// #endregion
module.exports = { recommendations };
