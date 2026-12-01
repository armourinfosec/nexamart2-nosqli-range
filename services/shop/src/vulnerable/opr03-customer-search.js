'use strict';
/*
 * Lab OPR-03 · Customers outside your region · CWE-943 (+CWE-639) · INTENTIONALLY VULNERABLE
 * Route: GET /admin/customers · parameter: filter[...] (query string object) · engine: MongoDB 8.0
 * Query context: the whole filter object is merged over the server's scope key (region).
 * Secure counterpart: src/features/admin.js, region NM2:OPR-03 secure (searchCustomers).
 */
// #region NM2:OPR-03 vulnerable
// "Agents only see their own region", then the UI's filters are applied on top.
async function searchCustomers(db, staff, query, { projection, maxTimeMS }) {
  const scope = Object.assign({ region: staff.region }, query.filter);
  return db.collection('users').find({ type: 'customer', ...scope }, { projection, maxTimeMS })
    .sort({ 'name.last': 1 }).limit(50).toArray();
}
// #endregion
module.exports = { searchCustomers };
