'use strict';
/*
 * Lab REST-VH-02 · One bit per key · CWE-943 · INTENTIONALLY VULNERABLE
 * Routes: GET /api/v2/partner/ping, GET /api/v2/partner/statements · header: X-Api-Key · engine: MongoDB 8.0
 * The key header also takes the 1.x SDK's JSON credentials object {"id", "secret"}; its values go into the key
 * lookup as they are, so {"$regex": "^a"} asks a question /ping answers with 204 or 401. The statements also need
 * an HMAC signature made with the stored secret, so the secret itself has to be recovered.
 * Secure counterpart: src/features/api-hard.js, region NM2:REST-VH-02 secure (credentialsOf, findKey).
 */
// #region NM2:REST-VH-02 vulnerable
function credentialsOf(header) {
  const h = String(header || '').trim();
  if (h.startsWith('{')) {
    try {
      const c = JSON.parse(h); // SDK 1.x sent its credentials object
      return { id: c.id, secret: c.secret };
    } catch {
      return null;
    }
  }
  const dot = h.indexOf('.');
  return dot > 0 ? { id: h.slice(0, dot), secret: h.slice(dot + 1) } : null;
}

async function findKey(db, cred, { maxTimeMS }) {
  return db.collection('partner_keys').findOne({ id: cred.id, secret: cred.secret, active: true }, { maxTimeMS });
}
// #endregion
module.exports = { credentialsOf, findKey };
