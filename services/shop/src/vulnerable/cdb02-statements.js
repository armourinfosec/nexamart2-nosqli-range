'use strict';
/*
 * Lab CDB-02 · Statements by period · CWE-943 (+CWE-235) · INTENTIONALLY VULNERABLE
 * Route: GET /seller/statements · parameters: from, to (query string) · engine: CouchDB 3.5 views over HTTP
 * Query context: JSON view keys inside a CouchDB URL built as a string without encoding. CouchDB takes the LAST of
 * two duplicate parameters, and objects sort after strings in its collation (both proven in
 * tools/probes/out/couch.txt).
 * Secure counterpart: src/features/seller.js, region NM2:CDB-02 secure (statements, a partitioned view).
 */
// #region NM2:CDB-02 vulnerable
async function statements(couch, seller, query) {
  const url = `/${couch.db}/_design/settlements/_view/by_seller_period?include_docs=true`
    + `&startkey=["${seller.sellerId}","${query.from}"]&endkey=["${seller.sellerId}","${query.to}"]`;
  return (await couch.get(url)).rows;
}
// #endregion
module.exports = { statements };
