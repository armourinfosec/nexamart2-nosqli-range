'use strict';
/*
 * Lab REST-09 · Behind the public docs (blind) · CWE-943 · INTENTIONALLY VULNERABLE
 * Route: POST /api/v2/internal/licences/verify (in openapi.internal.json only) · parameter: key (JSON)
 * Engine: MongoDB 8.0 · Query context: the JSON value is the filter value; the answer is only 204 or 404, so
 * {"$regex": "^NXS-A"} turns it into a yes/no oracle on the licence key.
 * Secure counterpart: src/features/api.js, region NM2:REST-09 secure (verifyLicence).
 */
// #region NM2:REST-09 vulnerable
async function verifyLicence(db, body, { maxTimeMS }) {
  const order = await db.collection('orders').findOne({ orderNumber: body.orderNumber }, { projection: { _id: 1 }, maxTimeMS });
  if (!order) return null;
  return db.collection('licenses').findOne({ orderId: order._id, key: body.key }, { projection: { key: 1 }, maxTimeMS });
}
// #endregion
module.exports = { verifyLicence };
