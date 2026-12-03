'use strict';
/*
 * Lab REST-INS-02 · Partner onboarding to production · CWE-943 · INTENTIONALLY VULNERABLE (two steps of a chain)
 * 1. POST /api/v2/partners/onboarding/session {"partnerCode", "otp"}: both values go into the application lookup as
 *    they are, so {"$ne": ""} opens a pending application without its passcode.
 * 2. POST /api/v2/partners/sandbox/orders/search {"filter"}: the JSON filter is spread after the sandbox scope, so
 *    its keys and operators replace environment and partnerId.
 * Engine: MongoDB 8.0. Secure counterpart: src/features/api-hard.js, region NM2:REST-INS-02 secure.
 */
// #region NM2:REST-INS-02 vulnerable
async function openApplication(db, body, { maxTimeMS }) {
  return db.collection('partner_applications').findOne({ partnerCode: body.partnerCode, otp: body.otp, status: 'pending' }, { maxTimeMS });
}

async function sandboxOrders(db, app, filter, { maxTimeMS }) {
  const query = { environment: 'sandbox', partnerId: app.partnerId, ...(filter && typeof filter === 'object' ? filter : {}) };
  return db.collection('partner_orders').find(query, { maxTimeMS }).limit(50).toArray();
}
// #endregion
module.exports = { openApplication, sandboxOrders };
