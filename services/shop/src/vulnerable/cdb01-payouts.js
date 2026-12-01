'use strict';
/*
 * Lab CDB-01 · Everyone's payouts · CWE-943 (+CWE-639) · INTENTIONALLY VULNERABLE
 * Route: POST /seller/api/payouts/search · parameters: selector, fields (JSON) · engine: CouchDB 3.5 Mango
 * Query context: the browser's Mango selector is merged over the tenant key (seller_id), and the client picks
 * the returned fields. In CouchDB collation null sorts first, so {"$gt": null} matches every seller.
 * Secure counterpart: src/features/seller.js, region NM2:CDB-01 secure (searchPayouts, a partitioned _find).
 */
// #region NM2:CDB-01 vulnerable
async function searchPayouts(couch, seller, body, fields) {
  const find = {
    selector: { type: 'payout', seller_id: seller.sellerId, ...body.selector },
    fields: body.fields ?? fields,
    limit: 50,
  };
  return couch.post(`/${couch.db}/_find`, find);
}
// #endregion
module.exports = { searchPayouts };
