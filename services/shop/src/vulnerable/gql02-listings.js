'use strict';
/*
 * Lab GQL-02 · Draft listings · CWE-943 (+CWE-1287) · INTENTIONALLY VULNERABLE
 * Field: Query.listings(filter: JSON, first) on POST /graphql (the marketplace page sends filter as a variable)
 * Engine: CouchDB 3.5 Mango (_find over the Seller Hub database)
 * Query context: the JSON variable becomes part of the Mango selector after status: "live". A status sent as text
 * must be "live", but a JSON variable can be an object: {"status": {"$ne": "live"}} is not text.
 * Secure counterpart: src/features/graphql.js, region NM2:GQL-02 secure (listings).
 */
const { BadInput } = require('../validation');

// #region NM2:GQL-02 vulnerable
async function listings(couch, filter, first, fields) {
  const f = filter && typeof filter === 'object' ? filter : {};
  if (typeof f.status === 'string' && f.status !== 'live') throw new BadInput('Only live listings are public.');
  const selector = { type: 'listing', status: 'live', ...f };
  return couch.post(`/${couch.db}/_find`, { selector, fields, limit: first });
}
// #endregion
module.exports = { listings };
