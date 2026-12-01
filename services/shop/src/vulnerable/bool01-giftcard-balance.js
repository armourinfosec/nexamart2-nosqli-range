'use strict';
/*
 * Lab BOOL-01 · A corporate gift card, one character at a time · CWE-943 · INTENTIONALLY VULNERABLE
 * Route: POST /giftcards/balance · parameter: code (form) · engine: MongoDB 8.0
 * Query context: equality value in findOne on `gift_cards`; the page shows a balance or "not found".
 * Secure counterpart: src/features/cart.js, region NM2:BOOL-01 secure (checkBalance).
 */
// #region NM2:BOOL-01 vulnerable
async function checkBalance(db, body, { maxTimeMS }) {
  return db.collection('gift_cards').findOne(
    { code: body.code, status: 'active' },
    { projection: { balanceCents: 1, currency: 1, expiresAt: 1 }, maxTimeMS },
  );
}
// #endregion
module.exports = { checkBalance };
