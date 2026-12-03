'use strict';
/*
 * Lab REST-01 · Click & collect by code · CWE-943 · INTENTIONALLY VULNERABLE
 * Route: POST /api/v2/pickups/lookup · parameter: code (JSON; the OpenAPI document says integer) · engine: MongoDB 8.0
 * Query context: the JSON value is used as the filter value as sent, so an object such as {"$gt": 0} is an operator.
 * Secure counterpart: src/features/api.js, region NM2:REST-01 secure (lookupPickup).
 */
// #region NM2:REST-01 vulnerable
async function lookupPickup(db, body, { maxTimeMS }) {
  return db.collection('pickups').findOne({ storeId: body.store, code: body.code, status: 'ready' }, { maxTimeMS });
}
// #endregion
module.exports = { lookupPickup };
