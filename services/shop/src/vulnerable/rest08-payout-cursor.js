'use strict';
/*
 * Lab REST-08 · The cursor knows too much · CWE-943 (+CWE-472) · INTENTIONALLY VULNERABLE
 * Route: GET /api/v2/seller/payouts · parameter: cursor (base64url JSON) · engine: CouchDB 3.5 Mango
 * Query context: the "next page" cursor carries the whole Mango selector and CouchDB's bookmark. The server
 * decodes it and runs the selector as is, so an edited cursor selects any seller's payouts.
 * Secure counterpart: src/features/api.js, region NM2:REST-08 secure (payoutsPage: signed cursor, partition).
 */
// #region NM2:REST-08 vulnerable
async function payoutsPage(couch, seller, cursor, fields) {
  const state = cursor
    ? JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    : { selector: { type: 'payout', seller_id: seller.sellerId } };
  const find = { selector: state.selector, fields, limit: 10 };
  if (state.bookmark) find.bookmark = state.bookmark;
  const out = await couch.post(`/${couch.db}/_find`, find);
  const docs = out.docs || [];
  const next = docs.length === 10
    ? Buffer.from(JSON.stringify({ selector: state.selector, bookmark: out.bookmark })).toString('base64url') : null;
  return { docs, next };
}
// #endregion
module.exports = { payoutsPage };
